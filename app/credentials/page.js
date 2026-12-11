'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import AppHeader from '@/components/AppHeader'
import Select from '@/components/Select'
import CredentialModal from '@/components/CredentialModal'
import DateInput from '@/components/DateInput'
import { ExpiryPill, fmtDate, TONE, inWords } from '@/components/CredentialBits'
import { CREDENTIALS, OFFICES, expiries, expiryStatus, daysUntil, numberField } from '@/lib/credentials'
import { getCredentials, saveCredential, deleteCredential } from '@/lib/credentialsStorage'
import { useProfile } from '@/lib/profileContext'
import { canSeeCredentials, canEditCredentials } from '@/lib/permissions'
import { logActivity } from '@/lib/activityLog'

// ─────────────────────────────────────────────────────────────────────────────
// Credentials — every provider's license, CDS, DEA, malpractice, CPR, sedation
// and specialty permit, and when each one expires. The page leads with what
// needs action (expired, due within 30 / 90 days) for active providers.
// Admin/Owner and Management only.
// ─────────────────────────────────────────────────────────────────────────────

const TABS = [['Doctor', 'Doctors'], ['Hygienist', 'Hygienists'], ['inactive', 'Inactive']]

// What needs action, worst first. Inactive providers never count.
const BUCKETS = [
  { key: 'expired', label: 'Expired',            hint: 'Past the expiry date', empty: 'Nothing expired',
    tint: 'text-red-600', chip: 'bg-red-50 text-red-600 ring-red-100', ring: 'ring-red-300', bar: 'bg-red-500',
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m0 3.75h.008M10.3 3.86 2.82 17a1.95 1.95 0 0 0 1.7 2.93h14.96a1.95 1.95 0 0 0 1.7-2.93L13.7 3.86a1.95 1.95 0 0 0-3.4 0Z" /> },
  { key: 'urgent',  label: 'Due within 30 days', hint: 'Renew now', empty: 'Nothing due this month',
    tint: 'text-orange-600', chip: 'bg-orange-50 text-orange-600 ring-orange-100', ring: 'ring-orange-300', bar: 'bg-orange-500',
    icon: <><circle cx="12" cy="12" r="8.25" /><path strokeLinecap="round" strokeLinejoin="round" d="M12 7.5V12l3 2" /></> },
  { key: 'soon',    label: 'Due within 90 days', hint: 'Start the renewal', empty: 'Nothing due in 90 days',
    tint: 'text-amber-600', chip: 'bg-amber-50 text-amber-600 ring-amber-100', ring: 'ring-amber-300', bar: 'bg-amber-400',
    icon: <><rect x="3.75" y="5.25" width="16.5" height="15" rx="2.25" /><path strokeLinecap="round" d="M3.75 9.75h16.5M8.25 3v3.75M15.75 3v3.75" /></> },
]

// Every status in the compliance bar, healthiest first, and the avatar tint per worst status.
const STATUS_BAR = [
  { key: 'ok', label: 'Current', bar: 'bg-emerald-500' },
  { key: 'soon', label: '≤ 90 days', bar: 'bg-amber-400' },
  { key: 'urgent', label: '≤ 30 days', bar: 'bg-orange-500' },
  { key: 'expired', label: 'Expired', bar: 'bg-red-500' },
]
const AVATAR = {
  expired: 'bg-red-50 text-red-700 ring-red-200',
  urgent: 'bg-orange-50 text-orange-700 ring-orange-200',
  soon: 'bg-amber-50 text-amber-700 ring-amber-200',
  ok: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  none: 'bg-slate-100 text-slate-500 ring-slate-200',
}
const RANK = { expired: 0, urgent: 1, soon: 2, ok: 3 }
const worstOf = (r) => expiries(r).reduce((w, e) => (w == null || RANK[e.status] < RANK[w] ? e.status : w), null) || 'none'
const initials = (name) => name.split(/,\s*|\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase()

// Status filter: [key, label, dot colour].
const STATUSES = [
  ['', 'All', null],
  ['expired', 'Expired', 'bg-red-500'],
  ['urgent', '≤ 30 days', 'bg-orange-500'],
  ['soon', '≤ 90 days', 'bg-amber-400'],
  ['ok', 'Current', 'bg-emerald-500'],
  ['none', 'No date', 'bg-slate-300'],
]

export default function CredentialsPage() {
  const profile = useProfile()
  const allowed = canSeeCredentials(profile)
  const canEdit = canEditCredentials(profile)
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [tab, setTab] = useState('Doctor')
  const [office, setOffice] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')      // '', expired | urgent | soon | ok | none
  const [cred, setCred] = useState('')          // '', or a CREDENTIALS key
  const [specialty, setSpecialty] = useState('') // '', a specialty, or '-' for general
  const [sortBy, setSortBy] = useState({ key: 'next', dir: 1 })  // key: name | next | a CREDENTIALS key
  const [editing, setEditing] = useState(null)  // row, {} for new, or null
  const [cellEdit, setCellEdit] = useState(null) // 'rowId|credKey' being edited in place

  async function load() {
    try { setRows(await getCredentials()); setError(null) }
    catch (e) { setError(e) }
  }
  useEffect(() => { if (allowed) load() }, [allowed])

  const active = useMemo(() => (rows || []).filter((r) => r.status !== 'inactive'), [rows])

  // Counts across active providers: how many credentials sit in each bucket.
  // Every active credential, grouped by status (soonest first), with a by-type breakdown.
  const summary = useMemo(() => {
    const by = { ok: [], soon: [], urgent: [], expired: [] }
    for (const r of active) for (const e of expiries(r)) by[e.status]?.push({ ...e, who: r.name })
    for (const k in by) by[k].sort((a, b) => a.days - b.days)
    const types = (k) => Object.entries(by[k].reduce((m, i) => ((m[i.short] = (m[i.short] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1])
    const total = Object.values(by).reduce((n, l) => n + l.length, 0)
    return { by, types, total, providers: active.length }
  }, [active])
  const counts = { expired: summary.by.expired.length, urgent: summary.by.urgent.length, soon: summary.by.soon.length }

  const tabRows = useMemo(() => (rows || []).filter((r) => tab === 'inactive' ? r.status === 'inactive' : r.status !== 'inactive' && r.role === tab), [rows, tab])

  // Only the credential columns this tab actually uses (steady while filtering).
  const cols = useMemo(() => CREDENTIALS.filter((c) => tabRows.some((r) => r[`${c.key}_exp`] || r[c.key === 'malpractice' ? 'malpractice_carrier' : `${c.key}_no`])), [tabRows])
  const specialties = useMemo(() => [...new Set(tabRows.map((r) => r.specialty).filter(Boolean))].sort(), [tabRows])

  // Next due: the next credential still to expire (expired ones already show red
  // in their own columns). A status filter shows the match for that status
  // instead; a credential filter alone shows that credential's date as it is.
  const focus = (r) => expiries(r).filter((e) => (!cred || e.key === cred) &&
    (status && status !== 'none' ? e.status === status : cred ? true : e.days >= 0))

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    let list = tabRows
    if (office) list = list.filter((r) => (r.offices || '').split(', ').includes(office))
    if (specialty) list = list.filter((r) => specialty === '-' ? !r.specialty : r.specialty === specialty)
    if (q.length) list = list.filter((r) => q.every((w) => `${r.name} ${r.specialty || ''} ${r.offices || ''} ${r.npi || ''} ${r.email || ''} ${r.license_no || ''} ${r.dea_no || ''}`.toLowerCase().includes(w)))
    // Status applies to the chosen credential, or to any credential when none is chosen.
    const pick = (r) => expiries(r).filter((e) => !cred || e.key === cred)
    if (status === 'none') list = list.filter((r) => cred ? !r[`${cred}_exp`] : !expiries(r).length)
    else if (status) list = list.filter((r) => pick(r).some((e) => e.status === status))
    else if (cred) list = list.filter((r) => r[`${cred}_exp`])

    // Sort; rows with no value always go last, whichever direction.
    const value = (r) => sortBy.key === 'name' ? r.name
      : sortBy.key === 'next' ? (focus(r)[0]?.days ?? null)
      : daysUntil(r[`${sortBy.key}_exp`])
    return [...list].sort((a, b) => {
      const va = value(a), vb = value(b)
      if (va == null || vb == null) return (va == null) - (vb == null) || a.name.localeCompare(b.name)
      const d = typeof va === 'string' ? va.localeCompare(vb) : va - vb
      return d * sortBy.dir || a.name.localeCompare(b.name)
    })
  }, [tabRows, office, specialty, query, status, cred, sortBy])

  // Columns on screen: with a status filter, only credentials that have something in
  // that state; with a credential filter, just that one.
  const byStatus = status && status !== 'none'
  const shownCols = useMemo(() => cols.filter((c) => cred ? c.key === cred
    : !byStatus || shown.some((r) => expiryStatus(r[`${c.key}_exp`]) === status)), [cols, cred, byStatus, status, shown])

  const filtered = office || specialty || query || status || cred
  function clearFilters() { setOffice(''); setSpecialty(''); setQuery(''); setStatus(''); setCred('') }
  function sortOn(key) { setSortBy((s) => s.key === key ? { key, dir: -s.dir } : { key, dir: 1 }) }
  // Switching tabs keeps filters but drops a specialty the new tab doesn't have.
  useEffect(() => { if (specialty && specialty !== '-' && !specialties.includes(specialty)) setSpecialty('') }, [specialties, specialty])

  async function save(form) {
    const saved = await saveCredential(form, profile?.full_name || profile?.email)
    await logActivity({ action: form.id ? 'update' : 'create', module: 'Credentials', description: `${form.id ? 'Updated' : 'Added'} credentials for ${saved.name}` })
    setEditing(null)
    await load()
  }
  // One cell edited in place: only that credential's number and expiry change.
  async function saveInline(r, c, patch) {
    const saved = await saveCredential({ ...r, ...patch }, profile?.full_name || profile?.email)
    const was = r[`${c.key}_exp`], now = saved[`${c.key}_exp`]
    await logActivity({ action: 'update', module: 'Credentials',
      description: `${saved.name}: ${c.label}${was !== now ? ` expiry ${was ? fmtDate(was) : 'blank'} → ${now ? fmtDate(now) : 'blank'}` : ' number updated'}` })
    setRows((list) => list.map((x) => (x.id === saved.id ? saved : x)))
    setCellEdit(null)
  }
  async function remove(row) {
    await deleteCredential(row.id)
    await logActivity({ action: 'delete', module: 'Credentials', description: `Deleted credentials for ${row.name}` })
    setEditing(null)
    await load()
  }

  if (profile && !allowed) {
    return <Shell><p className="text-sm text-slate-500">You don{'’'}t have access to Credentials. Ask an admin to turn it on for you.</p></Shell>
  }

  const missingTable = error && (error.code === '42P01' || error.code === 'PGRST205' || /provider_credentials/.test(error.message || ''))

  return (
    <Shell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-indigo-500">Provider compliance</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">Credentials</h1>
          <p className="text-sm text-slate-500 mt-1">
            Every provider{'’'}s licenses and permits, and when each one expires.
            {rows && <span className="text-slate-400"> {'·'} Reminders go out 30 days ahead.</span>}
          </p>
        </div>
        <div className="flex items-center gap-2">
        {canEdit && <button onClick={() => setEditing({})} disabled={!rows}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-sm disabled:opacity-40">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M12 5v14M5 12h14" /></svg>
          Add provider
        </button>}
        </div>
      </div>

      {missingTable && (
        <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800">
          The credentials table isn{'’'}t set up yet. Run <code className="font-mono text-[13px]">supabase/provider_credentials.sql</code> in the Supabase SQL editor, then reload.
        </div>
      )}
      {error && !missingTable && (
        <div className="mt-6 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700">Couldn{'’'}t load credentials: {error.message}</div>
      )}

      {rows && (
        <>
          {/* What needs action — the reason this page exists. */}
          <section className="mt-5 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3">
            {/* Overall health of active providers' credentials. */}
            <div className="glass-card rounded-2xl px-5 py-4 flex flex-col">
              <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500">Compliance {'·'} active providers</p>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-3xl font-bold tracking-tight tabular-nums text-slate-900">
                  {summary.total ? Math.round((summary.by.ok.length / summary.total) * 100) : 0}<span className="text-xl text-slate-400">%</span>
                </span>
                <span className="text-sm font-medium text-slate-500">current</span>
              </div>
              <p className="text-xs text-slate-500">
                {summary.by.ok.length} of {summary.total} credentials across {summary.providers} providers
              </p>
              <div className="mt-auto pt-3">
                <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-slate-100" role="img"
                  aria-label={STATUS_BAR.map((s) => `${s.label} ${summary.by[s.key].length}`).join(', ')}>
                  {STATUS_BAR.map((s) => {
                    const n = summary.by[s.key].length
                    return n ? <span key={s.key} title={`${s.label}: ${n}`} className={`${s.bar} h-full first:rounded-l-full last:rounded-r-full`} style={{ width: `${(n / summary.total) * 100}%`, minWidth: 4 }} /> : null
                  })}
                </div>
                <ul className="mt-2.5 grid grid-cols-4 gap-x-3 text-[11px]">
                  {STATUS_BAR.map((s) => (
                    <li key={s.key} className="flex items-center gap-1.5 text-slate-500">
                      <span className={`h-2 w-2 rounded-full ${s.bar}`} aria-hidden="true" />
                      {s.label}
                      <span className="ml-1 font-semibold tabular-nums text-slate-700">{summary.by[s.key].length}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* What needs action — each card filters the table. */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {BUCKETS.map((b) => {
                const on = status === b.key && !cred, n = counts[b.key]
                const list = summary.by[b.key], first = list[0]
                return (
                  <button key={b.key} onClick={() => { setCred(''); setStatus(on ? '' : b.key); if (tab === 'inactive') setTab('Doctor') }} aria-pressed={on}
                    className={`group glass-card text-left rounded-2xl px-4 py-3.5 flex flex-col transition-all hover:-translate-y-0.5 hover:shadow-lg hover:shadow-indigo-100/60 ${on ? `ring-2 ${b.ring}` : ''}`}>
                    <span className="flex items-center gap-2.5">
                      <span className={`flex h-6 w-6 items-center justify-center rounded-md ring-1 ${n ? b.chip : 'bg-slate-50 text-slate-400 ring-slate-100'}`}>
                        <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24" aria-hidden="true">{b.icon}</svg>
                      </span>
                      <span className="text-[11px] font-bold uppercase tracking-widest text-slate-500 leading-tight">{b.label}</span>
                    </span>
                    <span className={`mt-2 text-3xl font-bold tabular-nums tracking-tight leading-none ${n ? b.tint : 'text-slate-300'}`}>{n}</span>
                    <span className="mt-1.5 text-xs text-slate-500 line-clamp-2">
                      {!n ? b.empty
                        : b.key === 'expired'
                          ? summary.types(b.key).map(([t, k]) => `${t} ${k}`).join(' · ')
                          : <>Next: <span className="font-medium text-slate-700">{first.who}</span> {'·'} {first.short} {inWords(first.days)}</>}
                    </span>
                  </button>
                )
              })}
            </div>
          </section>

          {/* Tabs, search and filters in one panel. */}
          <div className="mt-6 glass-card rounded-2xl p-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5">
              {TABS.map(([k, label]) => (
                <button key={k} onClick={() => setTab(k)}
                  className={`px-3 py-1.5 text-sm font-medium rounded-lg transition-colors ${tab === k ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'}`}>
                  {label}
                  <span className={`ml-1.5 text-xs tabular-nums ${tab === k ? 'text-slate-300' : 'text-slate-400'}`}>
                    {(rows || []).filter((r) => k === 'inactive' ? r.status === 'inactive' : r.status !== 'inactive' && r.role === k).length}
                  </span>
                </button>
              ))}
            </div>
            <div className="relative">
              <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path strokeLinecap="round" d="m20 20-3.5-3.5" /></svg>
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, email, NPI, license or DEA" aria-label="Search providers"
                className="pl-8 pr-3 py-1.5 text-sm rounded-xl border border-slate-200 bg-white outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100/50 w-64" />
            </div>
          </div>

          {/* Filters: each narrows the list; the status applies to the chosen credential. */}
          <div className="flex flex-wrap items-center gap-2">
            <Select value={office} onChange={setOffice} placeholder="All offices" options={[...OFFICES.map((o) => ({ value: o, label: o }))]} />
            {specialties.length > 0 && (
              <Select value={specialty} onChange={setSpecialty} placeholder="All specialties"
                options={[{ value: '-', label: 'General (no specialty)' }, ...specialties.map((s) => ({ value: s, label: s }))]} />
            )}
            <Select value={cred} onChange={setCred} placeholder="Any credential"
              options={[...cols.map((c) => ({ value: c.key, label: c.label }))]} />
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-xs">
              {STATUSES.map(([k, l, dot]) => (
                <button key={k} onClick={() => setStatus(k)} aria-pressed={status === k}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium transition-colors ${status === k ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500 hover:text-slate-800'}`}>
                  {dot && <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden="true" />}{l}
                </button>
              ))}
            </div>
            <span className="flex-1" />
            <span className="text-xs text-slate-400 tabular-nums">
              {shown.length === tabRows.length ? `${shown.length} providers` : `${shown.length} of ${tabRows.length} providers`}
            </span>
            {filtered && (
              <button onClick={clearFilters} className="text-xs font-medium text-indigo-600 hover:text-indigo-800 px-2 py-1 rounded-lg hover:bg-indigo-50">Clear filters</button>
            )}
          </div>
          </div>

          <div className="mt-4 rounded-2xl border border-white/80 bg-white shadow-sm shadow-indigo-100/60 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[10px] uppercase tracking-wider text-slate-400">
                  <SortTh k="name" sortBy={sortBy} onSort={sortOn} className="px-4">Provider</SortTh>
                  {shownCols.map((c) => <SortTh key={c.key} k={c.key} sortBy={sortBy} onSort={sortOn} className="px-3" active={cred === c.key}>{c.short}</SortTh>)}
                  <SortTh k="next" sortBy={sortBy} onSort={sortOn} className="px-4">Next due</SortTh>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const next = focus(r)[0]
                  return (
                    <tr key={r.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                      <td className="px-4 py-3 align-top">
                        <button onClick={() => canEdit && setEditing(r)} title={canEdit ? 'Edit provider details' : undefined} className={`group/name text-left flex items-start gap-3 ${canEdit ? '' : 'cursor-default'}`}>
                          <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ring-1 ${AVATAR[r.status === 'inactive' ? 'none' : worstOf(r)]}`} aria-hidden="true">
                            {initials(r.name)}
                          </span>
                          <span className="min-w-0">
                          <span className={`block font-semibold text-slate-800 whitespace-nowrap ${canEdit ? 'group-hover/name:text-indigo-700' : ''}`}>
                            {r.name}{r.specialty && <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">{r.specialty}</span>}
                            {canEdit && <svg className="inline w-3 h-3 ml-1.5 text-indigo-500 opacity-0 group-hover/name:opacity-100 transition-opacity" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m16.86 4.49 2.65 2.65M4 20l4.2-.9L19.5 7.8a1.9 1.9 0 0 0 0-2.65l-.65-.65a1.9 1.9 0 0 0-2.65 0L4.9 15.8 4 20Z" /></svg>}
                          </span>
                          <span className="block text-xs text-slate-400 mt-0.5">{r.offices || 'Office not set'}{r.notes && <span className="ml-1.5 text-amber-600" title={r.notes}>{'·'} note</span>}</span>
                          {r.email ? <span className="block text-[11px] text-slate-400">{r.email}</span> : <span className="block text-[11px] text-amber-600">No email</span>}
                          </span>
                        </button>
                      </td>
                      {shownCols.map((c) => {
                        const st = expiryStatus(r[`${c.key}_exp`])
                        const hide = byStatus && st !== status   // under a status filter, show only what it's about
                        const id = `${r.id}|${c.key}`
                        return (
                          <td key={c.key} className="px-1.5 py-1.5 align-top whitespace-nowrap">
                            {hide ? null : (
                              <CredCell r={r} c={c} editing={cellEdit === id} readOnly={!canEdit}
                                onEdit={() => setCellEdit(id)} onCancel={() => setCellEdit(null)}
                                onSave={(patch) => saveInline(r, c, patch)} />
                            )}
                          </td>
                        )
                      })}
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        {r.status === 'inactive' ? <span className="text-xs text-slate-400">Inactive{r.inactive_date ? ` since ${fmtDate(r.inactive_date)}` : ''}</span>
                          : next ? <span className="flex flex-col items-start gap-1"><span className="text-xs text-slate-500">{next.short}</span><ExpiryPill date={next.date} /></span>
                          : <span className="text-xs text-slate-400">{expiries(r).length ? 'Nothing upcoming' : 'No dates'}</span>}
                      </td>
                    </tr>
                  )
                })}
                {!shown.length && (
                  <tr><td colSpan={shownCols.length + 2} className="px-4 py-10 text-center text-sm text-slate-400">
                    {filtered ? 'No providers match these filters.' : 'No providers here yet.'}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-slate-400">Click any date or number to change it. Click a name for the provider’s other details. Social Security numbers and dates of birth are not kept here.</p>
        </>
      )}

      {!rows && !error && <p className="mt-10 text-sm text-slate-400">Loading credentials{'…'}</p>}

      {editing && (
        <CredentialModal row={editing.id ? editing : null} canDelete={profile?.role === 'admin'}
          onSave={save} onDelete={remove} onClose={() => setEditing(null)} />
      )}
    </Shell>
  )
}

// One credential in the table: date (and how soon), with its number underneath.
// Clicking opens a small editor that floats over the cell, so the table keeps
// its shape while you edit.
function CredCell({ r, c, editing, onEdit, onCancel, onSave, readOnly = false }) {
  const nf = c.number ? numberField(c.key) : null
  const d = r[`${c.key}_exp`]
  const num = nf ? r[nf] : null
  const [date, setDate] = useState(d || '')
  const [no, setNo] = useState(num || '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [pos, setPos] = useState(null)
  const anchor = useRef(null)
  useEffect(() => { if (editing) { setDate(d || ''); setNo(num || ''); setErr(null) } }, [editing, d, num])

  // Keep the editor pinned over its cell, also while the page or table scrolls.
  useEffect(() => {
    if (!editing) { setPos(null); return }
    const place = () => {
      const b = anchor.current?.getBoundingClientRect()
      if (b) setPos({ top: b.top - 4, left: Math.min(b.left - 4, window.innerWidth - 200) })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [editing])

  async function save() {
    setBusy(true); setErr(null)
    try { await onSave({ [`${c.key}_exp`]: date || null, ...(nf ? { [nf]: no } : {}) }) }
    catch (e) { setErr(e.message || 'Could not save') }
    finally { setBusy(false) }
  }

  const st = expiryStatus(d)
  const dim = r.status === 'inactive'
  return (
    <>
      <button ref={anchor} onClick={readOnly ? undefined : onEdit} title={readOnly ? undefined : `Edit ${c.label}`} disabled={readOnly}
        className={`group/cell relative w-full text-left rounded-lg px-1.5 py-1.5 transition-colors ${readOnly ? 'cursor-default' : editing ? 'bg-indigo-50' : 'hover:bg-indigo-50/70'}`}>
        {d ? (
          <span className="block whitespace-nowrap">
            <span className={`tabular-nums text-[13px] ${dim ? 'text-slate-400' : st === 'expired' ? 'text-red-700 font-semibold' : st === 'urgent' ? 'text-orange-700 font-semibold' : st === 'soon' ? 'text-amber-700' : 'text-slate-700'}`}>{fmtDate(d)}</span>
            {!dim && st !== 'ok' && <span className="ml-1.5 text-[11px] text-slate-400">{inWords(daysUntil(d))}</span>}
          </span>
        ) : <span className="block text-slate-300">{'—'}</span>}
        {nf && num && (
          <span className="block mt-0.5 text-[11px] text-slate-400 truncate max-w-[9rem]" title={num}>{c.number !== 'Carrier' && /^[A-Z0-9][A-Z0-9.-]*$/i.test(num) && /\d/.test(num) ? '#' : ''}{num}</span>
        )}
        {!readOnly && <svg className="absolute right-1 top-2 w-3 h-3 text-indigo-500 opacity-0 group-hover/cell:opacity-100 transition-opacity" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m16.86 4.49 2.65 2.65M4 20l4.2-.9L19.5 7.8a1.9 1.9 0 0 0 0-2.65l-.65-.65a1.9 1.9 0 0 0-2.65 0L4.9 15.8 4 20Z" /></svg>}
      </button>

      {editing && !readOnly && pos && createPortal(
        <div role="dialog" aria-label={`Edit ${c.label} for ${r.name}`}
          style={{ position: 'fixed', top: pos.top, left: pos.left, zIndex: 60 }}
          className="w-48 rounded-xl border border-indigo-200 bg-white p-2 shadow-xl shadow-indigo-200/50 space-y-1.5"
          onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }}>
          <p className="px-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{c.label}</p>
          {nf && (
            <input value={no} onChange={(e) => setNo(e.target.value)} placeholder={c.number} aria-label={c.number} autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') save() }}
              className="w-full rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-700 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
          )}
          <DateInput value={date} onChange={setDate} title={`${c.label} expiry`} />
          {err && <p className="text-[11px] text-red-600">{err}</p>}
          <div className="flex justify-end gap-1">
            <button onClick={onCancel} className="px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 rounded-md">Cancel</button>
            <button onClick={save} disabled={busy} className="px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-md disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}

// Click to sort; click again to reverse. Dates sort soonest first by default.
function SortTh({ k, sortBy, onSort, className = '', active, children }) {
  const on = sortBy.key === k
  return (
    <th className={`text-left font-semibold py-2.5 whitespace-nowrap ${className}`} aria-sort={on ? (sortBy.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button onClick={() => onSort(k)}
        className={`group inline-flex items-center gap-1 uppercase tracking-wider hover:text-slate-700 ${on ? 'text-indigo-600' : active ? 'text-slate-600' : ''}`}>
        {children}
        <svg className={`w-3 h-3 transition-transform ${on ? '' : 'opacity-0 group-hover:opacity-40'} ${on && sortBy.dir < 0 ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
        </svg>
      </button>
    </th>
  )
}

function Shell({ children }) {
  return (
    <div className="min-h-screen futuristic-bg">
      <AppHeader />
      <main className="max-w-[1720px] mx-auto px-6 py-8">{children}</main>
    </div>
  )
}
