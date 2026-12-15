'use client'

import { useState, useEffect, useRef } from 'react'
import { LOCATIONS, ACH_STATUSES, shortLocation } from '@/lib/constants'
import { useProfile } from '@/lib/profileContext'
import { deriveInitials } from '@/lib/initials'
import DateInput from './DateInput'
import InsuranceInput from './InsuranceInput'
import Select from './Select'
import { supabase } from '@/lib/supabase'
import { findChequeImage } from '@/lib/chequePages'
import { uploadAttachment, getAttachments, getAttachmentSignedUrl, deleteAttachment } from '@/lib/storage'

// Same rules as the row's attachments panel.
const MAX_MB = 10
const FILE_EXT = ['pdf', 'jpg', 'jpeg', 'png']
function checkFile(f) {
  const ext = (f.name.split('.').pop() || '').toLowerCase()
  if (!FILE_EXT.includes(ext)) return `"${f.name}" isn't a PDF, JPEG or PNG.`
  if (f.size > MAX_MB * 1024 * 1024) return `"${f.name}" is over ${MAX_MB} MB.`
  return ''
}
const kb = (n) => (!n ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

// ─────────────────────────────────────────────────────────────────────────────
// Add / edit one insurance cheque.
//
// Built for batches: "Save & add another" keeps the deposit date, cheque date,
// bank and locations (a deposit is usually one bank, one day, one office),
// clears the rest and puts the cursor back in Cheque #.
//
// onSave(payload) — for a new cheque the page returns the saved row, or null
// when the user backed out of a duplicate warning; it throws with a readable
// message on failure, which is shown here.
// ─────────────────────────────────────────────────────────────────────────────

const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const toCents = (v) => Math.round((Number(v) || 0) * 100)
const money = (c) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const inp = 'w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 outline-none transition-all focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100'
// One height for every single-line box, so rows built from different
// components (text, date, dropdown) line up exactly.
const box = `${inp} h-10`
const dateCls = '[&_input]:h-10 [&_input]:pl-3 [&_input]:text-sm [&_input]:rounded-xl [&_input]:text-slate-900 [&_input]:placeholder:text-slate-400 [&_button]:right-2'
const errRing = 'border-red-300 focus:border-red-400 focus:ring-red-100'

const MATCH = [
  { v: 'Yes',     on: 'bg-emerald-50 border-emerald-300 text-emerald-700' },
  { v: 'Partial', on: 'bg-amber-50 border-amber-300 text-amber-700' },
  { v: 'No',      on: 'bg-red-50 border-red-300 text-red-700' },
]
const STATUS_TONE = {
  'Not Posted':  'bg-slate-100 border-slate-300 text-slate-700',
  'In Progress': 'bg-amber-50 border-amber-300 text-amber-700',
  'Posted':      'bg-indigo-50 border-indigo-300 text-indigo-700',
}

// ── Fill with AI helpers ──────────────────────────────────────────────────────
const AI_LABELS = { chequeNumber: 'Cheque #', amount: 'Amount', chequeDate: 'Cheque date', insuranceName: 'Insurance', fromLocation: 'Received by', location: 'Belongs to' }
const usDate = (iso) => { const [y, m, d] = String(iso).split('-'); return `${m}/${d}/${y}` }

// Prefer the insurer's name as the list already spells it, so filters and
// totals don't split one insurer into two.
function matchInsurer(name, list) {
  const n = name.trim().toLowerCase().replace(/^the\s+/, '')
  const exact = list.find((x) => x.toLowerCase().replace(/^the\s+/, '') === n)
  if (exact) return exact
  const near = list.find((x) => { const l = x.toLowerCase(); return n.length > 3 && l.length > 3 && (l.includes(n) || n.includes(l)) })
  return near || name.trim()
}

// The office the cheque was made out to, from the payee's name and address.
function matchOffice(text) {
  const t = text.toLowerCase()
  if (!t.trim()) return ''
  if (t.includes('alora')) return LOCATIONS.find((l) => /alora/i.test(l)) || ''
  if (t.includes('dentique')) return LOCATIONS.find((l) => /dentique/i.test(l)) || ''
  return LOCATIONS.find((l) => t.includes(shortLocation(l).toLowerCase())) || ''
}

export default function ChequeModal({ entry, onSave, onClose, insurers = [], banks = [], defaultLocation = '', onFilesUploaded }) {
  const profile = useProfile()
  const isEdit = !!entry?.id

  const fresh = (keep = {}) => ({
    postingDate:  keep.postingDate || todayISO(),
    chequeDate:   keep.chequeDate || '',
    chequeNumber: '',
    amount:       '',
    insuranceName: '',
    bankAccount:  keep.bankAccount || '',
    fromLocation: keep.fromLocation ?? defaultLocation,
    location:     keep.location ?? defaultLocation,
    match:        '',
    status:       'Not Posted',
    initials:     deriveInitials(profile) || '',
    notes:        '',
  })

  const [form, setForm] = useState(() => (isEdit ? { ...fresh(), ...entry, amount: entry.amount ?? '' } : fresh()))
  const [isSplit, setIsSplit] = useState(() => Array.isArray(entry?.splits))
  const [splitRows, setSplitRows] = useState(() =>
    entry?.splits?.length
      ? entry.splits.map((s) => ({ ...s, location: s.location || '', amount: String(s.amount ?? '') }))
      : [{ location: '', amount: '' }, { location: '', amount: '' }])
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const [added, setAdded] = useState([])          // cheque #s saved in this sitting
  const [files, setFiles] = useState([])          // picked here; uploaded on save
  const [savedFiles, setSavedFiles] = useState([]) // already on an existing cheque
  const [fileErr, setFileErr] = useState('')
  const [dragging, setDragging] = useState(false)
  const numRef = useRef(null)
  const fileRef = useRef(null)

  // Side-by-side view: a file opens on the left so the details can be read
  // off it while typing. A newly picked file is shown straight from this
  // computer; one already on the cheque through a short-lived signed link.
  useEffect(() => {
    if (!isEdit) return
    getAttachments(entry.id, 'cheque').then(setSavedFiles).catch(() => {})
  }, [isEdit, entry?.id])
  const docs = [
    ...savedFiles.map((a) => ({ key: 's' + a.id, id: a.id, name: a.file_name, size: a.file_size, path: a.file_path, mime: a.mime_type, saved: true })),
    ...files.map((f) => ({ key: 'n' + f.name + f.size, name: f.name, size: f.size, file: f, mime: f.type })),
  ]
  const [viewKey, setViewKey] = useState(null)
  const viewing = docs.find((d) => d.key === viewKey) || docs[0] || null
  const [viewUrl, setViewUrl] = useState('')
  const [viewErr, setViewErr] = useState('')
  useEffect(() => {
    setViewUrl(''); setViewErr('')
    if (!viewing) return
    if (viewing.file) {
      const url = URL.createObjectURL(viewing.file)
      setViewUrl(url)
      return () => URL.revokeObjectURL(url)
    }
    let live = true
    getAttachmentSignedUrl(viewing.path)
      .then((u) => { if (live) setViewUrl(u) })
      .catch(() => { if (live) setViewErr("Couldn't open this file.") })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewing?.key])
  const viewIsPdf = !!viewing && (viewing.mime === 'application/pdf' || /\.pdf$/i.test(viewing.name))
  const split = !!viewing

  // ── Fill with AI ────────────────────────────────────────────────────────
  // Reads the file on the left (page images made in the browser, sent to
  // /api/cheques/read) and fills the empty fields. Anything already typed is
  // left alone. Each value flies from the document to its field.
  const [ai, setAi] = useState({ phase: 'idle' })   // idle | reading | landing | done | error
  const [aiFilled, setAiFilled] = useState(() => new Set())
  const [aiGlow, setAiGlow] = useState(() => new Set())
  const formRef = useRef(null)
  const previewRef = useRef(null)
  const aiBtnRef = useRef(null)
  const aiBusy = ai.phase === 'finding' || ai.phase === 'reading' || ai.phase === 'landing'
  const [aiHint, setAiHint] = useState(false)       // "attach the PDF first" popup
  useEffect(() => {
    if (!aiHint) return
    const t = setTimeout(() => setAiHint(false), 5000)
    return () => clearTimeout(t)
  }, [aiHint])
  useEffect(() => { if (files.length || savedFiles.length) setAiHint(false) }, [files.length, savedFiles.length])

  function landValue(key, value) {
    setForm((f) => (String(f[key] ?? '').trim() ? f : { ...f, [key]: value }))
    setErrors((e) => (e[key] ? { ...e, [key]: '' } : e))
    setAiFilled((cur) => new Set(cur).add(key))
    setAiGlow((cur) => new Set(cur).add(key))
    setTimeout(() => setAiGlow((cur) => { const n = new Set(cur); n.delete(key); return n }), 1500)
  }

  // A small chip carrying the value, from the document to the field.
  function fly(label, from, to, delay) {
    return new Promise((resolve) => {
      setTimeout(() => {
        const chip = document.createElement('div')
        chip.textContent = label
        chip.className = 'pointer-events-none fixed z-[80] whitespace-nowrap rounded-lg bg-gradient-to-r from-violet-600 to-indigo-600 px-2.5 py-1 text-xs font-semibold text-white shadow-lg shadow-violet-400/50 ring-2 ring-white/70'
        const sx = from.left + from.width * (0.25 + Math.random() * 0.5)
        const sy = from.top + from.height * (0.3 + Math.random() * 0.4)
        const tx = to.left + 12, ty = to.top + to.height / 2 - 12
        chip.style.left = sx + 'px'; chip.style.top = sy + 'px'
        document.body.appendChild(chip)
        const dx = tx - sx, dy = ty - sy
        const anim = chip.animate([
          { transform: 'translate(0,0) scale(.4)', opacity: 0 },
          { transform: `translate(${dx * 0.08}px, ${dy * 0.08 - 18}px) scale(1.08)`, opacity: 1, offset: 0.18 },
          { transform: `translate(${dx * 0.55}px, ${dy * 0.55 - Math.min(90, Math.abs(dx) * 0.18)}px) scale(1)`, opacity: 1, offset: 0.6 },
          { transform: `translate(${dx}px, ${dy}px) scale(.85)`, opacity: 0.2 },
        ], { duration: 760, easing: 'cubic-bezier(.3,.6,.25,1)', fill: 'forwards' })
        anim.onfinish = () => { chip.remove(); resolve() }
        anim.oncancel = () => { chip.remove(); resolve() }
      }, delay)
    })
  }

  async function fillWithAI() {
    if (aiBusy) return
    if (!viewing) { setAiHint(true); return }
    setAi({ phase: 'finding' })
    try {
      let blob = viewing.file
      if (!blob) {
        if (!viewUrl) throw Object.assign(new Error('The file is still opening. Try again in a moment.'), { friendly: true })
        const r = await fetch(viewUrl)
        if (!r.ok) throw Object.assign(new Error("Couldn't open this file to read it."), { friendly: true })
        blob = await r.blob()
      }
      // Only the cheque, cropped out here, goes to the AI. Never the EOB lines.
      const { image, reason } = await findChequeImage(blob, { name: viewing.name, type: viewing.mime })
      if (!image) throw Object.assign(new Error(NO_CHEQUE[reason] || NO_CHEQUE['not-found']), { friendly: true })
      const images = [image]
      setAi({ phase: 'reading', crop: image })

      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/cheques/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
        body: JSON.stringify({ images }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw Object.assign(new Error(json.error || "The AI couldn't read this one. Fill it in by hand, or try again."), { friendly: true, limit: json.code === 'limit' })
      const f = json.fields || {}

      const office = matchOffice(`${f.payeeName || ''} ${f.payeeAddress || ''}`)
      const found = {
        chequeNumber: f.chequeNumber ? [f.chequeNumber, '#' + f.chequeNumber] : null,
        amount: f.amount != null ? [String(f.amount), money(toCents(f.amount))] : null,
        chequeDate: f.chequeDate ? [f.chequeDate, usDate(f.chequeDate)] : null,
        insuranceName: f.insuranceName ? [matchInsurer(f.insuranceName, insurers), matchInsurer(f.insuranceName, insurers)] : null,
        fromLocation: office ? [office, shortLocation(office)] : null,
        location: office && !isSplit ? [office, shortLocation(office)] : null,
      }
      const isEmpty = (k) => !String(form[k] ?? '').trim()
      const toFill = Object.entries(found).filter(([k, v]) => v && isEmpty(k))
      const kept = Object.entries(found).filter(([k, v]) => v && !isEmpty(k) && String(form[k]) !== String(v[0])).map(([k]) => AI_LABELS[k])
      const missing = ['chequeNumber', 'amount', 'chequeDate', 'insuranceName'].filter((k) => !found[k]).map((k) => AI_LABELS[k])

      if (f.found === false && !toFill.length) {
        setAi({ phase: 'error', msg: "No paper cheque was found in this file (it may be an electronic payment). Fill it in by hand." })
        return
      }

      setAi({ phase: 'landing' })
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const srcEl = previewRef.current?.offsetParent ? previewRef.current : aiBtnRef.current
      const from = srcEl?.getBoundingClientRect()
      await Promise.all(toFill.map(([k, [value, label]], i) => {
        const target = formRef.current?.querySelector(`[data-ai="${k}"]`)
        const to = target?.getBoundingClientRect()
        const visible = to && to.bottom > 0 && to.top < window.innerHeight && to.height > 0
        if (reduce || !from || !visible) { landValue(k, value); return Promise.resolve() }
        return fly(label, from, to, i * 130).then(() => landValue(k, value))
      }))
      setAi({ phase: 'done', count: toFill.length, kept, missing })
    } catch (err) {
      setAi({ phase: 'error', limit: !!err?.limit, msg: err?.friendly ? err.message : "Couldn't read this file. Fill it in by hand, or try again." })
    }
  }

  const [removing, setRemoving] = useState(null)
  async function removeSaved(d) {
    if (!confirm(`Delete "${d.name}" from this cheque? This can't be undone.`)) return
    setRemoving(d.key); setFileErr('')
    try {
      await deleteAttachment(d.id, d.path, 'cheque')
      setSavedFiles((cur) => cur.filter((a) => a.id !== d.id))
      onFilesUploaded?.(entry.id, -1)
    } catch (err) {
      setFileErr(/permission|row-level|42501/i.test(err?.message || '')
        ? "You don't have permission to delete files."
        : `Couldn't delete "${d.name}". Check your connection.`)
    } finally {
      setRemoving(null)
    }
  }

  function addFiles(list) {
    const picked = Array.from(list || [])
    const bad = picked.map(checkFile).find(Boolean)
    setFileErr(bad || '')
    const ok = picked.filter((f) => !checkFile(f))
    setFiles((cur) => {
      const fresh = ok.filter((f) => !cur.some((c) => c.name === f.name && c.size === f.size))
      if (fresh.length) setViewKey('n' + fresh[0].name + fresh[0].size)   // show the file just added
      return [...cur, ...fresh]
    })
  }

  useEffect(() => { numRef.current?.focus() }, [])

  // Freeze the page behind the window. The scrollbar's width is added back as
  // padding so the page doesn't jump sideways when the bar disappears.
  useEffect(() => {
    const { body, documentElement: html } = document
    const prev = { overflow: body.style.overflow, paddingRight: body.style.paddingRight }
    const bar = window.innerWidth - html.clientWidth
    body.style.overflow = 'hidden'
    if (bar > 0) body.style.paddingRight = `${bar}px`
    return () => { body.style.overflow = prev.overflow; body.style.paddingRight = prev.paddingRight }
  }, [])
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !saving) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [saving, onClose])

  function set(k, v) {
    if (aiFilled.has(k)) setAiFilled((cur) => { const n = new Set(cur); n.delete(k); return n })
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => (e[k] || (k === 'amount' && e.splits) ? { ...e, [k]: '', splits: k === 'amount' ? '' : e.splits } : e))
    setFailure('')
  }

  // ── Split allocation ────────────────────────────────────────────────────
  const filled   = isSplit ? splitRows.filter((r) => r.location && r.amount !== '') : []
  const splitC   = filled.reduce((s, r) => s + toCents(r.amount), 0)
  const amountC  = toCents(form.amount)
  const splitOk  = filled.length > 1 && splitC === amountC
  const setSplit = (i, k, v) => { setSplitRows((rows) => rows.map((r, j) => (j === i ? { ...r, [k]: v } : r))); setErrors((e) => ({ ...e, splits: '' })) }

  function validate() {
    const e = {}
    if (!String(form.chequeNumber || '').trim()) e.chequeNumber = 'Enter the cheque number'
    if (form.amount === '' || Number.isNaN(Number(form.amount))) e.amount = 'Enter the amount'
    if (!form.postingDate) e.postingDate = 'Pick the deposit date'
    if (isSplit) {
      const locs = filled.map((r) => r.location)
      if (filled.length === 1) e.splits = 'A split needs two or more offices — or turn Split off.'
      else if (new Set(locs).size !== locs.length) e.splits = 'The same office is listed twice.'
      else if (filled.length > 1 && splitC !== amountC) {
        const d = amountC - splitC
        e.splits = d > 0 ? `${money(d)} of the cheque isn't allocated yet.` : `The split is ${money(-d)} more than the cheque.`
      }
    }
    return e
  }

  async function submit(another) {
    if (saving) return
    const e = validate()
    if (Object.keys(e).length) { setErrors(e); if (e.chequeNumber) numRef.current?.focus(); return }
    const splits = isSplit
      ? filled.map((r) => ({
          ...r,
          location: r.location,
          amount: Number(r.amount),
          match: r.match || null,
          status: r.status || 'Not Posted',
          initials: (r.initials || '').trim() || null,
          notes: (r.notes || '').trim() || null,
        }))
      : null
    // A split cheque's own Match/Status are worked out from its offices,
    // the same rule the ACH table uses.
    let rollup = {}
    if (splits) {
      const m = splits.map((x) => x.match || 'No')
      const st = splits.map((x) => x.status)
      rollup = {
        match: m.every((x) => x === 'Yes') ? 'Yes' : m.some((x) => x === 'Yes' || x === 'Partial') ? 'Partial' : 'No',
        status: st.every((x) => x === 'Posted') ? 'Posted' : st.some((x) => x === 'Posted' || x === 'In Progress') ? 'In Progress' : 'Not Posted',
      }
    }
    const payload = {
      ...form,
      id: entry?.id,
      chequeNumber: String(form.chequeNumber).trim(),
      insuranceName: (form.insuranceName || '').trim(),
      bankAccount: (form.bankAccount || '').trim(),
      amount: Number(form.amount),
      location: isSplit ? '' : form.location,
      splits,
      ...rollup,
    }
    setSaving(true); setFailure('')
    // Editing: the cheque already exists, so new files go up first — the page
    // closes this window as soon as the save lands.
    if (isEdit && files.length) {
      const left = [...files]
      try {
        while (left.length) {
          const up = await uploadAttachment(entry.id, left[0], profile?.email, 'cheque')
          left.shift()
          setSavedFiles((cur) => [...cur, up])
          onFilesUploaded?.(entry.id, 1)
        }
        setFiles([])
      } catch (err) {
        setFiles(left)
        setFailure(`A file didn't upload (${err?.message || 'connection'}), so nothing was saved yet. Try again.`)
        setSaving(false)
        return
      }
    }
    try {
      const saved = await onSave(payload)
      if (isEdit) return                                  // the page closes it
      if (!saved) return                                  // backed out of a duplicate

      // The cheque is in; now its files. A failed upload doesn't undo the
      // cheque — it says so and keeps the window open.
      if (files.length) {
        let done = 0
        try {
          for (const f of files) { await uploadAttachment(saved.id, f, profile?.email, 'cheque'); done++ }
        } catch (err) {
          onFilesUploaded?.(saved.id, done)
          // Clear the form so pressing Add again can't save the cheque twice.
          setFiles([]); setForm(fresh(form)); setIsSplit(false)
          setFailure(`Cheque #${saved.chequeNumber} was saved, but ${files.length - done === 1 ? 'its file' : `${files.length - done} files`} didn't upload (${err?.message || 'connection'}). Close this and attach from the 📎 on its row.`)
          setAdded((a) => [...a, saved.chequeNumber])
          return
        }
        onFilesUploaded?.(saved.id, done)
      }

      if (another) {
        setFiles([]); setFileErr('')
        setAi({ phase: 'idle' }); setAiFilled(new Set()); setAiGlow(new Set())
        setAdded((a) => [...a, saved.chequeNumber])
        setForm(fresh(form))
        setIsSplit(false)
        setSplitRows([{ location: '', amount: '' }, { location: '', amount: '' }])
        setErrors({})
        setTimeout(() => numRef.current?.focus(), 0)
      } else {
        onClose()
      }
    } catch (err) {
      setFailure(err?.message || 'Could not save. Check your connection.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* No backdrop blur: redrawing a blurred page under a scrolling panel is what made scrolling stutter. */}
      <div className="absolute inset-0 bg-slate-900/50" onClick={saving ? undefined : onClose} />

      <form
        ref={formRef}
        onSubmit={(e) => { e.preventDefault(); submit(false) }}
        className={`relative z-10 w-full ${split ? 'max-w-[1400px] h-[94vh]' : 'max-w-2xl max-h-[92vh]'} flex flex-col transition-[max-width] duration-200 overflow-hidden rounded-2xl bg-white shadow-2xl shadow-indigo-900/10 ring-1 ring-slate-200`}
      >
        {/* Header */}
        <div className="flex items-start gap-3 px-6 pt-5 pb-4 border-b border-slate-100">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-md shadow-indigo-200">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24"><rect x="2.5" y="6" width="19" height="12" rx="2"/><path strokeLinecap="round" d="M6 14h5M15 10h3M6 10h4"/></svg>
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-slate-900">{isEdit ? `Edit cheque #${entry.chequeNumber || ''}` : 'Add a cheque'}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isEdit ? 'Change any detail and save.' : 'Cheque #, amount and deposit date are required.'}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close"
            className="p-1.5 -mr-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
        {split && (
          <div className="hidden lg:flex w-[56%] shrink-0 flex-col border-r border-slate-200 bg-slate-100">
            <div className="flex items-center gap-1 px-3 py-2 border-b border-slate-200 bg-white/70 overflow-x-auto">
              {docs.map((d) => (
                <button key={d.key} type="button" onClick={() => setViewKey(d.key)} title={d.name}
                  className={`max-w-[220px] truncate px-2.5 py-1 text-xs rounded-lg transition-colors ${d.key === viewing.key ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-200'}`}>
                  {d.name}
                </button>
              ))}
              <div className="ml-auto flex shrink-0 items-center gap-2 pl-2">
                {viewUrl && <a href={viewUrl} target="_blank" rel="noopener noreferrer"
                  className="px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-indigo-700">Open in new tab ↗</a>}
              </div>
            </div>
            <div ref={previewRef} className="relative flex flex-1 min-h-0 flex-col">
            {!viewUrl && (
              <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
                {viewErr || <span className="h-5 w-5 rounded-full border-2 border-indigo-200 border-t-indigo-500 animate-spin" />}
              </div>
            )}
            {viewUrl && (viewIsPdf
              ? <iframe key={viewUrl} src={`${viewUrl}#view=FitH`} title={viewing.name} className="flex-1 w-full bg-white" />
              : <div className="flex-1 overflow-auto p-4"><img src={viewUrl} alt={viewing.name} className="mx-auto max-w-full rounded-lg shadow" /></div>)}
            {ai.phase === 'finding' && <FindOverlay />}
            {ai.phase === 'reading' && <ScanOverlay crop={ai.crop} />}
            </div>
          </div>
        )}
        <div className="flex-1 min-w-0 min-h-0 overflow-y-auto overscroll-contain px-6 py-5 space-y-6 [scrollbar-gutter:stable] [-webkit-overflow-scrolling:touch]">
          {added.length > 0 && (
            <div className="flex items-center gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
              <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5"/></svg>
              <span>
                Saved {added.length === 1 ? 'cheque' : `${added.length} cheques`}: <b className="font-mono">#{added.slice(-3).join(', #')}</b>{added.length > 3 && ' …'}. Ready for the next one.
              </span>
            </div>
          )}

          <AiBanner ai={ai} onDismiss={() => setAi({ phase: 'idle' })} />

          {/* The cheque file — on both add and edit */}
          {(
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <SectionTitle>Cheque file</SectionTitle>
                {/* With no file yet, the button asks for one; once attached it moves under the file. */}
                {docs.length === 0 && (
                  <div className="relative">
                    <AiButton btnRef={aiBtnRef} onClick={fillWithAI} busy={aiBusy} disabled={saving} />
                    {aiHint && (
                      <AttachFirstPopup
                        onPick={() => { setAiHint(false); fileRef.current?.click() }}
                        onClose={() => setAiHint(false)}
                      />
                    )}
                  </div>
                )}
              </div>
              <div
                onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files) }}
                onClick={() => fileRef.current?.click()}
                className={`flex cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed px-4 py-3 transition-colors ${dragging ? 'border-indigo-400 bg-indigo-50/60' : aiHint ? 'border-violet-400 bg-violet-50/70 animate-pulse' : 'border-slate-200 hover:border-indigo-300 hover:bg-slate-50'}`}
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                  <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m18.375 12.739-7.693 7.693a4.5 4.5 0 0 1-6.364-6.364l10.94-10.94A3 3 0 1 1 19.5 7.372L8.552 18.32m.009-.01-.01.01m5.699-9.941-7.81 7.81a1.5 1.5 0 0 0 2.112 2.13"/></svg>
                </div>
                <div className="min-w-0">
                  <p className="text-sm text-slate-700"><span className="font-medium text-indigo-600">Attach the cheque PDF</span> or drop it here</p>
                  <p className="text-[11px] text-slate-400">PDF, JPEG or PNG · up to {MAX_MB} MB · uploads when you save</p>
                </div>
                <input ref={fileRef} type="file" multiple accept=".pdf,.jpg,.jpeg,.png" className="hidden"
                  onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
              </div>
              {fileErr && <p className="text-[11px] font-medium text-red-600">{fileErr}</p>}
              {docs.length > 0 && (
                <ul className="space-y-1">
                  {docs.map((f) => (
                    <li key={f.key} className="flex items-center gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs">
                      <span className="rounded bg-red-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-red-600">{(f.name.split('.').pop() || '').slice(0, 4)}</span>
                      <button type="button" onClick={() => setViewKey(f.key)} title={`Show ${f.name}`}
                        className={`min-w-0 flex-1 truncate text-left hover:text-indigo-700 ${f.key === viewing?.key ? 'font-medium text-indigo-700' : 'text-slate-700'}`}>{f.name}</button>
                      {f.key === viewing?.key && <span className="hidden lg:inline shrink-0 text-[10px] font-medium text-indigo-500">showing</span>}
                      <span className="shrink-0 text-slate-400 tabular-nums">{kb(f.size)}</span>
                      {f.saved
                        ? <>
                            <span className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700" title="Already saved on this cheque">Saved</span>
                            <button type="button" onClick={() => removeSaved(f)} disabled={removing === f.key || saving} aria-label={`Delete ${f.name}`} title="Delete this file"
                              className="p-0.5 text-slate-400 hover:text-red-500 disabled:opacity-40">
                              {removing === f.key
                                ? <span className="block h-3.5 w-3.5 rounded-full border-2 border-slate-200 border-t-red-500 animate-spin" />
                                : <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"/></svg>}
                            </button>
                          </>
                        : <button type="button" onClick={() => setFiles((cur) => cur.filter((x) => x !== f.file))} aria-label={`Remove ${f.name}`}
                            className="p-0.5 text-slate-400 hover:text-red-500">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>
                          </button>}
                    </li>
                  ))}
                </ul>
              )}
              {docs.length > 0 && (
                <div className="ai-pop flex items-center gap-3 rounded-xl border border-violet-200 bg-gradient-to-r from-violet-50 via-indigo-50 to-sky-50 px-3.5 py-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-violet-600 shadow-sm ring-1 ring-violet-100">
                    <Sparkle className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-violet-900">Fill in the details from {docs.length > 1 ? 'the file showing' : 'this file'}</p>
                    <p className="text-[11px] text-violet-700/80">Cheque #, amount, date, insurer and office. Only the cheque is shared with the AI.</p>
                  </div>
                  <AiButton btnRef={aiBtnRef} onClick={fillWithAI} busy={aiBusy} disabled={saving || !viewUrl} />
                </div>
              )}
            </section>
          )}

          {/* The cheque */}
          <section className="space-y-3">
            <SectionTitle>The cheque</SectionTitle>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr] gap-3">
              <Field ai={aiFilled.has('chequeNumber')} glow={aiGlow.has('chequeNumber')} aiKey="chequeNumber" label="Cheque #" required error={errors.chequeNumber}>
                <input ref={numRef} value={form.chequeNumber || ''} onChange={(e) => set('chequeNumber', e.target.value)}
                  placeholder="e.g. 004512873" maxLength={64} autoComplete="off"
                  className={`${box} font-mono tracking-wide ${errors.chequeNumber ? errRing : ''}`} />
              </Field>
              <Field ai={aiFilled.has('amount')} glow={aiGlow.has('amount')} aiKey="amount" label="Amount" required error={errors.amount}>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base font-semibold text-slate-400">$</span>
                  <input type="number" step="0.01" inputMode="decimal" value={form.amount} onChange={(e) => set('amount', e.target.value)}
                    onWheel={(e) => e.target.blur()} placeholder="0.00"
                    className={`${box} pl-7 text-base font-semibold tabular-nums text-slate-900 ${errors.amount ? errRing : ''}`} />
                </div>
              </Field>
            </div>
            <Field ai={aiFilled.has('insuranceName')} glow={aiGlow.has('insuranceName')} aiKey="insuranceName" label="Insurance">
              <InsuranceInput value={form.insuranceName || ''} onChange={(v) => set('insuranceName', v)} options={insurers}
                placeholder="Pick or type the insurer" className={box} />
            </Field>
          </section>

          {/* Dates & bank */}
          <section className="space-y-3">
            <SectionTitle>Dates &amp; bank</SectionTitle>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Deposit date" required error={errors.postingDate} hint="When it went into the bank">
                <DateInput value={form.postingDate} onChange={(v) => set('postingDate', v)} className={dateCls} />
              </Field>
              <Field ai={aiFilled.has('chequeDate')} glow={aiGlow.has('chequeDate')} aiKey="chequeDate" label="Cheque date" hint="Printed on the cheque">
                <DateInput value={form.chequeDate || ''} onChange={(v) => set('chequeDate', v)} placeholder="optional" className={dateCls} />
              </Field>
              <Field label="Bank account" hint="Where it was deposited">
                <InsuranceInput value={form.bankAccount || ''} onChange={(v) => set('bankAccount', v)} options={banks}
                  placeholder="e.g. Chase 4821" className={box} />
              </Field>
            </div>
          </section>

          {/* Offices */}
          <section className="space-y-3">
            <SectionTitle>Offices</SectionTitle>
            <Field ai={aiFilled.has('fromLocation')} glow={aiGlow.has('fromLocation')} aiKey="fromLocation" label="Received by">
              <Chips value={form.fromLocation} onChange={(v) => set('fromLocation', v)} />
            </Field>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="flex items-center gap-1.5"><Label>Belongs to</Label>{aiFilled.has('location') && <AiBadge />}</span>
                <button type="button" onClick={() => { setIsSplit((s) => !s); setErrors((e) => ({ ...e, splits: '' })) }}
                  className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 hover:text-slate-800">
                  <span className={`relative h-4 w-7 rounded-full transition-colors ${isSplit ? 'bg-indigo-500' : 'bg-slate-300'}`}>
                    <span className={`absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${isSplit ? 'translate-x-3' : ''}`} />
                  </span>
                  Split across offices
                </button>
              </div>
              {!isSplit ? (
                <div data-ai="location" className={aiGlow.has('location') ? 'ai-glow' : ''}>
                  <Chips value={form.location} onChange={(v) => set('location', v)} />
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                  {splitRows.map((r, i) => (
                    <div key={i} className="rounded-lg border border-slate-200 bg-white p-2 space-y-2">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 min-w-0">
                        <Select full size="lg" value={r.location} onChange={(v) => setSplit(i, 'location', v)} placeholder="Office…"
                          options={LOCATIONS.map((l) => ({ value: l, label: shortLocation(l) }))} />
                      </div>
                      <div className="relative w-32 shrink-0">
                        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">$</span>
                        <input type="number" step="0.01" value={r.amount} onChange={(e) => setSplit(i, 'amount', e.target.value)}
                          onWheel={(e) => e.target.blur()} placeholder="0.00" className={`${box} pl-6 tabular-nums`} />
                      </div>
                      <button type="button" disabled={splitRows.length <= 2}
                        onClick={() => setSplitRows((rows) => rows.filter((_, j) => j !== i))}
                        className="p-1 text-slate-400 hover:text-red-500 disabled:opacity-0 transition-colors" aria-label="Remove office">
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>
                      </button>
                    </div>
                    {/* This office's own reconciliation */}
                    <div className="grid grid-cols-[1fr_1.3fr_4.5rem_2fr] gap-1.5 pr-6">
                      <Select full size="sm" value={r.match || ''} onChange={(v) => setSplit(i, 'match', v)} placeholder="Match…"
                        options={MATCH.map((m) => ({ value: m.v, label: m.v }))} />
                      <Select full size="sm" value={r.status || 'Not Posted'} onChange={(v) => setSplit(i, 'status', v || 'Not Posted')} placeholder=""
                        options={ACH_STATUSES.map((st) => ({ value: st, label: st }))} />
                      <input value={r.initials || ''} onChange={(e) => setSplit(i, 'initials', e.target.value.toUpperCase())} maxLength={10}
                        placeholder="Init." title="Initials for this office" className={`${inp} h-8 py-0 px-2 text-xs uppercase text-center`} />
                      <input value={r.notes || ''} onChange={(e) => setSplit(i, 'notes', e.target.value)} maxLength={2000}
                        placeholder="Note for this office" title="Notes for this office" className={`${inp} h-8 py-0 px-2 text-xs`} />
                    </div>
                    </div>
                  ))}
                  <div className="flex items-center justify-between pt-1">
                    <button type="button" onClick={() => setSplitRows((rows) => [...rows, { location: '', amount: '' }])}
                      className="text-xs font-medium text-indigo-600 hover:text-indigo-800">+ Add office</button>
                    {amountC > 0 && filled.length > 0 && (
                      <span className={`text-xs font-medium tabular-nums ${splitOk ? 'text-emerald-600' : 'text-amber-700'}`}>
                        {splitOk ? '✓ ' : ''}{money(splitC)} of {money(amountC)}
                      </span>
                    )}
                  </div>
                  {errors.splits && <p className="text-[11px] font-medium text-red-600">{errors.splits}</p>}
                </div>
              )}
            </div>
          </section>

          {/* Reconciliation */}
          <section className="space-y-3">
            <SectionTitle>Reconciliation</SectionTitle>
            {/* Match | Status on one row; each control fills its column with
                equal-width buttons, so nothing wraps however narrow it gets. */}
            {isSplit ? (
              <p className="rounded-xl bg-indigo-50/60 border border-indigo-100 px-3 py-2 text-xs text-indigo-800">
                This cheque is split, so Match and Status are set for each office above. The cheque's overall Match and Status are worked out from them.
              </p>
            ) : (
            <div className="grid grid-cols-1 sm:grid-cols-[2fr_3fr] gap-3">
              <Field label="Match">
                <Segmented value={form.match} onChange={(v) => set('match', v)}
                  options={MATCH.map((m) => ({ value: m.v, on: m.on }))} allowClear />
              </Field>
              <Field label="Status">
                <Segmented value={form.status} onChange={(v) => set('status', v)}
                  options={ACH_STATUSES.map((s) => ({ value: s, on: STATUS_TONE[s] }))} />
              </Field>
            </div>
            )}
            <div className="grid grid-cols-[6.5rem_1fr] gap-3">
              <Field label="Initials">
                <input value={form.initials || ''} onChange={(e) => set('initials', e.target.value.toUpperCase())} maxLength={10}
                  placeholder="JD" className={`${box} uppercase text-center font-semibold tracking-wider`} />
              </Field>
              <Field label="Notes">
                <textarea value={form.notes || ''} onChange={(e) => set('notes', e.target.value)} rows={1} maxLength={4000}
                  placeholder="Anything to know about this cheque…" className={`${inp} min-h-10 resize-y leading-5`} />
              </Field>
            </div>
          </section>
        </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50/60">
          {failure
            ? <p className="mr-auto text-xs font-medium text-red-600">{failure}</p>
            : aiFilled.size > 0
            ? <p className="ai-pop mr-auto flex items-center gap-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-xs font-medium text-amber-900">
                <svg className="w-4 h-4 shrink-0 text-amber-500" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z"/></svg>
                Please re-check the {aiFilled.size === 1 ? 'field' : `${aiFilled.size} fields`} marked <span className="inline-flex items-center gap-0.5 rounded bg-violet-100 px-1 text-[9px] font-bold text-violet-700">✦ AI</span> against the cheque before saving.
              </p>
            : <p className="mr-auto text-[11px] text-slate-400 hidden sm:block">Enter to save · Esc to close</p>}
          <button type="button" onClick={onClose} disabled={saving}
            className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900 rounded-xl hover:bg-slate-100 transition-colors">
            {added.length ? 'Done' : 'Cancel'}
          </button>
          {!isEdit && (
            <button type="button" onClick={() => submit(true)} disabled={saving}
              className="px-4 py-2 text-sm font-medium text-indigo-700 bg-white border border-indigo-200 hover:bg-indigo-50 rounded-xl transition-colors disabled:opacity-50">
              Save &amp; add another
            </button>
          )}
          <button type="submit" disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-xl shadow-md shadow-indigo-200 transition-all disabled:opacity-50">
            {saving && <span className="h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />}
            {isEdit ? 'Save changes' : 'Add cheque'}
          </button>
        </div>
      </form>
    </div>
  )
}

