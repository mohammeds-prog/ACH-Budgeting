import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { autoRefreshToken: false, persistSession: false }, global: { fetch: (url, init) => fetch(url, { ...init, cache: 'no-store' }) } }
)

async function getCallerProfile(request) {
  const token = request.headers.get('Authorization')?.replace('Bearer ', '')
  if (!token) return null

  // auth.getUser(jwt) silently fails when persistSession:false — call the REST API directly
  const authRes = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/user`, { cache: 'no-store',
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    },
  })

  if (!authRes.ok) return null

  const json = await authRes.json()
  const { id: userId } = json
  if (!userId) return null

  const { data } = await supabaseAdmin.from('profiles').select('role').eq('id', userId).single()
  return data
}

function isAdminOrManagement(caller) {
  return caller?.role === 'admin' || caller?.role === 'management'
}

// POST /api/admin/users — create a new user + profile
export async function POST(request) {
  const caller = await getCallerProfile(request)
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!isAdminOrManagement(caller)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const VALID_ROLES = ['admin', 'management', 'user', 'viewer']
  const { email, full_name, password, role, can_view_ach, can_view_budgeting, can_view_hygiene, can_view_zero_payments, can_view_cheques, can_view_credentials } = await request.json()
  if (!email || !password) {
    return NextResponse.json({ error: 'email and password are required' }, { status: 400 })
  }

  // Management cannot create admin users
  if (caller.role === 'management' && role === 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { data: { user }, error: authError } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: full_name || '' },
  })

  if (authError) return NextResponse.json({ error: authError.message }, { status: 400 })

  const row = {
    id: user.id,
    email,
    full_name: full_name || null,
    role: VALID_ROLES.includes(role) ? role : 'viewer',
    // Module access set at creation time, not just afterwards from the row
    // toggles — admin/management ignore these (they always have access; see
    // isAllowed in providers.jsx and the "alwaysOn" checks in app/page.js).
    can_view_ach:        !!can_view_ach,
    can_view_budgeting:  !!can_view_budgeting,
    can_view_hygiene:    !!can_view_hygiene,
    // Defaults to the ACH switch when the form didn't send one.
    can_view_zero_payments: can_view_zero_payments === undefined ? !!can_view_ach : !!can_view_zero_payments,
  }
  // Only sent when switched on, so creating a user keeps working before
  // supabase/insurance_cheques.sql has added the column.
  if (can_view_cheques) row.can_view_cheques = true
  if (can_view_credentials) row.can_view_credentials = true
  let { error: profileError } = await supabaseAdmin.from('profiles').upsert(row)
  if (profileError && /can_view_cheques/.test(profileError.message || '')) {
    return NextResponse.json({ error: 'The Cheques switch needs supabase/insurance_cheques.sql to be run first.' }, { status: 400 })
  }
  if (profileError && /can_view_credentials/.test(profileError.message || '')) {
    return NextResponse.json({ error: 'The Credentials switch needs supabase/credentials_access.sql to be run first.' }, { status: 400 })
  }
  // Before supabase/zero_payments_access.sql is run the column doesn't exist.
  if (profileError && /can_view_zero_payments/.test(profileError.message || '')) {
    const { can_view_zero_payments: _drop, ...rest } = row
    ;({ error: profileError } = await supabaseAdmin.from('profiles').upsert(rest))
  }

  if (profileError) return NextResponse.json({ error: profileError.message }, { status: 400 })

  return NextResponse.json({ success: true, userId: user.id })
}

// PUT /api/admin/users — update a user's profile (role, module toggles)
export async function PUT(request) {
  const caller = await getCallerProfile(request)
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!isAdminOrManagement(caller)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { userId, ...updates } = await request.json()
  if (!userId) return NextResponse.json({ error: 'userId is required' }, { status: 400 })

  // Get target user's current role
  const { data: target } = await supabaseAdmin.from('profiles').select('role').eq('id', userId).single()

  // Management cannot touch admin users
  if (caller.role === 'management' && target?.role === 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  // Management cannot assign admin role
  if (caller.role === 'management' && updates.role === 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const VALID_KEYS = ['role', 'can_view_ach', 'can_view_budgeting', 'can_view_hygiene', 'can_view_zero_payments', 'can_view_cheques', 'can_view_credentials']
  const safeUpdates = Object.fromEntries(Object.entries(updates).filter(([k]) => VALID_KEYS.includes(k)))
  if (Object.keys(safeUpdates).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
  }

  const { error } = await supabaseAdmin.from('profiles').update(safeUpdates).eq('id', userId)
  if (error && /can_view_zero_payments/.test(error.message || '')) {
    return NextResponse.json({ error: 'The Zero Payments switch needs supabase/zero_payments_access.sql to be run first.' }, { status: 400 })
  }
  if (error && /can_view_cheques/.test(error.message || '')) {
    return NextResponse.json({ error: 'The Cheques switch needs supabase/insurance_cheques.sql to be run first.' }, { status: 400 })
  }
  if (error && /can_view_credentials/.test(error.message || '')) {
    return NextResponse.json({ error: 'The Credentials switch needs supabase/credentials_access.sql to be run first.' }, { status: 400 })
  }
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  return NextResponse.json({ success: true })
}

// PATCH /api/admin/users — update a user's password
export async function PATCH(request) {
  const caller = await getCallerProfile(request)
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!isAdminOrManagement(caller)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { userId, password } = await request.json()
  if (!userId || !password) {
    return NextResponse.json({ error: 'userId and password are required' }, { status: 400 })
  }

  // Management cannot change admin password
  if (caller.role === 'management') {
    const { data: target } = await supabaseAdmin.from('profiles').select('role').eq('id', userId).single()
    if (target?.role === 'admin') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
  }

  const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, { password })
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  return NextResponse.json({ success: true })
}

// DELETE /api/admin/users — delete a user and their profile
export async function DELETE(request) {
  const caller = await getCallerProfile(request)
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!isAdminOrManagement(caller)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { userId } = await request.json()
  if (!userId) return NextResponse.json({ error: 'userId is required' }, { status: 400 })

  // Management cannot delete admin users
  if (caller.role === 'management') {
    const { data: target } = await supabaseAdmin.from('profiles').select('role').eq('id', userId).single()
    if (target?.role === 'admin') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
  }

  const { error } = await supabaseAdmin.auth.admin.deleteUser(userId)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  return NextResponse.json({ success: true })
}
