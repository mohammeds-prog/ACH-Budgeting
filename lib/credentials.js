// ─────────────────────────────────────────────────────────────────────────────
// Provider credentials: what each doctor and hygienist holds (license, CDS,
// DEA, malpractice, CPR, sedation and specialty permits) and when it expires.
//
// Pure helpers shared by the Credentials page and the one-off import of the
// "Doctors Master List" workbook. Social Security numbers and dates of birth
// in that workbook are never read into a row — an expiry tracker has no use
// for them, and they must not sit in the app's database.
// ─────────────────────────────────────────────────────────────────────────────

// Each credential: its key in the table (`${key}_no`, `${key}_exp`), its label,
// and whether it has a number column (CPR has only a date; malpractice has a
// carrier instead of a number).
export const CREDENTIALS = [
  { key: 'license',     label: 'License',       short: 'License',  number: 'License #' },
  { key: 'cds',         label: 'Controlled substance (CDS)', short: 'CDS', number: 'CDS #' },
  { key: 'dea',         label: 'DEA',           short: 'DEA',      number: 'DEA #' },
  { key: 'malpractice', label: 'Malpractice',   short: 'Malpractice', number: 'Carrier' },
  { key: 'cpr',         label: 'CPR',           short: 'CPR',      number: null },
  { key: 'sedation',    label: 'Sedation permit', short: 'Sedation', number: 'Sedation #' },
  { key: 'specialty',   label: 'Specialty license', short: 'Specialty', number: 'Specialty #' },
]

// The column that holds a credential's "number" (malpractice keeps its carrier).
export const numberField = (key) => (key === 'malpractice' ? 'malpractice_carrier' : `${key}_no`)

// Office codes used in the workbook → office names.
const OFFICE_CODES = { 1: 'Romeoville', 2: 'Naperville', 3: 'Montgomery' }
export const OFFICES = ['Romeoville', 'Naperville', 'Montgomery', 'Dentique', 'Alora']

/** "VVD1&VVD3", "VVD1,2,3", "VVD3, 1", "VV1", "Dentique" → ['Romeoville', 'Montgomery'] … */
export function officesFrom(code) {
  const s = String(code || '').trim()
  if (!s) return []
  const out = new Set()
  if (/dentique/i.test(s)) out.add('Dentique')
  if (/alora/i.test(s)) out.add('Alora')
  if (/^vv/i.test(s)) {
    const digits = s.match(/\d/g) || []
    for (const d of digits) if (OFFICE_CODES[d]) out.add(OFFICE_CODES[d])
  }
  return OFFICES.filter((o) => out.has(o))
}

// ── Dates ────────────────────────────────────────────────────────────────────
// The workbook mixes 9/30/27, 09/30/2027, Excel serial numbers (46660) and
// month/year (10/2025). Returns ISO yyyy-mm-dd, or null when the cell isn't a
// date ("NA", "requested", "Got online/Req from Dr").
export function toISODate(v) {
  if (v == null) return null
  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10)
  const s = String(v).trim()
  if (!s) return null
  if (/^\d{5}$/.test(s)) {                                   // Excel serial
    const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000)
    return d.toISOString().slice(0, 10)
  }
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s)
  if (m) {
    // Two-digit years: up to 10 years ahead is this century ("9/30/27"),
    // anything later is last century (a start date of "10/1/99").
    const yy = Number(m[3]), pivot = (new Date().getFullYear() % 100) + 10
    const y = m[3].length === 2 ? (yy <= pivot ? 2000 + yy : 1900 + yy) : yy
    return iso(y, Number(m[1]), Number(m[2]))
  }
  m = /^(\d{1,2})\/(\d{4})$/.exec(s)                         // month/year → end of month
  if (m) {
    const y = Number(m[2]), mo = Number(m[1])
    return iso(y, mo, new Date(Date.UTC(y, mo, 0)).getUTCDate())
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]))
  return null
}

