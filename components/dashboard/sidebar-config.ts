import type { LucideIcon } from "lucide-react"
import {
  LayoutDashboard, Users, Building2, Layers, Images,
  Briefcase, Landmark, ShoppingCart, Network, FolderOpen,
  Tag, TrendingUp, LifeBuoy, CreditCard, ClipboardList, KeyRound,
  Clapperboard, LayoutTemplate, QrCode, ScrollText, Inbox, CalendarDays, CalendarRange,
  Wallet, MessagesSquare, FileText, Stamp, Globe, FolderDown, Library, MonitorPlay,
  Mail, PanelsTopLeft, FileSignature, Star, Handshake, Presentation, Wand2, Sparkles, Link2, Database, UserPlus, Files, Eye, GitBranch, Link as LinkIcon, Webhook, Store, Plug,
} from "lucide-react"
import { API_PAGE_OWNERS } from "@/lib/api-catalog"
import {
  MERCHANT_REVIEWER_FLAG,
  ROLE_DASHBOARD_MAP,
  getRoleSidebarHex,
  resolveAppRoleOrMember,
  type AppRoleId,
} from "@/lib/app-roles"

// ─── How to maintain this file ────────────────────────────────────────────────
//
// Every role owns ONE list, all of them collected in ROLE_NAV at the bottom. To
// change a role's sidebar, edit that role's list — nothing else. Order in the
// list is order in the sidebar.
//
// A list holds entries, groups, or both:
//
//   • a bare NavEntry      → one plain row in the sidebar, links straight to the page
//   • a NavGroupEntry      → ONE row in the sidebar (the group's own label + icon)
//                            that opens a hub page of bento tiles, one per item
//
// So a group is never a header with children in the sidebar — it collapses to a
// single clickable row, and its items only appear as tiles on the hub page. This
// is the pattern filipinohomes-final uses for its admin dashboard.
//
// A group with exactly ONE item is pointless as a hub, so it degrades to a
// direct link to that item — no group uses that today, but it means you can add
// a group of one without it becoming a dead one-tile page.
//
// `to` is relative to the role's own dashboard base (`ROLE_DASHBOARD_MAP`), so
// the lists never repeat `/admin` / `/agent` / … and a role's whole subtree can
// be re-slugged in app-roles.ts without touching this file:
//
//   to: ""            → the role's dashboard root      (/agent)
//   to: "listings"    → a page under it                (/agent/listings)
//   to: "/buy"        → left alone (leading slash = absolute, public pages)
//
// A group's own `to` is its hub route and needs a matching folder under
// app/(users)/{role}/ for EVERY role that uses the list (admin + superadmin) —
// a four-line wrapper rendering <HubPage hub="…" />. Each ITEM inside the group
// then needs its own page nested one level further in, under that same hub
// folder (app/(users)/{role}/{hub}/{item}/…) — hubItemHref() is what builds
// that nested href, so a hub tile, a search result, and a browser URL bar all
// agree on where an item actually lives, and the sidebar's hub row stays
// highlighted (via prefix match in shell.tsx) while you're anywhere under it.
//
// ROLE_NAV is a Record<AppRoleId, …>, so adding a role to APP_ROLES is a
// compile error here until you give it a list — no role can silently fall
// through to an empty or wrong sidebar.

// ─── Types ─────────────────────────────────────────────────────────────────────

/** A nav entry as authored in the per-role lists. See the `to` note above. */
export interface NavEntry {
  icon: LucideIcon
  label: string
  to: string
  badge?: number
  /** Row only renders when the signed-in profile has a personal mailbox. */
  requiresMailbox?: boolean
  /** Row only renders for these profile ids (one person's workbench, like the API page). */
  onlyUsers?: readonly string[]
  /** Row only renders when the signed-in profile's metadata has this key set to true (a per-person grant). */
  requiresFlag?: string
  /** One-liner under the label on the hub tile. Only used inside a group. */
  description?: string
  /** Which format mockup the hub tile shows (see hub-tile-mockups.tsx). */
  mock?: string
  /** Which real sample the tile shows instead — Library and Agent Resource only (hub-tile-previews.tsx). */
  preview?: string
}

