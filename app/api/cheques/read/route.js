import { NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { refuseUnlessChequeEditor } from '@/lib/serverAuth'

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/cheques/read — "Fill with AI" in the cheque window.
//
// The browser turns the attached PDF into page images (lib/chequePages.js) and
// sends them here; this reads the cheque details off them and returns JSON.
// Nothing is stored and nothing is logged — the pages carry patient details.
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

const MAX_PAGES = 5                    // Groq accepts up to 5 images a request
const MAX_TOTAL = 3.6 * 1024 * 1024    // stay under Groq's 4 MB and Vercel's 4.5 MB body limits
const DATA_URL = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/

const INSTRUCTIONS = `These images are the pages of one document a dental office received from an insurance company: usually an explanation of benefits with a paper cheque on one page. Read the cheque and reply with only this JSON object:
{
  "found": true if a cheque is on these pages, else false,
  "chequeNumber": the number printed after "CHECK NO." / "CHEQUE NO." on the cheque, digits exactly as printed (not the routing or account number), or null,
  "amount": the cheque's dollar amount as a number such as 200.00, or null,
  "chequeDate": the date printed on the cheque as YYYY-MM-DD, or null,
  "insuranceName": the insurance company that wrote the cheque, as its short everyday name (e.g. "The Standard", "Delta Dental", "MetLife"), or null,
  "payeeName": who the cheque is made out to ("Pay to the order of"), or null,
  "payeeAddress": the payee's address as printed anywhere on the document, or null
}
Use null for anything you can't read clearly — never guess. If there is no cheque (for example an electronic payment), set found to false.`

const FIELDS = ['chequeNumber', 'amount', 'chequeDate', 'insuranceName', 'payeeName', 'payeeAddress']

export async function POST(request) {
  const refusal = await refuseUnlessChequeEditor(request)
  if (refusal) return refusal
  if (!process.env.ANTHROPIC_API_KEY && !GROQ_KEYS.length) {
    return NextResponse.json({ code: 'not-configured', error: 'AI reading isn’t set up on this app yet.' }, { status: 503 })
  }

  let images
  try { ({ images } = await request.json()) } catch { images = null }
  if (!Array.isArray(images) || !images.length || images.length > MAX_PAGES
      || images.some((u) => typeof u !== 'string' || !DATA_URL.test(u))
      || images.reduce((n, u) => n + u.length, 0) > MAX_TOTAL) {
    return NextResponse.json({ code: 'bad-file', error: 'That file couldn’t be read. Try a smaller PDF, or fill it in by hand.' }, { status: 400 })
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
