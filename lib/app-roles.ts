/**
 * Single source of truth for `profiles.role` values used in this app.
 * Dashboard paths, labels, colors, sidebar, and permission checks should import from here
 * so new roles or renames stay consistent.
 */

export const APP_ROLES = {
  super_admin: {
    dashboardBasePath: "/superadmin",
    adminLabel: "Super Admin",
    sidebarHexColor: "#7c3aed",
    tableBadge: { bg: "bg-purple-50", text: "text-purple-700", border: "border-purple-200" },
    shellBadge: "bg-purple-500/20 text-purple-300 border-purple-500/30",
  },
  admin: {
    dashboardBasePath: "/admin",
    adminLabel: "Admin",
    sidebarHexColor: "#0ea5e9",
    tableBadge: { bg: "bg-sky-50", text: "text-sky-700", border: "border-sky-200" },
    shellBadge: "bg-sky-500/20 text-sky-300 border-sky-500/30",
  },
  team_leader: {
    dashboardBasePath: "/teamleader",
    adminLabel: "Team Leader",
    sidebarHexColor: "#10b981",
    tableBadge: { bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200" },
    shellBadge: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  },
  unit_manager: {
    dashboardBasePath: "/unitmanager",
    adminLabel: "Unit Manager",
    sidebarHexColor: "#f59e0b",
    tableBadge: { bg: "bg-orange-50", text: "text-orange-700", border: "border-orange-200" },
    shellBadge: "bg-orange-500/20 text-orange-300 border-orange-500/30",
  },
  agent: {
    dashboardBasePath: "/agent",
    adminLabel: "Agent",
    sidebarHexColor: "#d6b357",
    tableBadge: { bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200" },
    shellBadge: "bg-[#d6b357]/20 text-[#d6b357] border-[#d6b357]/30",
  },
  secretary: {
    dashboardBasePath: "/secretary",
    adminLabel: "Secretary",
    sidebarHexColor: "#f43f5e",
    tableBadge: { bg: "bg-rose-50", text: "text-rose-700", border: "border-rose-200" },
    shellBadge: "bg-rose-500/20 text-rose-300 border-rose-500/30",
  },
  team_secretary: {
    dashboardBasePath: "/teamsecretary",
    adminLabel: "Team Secretary",
    sidebarHexColor: "#14b8a6",
    tableBadge: { bg: "bg-teal-50", text: "text-teal-700", border: "border-teal-200" },
    shellBadge: "bg-teal-500/20 text-teal-300 border-teal-500/30",
  },
  member: {
    dashboardBasePath: "/member",
    adminLabel: "Member",
    sidebarHexColor: "#64748b",
    tableBadge: { bg: "bg-slate-50", text: "text-slate-600", border: "border-slate-200" },
    shellBadge: "bg-slate-500/20 text-slate-300 border-slate-500/30",
  },
  developer: {
    dashboardBasePath: "/developer",
    adminLabel: "Developer",
    sidebarHexColor: "#6366f1",
    tableBadge: { bg: "bg-indigo-50", text: "text-indigo-700", border: "border-indigo-200" },
    shellBadge: "bg-indigo-500/20 text-indigo-300 border-indigo-500/30",
  },
  global_partner: {
    dashboardBasePath: "/globalpartner",
    adminLabel: "Global Partner",
    sidebarHexColor: "#b8913f",
    tableBadge: { bg: "bg-amber-50", text: "text-amber-800", border: "border-amber-200" },
    shellBadge: "bg-amber-500/20 text-amber-200 border-amber-500/30",
  },
  editor: {
    dashboardBasePath: "/editor",
    adminLabel: "Editor",
    sidebarHexColor: "#06b6d4",
    tableBadge: { bg: "bg-cyan-50", text: "text-cyan-700", border: "border-cyan-200" },
    shellBadge: "bg-cyan-500/20 text-cyan-300 border-cyan-500/30",
  },
  // A business in the Merchant Partnership Programme (migration 092): signed by
  // an agent, shows a QR in its shop, earns per rental. Its own dashboard only.
  merchant: {
    dashboardBasePath: "/merchant",
    adminLabel: "Merchant",
    sidebarHexColor: "#0f766e",
    tableBadge: { bg: "bg-teal-50", text: "text-teal-700", border: "border-teal-200" },
    shellBadge: "bg-teal-500/20 text-teal-200 border-teal-500/30",
  },
} as const

export type AppRoleId = keyof typeof APP_ROLES

/** Order for admin dropdowns and “all app roles”. */
export const APP_ROLE_ORDER: AppRoleId[] = [
  "super_admin",
  "admin",
  "editor",
  "team_leader",
  "unit_manager",
  "agent",
  "developer",
  "secretary",
  "team_secretary",
  "member",
  "global_partner",
  "merchant",
]

export function normalizeAppRole(role: string | null | undefined): string {
  return String(role ?? "").toLowerCase().trim()
}

export function isKnownAppRoleId(role: string | null | undefined): role is AppRoleId {
  return normalizeAppRole(role) in APP_ROLES
}

export function resolveAppRoleOrMember(role: string | null | undefined): AppRoleId {
  const r = normalizeAppRole(role)
  return r in APP_ROLES ? (r as AppRoleId) : "member"
}

/** Same keys as legacy `ROLE_DASHBOARD_MAP` in auth. Values are now `/{slug}` (no `/dashboard` prefix). */
export const ROLE_DASHBOARD_MAP: Record<string, string> = Object.fromEntries(
  (Object.keys(APP_ROLES) as AppRoleId[]).map((id) => [id, APP_ROLES[id].dashboardBasePath]),
)

/** URL slug for a role (the base path without the leading slash), e.g. `super_admin` → `superadmin`. */
export function roleToSlug(role: string | null | undefined): string {
  const id = resolveAppRoleOrMember(role)
  return APP_ROLES[id].dashboardBasePath.replace(/^\/+/, "")
}

/** All known top-level dashboard URL slugs. */
export const ROLE_SLUGS: string[] = (Object.keys(APP_ROLES) as AppRoleId[]).map((id) =>
  APP_ROLES[id].dashboardBasePath.replace(/^\/+/, ""),
)

const SLUG_SET = new Set(ROLE_SLUGS)

export function isKnownRoleSlug(slug: string | null | undefined): boolean {
  return SLUG_SET.has(String(slug ?? ""))
}

/** Reverse of `roleToSlug`: URL slug → role id, or null if unknown. */
export function slugToRoleId(slug: string | null | undefined): AppRoleId | null {
  const s = `/${String(slug ?? "")}`
  const match = (Object.keys(APP_ROLES) as AppRoleId[]).find(
    (id) => APP_ROLES[id].dashboardBasePath === s,
  )
  return match ?? null
}

export const ROLE_OPTIONS: Array<{ value: string; label: string }> = APP_ROLE_ORDER.map((id) => ({
  value: id,
  label: APP_ROLES[id].adminLabel,
}))

export const ROLE_COLORS: Record<string, { bg: string; text: string; border: string }> = Object.fromEntries(
  (Object.keys(APP_ROLES) as AppRoleId[]).map((id) => [id, APP_ROLES[id].tableBadge]),
)

export const ROLE_SHELL_BADGE: Record<string, string> = Object.fromEntries(
  (Object.keys(APP_ROLES) as AppRoleId[]).map((id) => [id, APP_ROLES[id].shellBadge]),
)

export function getRoleSidebarHex(role: string | null | undefined): string {
  const id = resolveAppRoleOrMember(role)
  return APP_ROLES[id].sidebarHexColor
}

export function roleToLabel(role?: string | null) {
  if (!role) return APP_ROLES.member.adminLabel
  const id = normalizeAppRole(role)
  if (id in APP_ROLES) return APP_ROLES[id as AppRoleId].adminLabel
  return role
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

export function roleInList(role: string | null | undefined, allowed: readonly string[]): boolean {
  const r = normalizeAppRole(role)
  return allowed.some((a) => normalizeAppRole(a) === r)
}

/** Admin UI + privileged APIs (admin + super_admin). */
export const ROLES_ADMIN_STAFF: readonly AppRoleId[] = ["super_admin", "admin"]

/**
 * Who may manage developer & project content — create/edit/delete developers and
 * projects, plus the toggles on those pages (verify, activate, publish). Admin
 * staff plus the content-only "editor" role. NOTE: this does NOT grant admin
 * powers (users, invite links, logs) — those stay ROLES_ADMIN_STAFF.
 */
export const ROLES_DEVELOPER_CONTENT_MANAGERS: readonly AppRoleId[] = ["super_admin", "admin", "editor"]

export function canManageDeveloperContent(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_DEVELOPER_CONTENT_MANAGERS)
}

/**
 * Sales hierarchy: agents, team leaders, and unit managers share the same pipeline tools
 * (e.g. `/{role}/listings`, `/{role}/sales`, public buy/rent browsing).
 */
// global_partner is an agent based abroad — same pipeline, same tools; the one
// thing they never see is the company leaderboard (ROLES_SALES_LEADERBOARD).
export const ROLES_SALES_PIPELINE: readonly AppRoleId[] = ["agent", "team_leader", "unit_manager", "global_partner"]

/** Agent Resource → Buyers Link (migration 060): the sales ladder plus admin
 *  staff, who have the same Agent Resource hub. Also who a Buyers or Sellers Link page may
 *  belong to — a link dies with its owner's access. */
export const ROLES_BUYER_LINK_OWNERS: readonly AppRoleId[] = [...ROLES_SALES_PIPELINE, "super_admin", "admin"]

/** Who admin staff can put on the public /agents page (Accounts & Invites →
 *  Public Agents, migration 077) — the About page's faces and count follow it. */
export const ROLES_PUBLIC_AGENTS: readonly AppRoleId[] = ["agent", "team_leader"]

/** Who gets the agent-side FHI Assistant (app/api/fhi-chat, migration 079):
 *  identity-bound tools over their OWN sales, the Top Sales board, projects and
 *  news — never the admin toolbox. Daily question limits live in lib/assistant-usage.ts. */
export const ROLES_AGENT_ASSISTANT: readonly AppRoleId[] = ["agent", "team_leader"]

/**
 * Who may open the Team Performance Report for their OWN team (app/api/team/report): the same two
 * ranks as Team Sales, which already shows them every member's production. Agents never — the report
 * lists each member's sales and who is waiting for approval.
 */
export const ROLES_TEAM_REPORT_LEADERS: readonly AppRoleId[] = ["team_leader", "unit_manager"]

export const ROLES_SECRETARY_LIKE: readonly AppRoleId[] = ["secretary", "team_secretary"]

/**
 * DLD open data (`/{role}/real-estate-data`, app/api/admin/dld/charts).
 * Admin staff get the whole workbench (index, every dataset table, free date
 * ranges); the sales ladder gets a read-only last-month market view built
 * from the same charts endpoint (`kind: "breakdown"` only — the route
 * enforces that). Global partners are not included.
 */
export const ROLES_DLD_OPEN_DATA: readonly AppRoleId[] = ["super_admin", "admin", "agent", "team_leader", "unit_manager"]

export function canViewDldOpenData(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_DLD_OPEN_DATA)
}

/**
 * Who sees the "Dubai market" DLD cards on their overview (2026-10-02, boss's
 * request): the Open Data roles plus Global Partners and members. Only the
 * fixed last-month breakdown — the full Open Data page stays ROLES_DLD_OPEN_DATA.
 */
export const ROLES_DLD_MARKET_OVERVIEW: readonly AppRoleId[] = [...ROLES_DLD_OPEN_DATA, "global_partner", "member"]

export function canSeeDldMarketOverview(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_DLD_MARKET_OVERVIEW)
}

