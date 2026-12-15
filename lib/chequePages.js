'use client'

// Finds the cheque in an attached file and crops it out for
// /api/cheques/read. Runs in the browser, so the file never leaves the
// computer: only the cropped cheque is sent. The rest of the page (the EOB
// lines, with patient names) stays here. Nobody has to box anything.
//
// The cheque is found by the words printed on cheques ("PAY TO THE ORDER OF",
// "CHECK NO.", "VOID AFTER"…): read from the text inside a typed PDF, or, for
// a scan, by reading the page right here in the browser (Tesseract OCR; its
// engine is downloaded once, the page itself is never uploaded). If no cheque
// is found, nothing is sent: the whole page is never sent instead.

const MAX_PAGES = 40     // typed pages searched (reading their text is quick)
const MAX_OCR_PAGES = 8  // scanned pages read (a few seconds each)
const TARGET_WIDTH = 1500
const BUDGET = 3.4 * 1024 * 1024
const OUT_WIDTH = 1600

// A cheque is about 8.5 × 3.5 in. The server refuses anything taller than
// this ratio allows, so a whole page can never be sent, even by mistake.
const MIN_RATIO = 1.3

let pdfjsPromise = null
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((pdfjs) => {
      // Served as-is from public/: Next 14's minifier can't parse the worker if
      // it's bundled. The file name carries the version so it never drifts from
      // pdfjs-dist in package.json (pinned) — copy it again if that changes:
      // node_modules/pdfjs-dist/build/pdf.worker.min.mjs
      pdfjs.GlobalWorkerOptions.workerSrc = `/pdfjs/pdf.worker-${pdfjs.version}.min.mjs`
      return pdfjs
    })
  }
  return pdfjsPromise
}

function toCanvas(w, h) {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h)
  return { c, ctx }
}

// Words printed on cheques. Strong ones appear only on the cheque itself.
// Weak ones ("CHECK NO", "PAY TO") also turn up in EOB headers ("Check No:
// 12345  Check Amount  Pay To: …"), so they never find a cheque on their own.
const ANCHORS = [
  ['order',   /order\s*of|^order$/i],
  ['void',    /void\s+(after|if)|not\s+valid\s+after|valid\s+for\s+\d+\s+days/i],
  ['dollars', /\bdollars\b|\*{3,}\$?\d/i],
  ['sign',    /authori[sz]ed\s+(signature|representative)|two\s+signatures/i],
  ['payexact', /pay\s+(exactly|the\s+sum)/i],
  // The bank line along the bottom of every cheque. Its symbols come through
  // as ⑆⑈ in typed PDFs and usually as letters (A…A, C…C) when read by OCR.
  ['micr',    /[⑆⑇⑈⑉]|\bA\d{9}A\b|\bC\d{4,}C\b/],
  ['number',  /\b(check|cheque|chk)\s*(no\b|no\.|number|num\b|#)/i],
  ['pay',     /\bpay\s+to\b|^pay$|^pay:?$/i],
]
const WEAK = new Set(['number', 'pay'])
const strong = (x) => !WEAK.has(x.kind)

function kindsIn(text) {
  return ANCHORS.filter(([, re]) => re.test(text)).map(([k]) => k)
}

// The cheque's band on a typed PDF page, in canvas pixels, or null.
async function findChequeBox(pdfjs, page, viewport, w, h) {
  let items
  try { items = (await page.getTextContent()).items } catch { return { box: null, typed: false } }
  const typed = items.some((it) => String(it.str || '').trim())
  const hits = []
  for (const it of items) {
    const s = String(it.str || '').trim()
    if (!s) continue
    const kinds = kindsIn(s)
    if (!kinds.length) continue
    const t = pdfjs.Util.transform(viewport.transform, it.transform)
    const fh = Math.hypot(t[2], t[3]) || 10
    for (const kind of kinds) hits.push({ kind, top: t[5] - fh, bottom: t[5] + fh * 0.3 })
  }
  return { box: boxFromHits(hits, 72 * viewport.scale, w, h), typed }
}

// OCR is loaded only when a scan needs it, and kept for the next cheque.
let ocrPromise = null
function ocrWorker() {
  if (!ocrPromise) {
    ocrPromise = import('tesseract.js').then(({ createWorker }) => createWorker('eng'))
    ocrPromise.catch(() => { ocrPromise = null })
  }
  return ocrPromise
}

// A grey copy for OCR with every light shade turned white: paper tint, the
// cheque's shaded background and security patterns. OCR skips a shaded block
// on white paper as if it were a photo; with it whitened, the ink reads.
function whitened(canvas) {
  const { c, ctx } = toCanvas(canvas.width, canvas.height)
  ctx.drawImage(canvas, 0, 0)
  const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const v = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000
    d[i] = d[i + 1] = d[i + 2] = v >= 190 ? 255 : v
  }
  ctx.putImageData(img, 0, 0)
  return c
}

// The cheque's band on a scanned page (a canvas), read with OCR, or null.
async function findChequeBoxOcr(canvas, inch) {
  const worker = await ocrWorker()
  const { data } = await worker.recognize(whitened(canvas), {}, { blocks: true })
  const hits = []
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    for (const kind of kindsIn(l.text || '')) hits.push({ kind, top: l.bbox.y0, bottom: l.bbox.y1 })
  }
  return boxFromHits(hits, inch, canvas.width, canvas.height)
}

