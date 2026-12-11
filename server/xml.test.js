import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyNcm, parseInvoiceXml, operationTypeFor } from './xml.js'

const cattleXml = items => `<nfeProc><NFe><infNFe Id="NFe1"><ide><nNF>1</nNF><dhEmi>2026-03-03T10:00:00-03:00</dhEmi></ide><emit><CPF>11122233344</CPF></emit><dest><CPF>55566677788</CPF></dest>${items.map(([ncm, unit, qty]) => `<det><prod><NCM>${ncm}</NCM><uCom>${unit}</uCom><qCom>${qty}</qCom></prod></det>`).join('')}<total><ICMSTot><vNF>112000.00</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`

test('extrai os principais dados de uma NFe', () => {
  const xml='<nfeProc><NFe><infNFe Id="NFe123"><ide><nNF>42</nNF><dhEmi>2026-08-04T10:00:00-03:00</dhEmi></ide><emit><xNome>Fazenda Sol</xNome><CPF>11122233344</CPF><IE>11.408.371-1</IE></emit><dest><xNome>Frigorifico Boi Bom</xNome><CNPJ>55566677000188</CNPJ><IE>987654321</IE></dest><det><prod><NCM>01022190</NCM></prod></det><total><ICMSTot><vNF>1520.75</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><chNFe>123</chNFe></infProt></protNFe></nfeProc>'
  assert.deepEqual(parseInvoiceXml(xml), { issueDate:'2026-08-04', invoiceNumber:'42', invoiceType:'1', amount:1520.75, accessKey:'123', issuerName:'Fazenda Sol', recipientName:'Frigorifico Boi Bom', issuerDocument:'11122233344', recipientDocument:'55566677000188', issuerStateRegistration:'114083711', recipientStateRegistration:'987654321', issuerAddress:{street:'',number:'',complement:'',neighborhood:'',zipCode:''}, recipientAddress:{street:'',number:'',complement:'',neighborhood:'',zipCode:''}, ncmCodes:['01022190'], ncmCategory:'cattle', cattleQuantity:null })
})

test('classifica os NCMs de gado, soja e outros', () => {
  assert.equal(classifyNcm(['01022190']), 'cattle')
  assert.equal(classifyNcm(['12019000']), 'soy')
  assert.equal(classifyNcm(['25181000']), 'other')
})

test('conta as cabeças de gado pelas unidades da nota', () => {
  assert.equal(parseInvoiceXml(cattleXml([['01022990', 'CB', '46.0000']])).cattleQuantity, 46)
  assert.equal(parseInvoiceXml(cattleXml([['01022990', 'CAB', '10'], ['01022190', 'Cabeça', '5.0000']])).cattleQuantity, 15)
  assert.equal(parseInvoiceXml(cattleXml([['01022990', 'VOL', '110.0000']])).cattleQuantity, 110)
  assert.equal(parseInvoiceXml(cattleXml([['01022990', 'UN', '3'], ['25181000', 'TON', '152.19']])).cattleQuantity, 3)
})

test('classifica suínos, ovinos/caprinos, equinos e outros animais e conta as cabeças de cada espécie', () => {
  assert.equal(classifyNcm(['01031000']), 'swine')
  assert.equal(classifyNcm(['01041011']), 'sheep_goats')
  assert.equal(classifyNcm(['01012100']), 'horses')
  assert.equal(classifyNcm(['01051110']), 'other_animals')
  const swine = parseInvoiceXml(cattleXml([['01039100', 'CB', '120']]))
  assert.equal(swine.ncmCategory, 'swine')
  assert.equal(swine.cattleQuantity, 120)
  assert.equal(parseInvoiceXml(cattleXml([['01012900', 'UN', '2'], ['23099090', 'KG', '40']])).cattleQuantity, 2)
})

test('não inventa quantidade quando o gado é vendido por peso', () => {
  assert.equal(parseInvoiceXml(cattleXml([['01022990', 'KG', '15400.50']])).cattleQuantity, null)
  assert.equal(parseInvoiceXml(cattleXml([['01022990', '@', '320']])).cattleQuantity, null)
  assert.equal(parseInvoiceXml(cattleXml([['01022990', 'CB', '10'], ['01022990', 'KG', '500']])).cattleQuantity, null)
  assert.equal(parseInvoiceXml(cattleXml([['25181000', 'TON', '2']])).cattleQuantity, null)
})

test('classifica combustíveis (diesel, gasolina, GLP, etanol, biodiesel e lubrificante)', () => {
  for (const code of ['27101921', '27101259', '27111910', '22071000', '22072019', '38260000', '27101931']) assert.equal(classifyNcm([code]), 'fuel', code)
  assert.equal(classifyNcm(['22029000']), 'other') // bebida, não é etanol
  assert.equal(classifyNcm(['27101921', '01022190']), 'cattle') // gado tem prioridade
})

test('lado da nota para o produtor segue o tpNF', () => {
  // Nota de entrada do frigorífico (tpNF=0) com o produtor como destinatário: é venda do produtor.
  const frigorifico = parseInvoiceXml('<NFe><infNFe><ide><nNF>9</nNF><tpNF>0</tpNF></ide><emit><CNPJ>55566677000188</CNPJ></emit><dest><CPF>00247707104</CPF></dest></infNFe></NFe>')
  assert.equal(frigorifico.invoiceType, '0')
  assert.equal(frigorifico.recipientDocument, '00247707104')
  assert.equal(operationTypeFor(frigorifico.invoiceType, false), 'outgoing')
  assert.equal(operationTypeFor('1', false), 'incoming') // compra do fornecedor
  assert.equal(operationTypeFor('1', true), 'outgoing') // nota de produtor de venda
  assert.equal(operationTypeFor('0', true), 'incoming') // nota de entrada emitida pelo próprio produtor
  assert.equal(parseInvoiceXml(cattleXml([['01022990', 'CAB', '1']])).invoiceType, '1') // sem tpNF: saída
})
