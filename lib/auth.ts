import type { SupabaseClient } from "@supabase/supabase-js"
import {
  ROLE_DASHBOARD_MAP,
  ROLE_SLUGS,
  roleToLabel,
  roleToSlug,
  roleInList,
  normalizeAppRole,
  isSuperAdminRole,
  isDeveloperRole,
  ROLES_SALES_REPORTS_ACCESS,
  ROLES_SALES_PIPELINE,
  ROLES_ADMIN_STAFF,
  ROLES_REELS_MAKER,
  ROLES_PROJECT_STUDIO_VIEWERS,
  ROLES_INTERNAL_RESOURCES,
  ROLES_WEBSITE_BUILDER,
  ROLES_DLD_OPEN_DATA,
  ROLES_AGENT_ASSISTANT,
  ROLES_DOCUMENT_LIBRARY,
  isMerchantRole,
} from "@/lib/app-roles"

export type AppUser = {
  id: string
  email?: string | null
}

export type AppProfile = {
  id: string
  role: string | null
  fname: string | null
  lname: string | null
  fullname: string | null
  status: string | null
  profile_url: string | null
  metadata: Record<string, unknown> | null
  is_deleted?: boolean | null
  timezone: string | null
  birthday?: string | null
  gender?: string | null
  /** Personal company mailbox (e.g. maisa@fhiglobal.ae). Set by admins;
   *  unlocks the personal Emails section and send-as identity. */
  mailbox_address?: string | null
}

export { ROLE_DASHBOARD_MAP, roleToLabel }

const ROLE_SLUG_SET = new Set(ROLE_SLUGS)

/**
 * First sub-segment after the role slug → role ids allowed to view it.
 * Anything not listed (the role landing, `profile`, `support`, `business-card`) is
 * shared and allowed for every role. Mirrors the sidebar in `sidebar-config.ts`.
 */
const SUB_PATH_ROLES: Record<string, readonly string[]> = {
  users: ["super_admin", "admin"],
  teams: ["super_admin", "admin"],
  developers: ["super_admin", "admin", "editor"],
  // Admin staff manage every event; Website Builder users only their own; team
  // secretaries their team's (keep in sync with ROLES_EVENT_MANAGERS +
  // ROLES_EVENT_OWNERS + ROLES_EVENT_TEAM in app-roles.ts).
  events: ["super_admin", "admin", "agent", "global_partner", "team_leader", "unit_manager", "team_secretary"],
  // The admin Calendar (features/dashboard/calendar) — every dated thing on one page.
  calendar: ["super_admin", "admin"],
  // The external API page (features/dashboard/api): admin path, and the page itself keeps it to API_PAGE_OWNERS.
  api: ["super_admin", "admin"],
  // Their own Website Builder site's link (the sidebar's "My Website").
  "my-website": ["agent", "global_partner", "team_leader", "unit_manager"],
  "tax-entities": ["super_admin", "admin"],
  purchases: ["super_admin", "admin"],
  "purchase-categories": ["super_admin", "admin"],
  "contact-inbox": ["super_admin", "admin"],
  "system-logs": ["super_admin", "admin"],
  // Admin staff get the full workbench; agents / TLs / UMs a fixed last-month view.
  "real-estate-data": [...ROLES_DLD_OPEN_DATA],
  listings: ["super_admin", "admin", "agent", "global_partner", "team_leader", "unit_manager"],
  "owner-documents": ["super_admin", "admin", "agent", "global_partner", "team_leader", "unit_manager"],
  // Content managers + developers get the full editor; studio viewers get read-only.
  projects: ["super_admin", "admin", "developer", "editor", ...ROLES_PROJECT_STUDIO_VIEWERS],
  company: ["developer"],
  media: ["developer"],
  sales: [...ROLES_SALES_REPORTS_ACCESS],
  "reels-maker": [...ROLES_REELS_MAKER],
  "website-builder": [...ROLES_WEBSITE_BUILDER],
  "team-sales": ["team_leader", "unit_manager"],
  // Customer feedback — the sales ladder collects reviews on themselves.
  feedback: [...ROLES_SALES_PIPELINE],
  // A2A agreement — the ladder plus admin staff, who prepare one on request.
  "a2a-agreement": [...ROLES_SALES_PIPELINE, ...ROLES_ADMIN_STAFF],
  // Internal only — external developer partners don't get our marketing
  // artwork or training library.
  materials: [...ROLES_INTERNAL_RESOURCES],
  ebooks: [...ROLES_INTERNAL_RESOURCES],
  videos: [...ROLES_INTERNAL_RESOURCES],
  // Keep in sync with INVITE_GRANTABLE_ROLES in app-roles.ts, which decides what
  // each of these ranks may then set on a recruit. Members are deliberately
  // excluded — they don't recruit.
  invite: ["super_admin", "admin", "agent", "team_leader", "unit_manager"],
  // The recruiter's own tree (app/api/genealogy is session-scoped). Admin staff read trees in Recruitment.
  genealogy: ["agent", "team_leader", "unit_manager"],
  "my-team": ["agent", "team_leader", "unit_manager"],
  // FHI Assistant: admins get the company-wide one (app/api/admin/fhi-chat);
  // agents and team leaders their own-data one (app/api/fhi-chat).
  "fhi-chat": [...ROLES_ADMIN_STAFF, ...ROLES_AGENT_ASSISTANT],
  // Their four share links in one place (features/dashboard/links).
  links: ["agent", "team_leader"],
  // Connect Claude: their own Claude signed in with their FHI login (POST /api/mcp/me, lib/oauth/server.ts).
  // A developer partner account too (2026-12-18): its company and projects (lib/mcp/developer.ts).
  "connect-claude": ["agent", "team_leader", "developer"],
  // The merchant dashboard (features/dashboard/merchant, migration 092): the
  // merchant's own QR, closed deals, documents and business profile.
  qr: ["merchant"],
  deals: ["merchant"],
  documents: ["merchant", ...ROLES_DOCUMENT_LIBRARY],
  business: ["merchant"],
  // The merchant review page on a leader's own dashboard — the page itself keeps
  // it to accounts flagged merchant_reviewer (canReviewMerchants); admins reach
  // it under their Accounts & Invites hub.
  merchants: ["team_leader", "unit_manager", "agent"],
}