/**
 * Library → Documents (DLD contract forms, agreements, company templates;
 * migration 069 + 071). Admin staff upload and delete; the sales ladder can
 * open, fill in and download. Mirrored by the `documents` RLS policies, the
 * document proxy route and the Library hub of each role's sidebar. Global
 * partners are not included.
 */
export const ROLES_DOCUMENT_LIBRARY: readonly AppRoleId[] = ["super_admin", "admin", "agent", "team_leader", "unit_manager"]

export function canViewDocumentLibrary(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_DOCUMENT_LIBRARY)
}

/** Upload / delete in the Documents library — admin staff only (RLS insert/delete policies agree). */
export function canManageDocumentLibrary(role: string | null | undefined): boolean {
  return isAdminStaffRole(role)
}

/** `/{role}/sales`, sale detail, and sale file uploads (view / assist with paperwork, not encode new sales). */
export const ROLES_SALES_REPORTS_ACCESS: readonly AppRoleId[] = [
  "super_admin",
  "admin",
  "team_leader",
  "unit_manager",
  "agent",
  "global_partner",
  "secretary",
  "team_secretary",
]

/**
 * Roles that may use buy/rent listing experiences (portal CTAs, future gated APIs).
 * **`/buy` and `/rent` are public**; members are included so the app treats them like other browsers here.
 */
