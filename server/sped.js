import { XMLParser } from 'fast-xml-parser'

// EFD ICMS/IPI (SPED Fiscal) mensal do produtor rural, no mesmo modelo do arquivo usado pelo escritório:
// uma escrituração por inscrição estadual (fazenda), perfil A, notas de entrada com itens (C170) e
// notas próprias só com o resumo (C190), apuração do ICMS (E110) com saldo credor levado de um mês para o outro.

const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false })
const first = value => Array.isArray(value) ? value[0] : value
const list = value => value == null ? [] : Array.isArray(value) ? value : [value]
const digits = value => String(value ?? '').replace(/\D/g, '')
const num = value => { const n = Number(first(value)); return Number.isFinite(n) ? n : 0 }
const round2 = value => Math.round((value + Number.EPSILON) * 100) / 100
const money = value => round2(Number(value) || 0).toFixed(2).replace('.', ',')
const rate = value => (Number(value) || 0).toFixed(2).replace('.', ',')
// Quantidade com 3 casas (como o modelo), ou mais quando a nota tiver mais precisão (até 5).
const quantity = value => {
  const fixed = (Number(value) || 0).toFixed(5).replace(/0+$/, '')
  const [int, dec = ''] = fixed.split('.')
  return `${int},${dec.padEnd(3, '0')}`
}
const date = iso => iso ? `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(0, 4)}` : ''
// Texto sem acento, sem "|" e sem quebras: o arquivo fica só com caracteres simples.
export const text = (value, max = 255) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[|\r\n\t]/g, ' ').replace(/[^\x20-\x7E]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim()

export const SPED_LAYOUT = { 2023: '017', 2024: '018', 2025: '019', 2026: '020' }
export const spedVersion = year => SPED_LAYOUT[year] || (Number(year) > 2026 ? '020' : '017')

// Quantidade de campos de cada registro (sem contar o REG): confere o arquivo antes de liberar.
export const SPED_FIELDS = {
  '0000': 14, '0001': 1, '0005': 9, '0100': 13, '0150': 12, '0190': 2, '0200': 12, '0206': 1, '0450': 2, '0460': 2, '0990': 1,
  B001: 1, B990: 1, C001: 1, C100: 28, C110: 2, C170: 37, C190: 11, C195: 2, C990: 1, D001: 1, D990: 1,
  E001: 1, E100: 2, E110: 14, E300: 3, E310: 21, E990: 1, G001: 1, G990: 1, H001: 1, H990: 1, K001: 1, K990: 1,
  1001: 1, 1010: 13, 1990: 1, 9001: 1, 9900: 2, 9990: 1, 9999: 1,
}

export const defaultSpedSettings = {
  fantasia: '', telefone: '', email: '',
  perfil: 'A', atividade: '1', finalidade: '0',
  cfop_entrada_estado: '1556', cfop_entrada_fora: '2556',
}
export const defaultSpedAccountant = { nome: '', cpf: '', crc: '', cnpj: '', cep: '', endereco: '', numero: '', complemento: '', bairro: '', telefone: '', email: '', cod_mun: '' }

const address = node => {
  const a = first(node) || {}
  return {
    street: first(a.xLgr) || '', number: first(a.nro) || '', complement: first(a.xCpl) || '', district: first(a.xBairro) || '',
    city: digits(first(a.cMun)), uf: String(first(a.UF) || ''), zip: digits(first(a.CEP)), country: digits(first(a.cPais)) || '1058',
  }
}
const party = node => node ? {
  document: digits(first(node.CNPJ) || first(node.CPF)), cnpj: digits(first(node.CNPJ)), cpf: digits(first(node.CPF)),
  name: first(node.xNome) || '', ie: digits(first(node.IE)), address: address(node.enderEmit || node.enderDest),
} : null

/** Lê da NF-e só o que a EFD precisa: identificação, participantes, itens, impostos e observações. */
export function parseSpedXml(xml) {
  const parsed = parser.parse(xml)
  const root = parsed.nfeProc?.NFe || parsed.NFe || parsed
  const info = root?.infNFe || root
  const ide = info?.ide || {}
  const totals = info?.total?.ICMSTot || {}
  const protocol = parsed.nfeProc?.protNFe?.infProt || {}
  const payments = list(info?.pag?.detPag)
  const paymentIndicator = first(payments.find(p => first(p.indPag) != null)?.indPag) ?? first(ide.indPag)
  const items = list(info?.det).map((det, index) => {
    const prod = det.prod || {}
    const icmsGroup = det.imposto?.ICMS || {}
    const icms = Object.values(icmsGroup)[0] || {}
    const cst = first(icms.CST) != null ? String(first(icms.CST)).padStart(2, '0') : null
    const csosn = first(icms.CSOSN) != null ? String(first(icms.CSOSN)) : null
    return {
      number: Number(det['@_nItem']) || index + 1,
      code: String(first(prod.cProd) || ''), ean: String(first(prod.cEAN) || ''), description: first(prod.xProd) || '',
      ncm: digits(first(prod.NCM)), cest: digits(first(prod.CEST)), cfop: digits(first(prod.CFOP)),
      unit: String(first(prod.uCom) || 'UN').trim(), quantity: num(prod.qCom), value: num(prod.vProd),
      discount: num(prod.vDesc), freight: num(prod.vFrete), insurance: num(prod.vSeg), other: num(prod.vOutro),
      anp: digits(first(prod.comb?.cProdANP)),
      origin: String(first(icms.orig) ?? '0'), cst, csosn,
      icmsBase: num(icms.vBC), icmsRate: num(icms.pICMS), icms: num(icms.vICMS),
      stBase: num(icms.vBCST), stRate: num(icms.pICMSST), st: num(icms.vICMSST) + num(icms.vFCPST),
      ipi: num(det.imposto?.IPI?.IPITrib?.vIPI),
    }
  })
  const rawIssue = String(first(ide.dhEmi) || first(ide.dEmi) || '')
  const rawExit = String(first(ide.dhSaiEnt) || first(ide.dSaiEnt) || '')
  return {
    model: String(first(ide.mod) || '55'), series: String(Number(first(ide.serie) || 0)), number: String(Number(first(ide.nNF) || 0)),
    key: String(protocol.chNFe || info?.['@_Id'] || '').replace(/\D/g, ''),
    issueDate: rawIssue.slice(0, 10), exitDate: rawExit.slice(0, 10), type: String(first(ide.tpNF) ?? '1'),
    issuer: party(info?.emit), recipient: party(info?.dest), items,
    paymentIndicator: paymentIndicator == null ? null : String(paymentIndicator), freightMode: String(first(info?.transp?.modFrete) ?? '9'),
    totals: {
      document: num(totals.vNF), goods: num(totals.vProd), discount: num(totals.vDesc), freight: num(totals.vFrete),
      insurance: num(totals.vSeg), other: num(totals.vOutro), ipi: num(totals.vIPI),
    },
    fiscoInfo: text(first(info?.infAdic?.infAdFisco)), complement: text(first(info?.infAdic?.infCpl)),
  }
}

const ICMS_WITH_VALUES = new Set(['00', '10', '20', '51', '70', '90'])
const REDUCED_BASE = new Set(['20', '70'])

/**
 * Monta o arquivo. `invoices`: notas do mês da fazenda ({ id, xml_content, operation_type, participant_id }).
 * `itemCode(key, item)` devolve o código estável do item (tabela sped_items) e `participantCode(invoice, party)` o do participante.
 */
export function buildSped({ producer, farm, invoices, settings = {}, accountant = {}, month, previousBalance = 0, itemCode, participantCode }) {
  const s = { ...defaultSpedSettings, ...settings }
  const a = { ...defaultSpedAccountant, ...accountant }
  const errors = [], warnings = []
  const cpf = digits(producer?.cpf)
  const ie = digits(farm?.state_registration)
  const uf = String(farm?.uf || 'GO').toUpperCase()
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) errors.push('Escolha o mês da escrituração.')
  if (cpf.length !== 11) errors.push('O produtor precisa ter um CPF válido.')
  if (ie.length < 8) errors.push('A fazenda precisa ter a inscrição estadual.')
  if (digits(farm?.city_code).length !== 7) errors.push(`Informe o município (código IBGE) no cadastro da fazenda ${farm?.name || ''}.`)
  if (digits(farm?.zip_code).length !== 8) errors.push('Informe o CEP no cadastro da fazenda.')
  if (!text(a.nome) || digits(a.cpf).length !== 11 || !text(a.crc)) errors.push('Preencha o contador (nome, CPF e CRC) para o registro 0100.')
  if (digits(a.cod_mun).length !== 7 || digits(a.cep).length !== 8) errors.push('Preencha o CEP e o município (código IBGE) do contador.')
  if (!['0', '1'].includes(String(s.finalidade))) errors.push('Finalidade inválida.')
  if (errors.length) return { errors, warnings, text: '' }

  const [year, monthNumber] = month.split('-').map(Number)
  const from = `${month}-01`, to = `${month}-${String(new Date(year, monthNumber, 0).getDate()).padStart(2, '0')}`

  const participants = new Map(), units = [], items = new Map(), infos = new Map(), notes = []
  const documents = []
  for (const invoice of invoices) {
    let nfe
    try { nfe = parseSpedXml(invoice.xml_content) } catch { warnings.push(`A nota ${invoice.invoice_number || invoice.id} tem um XML que não pôde ser lido e ficou de fora.`); continue }
    if (nfe.model !== '55') { warnings.push(`A nota ${nfe.number} é modelo ${nfe.model} (não é NF-e) e ficou de fora.`); continue }
    if (nfe.key.length !== 44) { warnings.push(`A nota ${nfe.number} está sem a chave de acesso e ficou de fora.`); continue }
    const own = nfe.issuer?.document === cpf
    const output = invoice.operation_type === 'outgoing'
    const other = own ? nfe.recipient : nfe.issuer
    if (!other?.document) { warnings.push(`A nota ${nfe.number} está sem o CPF/CNPJ do participante e ficou de fora.`); continue }
    documents.push({ invoice, nfe, own, output, other })
  }
  documents.sort((x, y) => (x.nfe.issueDate || '').localeCompare(y.nfe.issueDate || '') || x.invoice.id - y.invoice.id)

  const unitIndex = new Map()
  const useUnit = unit => { const u = text(unit, 6) || 'UN'; if (!unitIndex.has(u)) { unitIndex.set(u, units.length); units.push(u) } return u }
  const infoCode = txt => { if (!infos.has(txt)) infos.set(txt, String(infos.size + 1)); return infos.get(txt) }
  const observations = []

  let credits = 0, debits = 0
  const blockC = []
  for (const { invoice, nfe, own, output, other } of documents) {
    const code = String(participantCode(invoice, other)).slice(0, 60)
    if (!participants.has(code)) participants.set(code, other)
    const interstate = other.address.uf && other.address.uf !== uf
    // Entradas de terceiros: CFOP de compra configurável (1556/2556); saídas: o CFOP da própria nota (5xxx/6xxx).
    const cfopFor = item => {
      if (output) return item.cfop && Number(item.cfop[0]) < 5 ? String(Number(item.cfop[0]) + 4) + item.cfop.slice(1) : item.cfop
      return interstate ? s.cfop_entrada_fora : s.cfop_entrada_estado
    }
    const lines = nfe.items.map(item => {
      const cst = `${item.origin}${item.csosn ? '90' : item.cst || '90'}`
      const taxed = !item.csosn && ICMS_WITH_VALUES.has(item.cst) && item.icms > 0
      return {
        item, cst, cfop: cfopFor(item),
        base: taxed ? item.icmsBase : 0, rate: taxed ? item.icmsRate : 0, icms: taxed ? item.icms : 0,
        stBase: taxed ? item.stBase : 0, stRate: taxed ? item.stRate : 0, st: taxed ? item.st : 0,
        operation: item.value - item.discount + item.freight + item.insurance + item.other + item.st + item.ipi,
      }
    })
    const summary = new Map()
    for (const line of lines) {
      const key = `${line.cst}|${line.cfop}|${line.rate}`
      const row = summary.get(key) || { cst: line.cst, cfop: line.cfop, rate: line.rate, operation: 0, base: 0, icms: 0, stBase: 0, st: 0, ipi: 0 }
      row.operation += line.operation; row.base += line.base; row.icms += line.icms; row.stBase += line.stBase; row.st += line.st; row.ipi += line.item.ipi
      summary.set(key, row)
    }
    const sum = field => round2([...summary.values()].reduce((total, row) => total + row[field], 0))
    if (output) debits += sum('icms'); else credits += sum('icms')

    let observation = ''
    if (nfe.complement) { observation = String(observations.length + 1); observations.push([observation, nfe.complement]) }
    const issueDate = nfe.issueDate || invoice.issue_date
    const exitDate = output && nfe.exitDate ? nfe.exitDate : issueDate
    const paymentIndicator = own ? '0' : ['0', '1'].includes(nfe.paymentIndicator) ? nfe.paymentIndicator : '2'
    const t = nfe.totals
    blockC.push(['C100', output ? '1' : '0', own ? '0' : '1', code, '55', '00', nfe.series, nfe.number, nfe.key, date(issueDate), date(exitDate),
      money(t.document), paymentIndicator, money(t.discount), money(0), money(t.goods), nfe.freightMode,
      money(t.freight), money(t.insurance), money(t.other), money(sum('base')), money(sum('icms')), money(sum('stBase')), money(sum('st')),
      money(t.ipi), money(0), money(0), money(0), money(0)])
    if (nfe.fiscoInfo) blockC.push(['C110', infoCode(nfe.fiscoInfo), nfe.fiscoInfo])
    // Documento próprio não leva itens (C170); documento de terceiros leva.
    if (!own) for (const [index, line] of lines.entries()) {
      const item = line.item
      const key = `${other.document}|${item.code || text(item.description, 60)}`
      const itemId = itemCode(key, item)
      const unit = useUnit(item.unit)
      if (!items.has(itemId)) items.set(itemId, { ...item, unit })
      blockC.push(['C170', String(index + 1), itemId, '', quantity(item.quantity), unit, money(item.value), money(item.discount), '0', line.cst, line.cfop, '',
        money(line.base), rate(line.rate), money(line.icms), money(line.stBase), rate(line.stRate), money(line.st),
        '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', money(0)])
    }
    for (const row of summary.values()) {
      const reduction = REDUCED_BASE.has(row.cst.slice(1)) ? round2(row.operation - row.base) : 0
      blockC.push(['C190', row.cst, row.cfop, rate(row.rate), money(row.operation), money(row.base), money(row.icms), money(row.stBase), money(row.st), money(reduction), money(row.ipi), observation])
    }
    if (observation) blockC.push(['C195', observation, nfe.complement])
    notes.push({ number: nfe.number, output, own })
  }

  // Apuração do ICMS: débitos das saídas, créditos das entradas e saldo credor do mês anterior.
  credits = round2(credits); debits = round2(debits)
  const previous = round2(Number(previousBalance) || 0)
  const balance = round2(debits - credits - previous)
  const toPay = balance > 0 ? balance : 0
  const carry = balance < 0 ? -balance : 0
  if (toPay > 0) errors.push(`O mês tem ICMS a recolher (${money(toPay)}). Este gerador ainda não preenche a guia (registro E116): confira as notas de saída.`)

  const block0 = [
    ['0000', spedVersion(year), String(s.finalidade), date(from), date(to), text(producer.name, 100), '', cpf, uf, ie, digits(farm.city_code), '', '', s.perfil, s.atividade],
    ['0001', '0'],
    ['0005', text(s.fantasia || farm.name, 60), digits(farm.zip_code), text(farm.address, 60), text(farm.address_number || 'SN', 10), text(farm.complement, 60), text(farm.neighborhood, 60), digits(s.telefone).slice(0, 11), '', text(s.email, 255)],
    ['0100', text(a.nome, 100), digits(a.cpf), text(a.crc, 15), digits(a.cnpj), digits(a.cep), text(a.endereco, 60), text(a.numero, 10), text(a.complemento, 60), text(a.bairro, 60), digits(a.telefone).slice(0, 11), '', text(a.email, 255), digits(a.cod_mun)],
    ...[...participants].map(([code, p]) => ['0150', code, text(p.name, 100), p.address.country || '1058', p.cnpj, p.cnpj ? '' : p.cpf, p.ie, p.address.country === '1058' || !p.address.country ? p.address.city : '', '', text(p.address.street, 60), text(p.address.number, 10), text(p.address.complement, 60), text(p.address.district, 60)]),
    ...units.map(unit => ['0190', unit, `${unit}.`]),
    ...[...items].flatMap(([code, item]) => {
      const rows = [['0200', code, text(item.description, 255) || code, text(item.ean, 14), '', item.unit, '00', item.ncm, '', item.ncm.slice(0, 2), '', '', item.cest]]
      if (item.anp) rows.push(['0206', item.anp])
      return rows
    }),
    ...[...infos].map(([txt, code]) => ['0450', code, txt]),
    ...observations.map(([code, txt]) => ['0460', code, txt]),
  ]
  const blocks = [
    block0, [['B001', '1']],
    [['C001', blockC.length ? '0' : '1'], ...blockC],
    [['D001', '1']],
    [['E001', '0'], ['E100', date(from), date(to)],
      ['E110', money(debits), money(0), money(0), money(0), money(credits), money(0), money(0), money(0), money(previous), money(toPay), money(0), money(toPay), money(carry), money(0)],
      ['E300', uf, date(from), date(to)], ['E310', '0', ...Array(20).fill(money(0))]],
    [['G001', '1']], [['H001', '1']], [['K001', '1']],
    [['1001', '0'], ['1010', ...Array(13).fill('N')]],
  ]
  const closers = ['0990', 'B990', 'C990', 'D990', 'E990', 'G990', 'H990', 'K990', '1990']
  const records = []
  blocks.forEach((rows, index) => { records.push(...rows, [closers[index], String(rows.length + 1)]) })
  const counts = new Map()
  for (const row of records) counts.set(row[0], (counts.get(row[0]) || 0) + 1)
  const block9 = [['9001', '0'], ...[...counts].map(([reg, count]) => ['9900', reg, String(count)])]
  const typesIn9 = ['9001', '9900', '9990', '9999']
  const totalTypes = counts.size + typesIn9.length
  block9.push(['9900', '9001', '1'], ['9900', '9900', String(totalTypes)], ['9900', '9990', '1'], ['9900', '9999', '1'])
  block9.push(['9990', String(block9.length + 2)])
  records.push(...block9)
  records.push(['9999', String(records.length + 1)])

  for (const row of records) {
    if (SPED_FIELDS[row[0]] !== row.length - 1) errors.push(`Formato: o registro ${row[0]} saiu com ${row.length - 1} campos (esperado ${SPED_FIELDS[row[0]]}).`)
    if (row.some(field => String(field).includes('|'))) errors.push(`Formato: o registro ${row[0]} tem o caractere "|" em um campo.`)
  }
  const fileText = records.map(row => `|${row.join('|')}|`).join('\r\n') + '\r\n'
  const filename = `${text(producer.name, 80)} ${month.slice(5, 7)}${month.slice(0, 4)} Livro.txt`
  return {
    errors, warnings, text: errors.length ? '' : fileText, filename,
    summary: {
      entries: notes.filter(n => !n.output).length, outputs: notes.filter(n => n.output).length,
      participants: participants.size, items: items.size, lines: records.length,
      credits, debits, previousBalance: previous, toPay, carry,
    },
  }
}
