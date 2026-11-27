import { NextResponse } from 'next/server'
import { sendDueReminders } from '@/lib/credentialReminders'

// ─────────────────────────────────────────────────────────────────────────────
// /api/credentials/reminders
//   GET   the daily run, called by Vercel Cron (vercel.json). Vercel sends
//         "Authorization: Bearer <CRON_SECRET>"; anything else is refused.
// ─────────────────────────────────────────────────────────────────────────────

export const dynamic = 'force-dynamic'

export async function GET(request) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Not allowed.' }, { status: 401 })
  }
  try {
    return NextResponse.json(await sendDueReminders())
  } catch (e) {
    console.error('[credential-reminders]', e)
    return NextResponse.json({ error: e.message || 'Failed' }, { status: 500 })
  }
}