export const ROLES_BUY_RENT_LISTINGS_ACCESS: readonly AppRoleId[] = [
  "super_admin",
  "admin",
  "agent",
  "global_partner",
  "team_leader",
  "unit_manager",
  "member",
]

export function canAccessBuyRentListings(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_BUY_RENT_LISTINGS_ACCESS)
}

/** Profiles listed as sales agents. */
export const ROLES_SALE_AGENT_PROFILES: readonly AppRoleId[] = ["agent", "team_leader", "unit_manager", "global_partner"]

/** Reporters pool for support tickets (matches previous query). */
export const ROLES_SUPPORT_REPORTER_POOL: readonly AppRoleId[] = [
  "agent",
  "team_leader",
  "unit_manager",
  "admin",
  "secretary",
  "team_secretary",
]

/** Internal assignees in support pickers (admin + developer). */
export const ROLES_SUPPORT_INTERNAL_ASSIGNEES: readonly AppRoleId[] = ["admin", "developer"]

/** Who may use the support UI / upload ticket files (all known roles). */
export const ROLES_SUPPORT_PORTAL: readonly AppRoleId[] = [...APP_ROLE_ORDER]

/**
 * Internal shared resources — Materials, Ebooks and Videos. Everyone except
 * `developer`: those are external partner accounts, and this is our own
 * marketing artwork and training library. Derived rather than listed so a
 * future role is included by default and only developers stay out.
 */