// From the cheque words found on a page → the cheque's band, or null.
function boxFromHits(hits, inch, w, h) {
  if (!hits.length) return null

  // The window (no taller than a cheque) holding the most kinds of strong
  // anchor. A cheque needs "ORDER OF" or the bank line, and two strong kinds.
  hits.sort((a, b) => a.top - b.top)
  const strongHits = hits.filter(strong)
  let best = null
  for (const start of strongHits) {
    const group = strongHits.filter((x) => x.top >= start.top && x.bottom <= start.top + 3.6 * inch)
    const kinds = new Set(group.map((x) => x.kind))
    if (!best || kinds.size > best.kinds.size) best = { group, kinds }
  }
  if (!best || best.kinds.size < 2 || !(best.kinds.has('order') || best.kinds.has('micr'))) return null
  const { group } = best

  let top, bottom
  const micr = group.filter((x) => x.kind === 'micr')
  if (micr.length) {
    // The bank line sits ~0.2 in above the cheque's bottom edge, and a
    // voucher cheque is 3.5 in tall, so the cheque's top is placed from it,
    // whatever else (an EOB header with "Check No") sits above.
    bottom = Math.max(...micr.map((x) => x.bottom)) + 0.2 * inch
    top = bottom - 3.6 * inch
  } else {
    // "CHECK NO" and the date sit up to ~1.6 in above "ORDER OF" on the cheque;
    // weak words further up belong to the EOB, not the cheque.
    const strongTop = Math.min(...group.map((x) => x.top))
    const near = hits.filter((x) => !strong(x) && x.top < strongTop && x.top >= strongTop - 1.6 * inch)
    top = Math.min(strongTop, ...near.map((x) => x.top)) - 0.3 * inch
    // The payee's address sits under "ORDER OF" and the bank line along the
    // bottom; when that line isn't in the text, leave room for it.
    bottom = Math.min(Math.max(...group.map((x) => x.bottom)) + 0.75 * inch, top + 3.8 * inch)
  }
  const y = Math.max(0, Math.round(top))
  return { x: 0, y, w, h: Math.max(1, Math.min(h, Math.round(bottom)) - y) }
}

// Every page's text is checked (cheap), and only the page with the cheque is
// drawn, so a cheque on page 9 of a long EOB is still found. Pages with no
// text inside (scans) are drawn and read with OCR, up to MAX_OCR_PAGES.
async function hasPicture(pdfjs, page) {
  try {
    const { fnArray } = await page.getOperatorList()
    const { paintImageXObject, paintInlineImageXObject, paintImageXObjectRepeat } = pdfjs.OPS
    return fnArray.some((fn) => fn === paintImageXObject || fn === paintInlineImageXObject || fn === paintImageXObjectRepeat)
  } catch { return false }
}

