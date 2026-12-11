'use client'

import { canSeeZeroPayments, canSeeCheques, canSeeCredentials } from '@/lib/permissions'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import TuskLogo from '@/components/TuskLogo'
import { supabase } from '@/lib/supabase'
import { useProfile } from '@/lib/profileContext'

const ZERO_SECTION = {
  key: 'zero',
  href: '/zero-payments',
  title: 'Zero Payments',
  description: 'Claims insurance paid $0 on: track them, attach the EOB, and follow them up.',
  icon: (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" /><path d="M8 12h8" />
    </svg>
  ),
  accent: 'from-sky-500 to-indigo-600',
}

const ALL_SECTIONS = [
  {
    key: 'ach',
    href: '/ach',
    title: 'ACH',
    description: 'Track and filter ACH transactions by date, type, location, match status, and more.',
    icon: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="5" width="20" height="14" rx="2"/>
        <path d="M2 10h20"/>
      </svg>
    ),
    accent: 'from-indigo-500 to-violet-500',
  },
  ZERO_SECTION,
  {
    key: 'cheques',
    href: '/cheques',
    title: 'Insurance Cheques',
    description: 'Upload insurance cheques and track them by cheque number, match status and posting.',
    icon: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 14h5M15 10h3M6 10h4"/>
      </svg>
    ),
    accent: 'from-sky-500 to-cyan-500',
  },
  {
    key: 'budgeting',
    href: '/expenditure',
    title: 'Supply Budget',
    description: 'Log clinic supply spending per location and track against the monthly 6% budget cap.',
    icon: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>
      </svg>
    ),
    accent: 'from-violet-500 to-purple-500',
  },
  {
    key: 'hygiene',
    href: '/hygiene',
    title: 'Hygiene Utilization',
    description: 'Log hygiene hours available against hours used, and track utilization by location and day.',
    icon: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 17l5-6 4 4 3-4 6 6"/><path d="M3 21h18"/><circle cx="7" cy="5" r="2"/>
      </svg>
    ),
    accent: 'from-teal-500 to-emerald-500',
  },
]

const ADMIN_SECTION = {
  key: 'admin',
  href: '/admin',
  title: 'User Management',
  description: 'Create users, assign access, and manage roles for your team.',
  icon: (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
      <circle cx="9" cy="7" r="4"/>
      <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>
    </svg>
  ),
  accent: 'from-slate-500 to-slate-600',
}

const CREDENTIALS_SECTION = {
  key: 'credentials',
  href: '/credentials',
  title: 'Credentials',
  description: 'Provider licenses, DEA, malpractice and CPR — and what expires when.',
  icon: (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 17c.6-1.8 2-2.8 3.5-2.8s2.9 1 3.5 2.8"/><path d="M15 9h3M15 13h3"/>
    </svg>
  ),
  accent: 'from-amber-500 to-orange-500',
}

const ACTIVITY_SECTION = {
  key: 'activity',
  href: '/admin/activity-log',
  title: 'Activity Log',
  description: 'Full audit trail of every action across ACH, Supply Budget, Hygiene, and Admin.',
  icon: (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 0 0 2.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 0 0-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25ZM6.75 12h.008v.008H6.75V12Zm0 3h.008v.008H6.75V15Zm0 3h.008v.008H6.75V18Z"/>
    </svg>
  ),
  accent: 'from-slate-600 to-slate-700',
}

