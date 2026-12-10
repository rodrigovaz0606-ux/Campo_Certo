import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import Database from 'better-sqlite3'

// SaintSSO falso: devolve um id_token (não assinado; o servidor só confere as claims) para o `sub` e e-mail pedidos.
async function fakeIssuer() {
  const nonces = new Map()
  let next = { sub: 'sub-1', email: 'contabilidade@example.com', name: 'Contabilidade' }
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, issuer)
    if (url.pathname === '/.well-known/openid-configuration') {
      return res.end(JSON.stringify({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token` }))
    }
    if (url.pathname === '/token') {
      let body = ''
      req.on('data', chunk => { body += chunk })
      req.on('end', () => {
        const code = new URLSearchParams(body).get('code')
        const claims = { iss: issuer, aud: 'campo-certo-web', exp: Math.floor(Date.now() / 1000) + 300, nonce: nonces.get(code), ...next }
        const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ id_token: `${part({ alg: 'none' })}.${part(claims)}.` }))
      })
      return
    }
    res.statusCode = 404
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const issuer = `http://127.0.0.1:${server.address().port}`
  return {
    issuer,
    as(user) { next = user },
    // O "login no SSO": pega o state/nonce do endereço de autorização e devolve um código para o callback.
    authorize(url) {
      const params = new URL(url).searchParams
      const code = `code-${Math.random()}`
      nonces.set(code, params.get('nonce'))
      return { code, state: params.get('state') }
    },
    close: () => new Promise(resolve => server.close(resolve))
  }
}

async function start(dir, env) {
  const child = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, DATA_DIR: dir, JWT_SECRET: 'test-only-secret-not-for-production-12345678', NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0', BACKUP_DISABLED: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stderr.on('data', chunk => { log += chunk })
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error(`Startup timeout: ${log}`)) }, 15000)
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${log}`)) })
    child.stdout.on('data', chunk => { const match = String(chunk).match(/http:\/\/localhost:(\d+)/); if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`) } })
  })
  return { url, async stop() { if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited } } }
}

test('SSO com o e-mail de uma conta existente: liga à mesma conta só depois da senha', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sso-'))
  const sso = await fakeIssuer()
  const app = await start(dir, { SSO_ENABLED: 'true', SSO_ISSUER: sso.issuer })
  t.after(async () => { await app.stop(); await sso.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  const post = (route, body) => fetch(`${app.url}/api${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(async response => ({ status: response.status, body: await response.json() }))
  const ssoLogin = async () => {
    const { body } = await post('/auth/sso/start', { redirect_uri: `${app.url}/callback` })
    return post('/auth/sso/callback', sso.authorize(body.url))
  }

  const admin = await post('/auth/register', { name: 'Contabilidade', email: 'contabilidade@example.com', password: 'senha-certa' })
  assert.equal(admin.status, 201)

  // Primeiro acesso pelo SSO: não cria outra conta; pede a senha da existente.
  const first = await ssoLogin()
  assert.equal(first.status, 200)
  assert.equal(first.body.link_required, true)
  assert.equal(first.body.token, undefined)
  assert.equal(first.body.email, 'contabilidade@example.com')

  const wrong = await post('/auth/sso/link', { link: first.body.link, password: 'errada' })
  assert.equal(wrong.status, 401)
  const linked = await post('/auth/sso/link', { link: first.body.link, password: 'senha-certa' })
  assert.equal(linked.status, 200)
  assert.equal(linked.body.user.id, admin.body.user.id)
  assert.equal(linked.body.user.is_admin, 1)
  // O pedido de ligação só vale uma vez.
  assert.equal((await post('/auth/sso/link', { link: first.body.link, password: 'senha-certa' })).status, 401)

  // Daqui em diante o SSO entra direto na mesma conta, e a senha local continua valendo.
  const again = await ssoLogin()
  assert.equal(again.body.user.id, admin.body.user.id)
  assert.equal((await post('/auth/login', { email: 'contabilidade@example.com', password: 'senha-certa' })).body.user.id, admin.body.user.id)

  // Outra pessoa no SSO com e-mail novo continua ganhando a própria empresa.
  sso.as({ sub: 'sub-2', email: 'cliente@example.com', name: 'Cliente' })
  const other = await ssoLogin()
  assert.ok(other.body.token)
  assert.notEqual(other.body.user.company_id, admin.body.user.company_id)
})

test('SSO: conta separada criada antes pelo SSO é trocada pela conta existente', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sso-'))
  const sso = await fakeIssuer()
  const app = await start(dir, { SSO_ENABLED: 'true', SSO_ISSUER: sso.issuer })
  t.after(async () => { await app.stop(); await sso.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  const post = (route, body) => fetch(`${app.url}/api${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(async response => ({ status: response.status, body: await response.json() }))
  const admin = await post('/auth/register', { name: 'Contabilidade', email: 'contabilidade@example.com', password: 'senha-certa' })

  // Como era antes da correção: o SSO tinha criado outra conta (e-mail @sso.invalid, empresa própria).
  const registry = new Database(path.join(dir, 'produtor-rural.db'))
  registry.prepare("INSERT INTO companies(id,name) VALUES (9,'Contabilidade (SSO)')").run()
  registry.prepare("INSERT INTO users(name,email,password_hash,is_admin,company_id,sso_sub) VALUES ('Contabilidade','sub-1@sso.invalid','x',0,9,'sub-1')").run()
  registry.close()

  const { body } = await post('/auth/sso/start', { redirect_uri: `${app.url}/callback` })
  const callback = await post('/auth/sso/callback', sso.authorize(body.url))
  assert.equal(callback.body.link_required, true)
  const linked = await post('/auth/sso/link', { link: callback.body.link, password: 'senha-certa' })
  assert.equal(linked.body.user.id, admin.body.user.id)

  const check = new Database(path.join(dir, 'produtor-rural.db'), { readonly: true })
  const subs = Object.fromEntries(check.prepare('SELECT email,sso_sub FROM users').all().map(row => [row.email, row.sso_sub]))
  check.close()
  assert.equal(subs['sub-1@sso.invalid'], null)
  assert.equal(subs['contabilidade@example.com'], 'sub-1')
})