async function pdfPages(blob) {
  const pdfjs = await loadPdfjs()
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise
  const pages = []
  let ocrd = 0
  try {
    for (let p = 1; p <= Math.min(doc.numPages, MAX_PAGES); p++) {
      const page = await doc.getPage(p)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: TARGET_WIDTH / base.width })
      const w = Math.round(viewport.width), h = Math.round(viewport.height)
      const found = await findChequeBox(pdfjs, page, viewport, w, h)
      if (found.box) {
        const { c, ctx } = toCanvas(w, h)
        await page.render({ canvasContext: ctx, viewport }).promise
        page.cleanup()
        return [{ canvas: c, ...found }]
      }
      // A scan, or a typed page with the cheque as a picture inside it.
      if (ocrd < MAX_OCR_PAGES && (!found.typed || await hasPicture(pdfjs, page))) {
        ocrd++
        const { c, ctx } = toCanvas(w, h)
        await page.render({ canvasContext: ctx, viewport }).promise
        page.cleanup()
        const box = await findChequeBoxOcr(c, 72 * viewport.scale)
        if (box) return [{ canvas: c, box, typed: found.typed }]
        pages.push({ typed: found.typed })
        continue
      }
      pages.push({ typed: found.typed })
      page.cleanup()
    }
  } finally {
    doc.destroy()
  }
  return pages
}

async function imagePage(blob) {
  const bmp = await createImageBitmap(blob)
  const scale = Math.min(1, TARGET_WIDTH * 1.4 / Math.max(bmp.width, bmp.height))
  const { c, ctx } = toCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale))
  ctx.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close?.()
  // A photo or scan of just the cheque is already cheque-shaped; otherwise
  // find the cheque on it with OCR (width taken as a letter page, 8.5 in).
  if (c.width / c.height >= MIN_RATIO) return [{ canvas: c, typed: false, box: { x: 0, y: 0, w: c.width, h: c.height } }]
  return [{ canvas: c, typed: false, box: await findChequeBoxOcr(c, c.width / 8.5) }]
}

/**
 * File or Blob (+ name/type) → { image } with the cropped cheque as a JPEG
 * data URL, or { reason } when there's nothing safe to send:
 *   'scan'      a scan, and OCR couldn't find the cheque on it
 *   'not-found' typed, but no cheque on it (often an electronic payment)
 */
export async function findChequeImage(blob, { name = '', type = '' } = {}) {
  const isPdf = type === 'application/pdf' || /\.pdf$/i.test(name)
  const pages = isPdf ? await pdfPages(blob) : await imagePage(blob)
  const hit = pages.find((p) => chequeShaped(p.box))
  if (hit) return { image: cropCheque(hit.canvas, hit.box) }
  return { reason: pages.every((p) => !p.typed) ? 'scan' : 'not-found' }
}

function chequeShaped(box) {
  return !!box && box.h > 0 && box.w / box.h >= MIN_RATIO
}

// The cheque's area of a page → one JPEG data URL, ready to send.
function cropCheque(canvas, box) {
  const x = Math.max(0, Math.round(box.x)), y = Math.max(0, Math.round(box.y))
  const w = Math.min(canvas.width - x, Math.round(box.w)), h = Math.min(canvas.height - y, Math.round(box.h))
  const scale = Math.min(1, OUT_WIDTH / w)
  const { c, ctx } = toCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)))
  ctx.drawImage(canvas, x, y, w, h, 0, 0, c.width, c.height)
  for (const q of [0.85, 0.7, 0.55]) {
    const url = c.toDataURL('image/jpeg', q)
    if (url.length <= BUDGET) return url
  }
  return c.toDataURL('image/jpeg', 0.4)
}