/** A set of entries reachable through one sidebar row → a hub page of tiles. */
export interface NavGroupEntry {
  /** Sidebar row label, and the hub page's heading. */
  group: string
  /** The hub route, relative to the role's dashboard base. */
  to: string
  /** Sidebar row icon. */
  icon: LucideIcon
  items: NavEntry[]
}

/** One line in a role's list: a standalone entry or a group of them. */
export type RoleNavEntry = NavEntry | NavGroupEntry

/** A resolved sidebar row — what the shell renders. */
export interface NavItem {
  icon: LucideIcon
  label: string
  href: string
  badge?: number
}

/** A resolved hub tile — what HubTileGrid renders. */
export interface HubTile {
  icon: LucideIcon
  label: string
  href: string
  description: string
  mock?: string
  preview?: string
}

/** A destination the topbar search can jump to. */
export interface NavSearchTarget {
  icon: LucideIcon
  label: string
  href: string
  /** The hub this sits under, shown as a muted hint. Absent for top-level rows. */
  group?: string
}

const isGroup = (entry: RoleNavEntry): entry is NavGroupEntry => "group" in entry

// ─── Shared entries ───────────────────────────────────────────────────────────
// Reused across several roles. Defined once so a label or icon change lands
// everywhere it should; anything role-specific stays inline in that role's list.

const OVERVIEW: NavEntry = { icon: LayoutDashboard, label: "Overview", to: "" }
const EVENTS: NavEntry = { icon: CalendarDays, label: "Events", to: "events" }
const PROJECTS: NavEntry = { icon: FolderOpen, label: "Projects", to: "projects" }
const INVITE: NavEntry = { icon: QrCode, label: "Invite", to: "invite" }
const REELS_MAKER: NavEntry = { icon: Clapperboard, label: "Reels Maker", to: "reels-maker" }
const PHOTO_STUDIO: NavEntry = { icon: Wand2, label: "AI Photo Studio", to: "photo-studio" }
const POSTER_MAKER: NavEntry = { icon: LayoutTemplate, label: "Poster Maker", to: "poster-maker" }
const BUSINESS_CARD: NavEntry = { icon: CreditCard, label: "Business Card", to: "business-card" }
const WEBSITE_BUILDER: NavEntry = { icon: PanelsTopLeft, label: "Website Builder", to: "website-builder" }
const DIGITAL_CARD: NavEntry = { icon: Globe, label: "Digital Business Card", to: "digital-business-card" }
const SALES_REPORTS: NavEntry = { icon: TrendingUp, label: "Sales Reports", to: "sales" }
const SUPPORT_TICKETS: NavEntry = { icon: LifeBuoy, label: "Support Tickets", to: "support" }
const FEEDBACK: NavEntry = { icon: Star, label: "Customer Feedback", to: "feedback" }
const A2A_AGREEMENT: NavEntry = { icon: Handshake, label: "A2A Agreement", to: "a2a-agreement" }
// Projects picked for a client, one link to send, their details back (migration 060).
const BUYERS_LINK: NavEntry = { icon: Link2, label: "Buyers Link", to: "buyers-link" }
// Personal company mailbox (profiles.mailbox_address) — compose + own Sent.
const MY_EMAILS: NavEntry = { icon: Mail, label: "Emails", to: "leads", requiresMailbox: true }
// Shared marketing artwork. Open to every role, so it appears in all lists and
// is deliberately absent from SUB_PATH_ROLES in lib/auth.ts (unlisted = shared).
const MATERIALS: NavEntry = { icon: FolderDown, label: "Materials", to: "materials" }
// Training PDFs, also open to every role — likewise absent from SUB_PATH_ROLES.
const EBOOKS: NavEntry = { icon: Library, label: "Ebooks", to: "ebooks" }
// FHI's own films to watch and download (lib/films.ts), open to the same roles.
const VIDEOS: NavEntry = { icon: MonitorPlay, label: "Videos", to: "videos" }
// Owner document intake (NOC / Trakheesi) — sales pipeline + admin. Access is
// gated by SUB_PATH_ROLES["owner-documents"] in lib/auth.ts.
// Ad Branding: logos + the ad permit on an agent's own photo or video, all in
// the browser, nothing uploaded (features/dashboard/ad-branding). Lives inside
// Agent Resource; team secretaries, who have no Agent Resource, get it as a
// direct sidebar link ({base}/ad-branding).
const AD_BRANDING: NavEntry = { icon: Stamp, label: "Ad Branding", to: "ad-branding" }
const OWNER_DOCUMENTS: NavEntry = { icon: FileSignature, label: "Owner Documents", to: "owner-documents" }