// Why nothing was sent: the cheque couldn't be cropped out on its own, and the
// whole page (with patient details) is never sent instead.
const NO_CHEQUE = {
  scan: "Couldn't find the cheque on this scan (it may be faint, tilted, or an electronic payment). Fill it in by hand.",
  'not-found': "No paper cheque was found in this file (it may be an electronic payment). Fill it in by hand.",
}

function SectionTitle({ children }) {
  return <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">{children}</p>
}

function Label({ children, required }) {
  return (
    <span className="block whitespace-nowrap text-[11px] font-semibold text-slate-600">
      {children}{required && <span className="text-red-400 ml-0.5">*</span>}
    </span>
  )
}

function Field({ label, required, error, hint, children, aiKey, ai, glow }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5"><Label required={required}>{label}</Label>{ai && <AiBadge />}</div>
      <div data-ai={aiKey} className={glow ? 'ai-glow' : undefined}>{children}</div>
      {/* Hints sit under the box, so labels stay on one line and the row lines up. */}
      {error
        ? <p className="mt-1 text-[11px] font-medium text-red-600">{error}</p>
        : hint && <p className="mt-1 text-[10.5px] leading-tight text-slate-400">{hint}</p>}
    </div>
  )
}

// One-click office picker. Clicking the selected office clears it.
function Chips({ value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {LOCATIONS.map((l) => {
        const on = value === l
        return (
          <button key={l} type="button" onClick={() => onChange(on ? '' : l)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-all ${on ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-700'}`}>
            {shortLocation(l)}
          </button>
        )
      })}
    </div>
  )
}

function Segmented({ value, onChange, options, allowClear }) {
  return (
    <div className="grid h-10 gap-1 rounded-xl bg-slate-100 p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => {
        const on = value === o.value
        return (
          <button key={o.value} type="button" onClick={() => onChange(on && allowClear ? '' : o.value)}
            className={`h-8 min-w-0 truncate px-2 text-xs font-semibold rounded-lg border transition-all whitespace-nowrap ${on ? o.on : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            {o.value}
          </button>
        )
      })}
    </div>
  )
}

// ── Fill with AI pieces ──────────────────────────────────────────────────────
const Sparkle = ({ className = 'w-3.5 h-3.5' }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9L12 2.5z" />
    <path d="M19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8L19 15z" opacity=".7" />
  </svg>
)

function AiButton({ onClick, busy, disabled, btnRef }) {
  return (
    <button ref={btnRef} type="button" onClick={onClick} disabled={disabled || busy}
      title="Read the cheque in this file and fill in the details"
      className="group relative inline-flex h-8 items-center gap-1.5 overflow-hidden rounded-lg bg-gradient-to-r from-violet-600 via-indigo-600 to-sky-500 px-3.5 text-xs font-semibold text-white shadow-md shadow-violet-400/40 ring-1 ring-white/20 transition-all hover:shadow-lg hover:shadow-violet-400/60 hover:brightness-110 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-60">
      {!busy && <span className="ai-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/40 to-transparent" />}
      <Sparkle className={`relative w-3.5 h-3.5 ${busy ? 'animate-spin' : 'transition-transform group-hover:rotate-12 group-hover:scale-110'}`} />
      <span className="relative">{busy ? 'Reading…' : 'Fill with AI'}</span>
    </button>
  )
}

function AiBadge() {
  return (
    <span className="group/ai relative inline-flex">
      <span className="ai-pop inline-flex cursor-help items-center gap-0.5 rounded-md bg-violet-100 px-1.5 py-px text-[9px] font-bold uppercase tracking-wider text-violet-700">
        <Sparkle className="w-2.5 h-2.5" />AI
      </span>
      <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 w-52 -translate-x-1/2 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium normal-case tracking-normal leading-snug text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover/ai:opacity-100">
        Filled in by AI. Please check it against the cheque. Editing it removes this tag.
        <span className="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-slate-900" />
      </span>
    </span>
  )
}

// Shown when Fill with AI is clicked before any file is attached.
function AttachFirstPopup({ onPick, onClose }) {
  const ref = useRef(null)
  useEffect(() => {
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose() }
    const t = setTimeout(() => document.addEventListener('mousedown', away), 0)
    return () => { clearTimeout(t); document.removeEventListener('mousedown', away) }
  }, [onClose])
  return (
    <div ref={ref} role="dialog" aria-label="Attach the cheque first"
      className="ai-pop absolute right-0 top-full z-40 mt-2 w-72 rounded-xl border border-violet-200 bg-white p-3.5 shadow-xl shadow-violet-500/15">
      <span className="absolute -top-1.5 right-6 h-3 w-3 rotate-45 border-l border-t border-violet-200 bg-white" />
      <div className="flex items-start gap-2.5">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-600">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m18.375 12.739-7.693 7.693a4.5 4.5 0 0 1-6.364-6.364l10.94-10.94A3 3 0 1 1 19.5 7.372L8.552 18.32m.009-.01-.01.01m5.699-9.941-7.81 7.81a1.5 1.5 0 0 0 2.112 2.13"/></svg>
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">Attach the cheque PDF first</p>
          <p className="mt-0.5 text-xs text-slate-500">AI reads the attached file to fill in the details.</p>
          <button type="button" onClick={onPick}
            className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500">
            Choose a file
          </button>
        </div>
      </div>
    </div>
  )
}

// While the cheque is found and cropped in the browser: no scan beam,
// because nothing is being read by the AI yet.
function FindOverlay() {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-start justify-center bg-white/40 pt-4" aria-hidden="true">
      <div className="flex items-center gap-2 rounded-full bg-white/95 px-4 py-2 shadow-xl shadow-slate-900/10 ring-1 ring-slate-200">
        <span className="h-3.5 w-3.5 rounded-full border-2 border-slate-200 border-t-violet-500 animate-spin" />
        <span className="text-sm font-medium text-slate-700">Finding the cheque…</span>
      </div>
    </div>
  )
}

// While the AI reads: the document is dimmed and only the cropped cheque (the
// one thing sent) is shown, with the beam sweeping just that strip.
function ScanOverlay({ crop }) {
  const ref = useRef(null)
  useEffect(() => { const el = ref.current; if (el) el.style.setProperty('--ai-h', `${el.clientHeight}px`) }, [crop])
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-slate-900/55 p-6" aria-hidden="true">
      <div className="flex items-center gap-2 rounded-full bg-white/95 px-4 py-2 shadow-xl shadow-violet-500/20 ring-1 ring-violet-200">
        <Sparkle className="w-4 h-4 text-violet-600 animate-pulse" />
        <span className="ai-text-shine text-sm font-semibold">Reading the cheque…</span>
      </div>
      {crop && (
        <div ref={ref} className="ai-pop relative w-full max-w-xl overflow-hidden rounded-lg bg-white shadow-2xl ring-2 ring-violet-400/80">
          <img src={crop} alt="" className="block w-full" />
          <div className="ai-grid" />
          <div className="ai-beam" />
        </div>
      )}
      <p className="text-xs font-medium text-white/85">Only the cheque is shared with the AI. The rest of the document isn't.</p>
    </div>
  )
}

function AiBanner({ ai, onDismiss }) {
  if (ai.phase === 'idle' || ai.phase === 'landing') return null
  if (ai.phase === 'finding' || ai.phase === 'reading') {
    return (
      <div className="lg:hidden flex items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-xs">
        <Sparkle className="w-4 h-4 text-violet-600 animate-pulse" />
        <span className="ai-text-shine font-semibold">{ai.phase === 'finding' ? 'Finding the cheque…' : 'Reading the cheque…'}</span>
      </div>
    )
  }
  const tone = ai.phase === 'error'
    ? (ai.limit ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-red-200 bg-red-50 text-red-800')
    : 'border-violet-200 bg-gradient-to-r from-violet-50 to-indigo-50 text-violet-900'
  return (
    <div className={`ai-pop flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs ${tone}`} role="status">
      <Sparkle className={`mt-px w-4 h-4 shrink-0 ${ai.phase === 'error' ? 'opacity-70' : 'text-violet-600'}`} />
      <div className="min-w-0 flex-1 space-y-0.5">
        {ai.phase === 'error' ? (
          <p className="font-medium">{ai.msg}</p>
        ) : (
          <>
            <p className="font-semibold">
              {ai.count
                ? `Filled ${ai.count} ${ai.count === 1 ? 'field' : 'fields'} from the cheque. Check them against the document before saving.`
                : 'Nothing new to fill: everything the AI found is already filled in.'}
            </p>
            {ai.kept?.length > 0 && <p className="text-violet-800/80">Kept what you'd entered for {ai.kept.join(', ')}.</p>}
            {ai.missing?.length > 0 && <p className="text-violet-800/80">Couldn't read: {ai.missing.join(', ')}.</p>}
          </>
        )}
      </div>
      <button type="button" onClick={onDismiss} aria-label="Dismiss" className="shrink-0 rounded p-0.5 opacity-60 hover:opacity-100">
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>
      </button>
    </div>
  )
}
