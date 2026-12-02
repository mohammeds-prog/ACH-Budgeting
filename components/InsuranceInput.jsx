'use client'

import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'

// A text box with a dropdown of known insurers. Opens on focus, narrows as you
// type, ↑/↓ + Enter to pick. Anything typed that isn't in the list is kept as
// typed, so a new insurer can still be entered.
//
// The list floats at a fixed position (like CellSelect), so a table's scroll
// container can't clip it. It's role="listbox" and picks on mousedown without
// taking focus, which is what lets the cheque add-row treat a pick as staying
// inside the row.
export default function InsuranceInput({ value, onChange, options = [], placeholder = 'Insurance', className = '', maxLength = 200 }) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [rect, setRect] = useState(null)
  const inputRef = useRef(null)

  const q = (value || '').trim().toLowerCase()
  const list = (q ? options.filter((o) => o.toLowerCase().includes(q)) : options).slice(0, 50)
  const exact = options.some((o) => o.toLowerCase() === q)

  function place() {
    const r = inputRef.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom
    setRect({ left: r.left, width: Math.max(r.width, 220), top: below < 240 ? undefined : r.bottom + 4, bottom: below < 240 ? window.innerHeight - r.top + 4 : undefined })
  }

  useEffect(() => {
    if (!open) return
    place()
    const on = () => place()
    window.addEventListener('scroll', on, true)
    window.addEventListener('resize', on)
    return () => { window.removeEventListener('scroll', on, true); window.removeEventListener('resize', on) }
  }, [open])

  useEffect(() => { setActive(0) }, [q])

  function pick(v) {
    onChange(v)
    setOpen(false)
  }

  function onKeyDown(e) {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { setOpen(true); e.preventDefault(); return }
    if (!open) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, list.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter' && list[active] && !exact) {
      // Take the highlighted insurer. preventDefault also stops the add-row
      // from saving on this same Enter.
      e.preventDefault(); pick(list[active])
    }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false) }
    else if (e.key === 'Tab') setOpen(false)
  }

  return (
    <>
      <div className="relative">
        <input
          ref={inputRef}
          value={value || ''}
          onChange={(e) => { onChange(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          maxLength={maxLength}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          className={`${className} pr-6`}
        />
        <svg className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 w-3 h-3 text-slate-400" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5"/></svg>
      </div>
      {open && rect && (list.length > 0 || q) && createPortal(
        <div role="listbox"
          style={{ position: 'fixed', left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width, zIndex: 70 }}
          className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl shadow-slate-200/70">
          {list.map((o, i) => (
            <div key={o} role="option" aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); pick(o) }}
              onMouseEnter={() => setActive(i)}
              className={`px-3 py-1.5 text-xs cursor-pointer ${i === active ? 'bg-indigo-50 text-indigo-700' : 'text-slate-700'}`}>
              {o}
            </div>
          ))}
          {q && !exact && (
            <div className="px-3 py-1.5 text-[11px] text-slate-400 border-t border-slate-100">
              {list.length ? 'Or keep typing to use' : 'New insurer:'} “{value.trim()}”
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  )
}
