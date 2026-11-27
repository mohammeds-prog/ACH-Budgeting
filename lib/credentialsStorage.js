import { supabase } from './supabase'
import { fetchAllRows } from './fetchAll'
import { CREDENTIALS, numberField } from './credentials'

// Columns the page may write. Anything else on the form is ignored.
const FIELDS = [
  'name', 'role', 'specialty', 'offices', 'dentrix_id', 'status', 'start_date', 'inactive_date', 'npi', 'email', 'notes',
  ...CREDENTIALS.flatMap((c) => [c.number ? numberField(c.key) : null, `${c.key}_exp`].filter(Boolean)),
]

function toDB(row) {
  const out = {}
  for (const f of FIELDS) {
    const v = row[f]
    out[f] = typeof v === 'string' ? (v.trim() || null) : (v ?? null)
  }
  out.role ||= 'Doctor'
  out.status ||= 'active'
  return out
}

export async function getCredentials() {
  return fetchAllRows(() =>
    supabase.from('provider_credentials').select('*').order('name', { ascending: true }).order('id', { ascending: true }))
}

export async function saveCredential(row, who) {
  const data = { ...toDB(row), updated_by: who || null }
  const q = row.id
    ? supabase.from('provider_credentials').update(data).eq('id', row.id)
    : supabase.from('provider_credentials').insert(data)
  const { data: saved, error } = await q.select().single()
  if (error) throw error
  return saved
}

export async function deleteCredential(id) {
  const { error } = await supabase.from('provider_credentials').delete().eq('id', id)
  if (error) throw error
}