// ─── Per-role lists ───────────────────────────────────────────────────────────

/** super_admin + admin — the full back office, behind five hub pages. */
const ADMIN_NAV: RoleNavEntry[] = [
  OVERVIEW,
  // Top-level rather than inside the Communication hub: fresh leads are the
  // first thing admins check, so they sit one click away right under Overview.
  // Gmail-style client — leads read as an inbox, replies go out as real email.
  { icon: Mail, label: "Emails", to: "leads" },
  // The one-stop analytics assistant — answers from live queries, admin only.
  { icon: Sparkles, label: "FHI Assistant", to: "fhi-chat" },
  {
    group: "Accounts & Invites",
    to: "accounts",
    icon: Users,
    items: [
      { icon: Users, label: "Account Directory", to: "users", description: "Every account, their role and status." },
      { ...INVITE,                                            description: "Invite links for onboarding new accounts." },
      // Who is waiting for approval, who recruits most, and each recruiter's downline.
      { icon: UserPlus, label: "Recruitment", to: "recruitment", description: "Accounts waiting for approval, top recruiters and their downlines." },
      // Every Global Partner grouped by the country they live in (lib/partner-signup.ts).
      { icon: Globe, label: "Global Partners", to: "global-partners", description: "Every Global Partner, grouped by the country they live in." },
      // Who the public /agents page (and the About page's faces) shows — migration 077.
      { icon: Eye, label: "Public Agents", to: "public-agents", description: "Choose which agents appear on the public Agents page." },
      // Any recruiter's whole tree, level by level (the same view agents get for their own).
      { icon: GitBranch, label: "Genealogy", to: "genealogy", description: "Any recruiter's whole tree, level by level." },
      // Any recruiter's My Team page as they see it (KPIs, top sellers, every deal).
      { icon: TrendingUp, label: "Team Performance", to: "team-performance", description: "Any recruiter's My Team page — KPIs, top sellers, every deal." },
      // The Merchant Partnership Programme (migration 092): the review queue, every merchant, their QR scans and closed deals.
      { icon: Store, label: "Merchants", to: "merchants", description: "Merchants signed by the agents — review, accept and issue their QR codes." },
    ],
  },
  { icon: Network, label: "Teams", to: "teams" },
  {
    group: "Properties & Developers",
    to: "properties",
    icon: Building2,
    items: [
      { icon: Building2,     label: "Developers", to: "developers", description: "Developer companies and their profiles." },
      { ...PROJECTS,                                                description: "Developments, units and their media." },
      { icon: ClipboardList, label: "Listings",   to: "listings",   description: "Every listing across all agents." },
      // Every developer partner's sign-in (username or email), when they last
      // used it, and Set new password — a tile here rather than its own row.
      { icon: KeyRound, label: "Developers Login", to: "developer-logins", description: "Every developer partner's sign-in, and a new password when needed." },
    ],
  },
  OWNER_DOCUMENTS,
  {
    group: "Finance",
    to: "finance",
    icon: Wallet,
    items: [
      { icon: ShoppingCart, label: "Purchases",           to: "purchases",           description: "Recorded company purchases.", mock: "purchases" },
      { icon: Tag,          label: "Purchase Categories", to: "purchase-categories", description: "Categories purchases are filed under.", mock: "purchase-categories" },
      { icon: Landmark,     label: "Tax Entities",        to: "tax-entities",        description: "Entities purchases and sales are booked to.", mock: "tax-entities" },
    ],
  },
  // Sales Reports sits at the top level rather than inside the Finance hub: it is
  // the most-visited page in that group, and every other role that can see it
  // (sales pipeline, secretaries) already reaches it in one click.
  SALES_REPORTS,
  EVENTS,
  // Everything with a date in one place — events, handovers, deals, birthdays,
  // expiries, company entries (migration 090). Admin staff only ("calendar" in SUB_PATH_ROLES).
  { icon: CalendarRange, label: "Calendar", to: "calendar" },
  // Dubai Land Department open data (transactions, rents, projects, …), proxied
  // through /api/admin/dld. Admin staff only — see SUB_PATH_ROLES in lib/auth.ts.
  { icon: Database, label: "Open Data (DLD)", to: "real-estate-data" },
  {
    group: "Agent Resource",
    to: "agent-resource",
    icon: FileText,
    items: [
      { ...WEBSITE_BUILDER, description: "Build and edit your personal agent website.", preview: "website-builder" },
      { ...AD_BRANDING,     description: "Put logos and the ad permit on your own photo or video.", preview: "ad-branding" },
      { ...REELS_MAKER,     description: "Turn a listing or project into a shareable reel.", preview: "reels-maker" },
      { ...PHOTO_STUDIO,    description: "Stage a photo with AI — add people, furniture or landscaping.", preview: "photo-studio" },
      { ...A2A_AGREEMENT,   description: "Fillable agent-to-agent collaboration agreement.", preview: "a2a-agreement" },
      { ...BUYERS_LINK,     description: "Buyer and seller links — briefs come to you.", preview: "buyers-link" },
      { ...POSTER_MAKER,    description: "Flyers and posters from any listing or project.", preview: "poster-maker" },
      { icon: Presentation, label: "Meeting Poster", to: "meeting-poster", description: "Event posters with your choice of speakers.", preview: "meeting-poster" },
      { ...BUSINESS_CARD,   description: "Your shareable digital business card.", preview: "business-card" },
      { ...DIGITAL_CARD,    description: "The one link you share — contacts, socials and QR.", preview: "digital-business-card" },
      // Every agent's website: preview, take down / restore, delete for good (features/dashboard/agent-websites).
      { icon: Globe, label: "Agent Websites", to: "agent-websites", description: "Every agent's website — preview, take down or delete.", preview: "agent-websites" },
    ],
  },
  {
    group: "Communication",
    to: "communication",
    icon: MessagesSquare,
    items: [
      { icon: Inbox, label: "Contact Inbox", to: "contact-inbox", description: "Enquiries sent from the public site.", mock: "contact-inbox", preview: "contact-inbox" },
      // Every agent's Buyers Link briefs, read-only (the agent's own page is under Agent Resource).
      { icon: Link2, label: "Buyer Leads", to: "buyer-leads", description: "Every agent's Buyers Link briefs, graded — read-only.", mock: "buyers-link", preview: "buyer-leads" },
      { ...SUPPORT_TICKETS,                                        description: "Tickets raised by agents and clients.", mock: "support-tickets", preview: "support-tickets" },
      { ...FEEDBACK,                                               description: "Client reviews of advisors — approve the ones shown on their websites.", mock: "customer-feedback", preview: "customer-feedback" },
    ],
  },
  // Marketing artwork + training PDFs, grouped under one hub (same as the sales roles).
  {
    group: "Library",
    to: "library",
    icon: Library,
    items: [
      { ...MATERIALS, description: "Branded marketing artwork to download and share.", preview: "materials" },
      { ...EBOOKS,    description: "Training guides and reference PDFs.", preview: "ebooks" },
      { ...VIDEOS,    description: "FHI's films to watch, download and share.", preview: "videos" },
      // Admin-uploadable — DLD contract forms, agreements, company templates.
      // The sales ladder has a read-only copy on its Library hub (DOCUMENTS below).
      { icon: Files, label: "Documents", to: "documents", description: "Upload and manage DLD forms, agreements and company templates.", preview: "documents" },
    ],
  },
  { icon: ScrollText, label: "Activity Logs", to: "system-logs" },
  // The keyed external API's links and key, for the one account building the
  // group's AI chat against them (lib/api-catalog.ts API_PAGE_OWNERS).
  { icon: Webhook, label: "API", to: "api", onlyUsers: API_PAGE_OWNERS },
]

