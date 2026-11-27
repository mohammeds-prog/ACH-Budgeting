import { createClient } from '@supabase/supabase-js'
import { CREDENTIALS, numberField, daysUntil } from './credentials'

// ─────────────────────────────────────────────────────────────────────────────
// Server only. The daily credential reminder: every active provider's
// credential that expires within REMIND_DAYS and hasn't been reminded for that
// expiry date yet is sent to Make.com in one request. Only after Make accepts
// it are those credentials recorded in credential_reminders, so a failed or
// missed day simply goes out the next day, and nothing is sent twice.
//
// Already-expired credentials are not sent: they're on the Credentials page,
// and the first run would otherwise mail out every lapsed CPR card at once.
// ─────────────────────────────────────────────────────────────────────────────

export const REMIND_DAYS = 30

function db() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Supabase service key is not set.')
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: (u, init) => fetch(u, { ...init, cache: 'no-store' }) },
  })
}

// Today in Chicago, where the offices are, so "30 days" means their calendar.
function todayChicago() {
  const [m, d, y] = new Date().toLocaleDateString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).split('/')
  return { iso: `${y}-${m}-${d}`, date: new Date(Number(y), Number(m) - 1, Number(d)) }
}

/** Credentials due within REMIND_DAYS; with `unsentOnly`, skip ones already reminded. */
export async function dueCredentials({ unsentOnly = true } = {}) {
  const sb = db()
  const { data: rows, error } = await sb.from('provider_credentials').select('*').eq('status', 'active')
  if (error) throw error
  let sent = new Set()
  if (unsentOnly) {
    const { data: rem, error: e2 } = await sb.from('credential_reminders').select('credential_id, credential, expires')
    if (e2) throw e2
    sent = new Set(rem.map((r) => `${r.credential_id}|${r.credential}|${r.expires}`))
  }
  const today = todayChicago()
  const items = []
  for (const r of rows) {
    for (const c of CREDENTIALS) {
      const expires = r[`${c.key}_exp`]
      const days = daysUntil(expires, today.date)
      if (days == null || days < 0 || days > REMIND_DAYS) continue
      if (sent.has(`${r.id}|${c.key}|${expires}`)) continue
      items.push({
        credential_id: r.id, credential_key: c.key,
        provider: r.name, email: r.email || null, role: r.role, specialty: r.specialty || null, offices: r.offices || null,
        credential: c.label, number: c.number ? (r[numberField(c.key)] || null) : null,
        expires, days_left: days,
      })
    }
  }
  items.sort((a, b) => a.days_left - b.days_left || a.provider.localeCompare(b.provider))
  return { today: today.iso, items }
}

async function postToMake(body) {
  const url = process.env.MAKE_CREDENTIALS_WEBHOOK_URL
  if (!url) throw new Error('MAKE_CREDENTIALS_WEBHOOK_URL is not set.')
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' })
  if (!res.ok) throw new Error(`Make.com answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
}

const publicItem = ({ credential_id, credential_key, ...rest }) => rest

/** The daily run. Sends nothing (and records nothing) when nothing is due. */
export async function sendDueReminders() {
  const { today, items } = await dueCredentials({ unsentOnly: true })
  if (!items.length) return { sent: 0, today }
  await postToMake({ test: false, date: today, days_before: REMIND_DAYS, count: items.length, items: items.map(publicItem) })
  const { error } = await db().from('credential_reminders').upsert(
    items.map((i) => ({ credential_id: i.credential_id, credential: i.credential_key, expires: i.expires })),
    { onConflict: 'credential_id,credential,expires', ignoreDuplicates: true })
  if (error) throw new Error(`Sent to Make, but recording it failed: ${error.message}`)
  return { sent: items.length, today }
}
