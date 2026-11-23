import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSped, parseSpedXml, SPED_FIELDS } from './sped.js'

// NF-e mínimas no formato da SEFAZ, com os valores das notas do arquivo-modelo do escritório (produtor ficticio, 01/2026).
const nfe = ({ key, number, series = 1, issued, exit = '', emit, dest, items, totals, indPag, modFrete = '9', fisco = '', cpl = '', tpNF = 1 }) => `<?xml version="1.0"?>
<nfeProc><NFe><infNFe Id="NFe${key}"><ide><mod>55</mod><serie>${series}</serie><nNF>${number}</nNF><dhEmi>${issued}T10:00:00-03:00</dhEmi>${exit ? `<dhSaiEnt>${exit}T08:00:00-03:00</dhSaiEnt>` : ''}<tpNF>${tpNF}</tpNF></ide>
<emit>${emit}</emit><dest>${dest}</dest>
${items.map((it, i) => `<det nItem="${i + 1}"><prod><cProd>${it.code}</cProd><cEAN>${it.ean || 'SEM GTIN'}</cEAN><xProd>${it.desc}</xProd><NCM>${it.ncm}</NCM><CFOP>${it.cfop || '5102'}</CFOP><uCom>${it.unit}</uCom><qCom>${it.qty}</qCom><vProd>${it.value}</vProd>${it.desc2 ? '' : ''}${it.discount ? `<vDesc>${it.discount}</vDesc>` : ''}${it.anp ? `<comb><cProdANP>${it.anp}</cProdANP></comb>` : ''}</prod>
<imposto><ICMS>${it.icms || `<ICMS40><orig>0</orig><CST>40</CST></ICMS40>`}</ICMS></imposto></det>`).join('')}
<total><ICMSTot><vBC>${totals.vBC || '0.00'}</vBC><vICMS>${totals.vICMS || '0.00'}</vICMS><vProd>${totals.vProd}</vProd><vDesc>${totals.vDesc || '0.00'}</vDesc><vNF>${totals.vNF}</vNF></ICMSTot></total>
<transp><modFrete>${modFrete}</modFrete></transp>${indPag != null ? `<pag><detPag><indPag>${indPag}</indPag><tPag>15</tPag></detPag></pag>` : ''}
<infAdic>${fisco ? `<infAdFisco>${fisco}</infAdFisco>` : ''}${cpl ? `<infCpl>${cpl}</infCpl>` : ''}</infAdic></infNFe></NFe><protNFe><infProt><chNFe>${key}</chNFe></infProt></protNFe></nfeProc>`
const company = (cnpj, name, ie, city, street, nro, district) => `<CNPJ>${cnpj}</CNPJ><xNome>${name}</xNome><enderEmit><xLgr>${street}</xLgr><nro>${nro}</nro><xBairro>${district}</xBairro><cMun>${city}</cMun><UF>GO</UF><CEP>74000000</CEP></enderEmit><IE>${ie}</IE>`
const producerParty = '<CPF>11122233344</CPF><xNome>JOAO DA SILVA TESTE</xNome><enderDest><xLgr>FAZ</xLgr><nro>SN</nro><xBairro>ZONA RURAL</xBairro><cMun>5214051</cMun><UF>GO</UF><CEP>76530000</CEP></enderDest><IE>100000001</IE>'
const producerEmit = producerParty.replace(/enderDest/g, 'enderEmit')

const fersan = company('11111111000191', 'FORNECEDOR A LTDA', '100000003', '5208707', 'AV. CASTELO BRANCO', '2711', 'CAMPINAS')
const agrisys = company('22222222000191', 'FORNECEDOR B LTDA', '100000004', '5208707', 'AVENIDA CONSOLAO', '0', 'CIDADE JARDIM')
const furuya = company('33333333000191', 'FORNECEDOR C LTDA', '100000005', '5220207', 'AV. JOSE PEREIRA DO NASCIMENTO', '3266', 'CENTRO')
const portal = company('44444444000191', 'POSTO TESTE LTDA', '100000006', '5214051', 'R SAO MIGUEL', 'SN', 'SETOR AERONAUTICA')
const buyer = '<CPF>99988877766</CPF><xNome>COMPRADOR TESTE</xNome><enderDest><xLgr>ROD GO 334</xLgr><nro>SN</nro><xBairro>ZONA RURAL</xBairro><cMun>5214002</cMun><UF>GO</UF><CEP>76530000</CEP></enderDest><IE>100000002</IE>'