export const ROLES_INTERNAL_RESOURCES: readonly AppRoleId[] = APP_ROLE_ORDER.filter((r) => r !== "developer" && r !== "merchant")

/** A merchant account (the Merchant Partnership Programme, migration 092). */
export function isMerchantRole(role: string | null | undefined): boolean {
  return normalizeAppRole(role) === "merchant"
}

/**
 * Who may sign merchants to the programme — share the merchant link, see
 * "My merchants" and upload a merchant's documents for them: the whole sales
 * ladder, and admin staff (the boss signs merchants too, 2026-11-21; their
 * Invite page sits under Accounts & Invites). Admin staff also review every
 * merchant from Accounts & Invites → Merchants.
 */
export const ROLES_MERCHANT_SIGNERS: readonly AppRoleId[] = ["agent", "team_leader", "unit_manager", "global_partner", "super_admin", "admin"]

export function canSignMerchants(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_MERCHANT_SIGNERS)
}

/**
 * Who reviews merchants — sees every merchant, ticks the documents, reveals
 * the IBAN, accepts and declines: admin staff, plus any account an admin
 * flags with `profiles.metadata.merchant_reviewer = true` (Michelle Guinto,
 * the team leader who runs the Dubai side, 2026-11-21). Per person, never per
 * role, like the CEO's auto-approve flag.
 */
export const MERCHANT_REVIEWER_FLAG = "merchant_reviewer"

export function canReviewMerchants(role: string | null | undefined, metadata: Record<string, unknown> | null | undefined): boolean {
  return isAdminStaffRole(role) || metadata?.[MERCHANT_REVIEWER_FLAG] === true
}

