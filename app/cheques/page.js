'use client'

import { useState, useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import AppHeader from '@/components/AppHeader'
import Pager from '@/components/Pager'
import LoadError from '@/components/LoadError'
import FilterBar from '@/components/FilterBar'
import ChequeTable from '@/components/ChequeTable'
import ChequeModal from '@/components/ChequeModal'
import { getCheques, saveCheque, deleteCheque, saveChequeNotes, markChequeTransferComplete, bulkUpdateCheques, updateChequeNotesMany, bulkDeleteCheques, chequeKey } from '@/lib/chequeStorage'
import { getAttachmentCounts, getUniqueInsurers } from '@/lib/storage'
import { deriveInitials } from '@/lib/initials'
import { isoMonth, isoYear } from '@/lib/dates'
import AttachmentsPanel from '@/components/AttachmentsPanel'
import ActivityPanel from '@/components/ActivityPanel'
import { LOCATIONS } from '@/lib/constants'
import { logActivity } from '@/lib/activityLog'
import { exportChequesToExcel } from '@/lib/exportCheques'
import { diffEntry, CHEQUE_FIELDS } from '@/lib/entryActivity'
import { useProfile } from '@/lib/profileContext'
import { can } from '@/lib/permissions'

const MODULE = 'Cheques'
const chequeLabel = (e) => (e?.chequeNumber ? `cheque #${e.chequeNumber}` : 'cheque')

const ALL = 'all'
const CUSTOM = 'custom'

const SHORT_LOCS = LOCATIONS.map((l) => ({ full: l, short: l.replace('Valley View Dental ', '') }))

function shortLoc(loc) {
  if (loc === 'Valley View Dental Romeoville') return 'Romeoville'
  if (loc === 'Valley View Dental Naperville') return 'Naperville'
  if (loc === 'Valley View Dental Montgomery') return 'Montgomery'
  return loc
}

// Free-text search across an entry's visible TEXT fields only. Amount lives in
// its own filter (matchesAmount) so a stray number in a description can never
// be mistaken for a dollar figure.
function matchesSearch(e, raw) {
  const q = (raw || '').toLowerCase().trim()
  if (!q) return true
  const text = `${e.chequeNumber || ''} ${e.insuranceName || ''} ${e.bankAccount || ''} ${e.location || ''} ${e.initials || ''} ${e.status || ''} ${e.notes || ''}`.toLowerCase()
  return text.includes(q)
}

// Dedicated dollar-amount filter. Compares ONLY against the entry amount (and
// its split amounts) — never the description — so a stray number in a memo can
// never be mistaken for a dollar figure. Accepts "$1,234.50".
//
// It narrows as you type: the typed digits match any amount that STARTS with
// them, so "25" surfaces 25.00, 250.00 and 253.20, "253" narrows to the 253s,
// and "253.20" pins the exact one. This lets you find a payment when you only
// remember roughly what it was.
function matchesAmount(e, raw) {
  const num = (raw || '').replace(/[$,\s]/g, '').trim()
  if (!num) return true
  if (!/^\d*\.?\d*$/.test(num)) return false
  const forms = []
  const push = (v) => {
    const x = Number(v)
    if (!Number.isNaN(x) && v != null && v !== '') forms.push(String(x), x.toFixed(2))
  }
  push(e.amount)
  if (Array.isArray(e.splits)) e.splits.forEach((sp) => push(sp.amount))
  return forms.some((f) => f.startsWith(num))
}


// Cheque-only filters: Cheque # (contains, ignoring leading zeros and
// punctuation) and Bank Account.
function matchesChequeFilters(e, filters) {
  const q = (filters.cheque || "").replace(/D/g, "").replace(/^0+/, "")
  if (q) {
    const n = String(e.chequeNumber || "").replace(/D/g, "").replace(/^0+/, "")
    if (!n.includes(q)) return false
  }
  if (filters.bank && (e.bankAccount || "") !== filters.bank) return false
  return true
}

export default function ChequesPage() {
  const profile = useProfile()
  const searchParams  = useSearchParams()
  const highlightParam = searchParams.get('highlight')
  const highlightIds   = highlightParam ? new Set(highlightParam.split(',')) : null
  const highlightId    = highlightParam ? highlightParam.split(',')[0] : null
  const highlightDone  = useRef(false)

  const [entries, setEntries] = useState([])
  const [allInsurers, setAllInsurers] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [selectedLocation, setSelectedLocation] = useState(ALL)
  const [filters, setFilters] = useState({ month: '', year: '', from: '', to: '', match: '', status: '', search: '', amount: '', insurance: '', initials: '', receivedBy: [], belongsTo: [] })
  const [showTCView, setShowTCView] = useState(false)
  const [tcPage, setTcPage] = useState(1)
  const [sortConfig, setSortConfig] = useState({ key: 'postingDate', dir: 'desc' })

  const [modalEntry, setModalEntry] = useState(null)
  const [addOpen, setAddOpen] = useState(false)
  const [attachmentsEntry, setAttachmentsEntry] = useState(null)
  const [activityEntry, setActivityEntry] = useState(null)
  const [attachmentCounts, setAttachmentCounts] = useState({})
  const [page, setPage] = useState(1)

  useEffect(() => { setPage(1); setTcPage(1) }, [filters, sortConfig, selectedLocation])

  useEffect(() => {
    getCheques()
      .then((rows) => {
        setEntries(rows)
        setAllInsurers((prev) => [...new Set([...prev, ...rows.map((r) => r.insuranceName).filter(Boolean)])].sort())
      })
      .catch((e) => {
        console.error('Failed to load cheques:', e)
        setLoadError(/insurance_cheques/.test(e?.message || '')
          ? 'The cheques table is not set up yet. Run supabase/insurance_cheques.sql in Supabase first.'
          : "Couldn't load cheques. The list below may be incomplete — retry before relying on it.")
      })
      .finally(() => setLoading(false))
    // Insurer names already used on ACH, so cheques use the same spelling.
    // Someone without ACH access just gets the cheque names.
    getUniqueInsurers()
      .then((names) => setAllInsurers((prev) => [...new Set([...prev, ...names])].sort()))
      .catch(() => {})
  }, [])

  // Attachment badge counts, kept in sync with the database rather than fetched
  // once. Re-running when the entry set changes means a file added by an import
  // or in another session shows its count without a manual refresh — a single
  // mount-time snapshot would silently go stale (and did).
  useEffect(() => {
    getAttachmentCounts('cheque')
      .then(setAttachmentCounts)
      .catch((e) => console.warn('Failed to load attachment counts:', e))
  }, [entries.length])

  useEffect(() => {
    if (!highlightId || entries.length === 0 || highlightDone.current) return
    highlightDone.current = true
    setFilters({ month: '', year: '', from: '', to: '', match: '', status: '', search: '', amount: '', insurance: '', initials: '', receivedBy: [], belongsTo: [] })
    setSelectedLocation(ALL)
    const sorted = [...entries].sort((a, b) => b.postingDate.localeCompare(a.postingDate))
    const idx = sorted.findIndex((e) => e.id === highlightId)
    if (idx !== -1) setPage(Math.floor(idx / 20) + 1)
    setTimeout(() => {
      const el = document.getElementById(`cheque-row-${highlightId}`)
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 300)
  }, [entries, highlightId])

  const filtered = useMemo(() => {
    return entries
      .filter((e) => {
        if (selectedLocation !== ALL && selectedLocation !== CUSTOM) {
          const matchesDirect = e.location === selectedLocation
          const matchesSplit  = e.splits?.some((s) => s.location === selectedLocation)
          const matchesFrom   = e.fromLocation === selectedLocation
          if (!matchesDirect && !matchesSplit && !matchesFrom) return false
        }
        // Read from the string, not new Date() — see lib/dates.js (timezone bug).
        if (filters.month && isoMonth(e.postingDate) !== Number(filters.month)) return false
        if (filters.year && isoYear(e.postingDate) !== Number(filters.year)) return false
        if (filters.from && e.postingDate < filters.from) return false
        if (filters.to && e.postingDate > filters.to) return false
        if (filters.match) {
          const effectiveMatch = (selectedLocation !== ALL && e.splits?.length > 0)
            ? (e.splits.find((s) => s.location === selectedLocation)?.match || 'No')
            : (e.match || 'No')
          if (effectiveMatch !== filters.match) return false
        }
        // Transfer-complete entries not yet Posted still need work, so they stay
        // here (the table tints them green) and move to the Transfer Complete
        // tab once marked Posted.
        if (e.transferComplete && e.status === 'Posted') return false
        if (filters.status && e.status !== filters.status) return false
        if (filters.initials) {
          // Split entries keep initials per location, so match the parent or any split.
          const own = (e.initials || '').trim()
          const inSplits = e.splits?.some((sp) => (sp.initials || '').trim() === filters.initials)
          if (own !== filters.initials && !inSplits) return false
        }
        if (filters.insurance && e.insuranceName !== filters.insurance) return false
        if (!matchesChequeFilters(e, filters)) return false
        if (selectedLocation === CUSTOM && filters.receivedBy?.length > 0 && !filters.receivedBy.includes(e.fromLocation)) return false
        if (selectedLocation === CUSTOM && filters.belongsTo?.length > 0) {
          const directMatch = filters.belongsTo.includes(e.location)
          const splitMatch  = e.splits?.some((s) => filters.belongsTo.includes(s.location))
          if (!directMatch && !splitMatch) return false
        }
        if (!matchesSearch(e, filters.search)) return false
        if (!matchesAmount(e, filters.amount)) return false
        return true
      })
      .sort((a, b) => {
        const { key, dir } = sortConfig
        let va = a[key] ?? '', vb = b[key] ?? ''
        if (key === 'amount') { va = Number(va); vb = Number(vb) }
        if (va < vb) return dir === 'asc' ? -1 : 1
        if (va > vb) return dir === 'asc' ? 1 : -1
        return 0
      })
  }, [entries, filters, sortConfig, selectedLocation])

  const tcFiltered = useMemo(() => {
    return entries
      .filter((e) => {
        // Only finished transfers: complete AND Posted. Unposted ones live in
        // All Entries instead, so each entry appears in exactly one tab.
        if (!e.transferComplete || e.status !== 'Posted') return false
        if (selectedLocation !== ALL && selectedLocation !== CUSTOM) {
          const matchesDirect = e.location === selectedLocation
          const matchesSplit  = e.splits?.some((s) => s.location === selectedLocation)
          const matchesFrom   = e.fromLocation === selectedLocation
          if (!matchesDirect && !matchesSplit && !matchesFrom) return false
        }
        if (selectedLocation === CUSTOM && filters.receivedBy?.length > 0 && !filters.receivedBy.includes(e.fromLocation)) return false
        if (selectedLocation === CUSTOM && filters.belongsTo?.length > 0) {
          const directMatch = filters.belongsTo.includes(e.location)
          const splitMatch  = e.splits?.some((s) => filters.belongsTo.includes(s.location))
          if (!directMatch && !splitMatch) return false
        }
        // Read from the string, not new Date() — see lib/dates.js (timezone bug).
        if (filters.month && isoMonth(e.postingDate) !== Number(filters.month)) return false
        if (filters.year && isoYear(e.postingDate) !== Number(filters.year)) return false
        if (filters.from && e.postingDate < filters.from) return false
        if (filters.to && e.postingDate > filters.to) return false
        if (filters.status && e.status !== filters.status) return false
        if (filters.initials) {
          // Split entries keep initials per location, so match the parent or any split.
          const own = (e.initials || '').trim()
          const inSplits = e.splits?.some((sp) => (sp.initials || '').trim() === filters.initials)
          if (own !== filters.initials && !inSplits) return false
        }
        if (filters.insurance && e.insuranceName !== filters.insurance) return false
        if (!matchesChequeFilters(e, filters)) return false
        if (!matchesSearch(e, filters.search)) return false
        if (!matchesAmount(e, filters.amount)) return false
        return true
      })
      .sort((a, b) => {
        const { key, dir } = sortConfig
        let va = a[key] ?? '', vb = b[key] ?? ''
        if (key === 'amount') { va = Number(va); vb = Number(vb) }
        if (va < vb) return dir === 'asc' ? -1 : 1
        if (va > vb) return dir === 'asc' ? 1 : -1
        return 0
      })
  }, [entries, filters, sortConfig, selectedLocation])

  const PAGE_SIZE = 20
  // No auto-scroll on page change — the top pager means the controls are already
  // in view, and yanking the scroll position was jarring.
  const goToPage = setPage
  const goToTcPage = setTcPage
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const tcTotalPages = Math.max(1, Math.ceil(tcFiltered.length / PAGE_SIZE))
  const tcPaged = tcFiltered.slice((tcPage - 1) * PAGE_SIZE, tcPage * PAGE_SIZE)

  function handleExport() {
    const rows = showTCView ? tcFiltered : filtered
    if (rows.length === 0) return
    const isSpecificLocation = selectedLocation !== ALL && selectedLocation !== CUSTOM
    const locationLabel = selectedLocation === ALL
      ? 'All Locations'
      : selectedLocation === CUSTOM
        ? 'Inter Office Transfers'
        : shortLoc(selectedLocation)
    exportChequesToExcel({
      entries: rows,
      locationLabel,
      isSpecificLocation,
      currentLocation: selectedLocation,
      filters,
      showTCView,
    })
    logActivity({
      action: 'export',
      module: MODULE,
      description: `Exported ${rows.length} ${rows.length === 1 ? 'cheque' : 'cheques'} — ${locationLabel}`,
      metadata: { count: rows.length, location: locationLabel, view: showTCView ? 'transferComplete' : 'active', filters },
    })
  }

  // Stats respond to all filters except match
  const statsEntries = useMemo(() => {
    return entries.filter((e) => {
      if (selectedLocation !== ALL && selectedLocation !== CUSTOM) {
        const matchesDirect = e.location === selectedLocation
        const matchesSplit  = e.splits?.some((s) => s.location === selectedLocation)
        const matchesFrom   = e.fromLocation === selectedLocation
        if (!matchesDirect && !matchesSplit && !matchesFrom) return false
      }
      if (selectedLocation === CUSTOM && filters.receivedBy?.length > 0 && !filters.receivedBy.includes(e.fromLocation)) return false
      if (selectedLocation === CUSTOM && filters.belongsTo?.length > 0) {
        const directMatch = filters.belongsTo.includes(e.location)
        const splitMatch  = e.splits?.some((s) => filters.belongsTo.includes(s.location))
        if (!directMatch && !splitMatch) return false
      }
      // Read from the string, not new Date() — see lib/dates.js (timezone bug).
      if (filters.month && isoMonth(e.postingDate) !== Number(filters.month)) return false
      if (filters.year && isoYear(e.postingDate) !== Number(filters.year)) return false
      if (filters.from && e.postingDate < filters.from) return false
      if (filters.to && e.postingDate > filters.to) return false
      if (filters.status && e.status !== filters.status) return false
      if (filters.initials) {
        const own = (e.initials || '').trim()
        const inSplits = e.splits?.some((sp) => (sp.initials || '').trim() === filters.initials)
        if (own !== filters.initials && !inSplits) return false
      }
      if (filters.insurance && e.insuranceName !== filters.insurance) return false
      if (!matchesChequeFilters(e, filters)) return false
      if (!matchesSearch(e, filters.search)) return false
      if (!matchesAmount(e, filters.amount)) return false
      return true
    })
  }, [entries, selectedLocation, filters.month, filters.year, filters.from, filters.to, filters.status, filters.search, filters.amount, filters.insurance, filters.cheque, filters.bank, filters.receivedBy, filters.belongsTo])

  // For a specific location tab, only count amounts that *belong to* this location (not just received by it)
  function allocatedAmount(e) {
    if (selectedLocation !== ALL && selectedLocation !== CUSTOM) {
      const matchesDirect = e.location === selectedLocation
      const hasSplits     = e.splits?.length > 0
      // entry only matches via fromLocation — received but not yet allocated
      if (!matchesDirect && !hasSplits) return 0
      if (hasSplits) {
        const split = e.splits.find((s) => s.location === selectedLocation)
        return split ? Number(split.amount) : 0
      }
    }
    if (selectedLocation === CUSTOM && filters.belongsTo?.length > 0) {
      if (e.splits?.length > 0) {
        const relevant = e.splits.filter((s) => filters.belongsTo.includes(s.location))
        return relevant.reduce((sum, s) => sum + Number(s.amount || 0), 0)
      }
      return filters.belongsTo.includes(e.location) ? Number(e.amount || 0) : 0
    }
    // ALL tab or CUSTOM with no Belongs To filter: only count entries that have been allocated
    if (e.splits?.length > 0) return e.splits.reduce((sum, s) => sum + Number(s.amount || 0), 0)
    if (!e.location) return 0
    return Number(e.amount || 0)
  }

  const total           = statsEntries.reduce((sum, e) => sum + allocatedAmount(e), 0)
  function effectiveMatch(e) {
    if (selectedLocation !== ALL && selectedLocation !== CUSTOM && e.splits?.length > 0) {
      return e.splits.find((s) => s.location === selectedLocation)?.match || 'No'
    }
    return e.match || 'No'
  }
  const matchedAmount   = statsEntries.filter((e) => effectiveMatch(e) !== 'No').reduce((sum, e) => sum + allocatedAmount(e), 0)
  const unmatchedAmount = statsEntries.filter((e) => effectiveMatch(e) === 'No').reduce((sum, e) => {
    const alloc = allocatedAmount(e)
    // allocatedAmount returns 0 for entries with no location — those amounts are still unresolved.
    // On All/Custom tabs: entry has no location at all.
    // On a specific tab: entry was received here (fromLocation) but hasn't been assigned anywhere yet.
    const isUnallocated = alloc === 0 && !e.location && !(e.splits?.length > 0)
    if (isUnallocated) {
      const receivedHere = selectedLocation !== ALL && selectedLocation !== CUSTOM
        ? e.fromLocation === selectedLocation
        : true
      if (receivedHere) return sum + Number(e.amount || 0)
    }
    return sum + alloc
  }, 0)
  const unmatched       = statsEntries.filter((e) => effectiveMatch(e) === 'No').length
  // Bank received = full payment amounts where this location's bank account received the money
  const bankReceived    = entries
    .filter((e) => {
      if (selectedLocation !== ALL && selectedLocation !== CUSTOM) return e.fromLocation === selectedLocation
      if (filters.receivedBy?.length > 0) return filters.receivedBy.includes(e.fromLocation)
      if (selectedLocation === CUSTOM) return false
      return true
    })
    .reduce((sum, e) => sum + Number(e.amount || 0), 0)
  const uniqueYears      = [...new Set(entries.map((e) => isoYear(e.postingDate)).filter(Boolean))].sort((a, b) => b - a)
  const uniqueInsurers   = [...new Set(entries.map((e) => e.insuranceName).filter(Boolean))].sort()
  // Initials live on the entry and, for split payments, on each split — collect both.
  const uniqueInitials   = [...new Set(
    entries.flatMap((e) => [e.initials, ...(e.splits || []).map((sp) => sp.initials)])
      .map((v) => (v || '').trim())
      .filter(Boolean)
  )].sort()
  const uniqueBanks = useMemo(() => [...new Set(entries.map((e) => e.bankAccount).filter(Boolean))].sort(), [entries])
  const fmt = (n) => (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2 })

  function handleSort(key) {
    setSortConfig((prev) => prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' })
  }

  async function handleNewEntry(formData) {
    try {
      const dupe = chequeKey(formData.chequeNumber, formData.amount)
      const existing = dupe && entries.find((e) => chequeKey(e.chequeNumber, e.amount) === dupe)
      if (existing && !confirm(`Cheque #${existing.chequeNumber} for $${Number(existing.amount).toFixed(2)} is already in the list (deposited ${existing.postingDate || 'no date'}). Add it again anyway?`)) return null
      const saved = await saveCheque({ ...formData, id: undefined }, profile?.email)
      setEntries((prev) => [saved, ...prev])
      if (saved.insuranceName) setAllInsurers((prev) => prev.includes(saved.insuranceName) ? prev : [...prev, saved.insuranceName].sort())
      logActivity({ action: 'create', module: MODULE, description: `Added ${chequeLabel(saved)} — $${Number(formData.amount || 0).toLocaleString()}${formData.insuranceName ? `, ${formData.insuranceName}` : ''}`, metadata: { id: saved.id, amount: formData.amount, location: formData.location } })
      return saved
    } catch (err) {
      // The add window shows this message in its footer.
      throw new Error(/permission|row-level|42501/i.test(err?.message || '')
        ? "You don't have permission to add cheques."
        : `Couldn't save: ${err?.message || 'check your connection.'}`)
    }
  }

  // Persist a partial edit made inline in a table cell. The whole entry is
  // written back (storage.saveEntry sends every column), so we merge the patch
  // onto the current row first. On a location tab, keep the parent `match`
  // consistent with its splits the way the old row editor did.
  async function handleSaveFields(entry, patch) {
    const next = { ...entry, ...patch }
    if (next.splits?.length > 0) {
      const all = next.splits.map((s) => s.match || 'No')
      if (all.every((m) => m === 'Yes')) next.match = 'Yes'
      else if (all.some((m) => m === 'Yes' || m === 'Partial')) next.match = 'Partial'
      else next.match = 'No'
    }
    const saved = await saveCheque(next)
    setEntries((prev) => prev.map((e) => (e.id === saved.id ? saved : e)))
    logActivity({
      action: 'update', module: MODULE,
      description: `Edited ${Object.keys(patch).join(', ')} — ${chequeLabel(entry)}`,
      // `before` lets the activity panel show "Status: Not Posted → Posted"
      // rather than just "set Status to Posted".
      metadata: { id: entry.id, patch, before: Object.fromEntries(Object.keys(patch).map((k) => [k, entry[k] ?? null])) },
    })
  }


  function toggleReceivedBy(full) {
    setFilters((prev) => {
      const cur = prev.receivedBy || []
      return { ...prev, receivedBy: cur.includes(full) ? cur.filter((x) => x !== full) : [...cur, full] }
    })
  }

  function toggleBelongsTo(full) {
    setFilters((prev) => {
      const cur = prev.belongsTo || []
      return { ...prev, belongsTo: cur.includes(full) ? cur.filter((x) => x !== full) : [...cur, full] }
    })
  }

  // The paperclip opens the same cheque window (PDF beside the form) for
  // anyone who can edit; view-only users get the read-only files panel.
  const canEditCheques = can(profile, 'cheque_edit_full') || can(profile, 'cheque_edit_match')
  const openFiles = (entry) => (canEditCheques ? setModalEntry(entry) : setAttachmentsEntry(entry))

  async function handleModalSave(formData) {
    try {
      const previous = entries.find((e) => e.id === formData.id)
      const saved = await saveCheque({ ...formData, id: formData.id })
      setEntries((prev) => prev.map((e) => e.id === saved.id ? saved : e))
      setModalEntry(null)
      // Record which fields actually changed, so the activity panel can say
      // "Amount: $100.00 → $253.20" instead of a generic "edited" line.
      const change = diffEntry(previous, saved, CHEQUE_FIELDS)
      logActivity({
        action: 'update', module: MODULE,
        description: change
          ? `Edited ${Object.keys(change.patch).join(', ')}`
          : 'Saved with no changes',
        metadata: { id: saved.id, ...(change || {}) },
      })
    } catch (err) {
      // The edit window shows this in its footer and stays open.
      throw new Error(/permission|row-level|42501/i.test(err?.message || '')
        ? "You don't have permission to edit this cheque."
        : 'Couldn\'t save. Check your connection.')
    }
  }

  async function handleDelete(id) {
    try {
      const gone = entries.find((e) => e.id === id)
      await deleteCheque(id)
      setEntries((prev) => prev.filter((e) => e.id !== id))
      logActivity({ action: 'delete', module: MODULE, description: `Deleted ${chequeLabel(gone)}`, metadata: { id } })
    } catch (err) {
      alert(`Failed to delete. ${err?.message || 'Check your connection.'}`)
    }
  }

  // Bulk edit. `changes` is the same for every row, so it goes out as a few
  // chunked UPDATEs touching only those columns. Appended notes differ per row
  // and go through a small worker pool instead.
  async function handleEditMany(ids, { changes, notes }) {
    const patch = { ...changes }
    if (notes?.mode === 'replace') patch.notes = notes.text

    // Same rule as a single-row edit: content changes stamp the editor's
    // initials unless initials were set explicitly. Transfer fields carry their
    // own initials, so a transfer-only change doesn't restamp.
    const contentChanged = !!notes || Object.keys(patch).some((k) => k !== 'transferComplete' && k !== 'transferInitials')
    const myInitials = deriveInitials(profile)
    if (contentChanged && !('initials' in patch) && myInitials) patch.initials = myInitials

    const latest = new Map()   // id -> newest saved row
    const failed = new Set()

    if (Object.keys(patch).length) {
      const r = await bulkUpdateCheques(ids, patch)
      r.saved.forEach((row) => latest.set(row.id, row))
      r.failedIds.forEach((id) => failed.add(id))
    }

    if (notes?.mode === 'append') {
      const byId = new Map(entries.map((e) => [e.id, e]))
      const pairs = ids.filter((id) => !failed.has(id)).map((id) => {
        const current = (byId.get(id)?.notes || '').trim()
        return { id, notes: current ? `${current}; ${notes.text}` : notes.text }
      })
      const r = await updateChequeNotesMany(pairs)
      r.saved.forEach((row) => latest.set(row.id, row))
      r.failedIds.forEach((id) => failed.add(id))
    }

    setEntries((prev) => prev.map((e) => latest.get(e.id) || e))

    // `patch` in the metadata is what lets each row's Activity panel show
    // "Status: set to Posted" rather than a generic "bulk updated".
    const loggedPatch = { ...patch }
    if (notes?.mode === 'append') loggedPatch.notes = `(added) ${notes.text}`
    const okIds = ids.filter((id) => !failed.has(id))
    logActivity({
      action: 'update', module: MODULE,
      description: `Bulk updated ${okIds.length} ${okIds.length === 1 ? 'cheque' : 'cheques'} — ${Object.keys(loggedPatch).join(', ')}`,
      metadata: { count: okIds.length, ids: okIds, patch: loggedPatch },
    })

    if (failed.size) {
      alert(`${okIds.length.toLocaleString()} updated, but ${failed.size.toLocaleString()} could not be — you may not have permission for them, or the connection dropped. Refresh to see their current values.`)
    }
  }

  async function handleSaveNotes(id, notes) {
    try {
      await saveChequeNotes(id, notes)
      setEntries((prev) => prev.map((e) => e.id === id ? { ...e, notes } : e))
    } catch {
      alert('Failed to save notes.')
    }
  }

  async function handleTransferComplete(id, initials) {
    try {
      await markChequeTransferComplete(id, initials)
      setEntries((prev) => prev.map((e) => e.id === id ? { ...e, transferComplete: true, transferInitials: initials } : e))
    } catch {
      alert('Failed to mark transfer as complete.')
    }
  }

  async function handleSaveSplit(entryId, splitIdx, changes) {
    try {
      const entry = entries.find((e) => e.id === entryId)
      if (!entry) return
      const updatedSplits = entry.splits.map((s, i) => i === splitIdx ? { ...s, ...changes } : s)
      const allMatches = updatedSplits.map((s) => s.match || 'No')
      let entryMatch = entry.match
      if (allMatches.every((m) => m === 'Yes')) entryMatch = 'Yes'
      else if (allMatches.some((m) => m === 'Yes' || m === 'Partial')) entryMatch = 'Partial'
      else entryMatch = 'No'
      const saved = await saveCheque({ ...entry, splits: updatedSplits, match: entryMatch })
      setEntries((prev) => prev.map((e) => e.id === saved.id ? saved : e))
    } catch {
      alert('Failed to save split. Check your connection.')
    }
  }

  async function handleDeleteMany(ids) {
    try {
      const { deletedIds, failedIds } = await bulkDeleteCheques(ids)
      // Only remove what the database confirmed. A delete blocked by RLS
      // "succeeds" with zero rows, and removing it from screen anyway made rows
      // vanish and then reappear on refresh.
      const gone = new Set(deletedIds)
      setEntries((prev) => prev.filter((e) => !gone.has(e.id)))
      logActivity({ action: 'delete', module: MODULE, description: `Deleted ${deletedIds.length} ${deletedIds.length === 1 ? 'cheque' : 'cheques'}`, metadata: { count: deletedIds.length, ids: deletedIds } })
      if (failedIds.length) {
        alert(`${deletedIds.length.toLocaleString()} deleted, but ${failedIds.length.toLocaleString()} could not be — you may not have permission, or the connection dropped.`)
      }
    } catch {
      alert('Failed to delete. Check your connection.')
    }
  }

  return (
    <div className="min-h-screen futuristic-bg relative">
      <div className="relative z-10">
        <AppHeader />

        {/* Hero */}
        <div className="futuristic-hero">
          <div className="relative w-full px-6 py-10 z-10">
            <div className="max-w-screen-xl mx-auto">
            <div className="flex items-end justify-between gap-4 flex-wrap">
              <div>
                <p className="text-indigo-500 text-xs font-semibold uppercase tracking-widest mb-2">Documents</p>
                <h1 className="text-3xl font-bold text-slate-900 tracking-tight">Insurance Cheques</h1>
                <p className="text-slate-500 text-sm mt-1.5">Add, match and post the cheques insurers send</p>
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  onClick={handleExport}
                  disabled={(showTCView ? tcFiltered : filtered).length === 0}
                  title={(showTCView ? tcFiltered : filtered).length === 0 ? 'Nothing to export' : 'Export the entries currently in view'}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M7.5 7.5 12 3m0 0 4.5 4.5M12 3v13.5"/></svg>
                  Export
                </button>
                {can(profile, 'cheque_add') && (
                  <button
                    onClick={() => setAddOpen(true)}
                    className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15"/>
                    </svg>
                    Add Cheque
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3 mt-8">
              {[
                { label: 'Entries',            value: statsEntries.length.toLocaleString(),             color: 'text-slate-900',    onClick: null,
                  hint: `Every entry matching your filters — the All Entries and Transfer Complete tabs below add up to this. Transfer-complete entries not yet Posted are counted under All Entries. Not narrowed by the Match filter, so Matched and Unmatched can always show both sides.` },
                { label: 'Total Received',     value: loading ? '—' : fmt(bankReceived),                color: 'text-violet-600',      onClick: null,
                  hint: `Full payment amounts received by ${selectedLocation === ALL ? 'each location\'s' : `${selectedLocation.replace('Valley View Dental ', '')}'s`} bank account. Updates only when the location tab changes.` },
                { label: 'Allocated Amount',   value: loading ? '—' : fmt(total),                       color: total < 0 ? 'text-red-600' : 'text-emerald-600', onClick: null,
                  hint: 'Amount allocated to this location. For split payments, only this location\'s share is counted.' },
                { label: 'Matched',            value: `${statsEntries.length - unmatched}`,             color: 'text-emerald-600',  onClick: () => setFilters((f) => ({ ...f, match: f.match === 'Yes' ? '' : 'Yes' })),
                  hint: 'Entries marked as matched/verified. Click to filter.' },
                { label: 'Matched Amount',     value: loading ? '—' : fmt(matchedAmount),               color: 'text-emerald-600',  onClick: () => setFilters((f) => ({ ...f, match: f.match === 'Yes' ? '' : 'Yes' })),
                  hint: 'Total dollar value of matched entries. Click to filter.' },
                { label: 'Unmatched',          value: `${unmatched}`,                                   color: unmatched > 0 ? 'text-red-600' : 'text-emerald-600', onClick: () => setFilters((f) => ({ ...f, match: f.match === 'No' ? '' : 'No' })),
                  hint: 'Entries not yet verified against a claim. Click to filter.' },
                { label: 'Unmatched Amount',   value: loading ? '—' : fmt(unmatchedAmount),             color: unmatchedAmount > 0 ? 'text-red-600' : 'text-emerald-600', onClick: () => setFilters((f) => ({ ...f, match: f.match === 'No' ? '' : 'No' })),
                  hint: 'Total dollar value of unmatched entries. Click to filter.' },
              ].map(({ label, hint, value, color, onClick }) => (
                <div key={label} onClick={onClick} className={`relative glass-card rounded-2xl px-4 py-3.5 ${onClick ? 'cursor-pointer hover:bg-white/90 transition-all' : ''}`}>
                  <div className="flex items-start gap-1 mb-1 min-h-[2rem]">
                    <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-500 leading-tight">{label}</p>
                    {hint && (
                      <div className="relative group/hint ml-auto shrink-0">
                        <svg className="w-3 h-3 text-slate-400 hover:text-slate-600 cursor-help transition-colors" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                          <circle cx="12" cy="12" r="10"/><path strokeLinecap="round" d="M12 16v-4M12 8h.01"/>
                        </svg>
                        <div className="absolute bottom-full right-0 mb-2 w-52 p-2.5 bg-white border border-slate-200 rounded-xl text-[11px] text-slate-700 leading-relaxed opacity-0 group-hover/hint:opacity-100 pointer-events-none transition-opacity duration-150 z-50 shadow-lg">
                          {hint}
                        </div>
                      </div>
                    )}
                  </div>
                  <p className={`text-xl font-bold tabular-nums ${color}`}>{value}</p>
                </div>
              ))}
            </div>
            </div>
          </div>
        </div>

        {/* Tabs + filters — constrained width */}
        <div className="max-w-[1600px] mx-auto px-6 pt-4 space-y-4">
          {loadError && <LoadError message={loadError} />}
          {/* Location tabs */}
          <div className="glass-card rounded-2xl overflow-hidden">
            <div className="flex overflow-x-auto divide-x divide-white/40">
              {/* Custom tab */}
              <button
                onClick={() => setSelectedLocation(CUSTOM)}
                className={`flex-1 min-w-[100px] px-4 py-3 text-sm font-medium whitespace-nowrap transition-all border-b-2 flex items-center justify-center gap-1.5 ${
                  selectedLocation === CUSTOM
                    ? 'border-amber-500 bg-amber-50 text-amber-700'
                    : 'border-transparent text-slate-500 hover:text-slate-700 hover:bg-white/50'
                }`}
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-9.75 0h9.75"/>
                </svg>
                Inter Office Transfers
                {(filters.receivedBy?.length > 0 || filters.belongsTo?.length > 0) && (
                  <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-amber-100 text-amber-700 text-[10px] font-bold">
                    {(filters.receivedBy?.length || 0) + (filters.belongsTo?.length || 0)}
                  </span>
                )}
              </button>
              {/* Standard location tabs */}
              {[{ key: ALL, label: 'All Locations' }, ...LOCATIONS.map((l) => ({ key: l, label: shortLoc(l) }))].map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => setSelectedLocation(key)}
                  className={`flex-1 min-w-[100px] px-4 py-3 text-sm font-medium whitespace-nowrap transition-all border-b-2 ${
                    selectedLocation === key
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                      : 'border-transparent text-slate-500 hover:text-slate-700 hover:bg-white/50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Custom tab — Received By / Belongs To panel */}
          {selectedLocation === CUSTOM && (
            <div className="bg-amber-50/50 border border-amber-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center gap-2">
                <svg className="w-3.5 h-3.5 text-amber-600" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-9.75 0h9.75"/>
                </svg>
                <span className="text-[11px] font-semibold text-amber-600 uppercase tracking-widest">Inter Office Transfers</span>
              </div>
              <div className="flex flex-wrap gap-6">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">Transfer Status</span>
                  <div className="flex gap-1.5">
                    {[{ label: 'Pending', tc: false }, { label: 'Transferred', tc: true }].map(({ label, tc }) => (
                      <button
                        key={label}
                        onClick={() => setShowTCView(tc)}
                        className={`px-2.5 py-1 text-xs rounded-lg border transition-all whitespace-nowrap ${
                          showTCView === tc
                            ? tc
                              ? 'bg-emerald-100 border-emerald-300 text-emerald-700'
                              : 'bg-amber-100 border-amber-300 text-amber-700'
                            : 'bg-white border-slate-200 text-slate-600 hover:text-slate-800 hover:border-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">Received By</span>
                  <div className="flex gap-1.5 flex-wrap">
                    {SHORT_LOCS.map(({ full, short }) => (
                      <button
                        key={full}
                        onClick={() => toggleReceivedBy(full)}
                        className={`px-2.5 py-1 text-xs rounded-lg border transition-all whitespace-nowrap ${
                          (filters.receivedBy || []).includes(full)
                            ? 'bg-violet-100 border-violet-300 text-violet-700'
                            : 'bg-white border-slate-200 text-slate-600 hover:text-slate-800 hover:border-slate-300'
                        }`}
                      >
                        {short}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">Belongs To</span>
                  <div className="flex gap-1.5 flex-wrap">
                    {SHORT_LOCS.map(({ full, short }) => (
                      <button
                        key={full}
                        onClick={() => toggleBelongsTo(full)}
                        className={`px-2.5 py-1 text-xs rounded-lg border transition-all whitespace-nowrap ${
                          (filters.belongsTo || []).includes(full)
                            ? 'bg-violet-100 border-violet-300 text-violet-700'
                            : 'bg-white border-slate-200 text-slate-600 hover:text-slate-800 hover:border-slate-300'
                        }`}
                      >
                        {short}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          <FilterBar filters={filters} onChange={setFilters} uniqueYears={uniqueYears} uniqueInsurers={uniqueInsurers} uniqueInitials={uniqueInitials}
            cheques={{ banks: uniqueBanks }} />
        </div>

        {/* Table — full width */}
        <div className="px-40 pt-4 pb-8 space-y-4">
          {/* View toggle */}
          <div className="flex items-center gap-1 glass-card rounded-xl p-1 self-start w-fit">
            <button
              onClick={() => setShowTCView(false)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all ${
                !showTCView
                  ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              All Entries {!loading && <span className="ml-1 opacity-60">({filtered.length})</span>}
            </button>
            <button
              onClick={() => setShowTCView(true)}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all ${
                showTCView
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z"/>
              </svg>
              Transfer Complete {!loading && <span className="ml-0.5 opacity-60">({tcFiltered.length})</span>}
            </button>
          </div>

          {loading ? (
            <div className="glass-card rounded-2xl flex items-center justify-center py-24">
              <div className="flex flex-col items-center gap-3">
                <div className="w-8 h-8 border-2 border-indigo-500/30 border-t-indigo-400 rounded-full animate-spin" />
                <span className="text-sm text-slate-400">Loading cheques…</span>
              </div>
            </div>
          ) : !showTCView ? (
            <>
              <Pager page={page} totalPages={totalPages} pageSize={PAGE_SIZE} total={filtered.length} onChange={goToPage} />
              <ChequeTable
                entries={paged}
                allEntries={filtered}
                sortConfig={sortConfig}
                onSort={handleSort}
                onOpenFull={setModalEntry}
                onSaveFields={handleSaveFields}
                onDelete={handleDelete}
                onDeleteMany={handleDeleteMany}
                onEditMany={handleEditMany}
                highlightIds={highlightIds}
                isAllLocations={selectedLocation === ALL || selectedLocation === CUSTOM}
                currentLocation={selectedLocation !== ALL && selectedLocation !== CUSTOM ? selectedLocation : null}
                uniqueInsurers={allInsurers}
                canEditFull={can(profile, 'cheque_edit_full')}
                canEditMatch={can(profile, 'cheque_edit_match')}
                canDelete={can(profile, 'cheque_delete')}
                onSaveSplit={handleSaveSplit}
                onSaveNotes={handleSaveNotes}
                showTransferComplete={can(profile, 'cheque_transfer_complete')}
                onTransferComplete={handleTransferComplete}
                onOpenModal={setModalEntry}
                profile={profile}
                attachmentCounts={attachmentCounts}
                onOpenAttachments={openFiles}
                onOpenActivity={setActivityEntry}
              />
              <Pager page={page} totalPages={totalPages} pageSize={PAGE_SIZE} total={filtered.length} onChange={goToPage} />
            </>
          ) : (
            <>
              <Pager page={tcPage} totalPages={tcTotalPages} pageSize={PAGE_SIZE} total={tcFiltered.length} onChange={goToTcPage} />
              {tcFiltered.length === 0 ? (
                <div className="glass-card rounded-2xl flex items-center justify-center py-24">
                  <div className="flex flex-col items-center gap-3 text-center">
                    <svg className="w-8 h-8 text-slate-400" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z"/>
                    </svg>
                    <span className="text-sm text-slate-500">No transfer-complete cheques yet</span>
                    <span className="text-xs text-slate-400">Mark entries as complete from the Inter Office Transfers tab</span>
                  </div>
                </div>
              ) : (
                <ChequeTable
                  entries={tcPaged}
                  allEntries={tcFiltered}
                  sortConfig={sortConfig}
                  onSort={handleSort}
                  onOpenFull={setModalEntry}
                  onSaveFields={handleSaveFields}
                  onDelete={handleDelete}
                  onDeleteMany={handleDeleteMany}
                  onEditMany={handleEditMany}
                  highlightIds={highlightIds}
                  isAllLocations={selectedLocation === ALL || selectedLocation === CUSTOM}
                  currentLocation={selectedLocation !== ALL && selectedLocation !== CUSTOM ? selectedLocation : null}
                  uniqueInsurers={allInsurers}
                  canEditFull={can(profile, 'cheque_edit_full')}
                  canEditMatch={can(profile, 'cheque_edit_match')}
                  canDelete={can(profile, 'cheque_delete')}
                  onSaveSplit={handleSaveSplit}
                  onSaveNotes={handleSaveNotes}
                  showTransferComplete={false}
                  onTransferComplete={handleTransferComplete}
                  onOpenModal={setModalEntry}
                  profile={profile}
                  attachmentCounts={attachmentCounts}
                  onOpenAttachments={openFiles}
                  onOpenActivity={setActivityEntry}
                />
              )}
              <Pager page={tcPage} totalPages={tcTotalPages} pageSize={PAGE_SIZE} total={tcFiltered.length} onChange={goToTcPage} />
            </>
          )}
        </div>
      </div>
      {addOpen && (
        <ChequeModal
          entry={null}
          onSave={handleNewEntry}
          onClose={() => setAddOpen(false)}
          insurers={allInsurers}
          banks={uniqueBanks}
          defaultLocation={selectedLocation !== ALL && selectedLocation !== CUSTOM ? selectedLocation : ''}
          onFilesUploaded={(id, n) => n && setAttachmentCounts((prev) => ({ ...prev, [id]: Math.max(0, (prev[id] || 0) + n) }))}
        />
      )}
      {modalEntry && <ChequeModal insurers={allInsurers} banks={uniqueBanks} entry={modalEntry} onSave={handleModalSave} onClose={() => setModalEntry(null)}
        onFilesUploaded={(id, n) => n && setAttachmentCounts((prev) => ({ ...prev, [id]: Math.max(0, (prev[id] || 0) + n) }))} />}
      {activityEntry && (
        <ActivityPanel
          entryId={activityEntry.id}
          entryLabel={chequeLabel(activityEntry)}
          onClose={() => setActivityEntry(null)}
        />
      )}
      {attachmentsEntry && (
        <AttachmentsPanel
          entryId={attachmentsEntry.id}
          entryDescription={`Cheque #${attachmentsEntry.chequeNumber || '—'}${attachmentsEntry.insuranceName ? ` · ${attachmentsEntry.insuranceName}` : ''}`}
          kind="cheque"
          uploaderEmail={profile?.email}
          onClose={() => setAttachmentsEntry(null)}
          onCountChange={(id, count) => setAttachmentCounts((prev) => ({ ...prev, [id]: count }))}
        />
      )}
    </div>
  )
}
