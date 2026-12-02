'use client'

import { useState, useEffect, useRef } from 'react'
import { LOCATIONS, ACH_STATUSES, shortLocation } from '@/lib/constants'
import { useProfile } from '@/lib/profileContext'
import { deriveInitials } from '@/lib/initials'
import DateInput from './DateInput'
import InsuranceInput from './InsuranceInput'
import Select from './Select'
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
              {viewUrl && <a href={viewUrl} target="_blank" rel="noopener noreferrer"
                className="ml-auto shrink-0 px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-indigo-700">Open in new tab ↗</a>}
            </div>
            {!viewUrl && (
              <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
                {viewErr || <span className="h-5 w-5 rounded-full border-2 border-indigo-200 border-t-indigo-500 animate-spin" />}
              </div>
            )}
            {viewUrl && (viewIsPdf
              ? <iframe key={viewUrl} src={`${viewUrl}#view=FitH`} title={viewing.name} className="flex-1 w-full bg-white" />
              : <div className="flex-1 overflow-auto p-4"><img src={viewUrl} alt={viewing.name} className="mx-auto max-w-full rounded-lg shadow" /></div>)}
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

          {/* The cheque file — on both add and edit */}
          {(
            <section className="space-y-2">
              <SectionTitle>Cheque file</SectionTitle>
              <div
                onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files) }}
                onClick={() => fileRef.current?.click()}
                className={`flex cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed px-4 py-3 transition-colors ${dragging ? 'border-indigo-400 bg-indigo-50/60' : 'border-slate-200 hover:border-indigo-300 hover:bg-slate-50'}`}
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
            </section>
          )}

          {/* The cheque */}
          <section className="space-y-3">
            <SectionTitle>The cheque</SectionTitle>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr] gap-3">
              <Field label="Cheque #" required error={errors.chequeNumber}>
                <input ref={numRef} value={form.chequeNumber || ''} onChange={(e) => set('chequeNumber', e.target.value)}
                  placeholder="e.g. 004512873" maxLength={64} autoComplete="off"
                  className={`${box} font-mono tracking-wide ${errors.chequeNumber ? errRing : ''}`} />
              </Field>
              <Field label="Amount" required error={errors.amount}>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base font-semibold text-slate-400">$</span>
                  <input type="number" step="0.01" inputMode="decimal" value={form.amount} onChange={(e) => set('amount', e.target.value)}
                    onWheel={(e) => e.target.blur()} placeholder="0.00"
                    className={`${box} pl-7 text-base font-semibold tabular-nums text-slate-900 ${errors.amount ? errRing : ''}`} />
                </div>
              </Field>
            </div>
            <Field label="Insurance">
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
              <Field label="Cheque date" hint="Printed on the cheque">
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
            <Field label="Received by">
              <Chips value={form.fromLocation} onChange={(v) => set('fromLocation', v)} />
            </Field>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <Label>Belongs to</Label>
                <button type="button" onClick={() => { setIsSplit((s) => !s); setErrors((e) => ({ ...e, splits: '' })) }}
                  className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 hover:text-slate-800">
                  <span className={`relative h-4 w-7 rounded-full transition-colors ${isSplit ? 'bg-indigo-500' : 'bg-slate-300'}`}>
                    <span className={`absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${isSplit ? 'translate-x-3' : ''}`} />
                  </span>
                  Split across offices
                </button>
              </div>
              {!isSplit ? (
                <Chips value={form.location} onChange={(v) => set('location', v)} />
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

function Field({ label, required, error, hint, children }) {
  return (
    <div>
      <div className="mb-1.5"><Label required={required}>{label}</Label></div>
      {children}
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
