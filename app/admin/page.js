'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import AppHeader from '@/components/AppHeader'
import { supabase } from '@/lib/supabase'
import { useProfile } from '@/lib/profileContext'
import { logActivity } from '@/lib/activityLog'
import { ROLES, getRoleInfo, canSeeZeroPayments, canSeeCheques, canSeeCredentials } from '@/lib/permissions'
import { fetchAllRows } from '@/lib/fetchAll'

function RoleSelect({ value, onChange, disabled = false, filterAdmin = false }) {
  const [open, setOpen] = useState(false)
  const [dropPos, setDropPos] = useState(null)
  const wrapRef = useRef(null)
  const btnRef = useRef(null)
  const options = filterAdmin ? ROLES.filter((r) => r.value !== 'admin') : ROLES
  const current = getRoleInfo(value)

  useEffect(() => {
    if (!open) return
    function handleClick(e) { if (!wrapRef.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])

  function handleToggle() {
    if (disabled) return
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect()
      const estimatedHeight = options.length * 36 + 8
      const spaceBelow = window.innerHeight - r.bottom - 4
      if (spaceBelow < estimatedHeight) {
        setDropPos({ bottom: window.innerHeight - r.top + 4, left: r.left, minWidth: r.width })
      } else {
        setDropPos({ top: r.bottom + 4, left: r.left, minWidth: r.width })
      }
    }
    setOpen((v) => !v)
  }

  return (
    <div ref={wrapRef} className="inline-block">
      <button
        ref={btnRef}
        type="button"
        onClick={handleToggle}
        disabled={disabled}
        className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all
          ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer hover:border-slate-300'}
          bg-white border-slate-200 text-slate-700`}
      >
        <span className={`h-2 w-2 rounded-full ${(ROLE_STYLE[value] || ROLE_STYLE.viewer).dot}`} />
        <span>{current.label}</span>
        {!disabled && (
          <svg className={`w-3 h-3 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="m19 9-7 7-7-7"/>
          </svg>
        )}
      </button>
      {open && dropPos && (
        <div style={{ position: 'fixed', ...dropPos, zIndex: 9999 }}
          className="bg-white border border-slate-200 rounded-xl shadow-xl shadow-slate-200/80 py-1">
          {options.map((r) => (
            <button
              key={r.value}
              type="button"
              onClick={() => { onChange(r.value); setOpen(false) }}
              className={`w-full flex items-center gap-2 text-left px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors text-slate-700
                ${value === r.value ? 'bg-violet-50' : 'hover:bg-slate-50'}`}
            >
              <span className={`h-2 w-2 rounded-full ${(ROLE_STYLE[r.value] || ROLE_STYLE.viewer).dot}`} />
              {r.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const darkCard = 'glass-card rounded-2xl'

const ROLE_CAPS = {
  admin: [
    { label: 'Full Access',         color: 'bg-red-50 border-red-200 text-red-700' },
    { label: 'Admin Panel',         color: 'bg-red-50 border-red-200 text-red-700' },
    { label: 'Add · Edit · Delete', color: 'bg-red-50 border-red-200 text-red-700' },
    { label: 'Import',              color: 'bg-red-50 border-red-200 text-red-700' },
    { label: 'Transfer Complete',   color: 'bg-red-50 border-red-200 text-red-700' },
  ],
  management: [
    { label: 'Admin Panel',                 color: 'bg-amber-50 border-amber-200 text-amber-700' },
    { label: 'ACH + Budget always on',      color: 'bg-amber-50 border-amber-200 text-amber-700' },
    { label: 'Edit: Notes · Initials',      color: 'bg-amber-50 border-amber-200 text-amber-700' },
    { label: 'Edit: Status · Match',        color: 'bg-amber-50 border-amber-200 text-amber-700' },
    { label: 'Edit: Received By · Belongs', color: 'bg-amber-50 border-amber-200 text-amber-700' },
    { label: 'Zero Pmts: Add · Import',     color: 'bg-amber-50 border-amber-200 text-amber-700' },
    { label: 'ACH: No Add · Delete · Import', color: 'bg-slate-100 border-slate-200 text-slate-500' },
    { label: 'No Transfer Complete',        color: 'bg-slate-100 border-slate-200 text-slate-500' },
  ],
  user: [
    { label: 'Edit: Notes · Initials',   color: 'bg-violet-50 border-violet-200 text-violet-700' },
    { label: 'Edit: Status · Match',     color: 'bg-violet-50 border-violet-200 text-violet-700' },
    { label: 'Edit: Belongs To',         color: 'bg-violet-50 border-violet-200 text-violet-700' },
    { label: 'Zero Pmts: Add · Import',  color: 'bg-violet-50 border-violet-200 text-violet-700' },
    { label: 'ACH: No Add · Delete · Import', color: 'bg-slate-100 border-slate-200 text-slate-500' },
    { label: 'No Transfer Complete',     color: 'bg-slate-100 border-slate-200 text-slate-500' },
  ],
  viewer: [
    { label: 'Read-only',                color: 'bg-slate-100 border-slate-200 text-slate-500' },
    { label: 'No Edits',                 color: 'bg-slate-100 border-slate-200 text-slate-500' },
    { label: 'Access via module toggle', color: 'bg-slate-100 border-slate-200 text-slate-500' },
  ],
}

// How each role looks, and what it can do in one line (the full list is in
// ROLE_CAPS, shown on hover).
const ROLE_STYLE = {
  admin:      { dot: 'bg-rose-500',   avatar: 'from-rose-500 to-red-600',      summary: 'Everything, including this page' },
  management: { dot: 'bg-amber-500',  avatar: 'from-amber-400 to-orange-500',  summary: 'Admin panel and edits · no ACH deletes' },
  user:       { dot: 'bg-violet-500', avatar: 'from-violet-500 to-purple-600', summary: 'Edits notes, status and belongs-to' },
  viewer:     { dot: 'bg-slate-400',  avatar: 'from-slate-400 to-slate-500',   summary: 'Read-only in the modules below' },
}

function initialsOf(p) {
  const words = String(p.full_name || p.email || '?').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean)
  return ((words[0]?.[0] || '?') + (words[1]?.[0] || '')).toUpperCase()
}

// Every module a person can be given, in home-page order, with the same icon
// and colour as its home card. `on` reads the effective switch (Zero Payments
// falls back to ACH while its column is missing; see lib/permissions.js).
const MODULES = [
  { key: 'can_view_ach',           label: 'ACH',         accent: 'from-indigo-500 to-violet-500', on: (p) => !!p.can_view_ach,
    icon: <><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></> },
  { key: 'can_view_zero_payments', label: 'Zero Pmts',   accent: 'from-sky-500 to-indigo-600',    on: (p) => canSeeZeroPayments({ ...p, role: 'user' }),
    icon: <><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></> },
  { key: 'can_view_cheques',       label: 'Cheques',     accent: 'from-sky-500 to-cyan-500',      on: (p) => !!p.can_view_cheques,
    icon: <><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 14h5M15 10h3M6 10h4"/></> },
  { key: 'can_view_budgeting',     label: 'Budget',      accent: 'from-violet-500 to-purple-500', on: (p) => !!p.can_view_budgeting,
    icon: <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/> },
  { key: 'can_view_hygiene',       label: 'Hygiene',     accent: 'from-teal-500 to-emerald-500',  on: (p) => !!p.can_view_hygiene,
    icon: <><path d="M3 17l5-6 4 4 3-4 6 6"/><path d="M3 21h18"/><circle cx="7" cy="5" r="2"/></> },
  { key: 'can_view_credentials',   label: 'Credentials', accent: 'from-amber-500 to-orange-500',  on: (p) => !!p.can_view_credentials,
    icon: <><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 17c.6-1.8 2-2.8 3.5-2.8s2.9 1 3.5 2.8"/><path d="M15 9h3M15 13h3"/></> },
]

// Module access as a row of app tiles: lit in the module's colour when on,
// a dashed outline when off. Admin and management have every module through
// their role, so their tiles are lit, muted and can't be switched.
function ModuleTiles({ value, role, onChange, disabled = false }) {
  const all = role === 'admin' || role === 'management'
  const roleLabel = getRoleInfo(role).label
  return (
    <div className="flex gap-1">
      {MODULES.map((m) => {
        const on = all || m.on(value)
        const locked = all || disabled
        return (
          <button key={m.key} type="button" role="switch" aria-checked={on} aria-label={`${m.label} access`}
            disabled={locked} onClick={() => onChange(m.key, !on)}
            title={all ? `${m.label} · included with ${roleLabel}` : `${m.label}: ${on ? 'on' : 'off'}${disabled ? '' : ' · click to turn ' + (on ? 'off' : 'on')}`}
            className="group/tile flex w-[60px] flex-col items-center gap-1.5 rounded-xl py-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-default">
            <span className={`flex h-10 w-10 items-center justify-center rounded-[13px] transition-all duration-200 ${on
              ? `bg-gradient-to-br ${m.accent} text-white shadow-md shadow-slate-900/10 ${all ? 'opacity-55 saturate-50' : 'group-hover/tile:-translate-y-0.5 group-hover/tile:shadow-lg'}`
              : `border border-dashed border-slate-300 bg-white/70 text-slate-300 ${locked ? '' : 'group-hover/tile:border-slate-400 group-hover/tile:text-slate-500'}`}`}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{m.icon}</svg>
            </span>
            <span className={`text-[10.5px] font-medium leading-none whitespace-nowrap ${on && !all ? 'text-slate-700' : 'text-slate-400'}`}>{m.label}</span>
          </button>
        )
      })}
    </div>
  )
}

function SetPasswordModal({ user, onClose }) {
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    if (password.length < 6) { setError('Password must be at least 6 characters'); return }
    setSaving(true)
    setError(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ userId: user.id, password }),
      })
      const json = await res.json()
      if (res.status === 401) { await supabase.auth.signOut(); window.location.href = '/login'; return }
      if (!res.ok) { setError(json.error); return }
      logActivity({ action: 'update', module: 'Admin', description: `Set password for ${user.full_name || user.email}`, metadata: { userId: user.id } })
      setDone(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const inputCls = 'w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 outline-none focus:border-violet-400 focus:ring-1 focus:ring-violet-100/50 transition-all'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white border border-slate-200 rounded-2xl shadow-xl shadow-slate-200/80 w-full max-w-sm z-10">
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Set Password</h2>
            <p className="text-xs text-slate-500 mt-0.5">{user.full_name || user.email}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>
          </button>
        </div>
        <div className="p-6">
          {done ? (
            <div className="text-center py-4">
              <div className="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-500/20 flex items-center justify-center mx-auto mb-3">
                <svg className="w-5 h-5 text-emerald-400" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5"/></svg>
              </div>
              <p className="text-sm font-semibold text-emerald-700">Password updated</p>
              <button onClick={onClose} className="mt-4 px-4 py-1.5 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-xl transition-all">Done</button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500 mb-1.5">New Password</label>
                <input
                  type="text"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 6 characters"
                  className={inputCls}
                  autoFocus
                />
              </div>
              {error && <p className="text-xs text-red-400 bg-red-500/[0.08] border border-red-500/20 rounded-xl px-3 py-2">{error}</p>}
              <div className="flex gap-2 justify-end">
                <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-500 hover:text-slate-700 border border-slate-200 hover:border-slate-300 rounded-xl transition-all">Cancel</button>
                <button type="submit" disabled={saving || !password} className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-xl transition-all disabled:opacity-50">
                  {saving ? <><div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />Saving…</> : 'Set Password'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

function AddUserModal({ onClose, onCreated, isManagement = false }) {
  const [form, setForm] = useState({ email: '', full_name: '', password: '', role: 'viewer', can_view_ach: true, can_view_zero_payments: true, can_view_cheques: false, can_view_budgeting: true, can_view_hygiene: false, can_view_credentials: false })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [showPw, setShowPw] = useState(false)

  function set(key, val) { setForm((f) => ({ ...f, [key]: val })) }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!form.email || !form.password) { setError('Email and password are required'); return }
    setSaving(true)
    setError(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          email: form.email, full_name: form.full_name, password: form.password, role: form.role,
          can_view_ach: form.can_view_ach, can_view_zero_payments: form.can_view_zero_payments, can_view_cheques: form.can_view_cheques, can_view_budgeting: form.can_view_budgeting, can_view_hygiene: form.can_view_hygiene, can_view_credentials: form.can_view_credentials,
        }),
      })
      const json = await res.json()
      if (!res.ok) { setError(json.error); return }
      logActivity({ action: 'create', module: 'Admin', description: `Created user ${form.full_name || form.email} (${form.role})`, metadata: { email: form.email, role: form.role } })
      onCreated()
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const inputCls = 'w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 outline-none focus:border-violet-400 focus:ring-1 focus:ring-violet-100/50 transition-all'
  const labelCls = 'block text-[11px] font-semibold uppercase tracking-widest text-slate-500 mb-1.5'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white border border-slate-200 rounded-2xl shadow-xl shadow-slate-200/80 w-full max-w-md z-10">
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
          <h2 className="text-base font-semibold text-slate-900">Add User</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Full Name</label>
              <input value={form.full_name} onChange={(e) => set('full_name', e.target.value)} placeholder="" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Role</label>
              <RoleSelect
                value={form.role}
                onChange={(role) => set('role', role)}
                filterAdmin={isManagement}
              />
            </div>
          </div>

          <div>
            <label className={labelCls}>Email <span className="text-red-400">*</span></label>
            <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="example@example.com" className={inputCls} required />
          </div>

          <div>
            <label className={labelCls}>Password <span className="text-red-400">*</span></label>
            <div className="relative">
              <input type={showPw ? 'text' : 'password'} value={form.password} onChange={(e) => set('password', e.target.value)} placeholder="Min. 6 characters" className={inputCls + ' pr-10'} required />
              <button type="button" onClick={() => setShowPw((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors">
                {showPw ? (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 0 0 1.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.451 10.451 0 0 1 12 4.5c4.756 0 8.773 3.162 10.065 7.498a10.522 10.522 0 0 1-4.293 5.774M6.228 6.228 3 3m3.228 3.228 3.65 3.65m7.894 7.894L21 21m-3.228-3.228-3.65-3.65m0 0a3 3 0 1 0-4.243-4.243m4.242 4.242L9.88 9.88"/></svg>
                ) : (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178Z"/><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"/></svg>
                )}
              </button>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-100 rounded-xl p-3">
            <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-widest mb-1.5">Role permissions</p>
            {(() => {
              const perms = {
                admin:      'Full access · Admin panel · All modules',
                management: 'ACH + Budget full edit · Import · No admin panel',
                user:       'ACH match/from/to edits + delete · Budget view only',
                viewer:     'Read-only access to ACH and Budget',
              }
              const { color } = getRoleInfo(form.role)
              return <p className={`text-xs ${color}`}>{perms[form.role]}</p>
            })()}
          </div>

          {/* Module access, set right here instead of only afterwards from the
              row toggles — so a new user is created already scoped to the
              right modules. Same three toggles as the user list below, same
              colours, same "admin/management always have it" rule: those
              roles show the switch on and locked, since role alone already
              grants full access (see isAllowed in providers.jsx). */}
          {(() => {
            return (
              <div>
                <label className={labelCls}>Module access</label>
                <div className="bg-slate-50 border border-slate-100 rounded-xl px-2 py-3 flex justify-center">
                  <ModuleTiles value={form} onChange={set} role={form.role} />
                </div>
                {(form.role === 'admin' || form.role === 'management') && (
                  <p className="text-[11px] text-slate-400 mt-1.5">{getRoleInfo(form.role).label} always has every module.</p>
                )}
              </div>
            )
          })()}

          {error && <p className="text-xs text-red-400 bg-red-500/[0.08] border border-red-500/20 rounded-xl px-3 py-2">{error}</p>}

          <div className="flex gap-2 justify-end pt-1">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-500 hover:text-slate-700 border border-slate-200 hover:border-slate-300 rounded-xl transition-all">Cancel</button>
            <button type="submit" disabled={saving} className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-xl transition-all disabled:opacity-50">
              {saving ? <><div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />Creating…</> : 'Create User'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default function AdminPage() {
  const router  = useRouter()
  const profile = useProfile()
  const isAdmin      = profile?.role === 'admin'
  const isManagement = profile?.role === 'management'
  const [profiles, setProfiles] = useState([])
  const [loading, setLoading] = useState(true)
  const [addModal, setAddModal] = useState(false)
  const [setPwUser, setSetPwUser] = useState(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('')

  async function load() {
    // Paginated: a bare select silently stops at 1000 rows, which would hide
    // users from the admin list with no error. See lib/fetchAll.js.
    const data = await fetchAllRows(() =>
      supabase.from('profiles').select('*')
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
    ).catch(() => [])
    setProfiles(data || [])
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  // A switch moves at once and saves in the background; if the save fails it
  // flips back and says why (it used to wait on the server, and fail silently).
  const [saveError, setSaveError] = useState(null)
  // A short "Saved" popup after each change goes through.
  const [toast, setToast] = useState(null)   // { text, id }
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2800)
    return () => clearTimeout(t)
  }, [toast])
  const FULL_NAMES = { can_view_ach: 'ACH', can_view_zero_payments: 'Zero Payments', can_view_cheques: 'Cheques', can_view_budgeting: 'Supply Budget', can_view_hygiene: 'Hygiene', can_view_credentials: 'Credentials' }
  async function updateProfile(id, updates) {
    const target = profiles.find((p) => p.id === id)
    const name = target?.full_name || target?.email || id
    const before = Object.fromEntries(Object.keys(updates).map((k) => [k, target?.[k]]))
    setProfiles((prev) => prev.map((p) => p.id === id ? { ...p, ...updates } : p))
    setSaveError(null)
    const undo = (msg) => {
      setProfiles((prev) => prev.map((p) => p.id === id ? { ...p, ...before } : p))
      setSaveError(`Couldn\u2019t save the change for ${name}: ${msg}`)
    }
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/admin/users', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ userId: id, ...updates }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.status === 401) { await supabase.auth.signOut(); router.replace('/login'); return }
      if (!res.ok) { undo(json.error || `error ${res.status}`); return }
    } catch (err) { undo(err.message || 'network error'); return }
    const first = String(name).split(' ')[0]
    const [k, v] = Object.entries(updates)[0] || []
    setToast({ id: Date.now(), text: k === 'role'
      ? `${first} is now ${getRoleInfo(v).label}`
      : `${FULL_NAMES[k] || 'Access'} turned ${v ? 'on' : 'off'} for ${first}` })
    if ('role' in updates) logActivity({ action: 'update', module: 'Admin', description: `Changed ${name}'s role to ${updates.role}`, metadata: { userId: id, role: updates.role } })
    if ('can_view_ach' in updates) logActivity({ action: 'update', module: 'Admin', description: `${updates.can_view_ach ? 'Enabled' : 'Disabled'} ACH access for ${name}`, metadata: { userId: id, can_view_ach: updates.can_view_ach } })
    if ('can_view_zero_payments' in updates) logActivity({ action: 'update', module: 'Admin', description: `${updates.can_view_zero_payments ? 'Enabled' : 'Disabled'} Zero Payments access for ${name}`, metadata: { userId: id, can_view_zero_payments: updates.can_view_zero_payments } })
    if ('can_view_cheques' in updates) logActivity({ action: 'update', module: 'Admin', description: `${updates.can_view_cheques ? 'Enabled' : 'Disabled'} Cheques access for ${name}`, metadata: { userId: id, can_view_cheques: updates.can_view_cheques } })
    if ('can_view_budgeting' in updates) logActivity({ action: 'update', module: 'Admin', description: `${updates.can_view_budgeting ? 'Enabled' : 'Disabled'} Budget access for ${name}`, metadata: { userId: id, can_view_budgeting: updates.can_view_budgeting } })
    if ('can_view_credentials' in updates) logActivity({ action: 'update', module: 'Admin', description: `${updates.can_view_credentials ? 'Enabled' : 'Disabled'} Credentials access for ${name}`, metadata: { userId: id, can_view_credentials: updates.can_view_credentials } })
    if ('can_view_hygiene' in updates) logActivity({ action: 'update', module: 'Admin', description: `${updates.can_view_hygiene ? 'Enabled' : 'Disabled'} Hygiene access for ${name}`, metadata: { userId: id, can_view_hygiene: updates.can_view_hygiene } })
  }

  async function handleDelete(userId) {
    setDeleting(true)
    try {
      const target = profiles.find((p) => p.id === userId)
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/admin/users', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ userId }),
      })
      if (res.status === 401) { await supabase.auth.signOut(); window.location.href = '/login'; return }
      if (res.ok) {
        setProfiles((prev) => prev.filter((p) => p.id !== userId))
        setConfirmDeleteId(null)
        logActivity({ action: 'delete', module: 'Admin', description: `Deleted user ${target?.full_name || target?.email || userId}`, metadata: { userId, email: target?.email } })
      }
    } finally {
      setDeleting(false)
    }
  }


  return (
    <div className="min-h-screen futuristic-bg relative">
      <div className="relative z-10">
        <AppHeader />

        {/* Hero */}
        <div className="border-b border-slate-200 bg-white">
          <div className="max-w-[1320px] mx-auto px-6 py-8 flex items-end justify-between gap-4 flex-wrap">
            <div>
              <p className="text-slate-500 text-xs font-semibold uppercase tracking-widest mb-1">Admin</p>
              <h1 className="text-3xl font-bold text-slate-900 tracking-tight">User Management</h1>
              <p className="text-slate-500 text-sm mt-1.5">Who can sign in, what role they have, and which modules they see</p>
            </div>
            <div className="flex items-center gap-3">
            <label className="relative">
              <span className="sr-only">Search people</span>
              <svg className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="m21 21-4.3-4.3M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z"/></svg>
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or email"
                className="h-10 w-72 rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3 text-sm text-slate-700 placeholder:text-slate-400 transition focus:border-violet-300 focus:bg-white focus:outline-none focus:ring-4 focus:ring-violet-100" />
            </label>
            <button onClick={() => setAddModal(true)} className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-xl transition-all shadow-lg shadow-violet-900/30 active:scale-[0.98]">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15"/></svg>
              Add User
            </button>
            </div>
          </div>
        </div>

        <div className="max-w-[1320px] mx-auto px-6 py-6">
          {loading ? (
            <div className={`${darkCard} flex items-center justify-center py-16 gap-3`}>
              <div className="w-6 h-6 border-2 border-violet-500/30 border-t-violet-400 rounded-full animate-spin" />
              <span className="text-sm text-slate-400">Loading…</span>
            </div>
          ) : profiles.length === 0 ? (
            <div className={`${darkCard} flex flex-col items-center justify-center py-16 text-center`}>
              <p className="text-sm text-slate-500">No users yet</p>
              <p className="text-xs text-slate-400 mt-1">Click Add User to create the first account</p>
            </div>
          ) : (() => {
            const q = query.trim().toLowerCase()
            const counts = Object.fromEntries(ROLES.map((r) => [r.value, profiles.filter((p) => (p.role || 'viewer') === r.value).length]))
            const shown = profiles.filter((p) => (!roleFilter || (p.role || 'viewer') === roleFilter)
              && (!q || `${p.full_name || ''} ${p.email || ''}`.toLowerCase().includes(q)))
            return (
              <>
                {/* Filter by role, and search */}
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1 rounded-xl bg-white/80 p-1 ring-1 ring-slate-200/80">
                    {[{ value: '', label: 'Everyone', count: profiles.length }, ...ROLES.map((r) => ({ ...r, count: counts[r.value] }))].map((r) => (
                      <button key={r.value || 'all'} onClick={() => setRoleFilter(r.value)} aria-pressed={roleFilter === r.value}
                        className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${roleFilter === r.value ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}`}>
                        {r.value && <span className={`h-1.5 w-1.5 rounded-full ${ROLE_STYLE[r.value].dot}`} />}
                        {r.label}
                        <span className={`tabular-nums ${roleFilter === r.value ? 'text-white/60' : 'text-slate-400'}`}>{r.count}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {saveError && (
                  <div className="mb-3 flex items-start justify-between gap-3 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-[12.5px] text-red-700">
                    <span>{saveError}</span>
                    <button onClick={() => setSaveError(null)} className="text-red-400 hover:text-red-700">{'✕'}</button>
                  </div>
                )}

                {/* Column labels */}
                <div className="hidden lg:grid lg:grid-cols-[minmax(240px,1.15fr)_minmax(210px,1fr)_auto_148px] gap-x-8 px-5 pb-2 text-[11px] font-semibold uppercase tracking-widest text-slate-400">
                  <span>Person</span><span>Role</span><span>Modules</span><span />
                </div>

                <div className="space-y-2">
                  {shown.map((p) => {
                    const isSelf = p.id === profile?.id
                    const role = p.role || 'viewer'
                    const look = ROLE_STYLE[role] || ROLE_STYLE.viewer
                    const protectedAdmin = isManagement && role === 'admin'
                    return (
                      <div key={p.id}
                        className="group grid items-center gap-x-8 gap-y-4 rounded-2xl border border-white bg-white/85 px-5 py-4 shadow-sm shadow-violet-200/40 transition-colors hover:border-violet-200 lg:grid-cols-[minmax(240px,1.15fr)_minmax(210px,1fr)_auto_148px]">
                        {/* Person */}
                        <div className="flex min-w-0 items-center gap-3">
                          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${look.avatar} text-[13px] font-bold text-white shadow-sm ring-2 ring-white`}>
                            {initialsOf(p)}
                          </div>
                          <div className="min-w-0">
                            <p className="flex items-center gap-2 truncate text-sm font-semibold text-slate-800">
                              <span className="truncate">{p.full_name || <span className="italic text-slate-400">No name</span>}</span>
                              {isSelf && <span className="shrink-0 rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-semibold text-white">You</span>}
                            </p>
                            <p className="truncate text-xs text-slate-500">{p.email}</p>
                          </div>
                        </div>

                        {/* Role */}
                        <div className="min-w-0">
                          <RoleSelect
                            value={role}
                            onChange={(r) => updateProfile(p.id, { role: r })}
                            disabled={isSelf || protectedAdmin}
                            filterAdmin={isManagement}
                          />
                          <p className="mt-1.5 truncate text-[11.5px] text-slate-500" title={(ROLE_CAPS[role] || []).map((c) => c.label).join('  ·  ')}>
                            {look.summary}
                          </p>
                        </div>

                        {/* Modules */}
                        <ModuleTiles value={p} role={role}
                          onChange={(key, v) => updateProfile(p.id, { [key]: v })}
                          disabled={!isAdmin && !isManagement} />

                        {/* Actions */}
                        <div className="flex items-center justify-end gap-1 opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          {!protectedAdmin && (
                            <button onClick={() => setSetPwUser(p)} title="Set a new password"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900">
                              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 5.25a3 3 0 0 1 3 3m3 0a6 6 0 0 1-7.03 5.91c-.56-.1-1.16.03-1.56.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.82c0-.6.24-1.17.66-1.59l6.42-6.42c.4-.4.52-1 .43-1.56A6 6 0 1 1 21.75 8.25Z"/></svg>
                              Password
                            </button>
                          )}
                          {!isSelf && !protectedAdmin && (
                            <button onClick={() => setConfirmDeleteId(p.id)} title="Delete user"
                              className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-500">
                              <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"/></svg>
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                  {shown.length === 0 && (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 py-10 text-center text-sm text-slate-500">
                      No one matches. <button onClick={() => { setQuery(''); setRoleFilter('') }} className="font-medium text-violet-600 hover:text-violet-800">Clear filters</button>
                    </div>
                  )}
                </div>
              </>
            )
          })()}
        </div>
      </div>

      {addModal && <AddUserModal onClose={() => setAddModal(false)} onCreated={() => { load(); setToast({ id: Date.now(), text: 'User created' }) }} isManagement={isManagement} />}

      {toast && (
        <div key={toast.id} role="status" aria-live="polite"
          className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 animate-[toast-in_.25s_ease-out]">
          <div className="flex items-center gap-3 rounded-2xl bg-slate-900 py-2.5 pl-3 pr-4 text-sm font-medium text-white shadow-xl shadow-slate-900/25">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500">
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5"/></svg>
            </span>
            {toast.text}
          </div>
        </div>
      )}
      {setPwUser && <SetPasswordModal user={setPwUser} onClose={() => setSetPwUser(null)} />}

      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setConfirmDeleteId(null)} />
          <div className="relative bg-white border border-slate-200 rounded-2xl shadow-xl shadow-slate-200/80 p-6 w-80 z-10">
            <div className="w-10 h-10 rounded-xl bg-red-100 border border-red-200 flex items-center justify-center mb-4">
              <svg className="w-5 h-5 text-red-600" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"/></svg>
            </div>
            <h3 className="font-semibold text-slate-900 mb-1">Delete this user?</h3>
            <p className="text-sm text-slate-600 mb-5">Their account and profile will be permanently removed.</p>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setConfirmDeleteId(null)} className="px-3 py-1.5 text-sm font-medium text-slate-500 hover:text-slate-700 bg-slate-50 hover:bg-slate-100 rounded-lg transition-all">Cancel</button>
              <button onClick={() => handleDelete(confirmDeleteId)} disabled={deleting} className="px-3 py-1.5 text-sm font-semibold text-white bg-red-600 hover:bg-red-500 rounded-lg transition-all disabled:opacity-50">
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