/** Content-only role: developers + projects, no admin powers. */
const EDITOR_NAV: RoleNavEntry[] = [
  OVERVIEW,
  { icon: Building2, label: "Developers", to: "developers" },
  PROJECTS,
  MATERIALS,
  EBOOKS,
  VIDEOS,
]

/** External developer partners — their own company and projects only. */
const DEVELOPER_NAV: RoleNavEntry[] = [
  OVERVIEW,
  { icon: Briefcase, label: "Company Info",  to: "company"  },
  { icon: Layers,    label: "My Projects",   to: "projects" },
  { icon: Images,    label: "Media / Files", to: "media"    },
  // Their own Claude signed in with their FHI login: reads their company and projects, adds projects as drafts
  // (lib/mcp/developer.ts; "connect-claude" in SUB_PATH_ROLES).
  { icon: Plug,      label: "Connect Claude", to: "connect-claude" },
  // No MATERIALS / EBOOKS / VIDEOS here: those are internal-only (see
  // ROLES_INTERNAL_RESOURCES in app-roles.ts), and developers are external
  // partner accounts.
  SUPPORT_TICKETS,
]

/**
 * agent / team_leader / unit_manager / global_partner — identical apart from
 * the extras a particular rank gets. Events is here for all of them, scoped to
 * their OWN events on their website (ROLES_EVENT_OWNERS in app-roles.ts; admin
 * staff manage every event from their own nav).
 */
