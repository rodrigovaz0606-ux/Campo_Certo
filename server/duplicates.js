// Notas repetidas. A mesma nota não pode aparecer duas vezes para o produtor: mesmo número (sem zeros à
// esquerda), mesmo lado (entrada/saída), mesmo valor (somando as parcelas, até 2% de diferença) e participante
// que não conflita (mesmo CPF/CNPJ ou filial da mesma empresa, ou um dos dois sem participante). Sem participante
// de um dos lados, as datas também precisam estar a até 180 dias (parcelas pagas depois da emissão).
// Entre a nota do XML e o lançamento manual, fica a do XML: o manual sai e os anexos dele passam para ela.

export const numberKey = value => String(value ?? '').trim().toUpperCase().replace(/^0+/, '')
const NUMBER_SQL = "upper(ltrim(trim(i.invoice_number),'0'))"
const root = document => (document && document.length === 14 ? document.slice(0, 8) : document || '')
const conflict = (a, b) => Boolean(a && b && root(a) !== root(b))
const cents = value => Math.round(Number(value || 0) * 100)
const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000
// Mesmo participante dos dois lados basta; sem participante de um lado, a data precisa ser próxima.
const compatible = (row, document, date) => {
  if (conflict(row.participant_document, document)) return false
  if (row.participant_document && document) return true
  return !row.issue_date || !date || !(days(row.issue_date, date) > 180)
}
export const sameAmount = (a, b) => Math.abs(cents(a) - cents(b)) <= Math.max(2, Math.round(Math.max(cents(a), cents(b)) * 0.02))

const sameNumberRows = (db, { producerId, operationType, number, exceptId = 0 }) => {
  const key = numberKey(number)
  if (!key) return []
  return db.prepare(`SELECT i.id,i.is_manual,i.amount,i.issue_date,i.invoice_number,i.original_filename,pt.document participant_document
    FROM invoices i LEFT JOIN participants pt ON pt.id=i.participant_id
    WHERE i.producer_id=? AND i.operation_type=? AND i.id<>? AND ${NUMBER_SQL}=?`).all(producerId, operationType, exceptId, key)
}
const participantDocument = (db, participantId) => participantId ? db.prepare('SELECT document FROM participants WHERE id=?').get(participantId)?.document || '' : ''
const isFarmplus = row => /^farmplus-/.test(String(row?.original_filename || ''))

// Outra nota igual a esta (para impedir lançar ou salvar a repetida). As parcelas do FarmPlus entre si não contam.
export function findSameNote(db, { producerId, operationType, number, amount, participantId, issueDate = '', exceptId = 0, originalFilename = '' }) {
  const document = participantDocument(db, participantId)
  return sameNumberRows(db, { producerId, operationType, number, exceptId })
    .filter(row => compatible(row, document, issueDate))
    .filter(row => !(isFarmplus(row) && isFarmplus({ original_filename: originalFilename }) && row.is_manual))
    .find(row => sameAmount(row.amount, amount)) || null
}

// Tira os lançamentos manuais que repetem a nota do XML `invoiceId`. Devolve quantos saíram.
export function removeManualCopies(db, invoiceId) {
  const note = db.prepare(`SELECT i.id,i.producer_id,i.operation_type,i.invoice_number,i.amount,i.issue_date,pt.document participant_document
    FROM invoices i LEFT JOIN participants pt ON pt.id=i.participant_id WHERE i.id=? AND i.is_manual=0`).get(invoiceId)
  if (!note) return 0
  const twins = sameNumberRows(db, { producerId: note.producer_id, operationType: note.operation_type, number: note.invoice_number, exceptId: note.id })
    .filter(row => row.is_manual && compatible(row, note.participant_document, note.issue_date))
  if (!twins.length) return 0
  // Todas as parcelas somam o valor da nota: saem todas. Senão, só as que têm o valor da nota.
  const total = twins.reduce((sum, row) => sum + Number(row.amount || 0), 0)
  const copies = sameAmount(total, note.amount) ? twins : twins.filter(row => sameAmount(row.amount, note.amount))
  if (!copies.length) return 0
  const ids = copies.map(row => row.id)
  const marks = ids.map(() => '?').join(',')
  db.prepare(`UPDATE attachments SET invoice_id=? WHERE invoice_id IN (${marks})`).run(note.id, ...ids)
  db.prepare(`DELETE FROM invoices WHERE id IN (${marks})`).run(...ids)
  return ids.length
}

// Limpa o banco todo: para cada nota de XML que tem lançamento manual com o mesmo número, aplica a regra acima.
export function removeAllManualCopies(db) {
  const notes = db.prepare(`SELECT DISTINCT x.id FROM invoices x JOIN invoices m ON m.producer_id=x.producer_id AND m.operation_type=x.operation_type
    AND m.is_manual=1 AND upper(ltrim(trim(m.invoice_number),'0'))=upper(ltrim(trim(x.invoice_number),'0'))
    WHERE x.is_manual=0 AND COALESCE(trim(x.invoice_number),'')<>''`).all()
  let removed = 0
  db.transaction(() => { for (const note of notes) removed += removeManualCopies(db, note.id) })()
  return removed
}