export default function HomePage() {
  const router  = useRouter()
  const profile = useProfile()

  async function handleSignOut() {
    await supabase.auth.signOut()
    router.replace('/login')
  }

  if (!profile) return null // providers.jsx will redirect to /login

  const alwaysOn = profile?.role === 'admin' || profile?.role === 'management'
  const sections = ALL_SECTIONS.filter((s) => {
    if (s.key === 'ach')       return alwaysOn || profile?.can_view_ach
    // Its own card only for someone with Zero Payments but not ACH; everyone
    // else reaches it from the ACH page, as before.
    if (s.key === 'zero')      return !alwaysOn && !profile?.can_view_ach && canSeeZeroPayments(profile)
    if (s.key === 'cheques')   return canSeeCheques(profile)
    if (s.key === 'budgeting') return alwaysOn || profile?.can_view_budgeting
    if (s.key === 'hygiene')   return alwaysOn || profile?.can_view_hygiene
    return true
  })

  const allCards = [
    ...sections,
    ...(canSeeCredentials(profile) ? [CREDENTIALS_SECTION] : []),
    ...(alwaysOn ? [ADMIN_SECTION, ACTIVITY_SECTION] : []),
  ]

  return (
    <div className="min-h-screen futuristic-bg relative overflow-hidden flex flex-col">
      <div className="relative z-10 flex justify-end px-6 pt-4">
        {/* Signed-in user: initials, name and role, with Sign out, in one frosted pill. */}
        <div className="flex items-center gap-1 rounded-full bg-white/70 py-1 pl-1 pr-1 shadow-sm shadow-indigo-200/60 ring-1 ring-white/80">
          {profile && (() => {
            const name = profile.full_name || profile.email || ''
            const initials = (profile.full_name
              ? profile.full_name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('')
              : name.slice(0, 2)).toUpperCase()
            const role = { admin: 'Admin', management: 'Management', user: 'User', viewer: 'Viewer' }[profile.role] || ''
            return (
              <div className="flex items-center gap-2.5 pr-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 text-[11px] font-bold tracking-wide text-white shadow-md shadow-indigo-500/30 ring-2 ring-white">
                  {initials}
                </span>
                <span className="flex flex-col leading-tight">
                  <span className="max-w-[180px] truncate text-[13px] font-semibold text-slate-800" title={name}>{name}</span>
                  {role && <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-500">{role}</span>}
                </span>
              </div>
            )
          })()}
          <span className="h-6 w-px bg-slate-200" aria-hidden="true" />
          <button onClick={handleSignOut} title="Sign out"
            className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600">
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15M12 9l-3 3m0 0 3 3m-3-3h12.75"/></svg>
            Sign out
          </button>
        </div>
      </div>

      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 py-10">
        <div className="w-full max-w-[1380px]">
          <div className="text-center mb-10">
            <div className="flex justify-center mb-1">
              <TuskLogo size="xl" />
            </div>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-600 text-xs font-semibold tracking-widest uppercase mb-6">
              Clinic Finance Portal
            </div>
            <h1 className="text-5xl font-bold text-slate-900 mb-4 tracking-tight leading-tight">
              Finance<br />
              <span className="bg-gradient-to-r from-indigo-600 to-violet-600 bg-clip-text text-transparent">
                Management
              </span>
            </h1>
            <p className="text-slate-500 text-base leading-relaxed max-w-sm mx-auto">
              Track ACH documents, clinic supply budgets, and hygiene utilization.
            </p>
            {(profile?.role === 'admin' || profile?.role === 'management') && (
              <Link href="/analysis"
                className="group mt-8 inline-flex items-center gap-4 pl-5 pr-6 py-4 rounded-2xl text-left text-white bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 shadow-lg shadow-indigo-500/25 hover:shadow-xl hover:-translate-y-0.5 transition-all">
                <span className="flex items-center justify-center w-11 h-11 rounded-xl bg-white/15">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>
                </span>
                <span>
                  <span className="block text-lg font-bold leading-tight">Analysis</span>
                  <span className="block text-sm text-indigo-100">Provider production and patient retention</span>
                </span>
                <svg className="w-5 h-5 ml-2 transition-transform group-hover:translate-x-1" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5 21 12l-7.5 7.5M21 12H3"/></svg>
              </Link>
            )}
          </div>

          {allCards.length === 0 ? (
            <div className="text-center py-12 glass-card rounded-2xl">
              <p className="text-slate-500 text-sm">No modules assigned to your account.</p>
              <p className="text-slate-400 text-xs mt-1">Contact your administrator to get access.</p>
            </div>
          ) : (
            <CardGrid cards={allCards} />
          )}
        </div>
      </main>
    </div>
  )
}

// Same-size cards in aligned columns. The grid is only as wide as the cards
// need (up to 4 across on wide screens, 3 on laptops, 2 on tablets) and sits
// in the middle — so 2 cards centre under the title, and 7 make a row of 4
// with 3 lined up beneath it.
function CardGrid({ cards }) {
  const cols = (max) => `repeat(${Math.min(cards.length, max)}, minmax(0, 320px))`
  return (
    <div
      style={{ '--g2': cols(2), '--g3': cols(3), '--g4': cols(4) }}
      className="grid grid-cols-1 justify-center gap-4 sm:[grid-template-columns:var(--g2)] lg:[grid-template-columns:var(--g3)] xl:[grid-template-columns:var(--g4)]"
    >
      {cards.map((s) => (
        <Link
          key={s.href}
          href={s.href}
          className="group lift-card glass-card rounded-2xl p-6 hover:bg-white/90"
        >
          <div className={`w-11 h-11 rounded-xl bg-gradient-to-br ${s.accent} flex items-center justify-center text-white mb-5 shadow-lg group-hover:scale-105 transition-transform duration-300`}>
            {s.icon}
          </div>
          <h2 className="text-lg font-semibold text-slate-900 mb-2">{s.title}</h2>
          <p className="text-sm text-slate-500 leading-relaxed mb-5">{s.description}</p>
          <div className="flex items-center gap-1.5 text-sm font-medium text-slate-400 group-hover:text-indigo-600 transition-colors duration-200">
            <span>Open</span>
            <svg className="w-4 h-4 group-hover:translate-x-0.5 transition-transform duration-200" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3"/>
            </svg>
          </div>
        </Link>
      ))}
    </div>
  )
}

