'use client'

// Turns a cheque file into page images for /api/cheques/read. Runs in the
// browser, so the PDF itself never leaves the computer — only these images,
// and only when someone clicks "Fill with AI".
//
// Blank pages ("this page intentionally left blank") are skipped, at most five
// pages are sent (Groq's limit), and each is sized so a cheque's small print
// stays readable while the whole request stays under ~3.5 MB.

const MAX_PAGES = 5
const TARGET_WIDTH = 1500
const BUDGET = 3.4 * 1024 * 1024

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

// Share of pixels that carry ink. A blank scan is well under 1%.
function inkShare(ctx, w, h) {
  const { data } = ctx.getImageData(0, 0, w, h)
  let dark = 0, n = 0
  for (let i = 0; i < data.length; i += 4 * 37) {   // sample every 37th pixel
    n++
    if (data[i] + data[i + 1] + data[i + 2] < 600) dark++
  }
  return dark / n
}

function toCanvas(w, h) {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h)
  return { c, ctx }
}

async function pdfPages(blob) {
  const pdfjs = await loadPdfjs()
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise
  const canvases = []
  try {
    for (let p = 1; p <= doc.numPages && canvases.length < MAX_PAGES; p++) {
      const page = await doc.getPage(p)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: TARGET_WIDTH / base.width })
      const { c, ctx } = toCanvas(Math.round(viewport.width), Math.round(viewport.height))
      await page.render({ canvasContext: ctx, viewport }).promise
      if (inkShare(ctx, c.width, c.height) > 0.006) canvases.push(c)
      page.cleanup()
    }
  } finally {
    doc.destroy()
  }
  return canvases
}

async function imagePage(blob) {
  const bmp = await createImageBitmap(blob)
  const scale = Math.min(1, TARGET_WIDTH * 1.4 / Math.max(bmp.width, bmp.height))
  const { c, ctx } = toCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale))
  ctx.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close?.()
  return [c]
}

/** File or Blob (+ name/type) → array of JPEG data URLs, ready to send. */
export async function chequePageImages(blob, { name = '', type = '' } = {}) {
  const isPdf = type === 'application/pdf' || /\.pdf$/i.test(name)
  const canvases = isPdf ? await pdfPages(blob) : await imagePage(blob)
  if (!canvases.length) return []
  // Lower the quality step by step until the whole set fits the budget.
  for (const q of [0.82, 0.7, 0.58, 0.46]) {
    const urls = canvases.map((c) => c.toDataURL('image/jpeg', q))
    if (urls.reduce((n, u) => n + u.length, 0) <= BUDGET) return urls
  }
  return canvases.map((c) => c.toDataURL('image/jpeg', 0.4))
}