// Read-only Documents library for the sales ladder — fill in and download
// DLD forms (ROLES_DOCUMENT_LIBRARY in app-roles.ts; migration 071).
const DOCUMENTS: NavEntry = { icon: Files, label: "Documents", to: "documents" }

const salesPipelineNav = ({ projects = false, teamSales = false, invite = true, openData = false, documents = false, assistant = false } = {}): RoleNavEntry[] => [
  OVERVIEW,
  // Their own-data FHI Assistant (agents + team leaders — ROLES_AGENT_ASSISTANT; "fhi-chat" in SUB_PATH_ROLES).
  ...(assistant ? [{ icon: Sparkles, label: "FHI Assistant", to: "fhi-chat" } satisfies NavEntry] : []),
  // Their four share links on one page — team + Global Partners invites, Buyers + Sellers Link
  // (agents + team leaders, the same as the assistant; "links" in SUB_PATH_ROLES).
  ...(assistant ? [{ icon: LinkIcon, label: "Links", to: "links" } satisfies NavEntry] : []),
  // Their own Claude connected with their FHI login — reads only their data (lib/oauth/server.ts, POST /api/mcp/me; "connect-claude" in SUB_PATH_ROLES).
  ...(assistant ? [{ icon: Plug, label: "Connect Claude", to: "connect-claude" } satisfies NavEntry] : []),
  // Their Website Builder site — open/copy the link, or the prompt to build one.
  { icon: Globe, label: "My Website", to: "my-website" },
  { icon: ClipboardList, label: "My listings", to: "listings" },
  OWNER_DOCUMENTS,
  MY_EMAILS,
  // The read-only projects browser for the Poster/Reels studios — the whole
  // sales ladder has it (see ROLES_PROJECT_STUDIO_VIEWERS).
  ...(projects ? [PROJECTS] : []),
  // Global partners are recruited, they do not recruit — no Invite for them.
  ...(invite ? [INVITE] : []),
  // The merchant review page (the admins' Accounts & Invites › Merchants), for the
  // one leader an admin flagged as a reviewer (MERCHANT_REVIEWER_FLAG in app-roles.ts).
  { icon: Store, label: "Merchants", to: "merchants", requiresFlag: MERCHANT_REVIEWER_FLAG },
  // Their whole recruitment tree, level by level ("genealogy" in SUB_PATH_ROLES).
  ...(invite ? [{ icon: GitBranch, label: "Genealogy", to: "genealogy" } satisfies NavEntry] : []),
  // Their network's performance: KPIs, who sold, every deal with filters ("my-team" in SUB_PATH_ROLES).
  ...(invite ? [{ icon: Users, label: "My Team", to: "my-team" } satisfies NavEntry] : []),
  // Their own events, published on their website (migration 057).
  EVENTS,
  SALES_REPORTS,
  // Team leaders / unit managers see their whole team's production
  // (keep in sync with "team-sales" in SUB_PATH_ROLES, lib/auth.ts).
  ...(teamSales ? [{ icon: Users, label: "Team Sales", to: "team-sales" } satisfies NavEntry] : []),
  // Last month's DLD transactions, read-only (ROLES_DLD_OPEN_DATA in app-roles.ts;
  // "real-estate-data" in SUB_PATH_ROLES). Not for global partners.
  ...(openData ? [{ icon: Database, label: "Open Data (DLD)", to: "real-estate-data" } satisfies NavEntry] : []),
  FEEDBACK,
  SUPPORT_TICKETS,
  // The agent toolkit, consolidated into one hub row (mirrors admin's Agent
  // Resource). Each tile lives at agent-resource/{item} — see the matching
  // route folders under app/(users)/{agent,teamleader,unitmanager}/agent-resource.
  {
    group: "Agent Resource",
    to: "agent-resource",
    icon: FileText,
    items: [
      { ...WEBSITE_BUILDER, description: "Build and edit your personal agent website.", preview: "website-builder" },
      { ...AD_BRANDING,     description: "Put logos and the ad permit on your own photo or video.", preview: "ad-branding" },
      { ...REELS_MAKER,     description: "Turn a listing or project into a shareable reel.", preview: "reels-maker" },
      { ...A2A_AGREEMENT,   description: "Fillable agent-to-agent collaboration agreement.", preview: "a2a-agreement" },
      { ...BUYERS_LINK,     description: "Buyer and seller links — briefs come to you.", preview: "buyers-link" },
      { ...POSTER_MAKER,    description: "Flyers and posters from any listing or project.", preview: "poster-maker" },
      { ...BUSINESS_CARD,   description: "Your shareable digital business card.", preview: "business-card" },
      { ...DIGITAL_CARD,    description: "The one link you share — contacts, socials and QR.", preview: "digital-business-card" },
    ],
  },
  // Marketing artwork + training PDFs, grouped under one hub.
  {
    group: "Library",
    to: "library",
    icon: Library,
    items: [
      { ...MATERIALS, description: "Branded marketing artwork to download and share.", preview: "materials" },
      { ...EBOOKS,    description: "Training guides and reference PDFs.", preview: "ebooks" },
      { ...VIDEOS,    description: "FHI's films to watch, download and share.", preview: "videos" },
      ...(documents ? [{ ...DOCUMENTS, description: "DLD forms, agreements and company templates — fill in and download.", preview: "documents" }] : []),
    ],
  },
]