function iso(y, m, d) {
  if (!(m >= 1 && m <= 12 && y > 1900 && y < 2200)) return null
  if (!(d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate())) return null   // e.g. 2/29/2027
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

const NOT_APPLICABLE = /^(n\/?a|none|-)$/i

// ── Expiry status ────────────────────────────────────────────────────────────
export const SOON_DAYS = 90       // "due soon"
export const URGENT_DAYS = 30     // "due within a month"

export function daysUntil(isoDate, today = new Date()) {
  if (!isoDate) return null
  const [y, m, d] = isoDate.split('-').map(Number)
  const t = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.round((Date.UTC(y, m - 1, d) - t) / 86400000)
}

/** 'expired' | 'urgent' | 'soon' | 'ok' | null (no date) */
export function expiryStatus(isoDate, today) {
  const n = daysUntil(isoDate, today)
  if (n == null) return null
  if (n < 0) return 'expired'
  if (n <= URGENT_DAYS) return 'urgent'
  if (n <= SOON_DAYS) return 'soon'
  return 'ok'
}

/** Every dated credential a provider holds, soonest first. */
export function expiries(row, today) {
  return CREDENTIALS
    .map((c) => ({ ...c, date: row[`${c.key}_exp`], status: expiryStatus(row[`${c.key}_exp`], today), days: daysUntil(row[`${c.key}_exp`], today) }))
    .filter((c) => c.date)
    .sort((a, b) => a.days - b.days)
}

// ── Names ────────────────────────────────────────────────────────────────────
// "Meehan Philip (OS)" → { name: 'Meehan, Philip', specialty: 'OS' }
// "Carmen V Graves"    → { name: 'Graves, Carmen V' }
// "Shuaipaj , Xhelo"   → { name: 'Shuaipaj, Xhelo' }
const KNOWN_LAST_FIRST = /^(meehan)\s+(\w+)$/i
export function cleanName(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim()
  let specialty = null
  const p = /\(([^)]+)\)\s*$/.exec(s)
  if (p) { specialty = p[1].trim(); s = s.slice(0, p.index).trim() }
  s = s.replace(/\s+,/g, ',').replace(/,(\S)/g, ', $1')
  if (!s.includes(',')) {
    const k = KNOWN_LAST_FIRST.exec(s)
    if (k) s = `${k[1]}, ${k[2]}`
    else if (!/^dr\.?\s/i.test(s)) {
      const parts = s.split(' ')
      if (parts.length >= 2) s = `${parts.at(-1)}, ${parts.slice(0, -1).join(' ')}`
    }
  }
  return { name: s, specialty }
}

// ── Workbook → rows ──────────────────────────────────────────────────────────
// Column order on both sheets (A…T): office or provider ID, name, start date,
// inactive date, DOB*, SS#*, NPI, license # / expires, substance # / expires,
// DEA # / expires, malpractice carrier / expires, CPR expires, sedation # /
// expires, specialty # / expires.   * never read.
// The Doctors sheet has a "Hygienists" block lower down with its own layout:
// office, name, DOB*, SS#*, license #, license expires — no start date there.
const DOCTOR_COLS = { npi: 6, license: [7, 8], cds: [9, 10], dea: [11, 12], malpractice: [13, 14], cpr: [null, 15], sedation: [16, 17], specialty: [18, 19] }

function cell(r, i) { return i == null ? '' : String(r[i] ?? '').trim() }

function credentialCells(r, out, notes) {
  for (const c of CREDENTIALS) {
    const [ni, ei] = DOCTOR_COLS[c.key]
    const num = cell(r, ni), exp = cell(r, ei)
    const nf = numberField(c.key)
    if (num && !NOT_APPLICABLE.test(num)) {
      if (ni != null) out[nf] = num
    }
    if (exp) {
      const d = toISODate(exp)
      if (d) out[`${c.key}_exp`] = d
      else if (!NOT_APPLICABLE.test(exp)) notes.push(`${c.short} expiry: ${exp}`)
    }
  }
}

/**
 * sheets: [{ name, grid }] (grid = array of rows of cell strings).
 * Returns provider rows ready for the provider_credentials table.
 */
export function parseCredentialsWorkbook(sheets) {
  const rows = []
  for (const { name: sheet, grid } of sheets) {
    const inactiveSheet = /inactive/i.test(sheet)
    let mode = 'doctor'
    for (const r of grid.slice(1)) {
      const a = cell(r, 0), b = cell(r, 1)
      if (/^hygienists?$/i.test(b) || /^hygienists?$/i.test(a)) { mode = 'hygienist'; continue }
      if (!b) continue
      const { name, specialty } = cleanName(b)
      const notes = []
      const officeList = officesFrom(a)
      const row = {
        name,
        specialty,
        role: mode === 'hygienist' ? 'Hygienist' : 'Doctor',
        offices: officeList.length ? officeList.join(', ') : null,
        dentrix_id: inactiveSheet && a && !officeList.length ? a : null,
        // Column C is the start date for doctors but the DOB for hygienists.
        start_date: mode === 'hygienist' ? null : toISODate(cell(r, 2)),
        status: inactiveSheet ? 'inactive' : 'active',
        inactive_date: null,
      }
      if (mode === 'hygienist') {
        const lic = cell(r, 4), exp = cell(r, 5)
        if (lic && !NOT_APPLICABLE.test(lic)) row.license_no = lic
        const d = toISODate(exp)
        if (d) row.license_exp = d
        else if (exp && !NOT_APPLICABLE.test(exp)) notes.push(`License expiry: ${exp}`)
      } else {
        row.inactive_date = toISODate(cell(r, 3))
        if (row.inactive_date) row.status = 'inactive'
        const npi = cell(r, DOCTOR_COLS.npi)
        if (/^\d{10}$/.test(npi)) row.npi = npi
        credentialCells(r, row, notes)
      }
      const startRaw = mode === 'hygienist' ? '' : cell(r, 2)
      if (startRaw && !row.start_date) notes.push(`Start date: ${startRaw}`)
      row.notes = notes.length ? notes.join(' · ') : null
      rows.push(row)
    }
  }
  return rows
}