const invoices = [
  { id: 1, operation_type: 'incoming', participant_id: 40917, xml_content: nfe({ key: '52260111111111000191550020000689201743475444', number: 68920, series: 2, issued: '2026-01-08', emit: fersan, dest: producerParty, indPag: 1, fisco: '040 ISENTO DE ICMS CONFORME ART. 7, INCISO XXV, ALINEA N, ANEXO IX DO RCTE/GO.', cpl: 'Declaro que os produtos perigosos estao adequadamente embalados',
    items: [{ code: 'P1', desc: 'TORBAN PICLORAM 20 LT', ncm: '38089329', unit: 'BD', qty: '4.0000', value: '3400.00' }, { code: 'P2', desc: 'CIDENTAL 250 ML', ncm: '38089199', unit: 'FR', qty: '24.0000', value: '381.60' }],
    totals: { vProd: '3781.60', vNF: '3781.60' } }) },
  { id: 2, operation_type: 'incoming', participant_id: 38133, xml_content: nfe({ key: '52260122222222000191550050000462391775239158', number: 46239, series: 5, issued: '2026-01-12', emit: agrisys, dest: producerParty, indPag: 1, modFrete: '1', fisco: '020-BASE CALCULO REDUZIDA CF ART-8., INC VIII, AN-IX, RCTE/GO', cpl: 'PEDIDO: 13143',
    items: [{ code: 'K1', desc: 'KIT COROA E PINHAO CAIXA COMER', ncm: '84831090', unit: 'PC', qty: '1', value: '2802.50', icms: '<ICMS20><orig>0</orig><CST>20</CST><vBC>1622.37</vBC><pICMS>19.00</pICMS><vICMS>308.25</vICMS></ICMS20>' }],
    totals: { vBC: '1622.37', vICMS: '308.25', vProd: '2802.50', vNF: '2802.50' } }) },
  { id: 3, operation_type: 'incoming', participant_id: 44787, xml_content: nfe({ key: '52260133333333000191550010000580391257680562', number: 58039, issued: '2026-01-20', emit: furuya, dest: producerParty, modFrete: '0', cpl: 'Cond.Pagto: CARTAO DEBITO PAGBANK. R$ 156,00',
    items: [{ code: 'T1', desc: 'TUBO ESG. PVC 100MM PLASTUBOS', ncm: '39172300', unit: 'MT', qty: '12', value: '185.76', discount: '29.76', ean: '7898491211776', icms: '<ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102>' }],
    totals: { vProd: '185.76', vDesc: '29.76', vNF: '156.00' } }) },
  { id: 4, operation_type: 'outgoing', participant_id: 35743, xml_content: nfe({ key: '52260100011122233344559200000000591199856296', number: 59, series: 920, issued: '2026-01-26', exit: '2026-01-27', emit: producerEmit, dest: buyer, cpl: 'ICMS ISENTO CONFORME ART. 6, INCISO XLVII, DO ANEXO IX DO RCTEGO.',
    items: [{ code: 'BOV', desc: 'BOVINOS', ncm: '01022990', unit: 'CB', qty: '20', value: '70000.05', cfop: '5102' }],
    totals: { vProd: '70000.05', vNF: '70000.05' } }) },
  { id: 5, operation_type: 'incoming', participant_id: 4326, xml_content: nfe({ key: '52260144444444000191550010000308451061897103', number: 30845, issued: '2026-01-30', emit: portal, dest: producerParty, cpl: 'ICMS monofasico sobre combustiveis',
    items: [{ code: 'G', desc: 'GASOLINA', ncm: '27101259', unit: 'L', qty: '15.3140', value: '100.00', anp: '320102001', icms: '<ICMS61><orig>0</orig><CST>61</CST></ICMS61>' }, { code: 'D', desc: 'OLEO DIESEL S10 ADITIVADO', ncm: '27101921', unit: 'L', qty: '529.661', value: '3458.66', icms: '<ICMS61><orig>0</orig><CST>61</CST></ICMS61>' }],
    totals: { vProd: '3558.66', vNF: '3558.66' } }) },
]