/** secretary + team_secretary — paperwork support, no listings of their own. */
const SECRETARY_NAV: RoleNavEntry[] = [
  OVERVIEW,
  SALES_REPORTS,
  SUPPORT_TICKETS,
  BUSINESS_CARD,
  DIGITAL_CARD,
  MATERIALS,
  EBOOKS,
  VIDEOS,
]

/** team_secretary — the secretary list plus their team's events (ROLES_EVENT_TEAM) and, below
 *  Videos, Ad Branding as a direct link (they have no Agent Resource hub; ROLES_AD_BRANDING). */
const TEAM_SECRETARY_NAV: RoleNavEntry[] = [OVERVIEW, SALES_REPORTS, EVENTS, ...SECRETARY_NAV.slice(2), AD_BRANDING]

/** Signed-up public users: browse, plus the self-serve tools. */
const MEMBER_NAV: RoleNavEntry[] = [
  OVERVIEW,
  // Absolute — these are the public pages, not dashboard routes.
  { icon: Building2, label: "Buy",  to: "/buy"  },
  { icon: KeyRound,  label: "Rent", to: "/rent" },
  BUSINESS_CARD,
  DIGITAL_CARD,
  REELS_MAKER,
  // Read-only projects browser, same as agents (ROLES_PROJECT_STUDIO_VIEWERS).
  PROJECTS,
  MATERIALS,
  EBOOKS,
  VIDEOS,
  // No "Profile" entry — the account card's dropdown already links to
  // {base}/profile as "Profile Settings" (see SidebarAccount in shell.tsx).
  SUPPORT_TICKETS,
]

