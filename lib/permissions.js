export const ROLES = [
  { value: 'admin',      label: 'Admin/Owner', color: 'text-red-400',    bg: 'bg-red-500/10 border-red-500/20' },
  { value: 'management', label: 'Management',  color: 'text-amber-400',  bg: 'bg-amber-500/10 border-amber-500/20' },
  { value: 'user',       label: 'User',        color: 'text-violet-400', bg: 'bg-violet-500/10 border-violet-500/20' },
  { value: 'viewer',     label: 'Viewer',      color: 'text-slate-400',  bg: 'bg-slate-500/10 border-slate-500/20' },
]

const ROLE_PERMISSIONS = {
  admin: [
    'admin_panel',
    'view_ach', 'ach_add', 'ach_delete', 'ach_import', 'ach_edit_full', 'ach_edit_match', 'ach_transfer_complete',
    'view_budget', 'budget_add', 'budget_edit', 'budget_delete', 'budget_import', 'set_collections',
    'view_hygiene', 'hygiene_add', 'hygiene_edit', 'hygiene_delete',
    'archive_upload', 'archive_delete',
    'view_cheques', 'cheque_add', 'cheque_import', 'cheque_edit_full', 'cheque_edit_match', 'cheque_delete', 'cheque_transfer_complete',
  ],
  management: [
    'admin_panel',
    'view_ach', 'ach_edit_match',
    'view_budget', 'budget_add', 'budget_edit', 'budget_delete', 'budget_import', 'set_collections',
    'view_hygiene', 'hygiene_add', 'hygiene_edit',
    'archive_upload', 'archive_delete',
    'view_cheques', 'cheque_add', 'cheque_import', 'cheque_edit_full', 'cheque_edit_match',
  ],
  user: [
    'view_ach', 'ach_edit_match',
    'view_budget', 'budget_add', 'budget_edit', 'budget_delete', 'budget_import', 'set_collections',
    'view_hygiene', 'hygiene_add', 'hygiene_edit',
    // Unlike ACH, users add and upload cheques themselves.
    'view_cheques', 'cheque_add', 'cheque_import', 'cheque_edit_full', 'cheque_edit_match',
  ],
  viewer: [
    'view_ach',
    'view_budget',
    'view_hygiene',
    'view_cheques',
  ],
}

export function can(profile, action) {
  const role = profile?.role || 'viewer'
  return ROLE_PERMISSIONS[role]?.includes(action) ?? false
}

// Zero Payments has its own switch (profiles.can_view_zero_payments), apart
// from ACH. Until that column exists (supabase/zero_payments_access.sql not
// run yet) it falls back to the ACH switch, which is how it worked before.
export function canSeeZeroPayments(profile) {
  if (profile?.role === 'admin' || profile?.role === 'management') return true
  const own = profile?.can_view_zero_payments
  return own === undefined || own === null ? !!profile?.can_view_ach : !!own
}

// Insurance Cheques has its own switch (profiles.can_view_cheques).
// Admin and management always have it.
export function canSeeCheques(profile) {
  if (profile?.role === 'admin' || profile?.role === 'management') return true
  return !!profile?.can_view_cheques
}

// Provider Credentials has its own switch (profiles.can_view_credentials).
// Admin and management always have it. Viewers with the switch can look but
// not change anything (mirrors can_edit_credentials() in
// supabase/credentials_access.sql).
export function canSeeCredentials(profile) {
  if (profile?.role === 'admin' || profile?.role === 'management') return true
  return !!profile?.can_view_credentials
}
export function canEditCredentials(profile) {
  if (profile?.role === 'admin' || profile?.role === 'management') return true
  return !!profile?.can_view_credentials && profile?.role === 'user'
}

export function getRoleInfo(role) {
  return ROLES.find((r) => r.value === role) || ROLES[3]
}