const producer = { id: 1, name: 'JOAO DA SILVA TESTE', cpf: '11122233344' }
const farm = { id: 10, name: 'FAZENDA BOA VISTA', state_registration: '100000001', uf: 'GO', city_code: '5214051', zip_code: '76530000', address: 'ROD GO 156 KM 38', address_number: 'SN', complement: '', neighborhood: 'ZONA RURAL' }
const accountant = { nome: 'ESCRITORIO CONTABIL TESTE LTDA', cpf: '22233344455', crc: '1234', cnpj: '12345678000195', cep: '76530000', endereco: 'AV CENTRAL 100', numero: '100', complemento: 'Contabilidade Teste', bairro: 'CENTRO', telefone: '6232000000', email: 'contato@exemplo.com.br', cod_mun: '5214051' }
const settings = { telefone: '6232000000', email: 'contato@exemplo.com.br' }
const codes = new Map()
const itemCode = key => { if (!codes.has(key)) codes.set(key, String(codes.size + 1).padStart(12, '0')); return codes.get(key) }
const participantCode = invoice => invoice.participant_id

test('lê a NF-e com itens, impostos, pagamento, frete e observações', () => {
  const nota = parseSpedXml(invoices[1].xml_content)
  assert.equal(nota.series, '5'); assert.equal(nota.paymentIndicator, '1'); assert.equal(nota.freightMode, '1')
  assert.deepEqual([nota.items[0].cst, nota.items[0].icmsBase, nota.items[0].icmsRate, nota.items[0].icms], ['20', 1622.37, 19, 308.25])
  assert.equal(nota.issuer.address.city, '5208707')
})