/**
 * A merchant in the Merchant Partnership Programme (migration 092): its own
 * QR and materials, the rentals that came through it, the four official
 * documents and the business profile. Nothing of the agents' toolkit.
 */
const MERCHANT_NAV: RoleNavEntry[] = [
  OVERVIEW,
  { icon: QrCode, label: "My QR & materials", to: "qr" },
  { icon: TrendingUp, label: "Closed deals", to: "deals" },
  { icon: Files, label: "Documents", to: "documents" },
  { icon: Briefcase, label: "Business profile", to: "business" },
  SUPPORT_TICKETS,
]

/** One list per role. Exhaustive by construction — see the note at the top. */
const ROLE_NAV: Record<AppRoleId, RoleNavEntry[]> = {
  super_admin:    ADMIN_NAV,
  admin:          ADMIN_NAV,
  editor:         EDITOR_NAV,
  developer:      DEVELOPER_NAV,
  team_leader:    salesPipelineNav({ projects: true, teamSales: true, openData: true, documents: true, assistant: true }),
  unit_manager:   salesPipelineNav({ projects: true, teamSales: true, openData: true, documents: true }),
  agent:          salesPipelineNav({ projects: true, openData: true, documents: true, assistant: true }),
  secretary:      SECRETARY_NAV,
  team_secretary: TEAM_SECRETARY_NAV,
  member:         MEMBER_NAV,
  // Agents abroad: the agent sidebar, verbatim (the leaderboard is an overview
  // component, not a nav item — see GlobalPartnerOverview).
  global_partner: salesPipelineNav({ projects: true, invite: false }),
  merchant:       MERCHANT_NAV,
}

// ─── Resolution ───────────────────────────────────────────────────────────────

export function getRoleColor(role: string | null | undefined): string {
  return getRoleSidebarHex(role)
}

/** `to` → a real href against the role's dashboard base. */
function hrefFor(base: string, to: string): string {
  if (!to) return base
  if (to.startsWith("/")) return to
  return `${base}/${to}`
}

/**
 * A hub sub-item's href, nested under its own hub's path — /admin/communication/support,
 * not /admin/support. Every page inside a hub folder actually lives on disk
 * under that hub's route folder (app/(users)/{role}/{hub}/{item}/…), so this is
 * what keeps the sidebar's hub row highlighted while browsing inside it: the
 * hub genuinely is an ancestor of the URL, not just a conceptual grouping.
 *
 * Not used for the single-item collapse case (see the `only` branches above) —
 * a one-item group bypasses its hub folder entirely and links straight to the
 * item, so that item's own `to` is used unprefixed there.
 */
function hubItemHref(base: string, group: NavGroupEntry, item: NavEntry): string {
  return hrefFor(base, `${group.to}/${item.to}`)
}

function baseFor(role: string | null | undefined): string {
  // Unknown roles resolve to member, so ROLE_NAV always has a list.
  const roleId = resolveAppRoleOrMember(role)
  return ROLE_DASHBOARD_MAP[roleId] ?? ROLE_DASHBOARD_MAP.member
}

function listFor(role: string | null | undefined): RoleNavEntry[] {
  return ROLE_NAV[resolveAppRoleOrMember(role)]
}

