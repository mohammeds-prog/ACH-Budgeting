'use client'

import { daysUntil, expiryStatus } from '@/lib/credentials'

// Colour per expiry status. Status colours are paired with words ("Expired",
// "in 12 days"), so nothing relies on colour alone.
export const TONE = {
  expired: 'bg-red-50 text-red-700 border-red-200',
  urgent:  'bg-orange-50 text-orange-700 border-orange-200',
  soon:    'bg-amber-50 text-amber-700 border-amber-200',
  ok:      'bg-emerald-50 text-emerald-700 border-emerald-200',
}

export function fmtDate(iso) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  return `${m}/${d}/${y.slice(2)}`
}

/** "in 12 days", "in 3 mo", "Expired 2 mo ago" */
export function inWords(days) {
  if (days == null) return ''
  const a = Math.abs(days)
  const span = a < 1 ? 'today' : a < 45 ? `${a} day${a === 1 ? '' : 's'}` : a < 548 ? `${Math.round(a / 30.4)} mo` : `${(a / 365).toFixed(1).replace(/\.0$/, '')} yr`
  if (days === 0) return 'Expires today'
  return days < 0 ? `Expired ${span} ago` : `in ${span}`
}

export function ExpiryPill({ date, compact }) {
  const status = expiryStatus(date)
  if (!status) return <span className="text-xs text-slate-300">{compact ? 'No date' : '—'}</span>
  const days = daysUntil(date)
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${TONE[status]}`}>
      {status === 'ok' && compact ? 'Current' : inWords(days)}
    </span>
  )
}