test('gera a EFD ICMS/IPI no modelo do escritório', () => {
  const result = buildSped({ producer, farm, invoices, settings, accountant, month: '2026-01', previousBalance: 321.48, itemCode, participantCode })
  assert.deepEqual(result.errors, [])
  const lines = result.text.trimEnd().split('\r\n')
  assert.ok(result.text.endsWith('\r\n') && lines.every(line => line.startsWith('|') && line.endsWith('|')))
  const find = reg => lines.filter(line => line.startsWith(`|${reg}|`))

  // Linhas iguais às do arquivo entregue pelo escritório.
  assert.equal(lines[0], '|0000|020|0|01012026|31012026|JOAO DA SILVA TESTE||11122233344|GO|100000001|5214051|||A|1|')
  assert.equal(find('0005')[0], '|0005|FAZENDA BOA VISTA|76530000|ROD GO 156 KM 38|SN||ZONA RURAL|6232000000||contato@exemplo.com.br|')
  assert.equal(find('0100')[0], '|0100|ESCRITORIO CONTABIL TESTE LTDA|22233344455|1234|12345678000195|76530000|AV CENTRAL 100|100|Contabilidade Teste|CENTRO|6232000000||contato@exemplo.com.br|5214051|')
  assert.equal(find('0150')[0], '|0150|40917|FORNECEDOR A LTDA|1058|11111111000191||100000003|5208707||AV. CASTELO BRANCO|2711||CAMPINAS|')
  assert.ok(find('0150').includes('|0150|35743|COMPRADOR TESTE|1058||99988877766|100000002|5214002||ROD GO 334|SN||ZONA RURAL|'))
  assert.deepEqual(find('0190').slice(0, 2), ['|0190|BD|BD.|', '|0190|FR|FR.|'])
  assert.equal(find('0200')[0], '|0200|000000000001|TORBAN PICLORAM 20 LT|SEM GTIN||BD|00|38089329||38||||')
  assert.equal(lines[lines.indexOf(find('0200').find(l => l.includes('GASOLINA'))) + 1], '|0206|320102001|')

  assert.equal(find('C100')[0], '|C100|0|1|40917|55|00|2|68920|52260111111111000191550020000689201743475444|08012026|08012026|3781,60|1|0,00|0,00|3781,60|9|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|')
  assert.equal(find('C110')[0], '|C110|1|040 ISENTO DE ICMS CONFORME ART. 7, INCISO XXV, ALINEA N, ANEXO IX DO RCTE/GO.|')
  assert.equal(find('C170')[0], '|C170|1|000000000001||4,000|BD|3400,00|0,00|0|040|1556||0,00|0,00|0,00|0,00|0,00|0,00||||||||||||||||||||0,00|')
  // Base reduzida com crédito (AGRISYS) e desconto (FURUYA, Simples Nacional -> CST 090).
  assert.ok(find('C100').includes('|C100|0|1|38133|55|00|5|46239|52260122222222000191550050000462391775239158|12012026|12012026|2802,50|1|0,00|0,00|2802,50|1|0,00|0,00|0,00|1622,37|308,25|0,00|0,00|0,00|0,00|0,00|0,00|0,00|'))
  assert.ok(find('C190').some(l => l.startsWith('|C190|020|1556|19,00|2802,50|1622,37|308,25|0,00|0,00|1180,13|0,00|')))
  assert.ok(find('C100').includes('|C100|0|1|44787|55|00|1|58039|52260133333333000191550010000580391257680562|20012026|20012026|156,00|2|29,76|0,00|185,76|0|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|'))
  assert.ok(find('C170').some(l => l.startsWith('|C170|1|000000000004||12,000|MT|185,76|29,76|0|090|1556||')))
  assert.ok(find('C190').some(l => l.startsWith('|C190|090|1556|0,00|156,00|0,00|0,00|')))
  // Nota própria do produtor: sem C170, data de saída e CFOP da nota.
  assert.ok(find('C100').includes('|C100|1|0|35743|55|00|920|59|52260100011122233344559200000000591199856296|26012026|27012026|70000,05|0|0,00|0,00|70000,05|9|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|'))
  const own = lines.findIndex(l => l.includes('|59|5226010001112223334455920'))
  assert.match(lines[own + 1], /^\|C190\|040\|5102\|0,00\|70000,05\|/)
  assert.ok(find('C170').some(l => l.includes('|15,314|L|100,00|')))

  // Apuração igual à do modelo: crédito de 308,25 + saldo anterior 321,48 = 629,73 a transportar.
  assert.equal(find('E110')[0], '|E110|0,00|0,00|0,00|0,00|308,25|0,00|0,00|0,00|321,48|0,00|0,00|0,00|629,73|0,00|')
  assert.equal(find('E310')[0], '|E310|0|' + Array(20).fill('0,00').join('|') + '|')
  assert.equal(find('1010')[0], '|1010|N|N|N|N|N|N|N|N|N|N|N|N|N|')
  assert.equal(result.summary.carry, 629.73)

  // Totalizadores: blocos, 9900, 9990 e 9999 conferem com o arquivo.
  for (const line of lines) assert.equal(line.split('|').length - 3, SPED_FIELDS[line.split('|')[1]], line)
  const count = reg => lines.filter(l => l.startsWith(`|${reg}`)).length
  assert.equal(find('0990')[0], `|0990|${count('0')}|`)
  assert.equal(find('C990')[0], `|C990|${count('C')}|`)
  assert.equal(find('E990')[0], '|E990|6|')
  assert.equal(lines.at(-1), `|9999|${lines.length}|`)
  assert.equal(find('9990')[0], `|9990|${count('9')}|`)
  for (const line of find('9900')) { const [, , reg, n] = line.split('|'); assert.equal(count(`${reg}|`), Number(n), line) }
  assert.equal(result.filename, 'JOAO DA SILVA TESTE 012026 Livro.txt')
})

test('aponta o que falta e o ICMS a recolher', () => {
  const missing = buildSped({ producer: { ...producer, cpf: '1' }, farm: { ...farm, city_code: '' }, invoices: [], accountant: {}, month: '2026-01', itemCode, participantCode })
  for (const expected of ['CPF válido', 'município (código IBGE)', 'contador']) assert.ok(missing.errors.some(e => e.includes(expected)), expected)
  const taxedSale = invoices[3].xml_content.replace('<ICMS40><orig>0</orig><CST>40</CST></ICMS40>', '<ICMS00><orig>0</orig><CST>00</CST><vBC>70000.05</vBC><pICMS>12.00</pICMS><vICMS>8400.01</vICMS></ICMS00>')
  const result = buildSped({ producer, farm, invoices: [{ ...invoices[3], xml_content: taxedSale }], settings, accountant, month: '2026-01', itemCode, participantCode })
  assert.ok(result.errors.some(e => e.includes('ICMS a recolher')))
})
