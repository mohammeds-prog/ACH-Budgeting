import { supabase } from './supabase'
import { fetchAllRows } from './fetchAll'

// ─────────────────────────────────────────────────────────────────────────────
// Insurance cheques. Same shape and rules as lib/storage.js (ACH), with the
// cheque number and cheque date in place of the bank description and details.
// The row uses `postingDate` for the deposit date so the shared pieces (filters,
// sorting, activity history) work the same as on the ACH page.
// Attachments go through lib/storage.js with kind 'cheque'.
// ─────────────────────────────────────────────────────────────────────────────

const TABLE = 'insurance_cheques'

function toJS(row) {
  return {
    id:               row.id,
    postingDate:      row.deposit_date,
    chequeNumber:     row.cheque_number    || null,
    chequeDate:       row.cheque_date      || null,
    bankAccount:      row.bank_account     || null,
    insuranceName:    row.insurance_name   || null,
    amount:           row.amount != null ? Number(row.amount) : null,
    fromLocation:     row.from_location    || null,
    location:         row.location         || null,
    splits:           row.splits           ?? null,
    match:            row.match            || null,
    status:           row.status           || null,
    initials:         row.initials         || null,
    notes:            row.notes            || null,
    transferComplete: row.transfer_complete || false,
    transferInitials: row.transfer_initials || null,
    uploadedBy:       row.uploaded_by      || null,
    createdAt:        row.created_at       || null,
  }
}

function toDB(entry) {
  return {
    deposit_date:      entry.postingDate      || null,
    cheque_number:     entry.chequeNumber ? String(entry.chequeNumber).trim() : null,
    cheque_date:       entry.chequeDate       || null,
    bank_account:      entry.bankAccount      || null,
    insurance_name:    entry.insuranceName    || null,
    amount:            entry.amount           ?? null,
    from_location:     entry.fromLocation     || null,
    location:          entry.location         || null,
    splits:            entry.splits           ?? null,
    match:             entry.match            || null,
    status:            entry.status           || null,
    initials:          entry.initials         || null,
    notes:             entry.notes            || null,
    transfer_complete: entry.transferComplete || false,
    transfer_initials: entry.transferInitials || null,
  }
}

export async function getCheques() {
  // Paginated: an unbounded select silently stops at 1000 rows.
  const rows = await fetchAllRows(() =>
    supabase
      .from(TABLE)
      .select('*')
      .order('deposit_date', { ascending: false })
      .order('id', { ascending: true })
  )
  return rows.map(toJS)
}

export async function saveCheque(entry, uploaderEmail) {
  const row = toDB(entry)
  if (entry.id) {
    const { data, error } = await supabase.from(TABLE).update(row).eq('id', entry.id).select().single()
    if (error) throw error
    return toJS(data)
  }
  const { data, error } = await supabase.from(TABLE).insert({ ...row, uploaded_by: uploaderEmail || null }).select().single()
  if (error) throw error
  return toJS(data)
}

export async function deleteCheque(id) {
  // .select() so a delete blocked by RLS (0 rows) is reported, not swallowed.
  const { data, error } = await supabase.from(TABLE).delete().eq('id', id).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('Not deleted — you may not have permission.')
}

export async function saveChequeNotes(id, notes) {
  const { error } = await supabase.from(TABLE).update({ notes: notes || null }).eq('id', id)
  if (error) throw error
}

export async function markChequeTransferComplete(id, initials) {
  const { error } = await supabase.from(TABLE).update({ transfer_complete: true, transfer_initials: initials || null }).eq('id', id)
  if (error) throw error
}

export async function bulkInsertCheques(entries, uploaderEmail) {
  const rows = entries.map((e) => ({ ...toDB(e), uploaded_by: uploaderEmail || null }))
  const { data, error } = await supabase.from(TABLE).insert(rows).select()
  if (error) throw error
  return data.map(toJS)
}

// ── Duplicate check for uploads ────────────────────────────────────────────
// A cheque is "already in" when the same cheque number and amount exist.
// Number alone isn't enough (two insurers can reuse a number); amount alone
// is meaningless. Normalized so "000123" and "123" are the same cheque.
export function chequeKey(number, amount) {
  const n = String(number ?? '').replace(/\D/g, '').replace(/^0+/, '')
  const a = Number(amount)
  if (!n || Number.isNaN(a)) return null
  return `${n}|${a.toFixed(2)}`
}

// ── Bulk operations (same approach as lib/storage.js) ──────────────────────
const BULK_CHUNK = 100

const BULK_COLUMNS = {
  fromLocation:     'from_location',
  location:         'location',
  match:            'match',
  status:           'status',
  initials:         'initials',
  notes:            'notes',
  bankAccount:      'bank_account',
  insuranceName:    'insurance_name',
  transferComplete: 'transfer_complete',
  transferInitials: 'transfer_initials',
}

function chunk(arr, size) {
  const out = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

export async function bulkUpdateCheques(ids, changes) {
  const patch = {}
  for (const [k, v] of Object.entries(changes)) {
    const col = BULK_COLUMNS[k]
    if (!col) throw new Error(`Field "${k}" cannot be bulk-edited`)
    patch[col] = k === 'transferComplete' ? !!v : (v === '' ? null : v)
  }
  const saved = []
  const failedIds = []
  for (const part of chunk(ids, BULK_CHUNK)) {
    const { data, error } = await supabase.from(TABLE).update(patch).in('id', part).select()
    if (error) { failedIds.push(...part); continue }
    const got = new Set((data || []).map((r) => r.id))
    saved.push(...(data || []).map(toJS))
    failedIds.push(...part.filter((id) => !got.has(id)))
  }
  return { saved, failedIds }
}

export async function updateChequeNotesMany(pairs, concurrency = 6) {
  const saved = []
  const failedIds = []
  let next = 0
  async function worker() {
    while (next < pairs.length) {
      const { id, notes } = pairs[next++]
      const { data, error } = await supabase.from(TABLE).update({ notes: notes || null }).eq('id', id).select()
      if (error || !data?.length) failedIds.push(id)
      else saved.push(toJS(data[0]))
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, pairs.length) }, worker))
  return { saved, failedIds }
}

export async function bulkDeleteCheques(ids) {
  const deletedIds = []
  const failedIds = []
  for (const part of chunk(ids, BULK_CHUNK)) {
    const { data, error } = await supabase.from(TABLE).delete().in('id', part).select('id')
    if (error) { failedIds.push(...part); continue }
    const got = new Set((data || []).map((r) => r.id))
    deletedIds.push(...part.filter((id) => got.has(id)))
    failedIds.push(...part.filter((id) => !got.has(id)))
  }
  return { deletedIds, failedIds }
}
