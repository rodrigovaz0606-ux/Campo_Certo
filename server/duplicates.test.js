import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

async function start(dir) {
  const child = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, DATA_DIR: dir, JWT_SECRET: 'test-only-secret-not-for-production-12345678', NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0', BACKUP_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stderr.on('data', chunk => { log += chunk })
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error(`Startup timeout: ${log}`)) }, 15000)
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${log}`)) })
    child.stdout.on('data', chunk => { const match = String(chunk).match(/http:\/\/localhost:(\d+)/); if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`) } })
  })
  return { url, async stop() { if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited } } }
}

// Nota de compra: fornecedor (CNPJ) emite para o produtor.
const xml = (number, amount, supplier = '55566677000188') => `<nfeProc><NFe><infNFe Id="NFe${number}"><ide><nNF>${number}</nNF><tpNF>1</tpNF><dhEmi>2025-05-10T10:00:00-03:00</dhEmi></ide><emit><xNome>Fornecedor</xNome><CNPJ>${supplier}</CNPJ></emit><dest><xNome>Produtor</xNome><CPF>11122233344</CPF></dest><det><prod><NCM>31010000</NCM></prod></det><total><ICMSTot><vNF>${amount}</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><chNFe>${String(number).padStart(44, '1')}</chNFe></infProt></protNFe></nfeProc>`

test('a mesma nota não fica duas vezes: o XML substitui o lançamento manual e o manual repetido é recusado', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campo-duplicadas-'))
  const app = await start(dir)
  t.after(async () => { await app.stop(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) })
  const call = async (endpoint, token, { method = 'GET', body, form } = {}) => {
    const headers = token ? { Authorization: `Bearer ${token}` } : {}
    if (body) headers['Content-Type'] = 'application/json'
    const response = await fetch(`${app.url}/api${endpoint}`, { method, headers, body: form || (body && JSON.stringify(body)) })
    return { status: response.status, data: await response.json().catch(() => null) }
  }
  const token = (await call('/auth/register', null, { method: 'POST', body: { name: 'Admin', email: 'a@t.local', password: 'teste123' } })).data.token
  const producer = (await call('/producers', token, { method: 'POST', body: { name: 'Produtor', cpf: '11122233344', address: 'Rua', address_number: '1', zip_code: '76530000', neighborhood: 'Centro' } })).data
  const manual = body => call('/invoices/manual', token, { method: 'POST', body: { producer_id: producer.id, issue_date: '2025-05-10', operation_type: 'incoming', ncm_category: 'other', document_type: 'invoice', ...body } })
  const importXml = content => { const form = new FormData(); form.set('producer_id', String(producer.id)); form.append('files', new Blob([content], { type: 'application/xml' }), 'nota.xml'); return call('/invoices/import', token, { method: 'POST', form }) }
  const list = async () => (await call(`/invoices?producer_id=${producer.id}`, token)).data

  // Lançada à mão em duas parcelas (com comprovante) e depois chega o XML: ficam só a nota do XML e o anexo.
  const first = (await manual({ invoice_number: '000123', amount: 600 })).data
  assert.equal((await manual({ invoice_number: '123', amount: 400 })).status, 201)
  const form = new FormData(); form.append('file', new Blob([Buffer.from('%PDF-1.4 x')], { type: 'application/pdf' }), 'recibo.pdf')
  assert.equal((await call(`/invoices/${first.id}/attachments`, token, { method: 'POST', form })).status, 201)
  assert.equal((await importXml(xml(123, '1000.00'))).data.imported, 1)
  let rows = await list()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].is_manual, 0)
  assert.equal(rows[0].attachment_count, 1)

  // Lançar à mão a mesma nota de novo é recusado; outro número, ou o mesmo número com valor bem diferente, passa.
  const repeated = await manual({ invoice_number: '0123', amount: 1000 })
  assert.equal(repeated.status, 409, JSON.stringify(repeated.data))
  assert.equal((await manual({ invoice_number: '124', amount: 1000 })).status, 201)
  assert.equal((await manual({ invoice_number: '123', amount: 25 })).status, 201)

  // Mesmo número de outro fornecedor (outro CNPJ) é outra nota: o manual dele fica.
  const participant = (await call('/participants', token, { method: 'POST', body: { name: 'Outra empresa', document: '99888777000166' } })).data
  assert.equal((await manual({ invoice_number: '500', amount: 300, participant_id: participant.id })).status, 201)
  assert.equal((await importXml(xml(500, '300.00'))).data.imported, 1)
  rows = await list()
  assert.equal(rows.filter(row => row.invoice_number.replace(/^0+/, '') === '500').length, 2)

  // Sem fornecedor no manual e um ano antes da nota: é outra nota, fica.
  assert.equal((await manual({ invoice_number: '700', amount: 190, issue_date: '2024-03-01' })).status, 201)
  assert.equal((await importXml(xml(700, '190.00'))).data.imported, 1)
  rows = await list()
  assert.equal(rows.filter(row => row.invoice_number === '700').length, 2)

  // Editar um lançamento para virar cópia de uma nota existente também é recusado.
  const other = rows.find(row => row.invoice_number === '124')
  const edit = await call(`/invoices/${other.id}`, token, { method: 'PUT', body: { ...other, invoice_number: '123', amount: 1000 } })
  assert.equal(edit.status, 409)
})