/**
 * Who may see the company Top Sales leaderboard (per-agent revenue).
 *
 * Listed explicitly rather than derived by exclusion: ROLES_INTERNAL_RESOURCES
 * is deliberately fail-open so a future role inherits the training library by
 * default, which is the wrong default for financial data. Editors are out —
 * they are content-only and are excluded from sales everywhere else.
 */
export const ROLES_SALES_LEADERBOARD: readonly AppRoleId[] = [
  "super_admin",
  "admin",
  "team_leader",
  "unit_manager",
  "agent",
  "secretary",
  "team_secretary",
  "member",
]

/** Developer media/logo upload route (also allows content editors). */
export const ROLES_ADMIN_OR_DEVELOPER: readonly AppRoleId[] = ["super_admin", "admin", "developer", "editor"]

/**
 * Who may manage EVERY event (create company events, edit, publish,
 * registrations, raffle, certificates — including agents' own events): admin
 * staff only. Team leaders (July 2026) and editors used to have this; it was
 * withdrawn on 2026-09-25 by management's decision — registrations hold
 * attendees' personal details.
 */
export const ROLES_EVENT_MANAGERS: readonly AppRoleId[] = ["super_admin", "admin"]

/**
 * Who may run their OWN events, shown on their Website Builder site (migration
 * 057): every Website Builder user outside admin staff. They only ever see and
 * manage events they own, and need a website before they can create one.
 * Keep in sync with ROLES_WEBSITE_BUILDER.
 */
export const ROLES_EVENT_OWNERS: readonly AppRoleId[] = ["agent", "global_partner", "team_leader", "unit_manager"]

/**
 * Who manage their TEAM's events (boss 2026-12-11): a team secretary sees and
 * manages every event owned by someone in their team — its subteams included,
 * their latest active membership, the same team rule as Team Sales. They don't
 * create events (an event belongs to the agent who runs it) and not in a team
 * means no events. Not offered Claude's event tools (lib/oauth eventsScopeAllowed).
 */
export const ROLES_EVENT_TEAM: readonly AppRoleId[] = ["team_secretary"]

/** Who may use the standalone Reels Maker: admin staff, the sales pipeline, and members. */
export const ROLES_REELS_MAKER: readonly AppRoleId[] = ["super_admin", "admin", "agent", "global_partner", "team_leader", "unit_manager", "member"]

/** Who may use Poster Maker — admin staff + the sales pipeline (it lives in
 *  their Agent Resource hub). Keep in sync with the Agent Resource tiles. */
export const ROLES_POSTER_MAKER: readonly AppRoleId[] = ["super_admin", "admin", "agent", "global_partner", "team_leader", "unit_manager"]

/**
 * Who gets the read-only Projects browser (no create/edit/publish) purely to
 * open a project's Poster & Reels marketing studios. Content managers and
 * developers have their own full-access variants instead.
 */
export const ROLES_PROJECT_STUDIO_VIEWERS: readonly AppRoleId[] = ["agent", "global_partner", "team_leader", "unit_manager", "member"]

/**
 * Ad Branding (logos + the ad permit on a photo or video, all in the browser):
 * inside Agent Resource for admin staff, the sales ladder and global partners,
 * and a direct sidebar link for team secretaries (boss 2026-12-11; see
 * sidebar-config.ts).
 */
export const ROLES_AD_BRANDING: readonly AppRoleId[] = ["super_admin", "admin", "team_leader", "unit_manager", "agent", "global_partner", "team_secretary"]

/** Who may use the Website Builder (personal agent-site editor): admin staff + the sales pipeline. */
export const ROLES_WEBSITE_BUILDER: readonly AppRoleId[] = ["super_admin", "admin", "agent", "global_partner", "team_leader", "unit_manager"]

export function isAdminStaffRole(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_ADMIN_STAFF)
}

export function isSuperAdminRole(role: string | null | undefined): boolean {
  return normalizeAppRole(role) === "super_admin"
}

export function isDeveloperRole(role: string | null | undefined): boolean {
  return normalizeAppRole(role) === "developer"
}

export function isSalesPipelineRole(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_SALES_PIPELINE)
}