export function getDashboardRouteByRole(role?: string | null) {
  const normalizedRole = normalizeAppRole(role)
  if (!normalizedRole) return "/member"
  return ROLE_DASHBOARD_MAP[normalizedRole] ?? "/member"
}

/** After login: allow `/buy` or `/rent` as safe relative targets (open redirect safe). */
export function pickSafePostLoginRedirect(nextRaw: string | null | undefined, role: string | null | undefined): string {
  const fallback = getDashboardRouteByRole(role)
  const raw = String(nextRaw ?? "").trim()
  if (!raw) return fallback
  if (raw.includes("://") || raw.startsWith("//")) return fallback
  if (!raw.startsWith("/")) return fallback
  let pathname = ""
  let search = ""
  try {
    const u = new URL(raw, "https://internal.invalid")
    pathname = u.pathname
    search = u.search
  } catch {
    return fallback
  }
  // /oauth/authorize: the Claude sign-in's consent page sends a signed-out person to the login and must get them back (lib/oauth/server.ts).
  if (pathname !== "/buy" && pathname !== "/rent" && pathname !== "/oauth/authorize") return fallback
  return pathname + search
}

export function canAccessDashboardPath(pathname: string, role?: string | null) {
  const normalizedRole = normalizeAppRole(role)
  const segments = pathname.split("/").filter(Boolean)
  const slug = segments[0] ?? ""

  // Not a role-prefixed dashboard path (e.g. the `/dashboard` redirect stub) → allow.
  if (!ROLE_SLUG_SET.has(slug)) return true

  // Super admin can access every role's dashboard.
  if (isSuperAdminRole(normalizedRole)) return true

  // Otherwise the URL's role slug must be the user's own.
  if (slug !== roleToSlug(normalizedRole)) return false

  const sub = segments[1]
  if (!sub) return true // role landing

  const allowedRoles = SUB_PATH_ROLES[sub]
  if (!allowedRoles) return true // shared page (profile, support, business-card, …)
  return roleInList(normalizedRole, allowedRoles)
}

export function isInactiveProfile(profile: Pick<AppProfile, "status"> & { is_deleted?: boolean | null }) {
  return profile.status !== "active" || profile.is_deleted === true
}

export async function getProfileByUserId(
  supabase: SupabaseClient,
  userId: string,
) {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, role, fullname, status, profile_url, metadata, is_deleted, fname, lname, timezone, birthday, gender, mailbox_address")
    .eq("id", userId)
    .single<AppProfile>()

  return { profile: data, error }
}

