import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'
import { registry as db, companyDatabase, createCompany } from './tenancy.js'
import { ssoEnabled, ssoStart, ssoFinish, ssoLinks } from './sso.js'

const clean = value => String(value || '').trim()
const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
const publicUser = id => db.prepare(`SELECT u.id,u.name,u.email,u.is_admin,u.company_id,u.session_version,u.created_at,c.name company_name
  FROM users u JOIN companies c ON c.id=u.company_id WHERE u.id=? AND c.deleted_at IS NULL`).get(id)

// Quem já usa o e-mail (o login é único no sistema todo). `archived`: usuário de empresa excluída, que não aparece na lista.
const emailOwner = (email, exceptId = 0) => {
  const row = db.prepare('SELECT u.id,u.name,u.is_admin,c.name company_name,c.deleted_at FROM users u JOIN companies c ON c.id=u.company_id WHERE u.email=? AND u.id<>?').get(email, exceptId)
  return row ? { ...row, archived: Boolean(row.deleted_at) && !row.is_admin } : null
}

const pendingLinks = new Map() // link -> { sub, userId, ssoUserId, attempts, exp }

export function identityRoutes(app, { secret, auth, adminOnly }) {
  const loginResponse = (res, id, status = 200) => {
    const user = publicUser(id)
    if (!user) return res.status(401).json({ error: 'Acesso indisponível.' })
    res.status(status).json({ token: jwt.sign({ id: user.id, session_version: user.session_version }, secret, { expiresIn: '8h' }), user })
  }
  app.post('/api/auth/register', asyncRoute(async (req, res) => {
    if (db.prepare('SELECT COUNT(*) total FROM users').get().total) return res.status(403).json({ error: 'O cadastro público está desativado.' })
    const name = clean(req.body.name), email = clean(req.body.email).toLowerCase(), password = String(req.body.password || '')
    if (!name || !email || password.length < 6) return res.status(400).json({ error: 'Informe nome, e-mail e senha com ao menos 6 caracteres.' })
    const hash = await bcrypt.hash(password, 10)
    const id = db.transaction(() => {
      if (db.prepare('SELECT COUNT(*) total FROM users').get().total) return null
      return Number(db.prepare('INSERT INTO users(name,email,password_hash,is_admin,company_id) VALUES (?,?,?,1,1)').run(name,email,hash).lastInsertRowid)
    })()
    if (!id) return res.status(403).json({ error: 'O cadastro público está desativado.' })
    loginResponse(res, id, 201)
  }))
  app.post('/api/auth/login', asyncRoute(async (req, res) => {
    const user = db.prepare('SELECT id,password_hash,session_version FROM users WHERE email=?').get(clean(req.body.email).toLowerCase())
    if (!user || !await bcrypt.compare(String(req.body.password || ''), user.password_hash)) return res.status(401).json({ error: 'E-mail ou senha incorretos.' })
    const current = db.prepare('SELECT password_hash,session_version FROM users WHERE id=?').get(user.id)
    if (!current || current.password_hash !== user.password_hash || current.session_version !== user.session_version) return res.status(401).json({ error: 'O acesso foi atualizado. Entre novamente.' })
    loginResponse(res, user.id)
  }))

  // Login único (SaintSSO). A conta local é ligada ao `sub` do SSO, nunca só ao e-mail: o SSO não verifica e-mails,
  // então vincular por e-mail deixaria alguém assumir a conta de outra pessoa. Com e-mail igual, a ligação
  // só acontece depois de a pessoa digitar a senha da conta do Campo Certo (/api/auth/sso/link).
  app.get('/api/auth/sso', (req, res) => res.json(ssoEnabled() ? { enabled: true, ...ssoLinks() } : { enabled: false }))
  app.post('/api/auth/sso/start', asyncRoute(async (req, res) => {
    if (!ssoEnabled()) return res.status(404).json({ error: 'Login único desativado.' })
    const redirectUri = clean(req.body.redirect_uri)
    if (!/^https?:\/\/[^\s#]+$/.test(redirectUri)) return res.status(400).json({ error: 'Endereço de retorno inválido.' })
    res.json({ url: await ssoStart(redirectUri) })
  }))
  app.post('/api/auth/sso/callback', asyncRoute(async (req, res) => {
    if (!ssoEnabled()) return res.status(404).json({ error: 'Login único desativado.' })
    let claims
    try { claims = await ssoFinish(clean(req.body.code), clean(req.body.state)) }
    catch (error) { return res.status(401).json({ error: error.message }) }
    let user = db.prepare('SELECT u.id,u.email FROM users u JOIN companies c ON c.id=u.company_id WHERE u.sso_sub=? AND c.deleted_at IS NULL').get(claims.sub)
    // Já existe uma conta do Campo Certo com o e-mail do SSO (e ainda sem SSO): em vez de criar outra conta,
    // pede a senha dela uma vez para provar que é a mesma pessoa e liga as duas. Vale também para quem já
    // tinha ganhado uma conta separada pelo SSO (e-mail @sso.invalid, porque o e-mail já estava em uso).
    const ssoEmail = clean(claims.email).toLowerCase()
    if (ssoEmail && (!user || user.email.endsWith('@sso.invalid'))) {
      const target = db.prepare(`SELECT u.id,u.name,u.email FROM users u JOIN companies c ON c.id=u.company_id
        WHERE u.email=? AND u.sso_sub IS NULL AND (c.deleted_at IS NULL OR u.is_admin=1)`).get(ssoEmail)
      if (target) {
        const now = Date.now()
        for (const [key, value] of pendingLinks) if (value.exp < now) pendingLinks.delete(key)
        const link = crypto.randomBytes(24).toString('base64url')
        pendingLinks.set(link, { sub: claims.sub, userId: target.id, ssoUserId: user?.id || null, attempts: 0, exp: now + 10 * 60_000 })
        return res.json({ link_required: true, link, email: target.email, name: target.name })
      }
    }
    if (!user) {
      // Primeiro acesso: cada assinante do SSO ganha a própria empresa (dados isolados) e entra como usuário comum.
      const name = clean(claims.name) || clean(claims.email) || 'Usuário'
      let email = clean(claims.email).toLowerCase()
      if (!email || emailOwner(email)) email = `${claims.sub}@sso.invalid`
      const hash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10)
      const id = db.transaction(() => {
        const company = createCompany(name.slice(0, 120))
        return Number(db.prepare('INSERT INTO users(name,email,password_hash,is_admin,company_id,sso_sub) VALUES (?,?,?,0,?,?)').run(name.slice(0, 100), email, hash, company.id, claims.sub).lastInsertRowid)
      })()
      user = { id }
    }
    loginResponse(res, user.id)
  }))
  // Confirma com a senha da conta existente e liga o SSO a ela.
  app.post('/api/auth/sso/link', asyncRoute(async (req, res) => {
    if (!ssoEnabled()) return res.status(404).json({ error: 'Login único desativado.' })
    const key = clean(req.body.link)
    const flow = pendingLinks.get(key)
    if (!flow || flow.exp < Date.now()) { pendingLinks.delete(key); return res.status(401).json({ error: 'O pedido expirou. Entre novamente pelo SaintSSO.' }) }
    const target = db.prepare('SELECT id,password_hash,sso_sub FROM users WHERE id=?').get(flow.userId)
    if (!target || target.sso_sub) { pendingLinks.delete(key); return res.status(409).json({ error: 'Esta conta já está ligada a outro acesso do SaintSSO.' }) }
    if (!await bcrypt.compare(String(req.body.password || ''), target.password_hash)) {
      if (++flow.attempts >= 5) pendingLinks.delete(key)
      return res.status(401).json({ error: flow.attempts >= 5 ? 'Muitas tentativas. Entre novamente pelo SaintSSO.' : 'Senha incorreta.' })
    }
    pendingLinks.delete(key)
    const linked = db.transaction(() => {
      // A conta separada criada antes pelo SSO perde o vínculo (e as sessões); a empresa dela fica com o administrador.
      if (flow.ssoUserId) db.prepare('UPDATE users SET sso_sub=NULL,session_version=session_version+1 WHERE id=? AND sso_sub=?').run(flow.ssoUserId, flow.sub)
      return db.prepare('UPDATE users SET sso_sub=? WHERE id=? AND sso_sub IS NULL').run(flow.sub, flow.userId).changes
    })()
    if (!linked) return res.status(409).json({ error: 'Não foi possível ligar as contas. Tente novamente.' })
    loginResponse(res, flow.userId)
  }))

  app.use('/api', auth)
  app.get('/api/me', (req, res) => res.json(req.user))
  // Foto do próprio usuário. Fica fora do /api/me para não pesar todas as requisições.
  app.get('/api/me/avatar', (req, res) => res.json({ avatar: db.prepare('SELECT avatar FROM users WHERE id=?').get(req.user.id)?.avatar || null }))
  app.put('/api/me/avatar', (req, res) => {
    const avatar = String(req.body.avatar || '')
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar)) return res.status(400).json({ error: 'Escolha uma imagem PNG, JPG ou WebP.' })
    if (avatar.length > 300_000) return res.status(400).json({ error: 'A imagem ficou grande demais. Escolha outra.' })
    db.prepare('UPDATE users SET avatar=? WHERE id=?').run(avatar, req.user.id)
    res.json({ avatar })
  })
  app.delete('/api/me/avatar', (req, res) => {
    db.prepare('UPDATE users SET avatar=NULL WHERE id=?').run(req.user.id)
    res.json({ avatar: null })
  })
  app.get('/api/companies', adminOnly, (req, res) => res.json(db.prepare('SELECT id,name,created_at FROM companies WHERE deleted_at IS NULL ORDER BY name').all()))
  app.post('/api/companies', adminOnly, (req, res) => {
    const name = clean(req.body.name)
    if (!name || name.length > 120) return res.status(400).json({ error: 'Informe o nome da empresa (até 120 caracteres).' })
    res.status(201).json(createCompany(name))
  })
  app.put('/api/companies/:id', adminOnly, (req, res) => {
    const name = clean(req.body.name)
    if (!name || name.length > 120) return res.status(400).json({ error: 'Informe o nome da empresa (até 120 caracteres).' })
    if (!db.prepare('UPDATE companies SET name=? WHERE id=? AND deleted_at IS NULL').run(name, req.params.id).changes) return res.status(404).json({ error: 'Empresa não encontrada.' })
    res.json(db.prepare('SELECT id,name FROM companies WHERE id=?').get(req.params.id))
  })
  app.delete('/api/companies/:id', adminOnly, (req, res) => {
    const id = Number(req.params.id)
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Empresa inválida.' })
    if (id === 1 || db.prepare('SELECT id FROM users WHERE company_id=? AND is_admin=1').get(id)) return res.status(400).json({ error: 'A empresa original do administrador não pode ser excluída.' })
    const removed = db.transaction(() => {
      const result = db.prepare('UPDATE companies SET deleted_at=CURRENT_TIMESTAMP WHERE id=? AND deleted_at IS NULL').run(id)
      if (result.changes) db.prepare('UPDATE users SET session_version=session_version+1 WHERE company_id=?').run(id)
      return result.changes
    })()
    if (!removed) return res.status(404).json({ error: 'Empresa não encontrada.' })
    res.status(204).end()
  })
  app.get('/api/users', adminOnly, (req, res) => res.json(db.prepare(`SELECT u.id,u.name,u.email,u.is_admin,u.company_id,u.created_at,c.name company_name
    FROM users u JOIN companies c ON c.id=u.company_id WHERE c.deleted_at IS NULL ORDER BY u.name`).all()))
  app.post('/api/users', adminOnly, asyncRoute(async (req, res) => {
    const name = clean(req.body.name), email = clean(req.body.email).toLowerCase(), password = String(req.body.password || '')
    const companyId = Number(req.body.company_id)
    if (!name || !email || password.length < 6) return res.status(400).json({ error: 'Informe nome, e-mail e senha com ao menos 6 caracteres.' })
    if (!Number.isSafeInteger(companyId) || !db.prepare('SELECT id FROM companies WHERE id=? AND deleted_at IS NULL').get(companyId)) return res.status(400).json({ error: 'Selecione a empresa deste usuário.' })
    const hash = await bcrypt.hash(password, 10)
    if (!db.prepare('SELECT id FROM companies WHERE id=? AND deleted_at IS NULL').get(companyId)) return res.status(400).json({ error: 'Empresa indisponível.' })
    const owner = emailOwner(email)
    if (owner && !owner.archived) return res.status(409).json({ error: `Já existe um usuário com este e-mail (${owner.name}, empresa ${owner.company_name}).` })
    // E-mail de usuário arquivado (a empresa dele foi excluída): a conta é reaproveitada na nova empresa,
    // com o novo nome e a nova senha; as sessões antigas são encerradas.
    if (owner) {
      db.prepare('UPDATE users SET name=?,password_hash=?,company_id=?,session_version=session_version+1 WHERE id=? AND is_admin=0').run(name, hash, companyId, owner.id)
      return res.status(201).json(publicUser(owner.id))
    }
    // The administrator flag is never accepted from the client.
    const id = Number(db.prepare('INSERT INTO users(name,email,password_hash,is_admin,company_id) VALUES (?,?,?,0,?)').run(name,email,hash,companyId).lastInsertRowid)
    res.status(201).json(publicUser(id))
  }))
  app.put('/api/users/:id', adminOnly, asyncRoute(async (req, res) => {
    const existing = publicUser(req.params.id)
    if (!existing) return res.status(404).json({ error: 'Usuário não encontrado.' })
    const name = clean(req.body.name), email = clean(req.body.email).toLowerCase(), password = String(req.body.password || '')
    const companyId = Number(req.body.company_id ?? existing.company_id)
    if (!name || !email || (password && password.length < 6)) return res.status(400).json({ error: 'Informe nome, e-mail e senha válida.' })
    if (!Number.isSafeInteger(companyId) || !db.prepare('SELECT id FROM companies WHERE id=? AND deleted_at IS NULL').get(companyId)) return res.status(400).json({ error: 'Empresa inválida.' })
    if (existing.is_admin && companyId !== existing.company_id) return res.status(400).json({ error: 'Use o seletor de empresa para alternar o acesso do administrador.' })
    const owner = emailOwner(email, existing.id)
    if (owner) return res.status(409).json({ error: owner.archived ? `Este e-mail pertence a um usuário arquivado da empresa excluída ${owner.company_name}. Para usá-lo, crie um novo usuário com ele.` : `Já existe um usuário com este e-mail (${owner.name}, empresa ${owner.company_name}).` })
    const hash = password ? await bcrypt.hash(password, 10) : null
    if (!publicUser(existing.id) || !db.prepare('SELECT id FROM companies WHERE id=? AND deleted_at IS NULL').get(companyId)) return res.status(400).json({ error: 'Empresa indisponível.' })
    db.prepare(`UPDATE users SET name=?,email=?,company_id=?,password_hash=COALESCE(?,password_hash),
      session_version=session_version+? WHERE id=?`).run(name,email,companyId,hash,Number(Boolean(password) || companyId !== existing.company_id),existing.id)
    res.json(publicUser(existing.id))
  }))
  app.delete('/api/users/:id', adminOnly, (req, res) => {
    const user = publicUser(req.params.id)
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' })
    if (user.is_admin) return res.status(400).json({ error: 'Não é possível excluir o administrador.' })
    db.prepare('DELETE FROM users WHERE id=?').run(user.id)
    res.status(204).end()
  })

  // Every business route receives a connection derived from the authenticated account.
  // Only the sole administrator may explicitly select a different company.
  app.use('/api', (req, res, next) => {
    let companyId = req.user.company_id
    const selected = req.get('X-Company-Id')
    if (selected !== undefined) {
      const id = Number(selected)
      if (!req.user.is_admin && id !== companyId) return res.status(403).json({ error: 'Você não pode acessar outra empresa.' })
      if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Empresa inválida.' })
      companyId = id
    }
    if (!db.prepare('SELECT id FROM companies WHERE id=? AND deleted_at IS NULL').get(companyId)) return res.status(404).json({ error: 'Empresa não encontrada.' })
    try { req.db = companyDatabase(companyId); req.companyId = companyId; next() }
    catch { res.status(503).json({ error: 'Os dados desta empresa estão indisponíveis. Contate o administrador.' }) }
  })
}