export function canUseBuyerLinks(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_BUYER_LINK_OWNERS)
}

export function isSecretaryLikeRole(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_SECRETARY_LIKE)
}

export function canAccessSalesReportsArea(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_SALES_REPORTS_ACCESS)
}

export function canUseSupportPortal(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_SUPPORT_PORTAL)
}

export function isSupportAdminRole(role: string | null | undefined): boolean {
  return isAdminStaffRole(role)
}

export function isAdminOrDeveloperUploadRole(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_ADMIN_OR_DEVELOPER)
}

/** Every event, company and agents' (admin staff). */
export function canManageEvents(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_EVENT_MANAGERS)
}

/** Only their own events, on their own website (see ROLES_EVENT_OWNERS). */
export function canManageOwnEvents(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_EVENT_OWNERS)
}

/** Their team's events (see ROLES_EVENT_TEAM) — kept out of canUseEventsArea, which also gates Claude's event tools. */
export function canManageTeamEvents(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_EVENT_TEAM)
}

/** The dashboard Events area at all — admins for everything, owners for theirs. */
export function canUseEventsArea(role: string | null | undefined): boolean {
  return canManageEvents(role) || canManageOwnEvents(role)
}

export function canUseReelsMaker(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_REELS_MAKER)
}

export function canUsePosterMaker(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_POSTER_MAKER)
}

export function canBrowseProjectStudios(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_PROJECT_STUDIO_VIEWERS)
}

export function canUseWebsiteBuilder(role: string | null | undefined): boolean {
  return roleInList(role, ROLES_WEBSITE_BUILDER)
}

/**
 * Which roles a user may hand to a recruit who signed up through their invite
 * link — the single source of truth for the Invite page and both
 * `/api/invite/recruits/[id]/{approve,role}` routes.
 *
 * A rank may only grant ranks below its own, so nobody can promote past
 * themselves. Agents are the deliberate exception at the bottom of the ladder:
 * they may grant their own rank, so they can promote a recruit from member to
 * agent (and back). Recruits still always REGISTER as member/pending — this
 * ladder only governs what the recruiter may change them to afterwards.
 *
 * Admin staff are the one exception: they get a team leader's reach PLUS
 * team_leader itself, which is the only rank on this ladder nobody else can hand
 * out. Everything past that — admin, super_admin, editor, developer, secretary —
 * is deliberately off the ladder and stays admin-user-editor only.
 *
 * Roles absent from this map (member, secretary, editor, developer, …) don't
 * recruit, and an empty set is what locks them out of the whole feature: the
 * recruits list, the approve route and the role route all refuse a caller who can
 * grant nothing. Keep the keys in sync with SUB_PATH_ROLES.invite in auth.ts,
 * which decides who can open the page at all.
 *
 * Every row is ordered by APP_ROLE_ORDER (senior → junior), which the dropdown
 * renders in and whose last entry is the default a recruit falls back to.
 */
const TEAM_LEADER_GRANTS: readonly AppRoleId[] = ["unit_manager", "agent", "team_secretary", "member", "global_partner"]

export const INVITE_GRANTABLE_ROLES: Record<string, readonly AppRoleId[]> = {
  // Derived from the team leader's row so the two can't drift apart.
  super_admin: ["team_leader", ...TEAM_LEADER_GRANTS],
  admin: ["team_leader", ...TEAM_LEADER_GRANTS],
  team_leader: TEAM_LEADER_GRANTS,
  unit_manager: ["agent", "member", "global_partner"],
  agent: ["agent", "member", "global_partner"],
  // global_partner is deliberately absent: partners are recruited BY a Dubai
  // agent and do not recruit themselves — no Invite page for them.
}

export function invitableRolesFor(role: string | null | undefined): readonly AppRoleId[] {
  return INVITE_GRANTABLE_ROLES[normalizeAppRole(role)] ?? []
}

export function canGrantInviteRole(
  callerRole: string | null | undefined,
  targetRole: string | null | undefined,
): boolean {
  return roleInList(targetRole, invitableRolesFor(callerRole))
}
