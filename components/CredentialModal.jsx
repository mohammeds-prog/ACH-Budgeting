'use client'

import { useState } from 'react'
import Select from './Select'
import DateInput from './DateInput'
import { CREDENTIALS, numberField, OFFICES } from '@/lib/credentials'
import { ExpiryPill } from './CredentialBits'

const EMPTY = { name: '', role: 'Doctor', specialty: '', offices: '', status: 'active', start_date: '', inactive_date: '', npi: '', email: '', dentrix_id: '', notes: '' }

const INPUT = 'w-full px-3 py-1.5 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100/50'

export default function CredentialModal({ row, canDelete, onSave, onDelete, onClose }) {
  const [form, setForm] = useState(row ? { ...EMPTY, ...row } : EMPTY)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const officeList = (form.offices || '').split(',').map((s) => s.trim()).filter(Boolean)
  const toggleOffice = (o) => set('offices', (officeList.includes(o) ? officeList.filter((x) => x !== o) : [...officeList, o])
    .sort((a, b) => OFFICES.indexOf(a) - OFFICES.indexOf(b)).join(', '))

  const problems = []
  if (!form.name.trim()) problems.push('Name is required')
  if (form.npi && !/^\d{10}$/.test(form.npi.trim())) problems.push('NPI is 10 digits')
  if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) problems.push('Email doesn’t look right')

  async function submit() {
    if (problems.length || saving) return
    setSaving(true)
    try { await onSave(form) } finally { setSaving(false) }
  }

  // Hygienists only carry a license and CPR in practice; doctors get the full list.
  const creds = form.role === 'Hygienist' ? CREDENTIALS.filter((c) => ['license', 'cpr'].includes(c.key) || form[`${c.key}_exp`] || form[numberField(c.key)]) : CREDENTIALS

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white border border-violet-200/60 rounded-2xl shadow-2xl w-full max-w-2xl z-10 max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 pt-5 pb-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">{row?.id ? form.name || 'Edit provider' : 'Add provider'}</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">Licenses and permits, and when each one expires</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name" required>
              <input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Last, First" className={INPUT} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Role">
                <Select value={form.role} onChange={(v) => set('role', v)} full options={[{ value: 'Doctor', label: 'Doctor' }, { value: 'Hygienist', label: 'Hygienist' }]} />
              </Field>
              <Field label="Status">
                <Select value={form.status} onChange={(v) => set('status', v)} full options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
              </Field>
            </div>
          </div>

          <Field label="Email (reminders go here)">
            <input type="email" value={form.email || ''} onChange={(e) => set('email', e.target.value)} placeholder="name@example.com" className={INPUT} />
          </Field>

          <Field label="Offices">
            <div className="flex flex-wrap gap-1.5">
              {OFFICES.map((o) => {
                const on = officeList.includes(o)
                return (
                  <button key={o} type="button" onClick={() => toggleOffice(o)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${on ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'}`}>
                    {o}
                  </button>
                )
              })}
            </div>
          </Field>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Field label="Specialty">
              <input value={form.specialty || ''} onChange={(e) => set('specialty', e.target.value)} placeholder="OS, Endo…" className={INPUT} />
            </Field>
            <Field label="NPI">
              <input value={form.npi || ''} onChange={(e) => set('npi', e.target.value)} inputMode="numeric" placeholder="10 digits" className={`${INPUT} tabular-nums`} />
            </Field>
            <Field label="Start date">
              <DateInput value={form.start_date || ''} onChange={(v) => set('start_date', v || '')} title="Start date" />
            </Field>
            <Field label="Inactive date">
              <DateInput value={form.inactive_date || ''} onChange={(v) => set('inactive_date', v || '')} title="Inactive date" />
            </Field>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-2">Licenses and permits</p>
            <div className="rounded-xl border border-slate-200 divide-y divide-slate-100">
              {creds.map((c) => (
                <div key={c.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_9.5rem_7.5rem] gap-3 items-center px-3 py-2">
                  <span className="text-sm font-medium text-slate-700">{c.label}</span>
                  {c.number
                    ? <input value={form[numberField(c.key)] || ''} onChange={(e) => set(numberField(c.key), e.target.value)} placeholder={c.number} aria-label={`${c.label} ${c.number}`} className={`${INPUT} tabular-nums`} />
                    : <span className="text-xs text-slate-300">—</span>}
                  <DateInput value={form[`${c.key}_exp`] || ''} onChange={(v) => set(`${c.key}_exp`, v || '')} title={`${c.label} expires`} />
                  <ExpiryPill date={form[`${c.key}_exp`]} compact />
                </div>
              ))}
            </div>
          </div>

          <Field label="Notes">
            <textarea value={form.notes || ''} onChange={(e) => set('notes', e.target.value)} rows={2}
              placeholder="Renewal requested, waiting on certificate…"
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 outline-none resize-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100/50" />
          </Field>

          {problems.length > 0 && (
            <ul className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 space-y-0.5">
              {problems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-100 flex items-center gap-2">
          {row?.id && canDelete && (
            confirmDelete
              ? <span className="flex items-center gap-2 text-xs text-red-600">Delete this provider?
                  <button onClick={() => onDelete(row)} className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-medium">Delete</button>
                  <button onClick={() => setConfirmDelete(false)} className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-600">Keep</button>
                </span>
              : <button onClick={() => setConfirmDelete(true)} className="px-3 py-1.5 text-sm text-red-500 hover:text-red-700 rounded-lg">Delete</button>
          )}
          <span className="flex-1" />
          <button onClick={onClose} className="px-3 py-1.5 text-sm text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg">Cancel</button>
          <button onClick={submit} disabled={problems.length > 0 || saving}
            className="px-4 py-1.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed">
            {saving ? 'Saving…' : row?.id ? 'Save changes' : 'Add provider'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Field({ label, required, children }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-1.5">
        {label}{required && <span className="text-red-400 ml-0.5">*</span>}
      </p>
      {children}
    </div>
  )
}
