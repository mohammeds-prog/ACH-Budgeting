import { NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { refuseUnlessChequeEditor } from '@/lib/serverAuth'

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/cheques/read — "Fill with AI" in the cheque window.
//
// The browser finds the cheque in the attached file and crops it out
// (lib/chequePages.js); only that cropped cheque is sent here.
// The EOB lines around it, with patient names, never leave the computer.
// This route enforces it: exactly one image, shaped like a cheque (wide), so
// a whole page can't be sent even by a modified browser. Nothing is stored
// and nothing is logged.
//
// Engine, same as the Analysis chat: Claude when ANTHROPIC_API_KEY is set;
// otherwise Groq, rotating through GROQ_API_KEY_0…_3 when one hits its limit.
// Groq's vision model is GROQ_VISION_MODEL (default qwen/qwen3.8-27b — the
// gpt-oss models the chat uses can't read images).
// ─────────────────────────────────────────────────────────────────────────────

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MODEL = 'claude-opus-5-5'
const GROQ_VISION_MODEL = process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b'
const GROQ_KEYS = [process.env.GROQ_API_KEY_0, process.env.GROQ_API_KEY, process.env.GROQ_API_KEY_2, process.env.GROQ_API_KEY_3].filter(Boolean)
let groqStart = 0

const MAX_TOTAL = 3.6 * 1024 * 1024    // stay under Groq's 4 MB and Vercel's 4.5 MB body limits
const MIN_RATIO = 1.3                  // width ÷ height: a cheque is ~2.4, a page ~0.77
const DATA_URL = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/

const INSTRUCTIONS = `This image is a cheque a dental office received from an insurance company, cropped from the page it came on. Read it and reply with only this JSON object:
{
  "found": true if a cheque is on these pages, else false,
  "chequeNumber": the number printed after "CHECK NO." / "CHEQUE NO." on the cheque, digits exactly as printed (not the routing or account number), or null,
  "amount": the cheque's dollar amount as a number such as 200.00, or null,
  "chequeDate": the date printed on the cheque as YYYY-MM-DD, or null,
  "insuranceName": the insurance company that wrote the cheque, as its short everyday name (e.g. "The Standard", "Delta Dental", "MetLife"), or null,
  "payeeName": who the cheque is made out to ("Pay to the order of"), or null,
  "payeeAddress": the payee's address as printed on the cheque, or null
}
Use null for anything you can't read clearly — never guess. If the image isn't a cheque, set found to false.`

const FIELDS = ['chequeNumber', 'amount', 'chequeDate', 'insuranceName', 'payeeName', 'payeeAddress']

export async function POST(request) {
  const refusal = await refuseUnlessChequeEditor(request)
  if (refusal) return refusal
  if (!process.env.ANTHROPIC_API_KEY && !GROQ_KEYS.length) {
    return NextResponse.json({ code: 'not-configured', error: 'AI reading isn’t set up on this app yet.' }, { status: 503 })
  }

  let images
  try { ({ images } = await request.json()) } catch { images = null }
  if (!Array.isArray(images) || images.length !== 1 || typeof images[0] !== 'string'
      || !DATA_URL.test(images[0]) || images[0].length > MAX_TOTAL) {
    return NextResponse.json({ code: 'bad-file', error: 'That file couldn’t be read. Try a smaller PDF, or fill it in by hand.' }, { status: 400 })
  }
  const size = imageSize(images[0])
  if (!size || size.width / size.height < MIN_RATIO) {
    return NextResponse.json({ code: 'bad-crop', error: 'Only the cheque can be sent. Box just the cheque and try again.' }, { status: 400 })
  }

  try {
    const raw = process.env.ANTHROPIC_API_KEY ? await readWithClaude(images) : await readWithGroq(images)
    if (raw.code) return NextResponse.json(raw, { status: raw.code === 'limit' ? 429 : 502 })
    return NextResponse.json({ fields: clean(raw) })
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return NextResponse.json(LIMIT, { status: 429 })
    // The message only — never the request, which holds the pages.
    console.error('cheque read failed:', e?.message)
    return NextResponse.json({ code: 'failed', error: 'The AI couldn’t read this one. Fill it in by hand, or try again.' }, { status: 502 })
  }
}

// Width and height from the image's own header (JPEG frame or PNG IHDR).
function imageSize(dataUrl) {
  try {
    const b = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
    if (b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
    if (b[0] !== 0xff || b[1] !== 0xd8) return null
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue }
      const m = b[i + 1]
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        const height = b.readUInt16BE(i + 5), width = b.readUInt16BE(i + 7)
        return width && height ? { width, height } : null
      }
      i += 2 + b.readUInt16BE(i + 2)
    }
  } catch {}
  return null
}

const LIMIT = { code: 'limit', error: 'The AI has hit its usage limit for now. Try again in a few minutes, or fill it in by hand.' }

// Keep only the expected fields, in the expected shapes.
function clean(j) {
  const out = { found: j?.found !== false }
  for (const k of FIELDS) {
    const v = j?.[k]
    if (v == null || v === '') { out[k] = null; continue }
    if (k === 'amount') { const n = Number(String(v).replace(/[$,\s]/g, '')); out[k] = Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null }
    else if (k === 'chequeDate') out[k] = /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : null
    else if (k === 'chequeNumber') { const s = String(v).replace(/\s+/g, ''); out[k] = /^[0-9A-Za-z-]{1,40}$/.test(s) ? s : null }
    else out[k] = String(v).slice(0, 300)
  }
  return out
}

function parseJson(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/)
  if (!m) throw new Error('no JSON in reply')
  return JSON.parse(m[0])
}

async function readWithClaude(images) {
  const client = new Anthropic()
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 2000,
    output_config: { effort: 'low' },
    messages: [{
      role: 'user',
      content: [
        ...images.map((u) => {
          const [, type, data] = u.match(/^data:image\/(jpeg|png);base64,(.*)$/)
          return { type: 'image', source: { type: 'base64', media_type: `image/${type}`, data } }
        }),
        { type: 'text', text: INSTRUCTIONS },
      ],
    }],
  })
  if (response.stop_reason === 'refusal') return { code: 'failed', error: 'The AI declined to read this document. Fill it in by hand.' }
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('')
  return parseJson(text)
}

// One request; on a limit (429) or a dead key (401/403) the next key is tried.
async function readWithGroq(images) {
  const body = JSON.stringify({
    model: GROQ_VISION_MODEL,
    messages: [{ role: 'user', content: [{ type: 'text', text: INSTRUCTIONS }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))] }],
    response_format: { type: 'json_object' },
    temperature: 0,
    max_tokens: 600,
    reasoning_effort: 'none',
  })
  for (let i = 0; i < GROQ_KEYS.length; i++) {
    const k = (groqStart + i) % GROQ_KEYS.length
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      cache: 'no-store', method: 'POST', body,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_KEYS[k]}` },
    })
    if (res.status === 429 || res.status === 401 || res.status === 403) continue
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      console.error('cheque read: groq', res.status, json?.error?.message)
      return { code: 'failed', error: 'The AI couldn’t read this one. Fill it in by hand, or try again.' }
    }
    groqStart = k
    return parseJson(json?.choices?.[0]?.message?.content)
  }
  return LIMIT
}