export async function ensureProfileForUser(
  supabase: SupabaseClient,
  user: {
    id: string
    email?: string | null
    user_metadata?: Record<string, unknown> | null
  },
) {
  const current = await getProfileByUserId(supabase, user.id)
  if (current.profile) {
    return current
  }

  if (current.error && current.error.code && current.error.code !== "PGRST116") {
    return current
  }

  const metadata = user.user_metadata ?? {}
  const fname = typeof metadata.first_name === "string"
    ? metadata.first_name.trim()
    : typeof metadata.fname === "string"
      ? metadata.fname.trim()
      : ""

  const lname = typeof metadata.last_name === "string"
    ? metadata.last_name.trim()
    : typeof metadata.lname === "string"
      ? metadata.lname.trim()
      : ""

  const fullname = [fname, lname].filter(Boolean).join(" ").trim() || (user.email ?? "User")

  const { error: bootstrapError } = await supabase
    .from("profiles")
    .insert({
      id: user.id,
      fname: fname || null,
      lname: lname || null,
      fullname,
      profile_url: typeof metadata.avatar_url === "string" ? metadata.avatar_url : null,
    })

  if (bootstrapError && bootstrapError.code !== "23505") {
    return { profile: null, error: bootstrapError }
  }

  const refreshed = await getProfileByUserId(supabase, user.id)
  if (!refreshed.profile && bootstrapError) {
    return { profile: null, error: bootstrapError }
  }

  return refreshed
}

/**
 * A photo the user actually uploaded. The Google avatar that OAuth sign-in
 * copies onto profiles doesn't count: it's a 96px thumbnail of whatever they
 * chose for Gmail years ago, and the directory/business cards need a real
 * headshot — so it may sit on the profile for display, but it doesn't satisfy
 * the minimum and complete-profile asks for an upload.
 */
export function isUploadedProfilePhoto(url: string | null | undefined): boolean {
  const u = (url ?? "").trim()
  return !!u && !/googleusercontent\.com/i.test(u)
}

/**
 * Any photo on the profile at all — an uploaded headshot OR a Google picture.
 * Only for showing an existing picture (e.g. complete-profile's preview). The
 * dashboard photo gate and the Team Report use isUploadedProfilePhoto: a Google
 * picture can be a letter avatar, so everyone uploads a real headshot.
 */
export function hasProfilePhoto(url: string | null | undefined): boolean {
  return !!(url ?? "").trim()
}

/** The avatar a Supabase OAuth user carries in user_metadata (Google sets both
 *  `avatar_url` and `picture`), or null when there isn't one. */
export function googleAvatarUrl(userMetadata: Record<string, unknown> | null | undefined): string | null {
  const m = userMetadata ?? {}
  const raw = typeof m.avatar_url === "string" ? m.avatar_url : typeof m.picture === "string" ? m.picture : ""
  return raw.trim() || null
}

export function isProfileMissingMinimumFields(profile: AppProfile) {
  const metadata = profile.metadata ?? {}
  const meta = (k: string) => (typeof metadata[k] === "string" ? (metadata[k] as string).trim() : "")
  return (
    // The photo is deliberately NOT part of this minimum. This check drives the
    // proxy's redirect to /complete-profile; the photo is instead enforced by
    // the ProfilePhotoGate modal inside the dashboard shell, which covers every
    // role (including admin staff, who are exempt from this gate) and uses the
    // isUploadedProfilePhoto rule so a Google picture doesn't count.
    !profile.fname?.trim() ||
    !profile.lname?.trim() ||
    !profile.timezone?.trim() ||
    !profile.birthday?.trim() ||
    !profile.gender?.trim() ||
    !meta("nationality") ||
    !meta("phone_number") ||
    !meta("whatsapp_number")
  )
}

/**
 * Dashboard paths allowed before personal profile is complete (photo, fname, lname, timezone, phone).
 * Developers primarily use their own dashboard subtree; forcing profile first blocked every sidebar link.
 */
export function isPathExemptFromProfileCompletionGate(pathname: string, role?: string | null) {
  const r = normalizeAppRole(role)
  const base = getDashboardRouteByRole(r)
  if (pathname === `${base}/profile` || pathname.startsWith(`${base}/profile/`)) return true
  // Developers and merchants are external business accounts: their sign-up
  // already holds what the dashboard needs, and birthday / nationality / a
  // headshot are an agent's fields, not a company's.
  if (isDeveloperRole(r) || isMerchantRole(r)) {
    return pathname === base || pathname.startsWith(`${base}/`)
  }
  return false
}