/** The sidebar rows for a role. Groups collapse to one row each. */
export function getSidebarNavItems(
  role: string | null | undefined,
  opts: { hasMailbox?: boolean; userId?: string | null; metadata?: Record<string, unknown> | null } = {},
): NavItem[] {
  const base = baseFor(role)

  return listFor(role)
    .filter((entry) => isGroup(entry) || !entry.requiresMailbox || opts.hasMailbox)
    .filter((entry) => isGroup(entry) || !entry.onlyUsers || (!!opts.userId && entry.onlyUsers.includes(opts.userId)))
    .filter((entry) => isGroup(entry) || !entry.requiresFlag || opts.metadata?.[entry.requiresFlag] === true)
    .map((entry) => {
    if (!isGroup(entry)) {
      return { icon: entry.icon, label: entry.label, href: hrefFor(base, entry.to), badge: entry.badge }
    }
    // A single-item group isn't worth a hub — link straight to the item, but
    // keep the group's label so the sidebar still reads as the group.
    const only = entry.items.length === 1 ? entry.items[0] : null
    return {
      icon: entry.icon,
      label: entry.group,
      href: hrefFor(base, only ? only.to : entry.to),
    }
  })
}

/**
 * Every destination this role can reach, flattened for the topbar search.
 *
 * This is why the search matters under the hub model: admin's sidebar shows
 * nine rows, but the pages inside the hubs (Account Directory, Purchases,
 * Contact Inbox …) are two clicks away and invisible until you open the hub.
 * Search surfaces them directly, tagged with the hub they live under.
 */
export function getSearchTargets(role: string | null | undefined): NavSearchTarget[] {
  const base = baseFor(role)
  const out: NavSearchTarget[] = []

  for (const entry of listFor(role)) {
    if (!isGroup(entry)) {
      out.push({ icon: entry.icon, label: entry.label, href: hrefFor(base, entry.to) })
      continue
    }
    // The hub page itself, then each page inside it.
    const only = entry.items.length === 1 ? entry.items[0] : null
    out.push({
      icon: entry.icon,
      label: entry.group,
      href: hrefFor(base, only ? only.to : entry.to),
    })
    if (only) continue
    for (const item of entry.items) {
      out.push({
        icon: item.icon,
        label: item.label,
        href: hubItemHref(base, entry, item),
        group: entry.group,
      })
    }
  }

  return out
}

/** The tiles for one hub page, or null if this role has no such hub. */
/**
 * Where `pathname` sits in this role's nav: the hub that owns it (if any),
 * then the page itself. Empty when the path isn't a nav destination.
 *
 * Hub sub-item routes are nested under their hub (/admin/communication/support),
 * so most of this now falls out of a plain href match. This still earns its
 * keep for the STANDALONE case in dashboard-breadcrumb.tsx (a page that shares
 * a URL prefix with a nav destination but isn't a sub-view of it) and for
 * detail routes below a nav destination (e.g. /admin/communication/support/<uuid>),
 * which the breadcrumb resolves by walking up the path until a prefix here
 * matches, then appending whatever it trimmed off as the tail.
 */
export function getNavTrail(
  role: string | null | undefined,
  pathname: string,
): Array<{ label: string; href: string }> {
  const base = baseFor(role)

  for (const entry of listFor(role)) {
    if (!isGroup(entry)) {
      if (hrefFor(base, entry.to) === pathname) {
        return [{ label: entry.label, href: pathname }]
      }
      continue
    }

    // Single-item groups collapse to their item — mirror getSidebarNavItems.
    const only = entry.items.length === 1 ? entry.items[0] : null
    const hubHref = hrefFor(base, only ? only.to : entry.to)
    if (hubHref === pathname) return [{ label: entry.group, href: hubHref }]
    if (only) continue

    for (const item of entry.items) {
      const itemHref = hubItemHref(base, entry, item)
      if (itemHref === pathname) {
        return [
          { label: entry.group, href: hubHref },
          { label: item.label, href: itemHref },
        ]
      }
    }
  }

  return []
}

export function getHubTiles(
  role: string | null | undefined,
  hub: string,
): { title: string; tiles: HubTile[] } | null {
  const base = baseFor(role)
  const group = listFor(role).find((e): e is NavGroupEntry => isGroup(e) && e.to === hub)
  if (!group) return null

  return {
    title: group.group,
    tiles: group.items.map((item) => ({
      icon: item.icon,
      label: item.label,
      href: hubItemHref(base, group, item),
      description: item.description ?? "",
      mock: item.mock,
      preview: item.preview,
    })),
  }
}
