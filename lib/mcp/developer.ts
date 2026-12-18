import "server-only"

import { McpServer } from "@modelcontextprotocol/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { z } from "zod"
import { createAdminSupabase } from "@/lib/admin-supabase"
import type { AuditActor, AuditRequestContext } from "@/lib/audit-log"
import { COMPANY_FIELD_WORDS, cleanCompanyFields, updateCompanyInfo, type CompanyFieldsInput } from "@/lib/developer-company"
import { PROJECT_CARD_TOOL_META, registerProjectCard } from "@/lib/mcp/project-card"
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "@/lib/mcp/server"
import { isDubaiCity, isPlausiblePermitNumber } from "@/lib/permit-rules"
import { projectMissing, type ChecklistCounts, type MissingItem } from "@/lib/projects/checklist"
import { signPhotoTicket } from "@/lib/projects/photos"
import {
  MAX_EXTRA_LINES,
  MAX_UNIT_ROWS,
  PROJECT_FIELD_WORDS,
  PROJECT_ROW,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABEL,
  amenityList,
  cleanProjectFields,
  createDraftProject,
  isLiveRow,
  projectUnits,
  projectsCreatedSince,
  propertyTypeList,
  saveProjectExtras,
  saveProjectUnits,
  setProjectPublished,
  unitProblems,
  updateProjectFields,
  type ExtrasInput,
  type ProjectFieldsInput,
  type ProjectRow,
  type ProjectWriteMeta,
  type UnitInput,
  type UnitRow,
} from "@/lib/projects/write"

/**
 * The MCP server a signed-in DEVELOPER PARTNER gets (POST /api/mcp/me,
 * 2026-12-18, boss's idea via Juliecor): a developer company's own Claude
 * reads its company profile and projects on FHI, and adds or changes its
 * projects by talking — "add Marina Heights, handover Q4 2028, here is the
 * price list".
 *
 * Whose data: ONLY the company the login is linked to
 * (profiles.metadata.developer_id, read again on every call by the route).
 * Every lookup is pinned to that id inside findProjects / ownProject, so
 * another company's project answers "no project matches", as if it did not
 * exist. Never widen it.
 *
 * Reading (every connection):
 *   fhi_my_company      the company profile as FHI shows it, with totals
 *   fhi_my_projects     the projects, live and draft, with what each misses
 *   fhi_project_check   one project in full, with what it still needs
 *
 * Writing (only when the connection carries fhi:projects — the ticked box on
 * the consent screen; lib/oauth/server.ts OAUTH_SCOPE_PROJECTS):
 *   fhi_project_create   a new project, ALWAYS a draft
 *   fhi_project_update   the details (text, location, prices, dates, counts)
 *   fhi_project_units    the unit and price table
 *   fhi_project_extras   amenities, property types, features, nearby places
 *   fhi_project_publish  put a ready draft live, or take a live one offline
 *   fhi_company_update   the company's description and contact details
 *
 * Every save goes through lib/projects/write.ts (audit row "… via Claude",
 * page purge, IndexNow for a live page). Rules that are only Claude's:
 *   · a new project is always a draft; publishing is its own tool and is
 *     refused, with the list, unless the project has what a page needs —
 *     a description, a location and a cover photo (lib/projects/checklist.ts);
 *   · the same name twice returns the project that is already there;
 *   · CLAUDE_PROJECTS_DAILY_LIMIT (10) new projects per person per 24 hours;
 *   · a live project may be changed (the dashboard allows it), but never
 *     left without what a page needs (description, location);
 *   · nothing is deleted — the one exception is a price table the person
 *     asked to REPLACE, whose removed rows stay in the audit log;
 *   · the map pin (never from typed text — the Maps rule) and the Trakheesi
 *     permit are dashboard-only: each answer gives the open_in_dashboard
 *     link (<dashboard>/projects?project=<id>).
 *
 * What the person SEES: the project tools point at the project card
 * (lib/mcp/project-card.ts), which Claude shows in the chat with the tool's
 * answer. PHOTOS go through it: Claude cannot pass a picture to a tool, so
 * the card's Add photos button uploads from the person's device straight to
 * POST /api/projects/photos with the signed link this file puts in the
 * answer's structuredContent (lib/projects/photos.ts) — drafts only; a live
 * project's photos are managed in the dashboard.
 */

export type DeveloperCaller = {
  /** The signed-in person every write is logged under. */
  actor: AuditActor
  request: Partial<AuditRequestContext>
  /** Where links point: the site in production, this server in dev. */
  origin: string
  /** The person's dashboard base: "/developer". */
  dashboard: string
  /** The developer company this login is linked to — the pin on every query. */
  developerId: string
  /** The connection was allowed to add and change projects (scope fhi:projects). */
  canWrite: boolean
}

export const DEVELOPER_WRITE_TOOLS = ["fhi_project_create", "fhi_project_update", "fhi_project_units", "fhi_project_extras", "fhi_project_publish", "fhi_company_update"] as const

const DAILY_LIMIT = Math.max(1, Number(process.env.CLAUDE_PROJECTS_DAILY_LIMIT) || 10)

/* ───────────────────────── answers ───────────────────────── */

/** What a tool answers when it cannot go on: plain data for Claude to read out, never a stack. */
class Problem extends Error {
  constructor(readonly payload: Record<string, unknown>) {
    super("problem")
  }
}

/**
 * A tool's answer. `payload` is the JSON text Claude reads (and the card
 * parses); `ui` rides in structuredContent, which Claude reads only when
 * there is no text at all — so it reaches the card alone.
 */
const reply = (payload: unknown, isError = false, ui?: Record<string, unknown>) => ({
  content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  isError,
  ...(ui ? { structuredContent: { ui } } : {}),
})

/**
 * What only the card needs: the signed link its Add photos button uploads to
 * (POST /api/projects/photos) — for a DRAFT of this company, on a connection
 * that may write, valid twelve hours, bound to that project and that person.
 */
function cardExtras(payload: unknown, c: DeveloperCaller): Record<string, unknown> | undefined {
  const project = (payload as { project?: { id?: unknown; state?: unknown } } | null)?.project
  if (!c.canWrite || !c.actor.id || !project || typeof project.id !== "number" || project.state !== "Draft") return undefined
  const ticket = signPhotoTicket({ projectId: project.id, developerId: c.developerId, actorId: c.actor.id })
  return ticket ? { add_photos: { url: `${c.origin}/api/projects/photos?t=${ticket.token}`, expires: ticket.expires } } : undefined
}

async function run(name: string, c: DeveloperCaller, body: () => Promise<unknown>) {
  try {
    const payload = await body()
    return reply(payload, false, cardExtras(payload, c))
  } catch (e) {
    if (e instanceof Problem) return reply(e.payload, true)
    console.error(`[mcp/developer] ${name}`, e instanceof Error ? e.message : e)
    return reply({ saved: false, problem: "FHI could not finish this just now. Nothing was changed unless an earlier step said so. Try once more, or use the dashboard." }, true)
  }
}

/* ───────────────────────── the company ───────────────────────── */

type Company = {
  id: string
  name: string
  slug: string | null
  description: string | null
  logo_url: string | null
  website_url: string | null
  phone: string | null
  email: string | null
  address: string | null
  is_verified: boolean | null
  is_active: boolean | null
  pending_slug: string | null
}

async function companyOf(admin: SupabaseClient, c: DeveloperCaller): Promise<Company> {
  const { data, error } = await admin
    .from("developers")
    .select("id, name, slug, description, logo_url, website_url, phone, email, address, is_verified, is_active, pending_slug")
    .eq("id", c.developerId)
    .is("deleted_at", null)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Problem({ problem: "This login is not linked to a developer company on FHI any more.", do: "Tell the person to contact their FHI Global admin." })
  return data as Company
}

/* ───────────────────────── projects ───────────────────────── */

/** A literal for ILIKE: the pattern characters lose their meaning. */
const literal = (s: string) => s.replace(/[\\%_]/g, (ch) => `\\${ch}`)
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const ownProjects = (admin: SupabaseClient, c: DeveloperCaller) => admin.from("projects").select(PROJECT_ROW).eq("developer_id", c.developerId).is("deleted_at", null)

/** The company's projects that match an id, a page link / slug, or words from the name. Pinned to the company. */
async function findProjects(admin: SupabaseClient, ref: string, c: DeveloperCaller): Promise<ProjectRow[]> {
  const raw = ref.trim()
  const rows = (r: { data: unknown; error: { message: string } | null }) => {
    if (r.error) throw new Error(r.error.message)
    return (r.data ?? []) as ProjectRow[]
  }
  if (/^\d{1,9}$/.test(raw)) return rows(await ownProjects(admin, c).eq("id", Number(raw)).limit(1))
  const tail = raw.replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop()?.toLowerCase() ?? ""
  if ((raw.includes("/") || !raw.includes(" ")) && SLUG_RE.test(tail)) {
    const bySlug = rows(await ownProjects(admin, c).eq("slug", tail).limit(1))
    if (bySlug.length) return bySlug
  }
  const exact = rows(await ownProjects(admin, c).ilike("name", literal(raw)).order("updated_at", { ascending: false }).limit(5))
  if (exact.length) return exact
  return rows(await ownProjects(admin, c).ilike("name", `%${literal(raw)}%`).order("updated_at", { ascending: false }).limit(6))
}

const stateOf = (p: ProjectRow) => (isLiveRow(p) ? "Live" : p.is_published ? "Switched off" : "Draft")

/** The one project a tool acts on; several matches are listed for Claude to ask which. */
async function target(admin: SupabaseClient, ref: string, c: DeveloperCaller): Promise<ProjectRow> {
  const found = await findProjects(admin, ref, c)
  if (!found.length) {
    throw new Problem({ saved: false, problem: `None of your projects matches "${ref}".`, do: "Call fhi_my_projects to list them, then use the id." })
  }
  if (found.length > 1) {
    throw new Problem({
      saved: false,
      problem: `${found.length} of your projects match "${ref}".`,
      matches: found.map((p) => ({ id: p.id, name: p.name, state: stateOf(p) })),
      do: "Ask the person which one, then call again with its id.",
    })
  }
  return found[0]
}

/** Every row of a child table for these projects — paged, because one read stops at 1,000 rows. */
async function childRows<T>(admin: SupabaseClient, table: string, cols: string, ids: number[], tieBreak: string): Promise<T[]> {
  const out: T[] = []
  if (!ids.length) return out
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from(table).select(cols).in("project_id", ids).order("project_id").order(tieBreak).range(from, from + 999)
    if (error) throw new Error(error.message)
    const page = (data ?? []) as T[]
    out.push(...page)
    if (page.length < 1000) break
  }
  return out
}

type Counts = ChecklistCounts

/** What each project has in its child tables — the numbers the checklist needs. */
async function countsFor(admin: SupabaseClient, ids: number[]): Promise<Map<number, Counts>> {
  const map = new Map<number, Counts>(ids.map((id) => [id, { images: 0, units: 0, cheapestUnit: null, amenities: 0, propertyTypes: 0, features: 0, nearby: 0 }]))
  type Ref = { project_id: number }
  const [images, units, amenities, types, features, nearby] = await Promise.all([
    childRows<Ref>(admin, "project_images", "project_id", ids, "id"),
    childRows<Ref & { price_from: number | null }>(admin, "project_units", "project_id, price_from", ids, "id"),
    childRows<Ref>(admin, "project_amenities", "project_id", ids, "amenity_id"),
    childRows<Ref>(admin, "project_property_types", "project_id", ids, "property_type_id"),
    childRows<Ref>(admin, "project_features", "project_id", ids, "id"),
    childRows<Ref>(admin, "project_neighbors", "project_id", ids, "id"),
  ])
  const bump = (rows: Ref[], key: Exclude<keyof Counts, "cheapestUnit">) => {
    for (const r of rows) {
      const c = map.get(r.project_id)
      if (c) c[key]++
    }
  }
  bump(images, "images")
  bump(units, "units")
  bump(amenities, "amenities")
  bump(types, "propertyTypes")
  bump(features, "features")
  bump(nearby, "nearby")
  for (const u of units) {
    const c = map.get(u.project_id)
    const price = u.price_from != null && Number(u.price_from) > 0 ? Number(u.price_from) : null
    if (c && price != null && (c.cheapestUnit == null || price < c.cheapestUnit)) c.cheapestUnit = price
  }
  return map
}

const editUrl = (p: ProjectRow, c: DeveloperCaller) => `${c.origin}${c.dashboard}/projects?project=${p.id}`
/** The public page — only for a project that is online. */
const pageUrl = (p: ProjectRow, company: Company, c: DeveloperCaller) => (isLiveRow(p) && company.slug ? `${c.origin}/${company.slug}/${p.slug}` : null)
const handoverOf = (p: ProjectRow) => p.delivery_quarter?.trim() || p.delivery_date || p.expected_completion_date || null
const areaOf = (p: ProjectRow) => p.community?.trim() || p.location?.trim() || null
const num = (v: number | null) => (v == null ? null : Number(v))

function brief(p: ProjectRow, counts: Counts, company: Company, c: DeveloperCaller) {
  return {
    id: p.id,
    name: p.name,
    state: stateOf(p),
    status: PROJECT_STATUS_LABEL[p.status] ?? p.status,
    area: areaOf(p),
    city: p.city,
    price_from: num(p.launch_price_from) ?? counts.cheapestUnit,
    currency: p.currency ?? "AED",
    handover: handoverOf(p),
    unit_types: counts.units,
    photos: counts.images,
    views: p.views_count ?? 0,
    page: pageUrl(p, company, c),
    missing: projectMissing(p, counts).map((m) => m.what),
  }
}

const unitOut = (u: UnitRow) => ({
  unit_type: u.unit_type,
  layout_name: u.layout_name?.trim() || null,
  bedrooms: u.bedrooms,
  bathrooms: u.bathrooms,
  size_sqft: num(u.size_sqft),
  price_from: num(u.price_from),
  price_to: num(u.price_to),
  available_units: u.available_units,
})

/** One project as the dashboard has it, with what it still needs. */
async function describe(admin: SupabaseClient, p: ProjectRow, company: Company, c: DeveloperCaller) {
  type Named = { amenities?: { name: string } | null; property_types?: { name: string } | null }
  const [units, images, amenities, types, features, nearby] = await Promise.all([
    projectUnits(admin, p.id),
    admin.from("project_images").select("id", { count: "exact", head: true }).eq("project_id", p.id),
    admin.from("project_amenities").select("amenities(name)").eq("project_id", p.id),
    admin.from("project_property_types").select("property_types(name)").eq("project_id", p.id),
    admin.from("project_features").select("description").eq("project_id", p.id).order("id"),
    admin.from("project_neighbors").select("description").eq("project_id", p.id).order("id"),
  ])
  for (const r of [images, amenities, types, features, nearby]) if (r.error) throw new Error(r.error.message)
  const amenityNames = ((amenities.data ?? []) as unknown as Named[]).map((a) => a.amenities?.name).filter((n): n is string => Boolean(n)).sort()
  const typeNames = ((types.data ?? []) as unknown as Named[]).map((t) => t.property_types?.name).filter((n): n is string => Boolean(n)).sort()
  const featureLines = ((features.data ?? []) as { description: string | null }[]).map((f) => f.description ?? "").filter(Boolean)
  const nearbyLines = ((nearby.data ?? []) as { description: string | null }[]).map((n) => n.description ?? "").filter(Boolean)
  const prices = units.map((u) => num(u.price_from)).filter((n): n is number => n != null && n > 0)
  const counts: Counts = {
    images: images.count ?? 0,
    units: units.length,
    cheapestUnit: prices.length ? Math.min(...prices) : null,
    amenities: amenityNames.length,
    propertyTypes: typeNames.length,
    features: featureLines.length,
    nearby: nearbyLines.length,
  }
  const missing: MissingItem[] = projectMissing(p, counts)
  return {
    id: p.id,
    name: p.name,
    company: company.name,
    state: stateOf(p),
    status: PROJECT_STATUS_LABEL[p.status] ?? p.status,
    page: pageUrl(p, company, c),
    open_in_dashboard: editUrl(p, c),
    description: p.description,
    about: p.about_project,
    location: { area: p.location, community: p.community, sub_community: p.sub_community, city: p.city, country: p.country, map_pin: Boolean(p.latitude?.trim() && p.longitude?.trim()) },
    price: { from: num(p.launch_price_from), to: num(p.launch_price_to), currency: p.currency ?? "AED", cheapest_unit: counts.cheapestUnit },
    payment: {
      down_payment_percent: num(p.down_payment_percentage),
      government_fee_percent: num(p.government_fee_percentage),
      installments: p.installment_available === true,
      plan: p.payment_plan_details,
    },
    dates: { launch: p.booking_date, construction_start: p.construction_start_date, completion: p.expected_completion_date, handover_date: p.delivery_date, handover_quarter: p.delivery_quarter },
    size: { buildings: p.number_of_buildings, total_units: p.total_units, floors: p.floors },
    ownership: { freehold: p.freehold === true, type: p.ownership_type },
    sales_contact: { phone: p.sales_contact_phone, email: p.sales_contact_email },
    video_url: p.video_url,
    photos: counts.images,
    has_cover_photo: Boolean(p.main_image?.trim()),
    cover_photo: p.main_image?.trim() || null,
    units: units.map(unitOut),
    amenities: amenityNames,
    property_types: typeNames,
    features: featureLines,
    nearby: nearbyLines,
    trakheesi_permit: { number: p.trakheesi_permit_number, has_qr: Boolean(p.trakheesi_permit_url?.trim()) },
    views: p.views_count ?? 0,
    created: p.created_at,
    last_changed: p.updated_at,
    can_change_here: c.canWrite,
    missing,
    ready: !missing.some((m) => m.needed),
  }
}

/** What Claude should say next, from what is still missing. */
function nextStep(missing: MissingItem[], p: ProjectRow): string {
  const here = missing.filter((m) => m.fix === "claude")
  const there = missing.filter((m) => m.fix === "dashboard")
  const photos = there.filter((m) => m.what === "Photos" || m.what === "A cover photo")
  const dashboard = there.filter((m) => !photos.includes(m))
  const parts: string[] = []
  if (here.length) parts.push(`You can fix here, so offer to: ${here.map((m) => m.what).join(", ")}.`)
  if (photos.length) parts.push(isLiveRow(p) ? "Photos are added in the dashboard (open_in_dashboard)." : "Photos: tell the person to press Add photos on the card (it uploads from their device), or to use the dashboard.")
  if (dashboard.length) parts.push(`Only the dashboard can add: ${dashboard.map((m) => m.what).join(", ")} — give the open_in_dashboard link.`)
  if (!missing.length) parts.push("Nothing is missing.")
  if (!isLiveRow(p)) {
    const needed = missing.filter((m) => m.needed)
    parts.push(needed.length ? `It is a draft and cannot go live yet: it still needs ${needed.map((m) => m.what).join(", ")}.` : "It is a draft with what a page needs: publish it with fhi_project_publish when the person asks.")
  }
  return parts.join(" ")
}

/* ───────────────────────── tools ───────────────────────── */

async function myCompany(c: DeveloperCaller) {
  const admin = createAdminSupabase()
  const company = await companyOf(admin, c)
  const { data, error } = await ownProjects(admin, c)
  if (error) throw new Error(error.message)
  const projects = (data ?? []) as unknown as ProjectRow[]
  return {
    company: {
      name: company.name,
      page: company.slug && company.is_active !== false ? `${c.origin}/${company.slug}` : null,
      description: company.description,
      website: company.website_url,
      phone: company.phone,
      email: company.email,
      address: company.address,
      has_logo: Boolean(company.logo_url?.trim()),
      verified: company.is_verified === true,
      address_change_waiting_for_fhi: company.pending_slug ?? null,
    },
    projects: {
      total: projects.length,
      live: projects.filter(isLiveRow).length,
      drafts: projects.filter((p) => !p.is_published).length,
      total_units: projects.reduce((s, p) => s + (p.total_units ?? 0), 0),
      total_page_views: projects.reduce((s, p) => s + (p.views_count ?? 0), 0),
    },
    change_company_info: `${c.origin}${c.dashboard}/company`,
    note: "The company profile is changed in the FHI dashboard (Company Info). Projects are listed by fhi_my_projects.",
  }
}

async function myProjects(a: { show?: "all" | "live" | "draft"; search?: string; incomplete_only?: boolean; limit?: number }, c: DeveloperCaller) {
  const admin = createAdminSupabase()
  const company = await companyOf(admin, c)
  let q = ownProjects(admin, c)
  if (a.search?.trim()) {
    const s = `%${literal(a.search.trim())}%`
    q = q.or(`name.ilike.${s},community.ilike.${s},location.ilike.${s},city.ilike.${s}`)
  }
  const { data, error } = await q.order("updated_at", { ascending: false }).limit(1000)
  if (error) throw new Error(error.message)
  const all = (data ?? []) as unknown as ProjectRow[]
  const counts = await countsFor(admin, all.map((p) => p.id))
  const empty: Counts = { images: 0, units: 0, cheapestUnit: null, amenities: 0, propertyTypes: 0, features: 0, nearby: 0 }
  let rows = all.map((p) => brief(p, counts.get(p.id) ?? empty, company, c))
  if (a.show === "live") rows = rows.filter((r) => r.state === "Live")
  if (a.show === "draft") rows = rows.filter((r) => r.state !== "Live")
  if (a.incomplete_only) rows = rows.filter((r) => r.missing.length > 0)
  const limit = Math.min(Math.max(1, a.limit ?? 60), 200)
  return {
    company: company.name,
    totals: {
      projects: all.length,
      live: all.filter(isLiveRow).length,
      drafts: all.filter((p) => !p.is_published).length,
      with_something_missing: all.filter((p) => projectMissing(p, counts.get(p.id) ?? empty).length > 0).length,
      page_views: all.reduce((s, p) => s + (p.views_count ?? 0), 0),
    },
    showing: Math.min(rows.length, limit),
    not_shown: Math.max(0, rows.length - limit),
    projects: rows.slice(0, limit),
    note: "views = how many times the project's page on fhiglobal.ae was opened, all time. Use fhi_project_check with an id for one project in full.",
  }
}

async function check(a: { project: string }, c: DeveloperCaller) {
  const admin = createAdminSupabase()
  const company = await companyOf(admin, c)
  const p = await target(admin, a.project, c)
  const project = await describe(admin, p, company, c)
  return { project, next: c.canWrite ? nextStep(project.missing, p) : "This connection only reads. Changes are made in the dashboard (open_in_dashboard)." }
}

const meta = (c: DeveloperCaller): ProjectWriteMeta => ({ actor: c.actor, source: "claude", request: c.request })

/** Stops a save whose values were refused, with every reason. */
function refuse(problems: string[]): never {
  throw new Problem({ saved: false, problem: "Nothing was saved: some values were not accepted.", reasons: problems, do: "Correct them (ask the person when a value is unclear) and call again." })
}

async function create(a: ProjectFieldsInput, c: DeveloperCaller) {
  const admin = createAdminSupabase()
  const company = await companyOf(admin, c)
  const name = (a.name ?? "").trim()
  if (!name) throw new Problem({ saved: false, problem: "Nothing was saved yet: the project needs a name.", do: "Ask the person what the project is called, then call fhi_project_create again." })
  const { patch, problems } = cleanProjectFields({ ...a, name })
  if (problems.length) refuse(problems)

  // The same name twice is almost always a retry: hand back the one that is there.
  const { data: twins, error: twinErr } = await ownProjects(admin, c).ilike("name", literal(name)).order("created_at", { ascending: false }).limit(1)
  if (twinErr) throw new Error(twinErr.message)
  const twin = ((twins ?? []) as unknown as ProjectRow[])[0]
  if (twin) {
    return {
      saved: false,
      already_there: true,
      summary: "Already there. No second project was made.",
      what: `"${twin.name}" is already one of ${company.name}'s projects (${stateOf(twin)}), so no second one was made.`,
      project: await describe(admin, twin, company, c),
      do: "Tell the person it already exists. To change it, use fhi_project_update with its id.",
    }
  }

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  if (c.actor.id && (await projectsCreatedSince(admin, c.actor.id, "claude", since)) >= DAILY_LIMIT) {
    throw new Problem({ saved: false, problem: `${DAILY_LIMIT} projects were already created from Claude in the last 24 hours, which is the limit.`, do: "Create this one in the dashboard, or try again tomorrow." })
  }

  const row = await createDraftProject(admin, { developerId: c.developerId, patch, meta: meta(c) })
  const project = await describe(admin, row, company, c)
  return { saved: true, summary: "Saved as a draft.", what: `"${row.name}" was created as a draft. Only ${company.name} can see it until it is published.`, project, next: nextStep(project.missing, row) }
}

async function update(a: ProjectFieldsInput & { project: string }, c: DeveloperCaller) {
  const admin = createAdminSupabase()
  const company = await companyOf(admin, c)
  const before = await target(admin, a.project, c)
  const { project: _ref, ...fields } = a
  void _ref
  const { patch, problems } = cleanProjectFields(fields)
  if (problems.length) refuse(problems)
  if (!Object.keys(patch).length) throw new Problem({ saved: false, problem: "Nothing to change was sent.", do: "Send the fields that change." })

  // A live page is never left without what it needs: the change is refused, not the page broken.
  if (isLiveRow(before)) {
    const counts = (await countsFor(admin, [before.id])).get(before.id)
    if (counts) {
      const had = new Set(projectMissing(before, counts).filter((m) => m.needed).map((m) => m.what))
      const after = { ...before, ...patch } as ProjectRow
      const broken = projectMissing(after, counts).filter((m) => m.needed && !had.has(m.what))
      if (broken.length) {
        throw new Problem({
          saved: false,
          problem: `"${before.name}" is live, and this change would leave its page without: ${broken.map((m) => m.what).join(", ")}.`,
          do: "Send the new text instead of an empty one, or take the project offline in the dashboard first.",
        })
      }
    }
  }

  const done = await updateProjectFields(admin, { developerId: c.developerId, projectId: before.id, patch, meta: meta(c) })
  if (!done) throw new Problem({ saved: false, problem: "That project was not found.", do: "Call fhi_my_projects and use an id from the list." })
  const project = await describe(admin, done.row, company, c)
  const words = done.changed.map((k) => PROJECT_FIELD_WORDS[k] ?? k)
  return {
    saved: done.changed.length > 0,
    summary: done.changed.length ? `Updated: ${words.join(", ")}.` : "No change: it already had these values.",
    what: done.changed.length ? `Changed on "${done.row.name}": ${words.join(", ")}.${isLiveRow(done.row) ? " The project is live, so the page shows it now." : ""}` : `"${done.row.name}" already had these values, so nothing changed.`,
    changed: words,
    project,
    next: nextStep(project.missing, done.row),
  }
}

async function units(a: { project: string; units: UnitInput[]; replace_table?: boolean }, c: DeveloperCaller) {
  const admin = createAdminSupabase()
  const company = await companyOf(admin, c)
  const p = await target(admin, a.project, c)
  const problems = unitProblems(a.units ?? [])
  if (problems.length) refuse(problems)
  const done = await saveProjectUnits(admin, { developerId: c.developerId, projectId: p.id, units: a.units, replace: a.replace_table === true, meta: meta(c) })
  if (!done) throw new Problem({ saved: false, problem: "That project was not found.", do: "Call fhi_my_projects and use an id from the list." })
  const project = await describe(admin, done.row, company, c)
  const parts = [done.added && `${done.added} added`, done.updated && `${done.updated} updated`, done.removed && `${done.removed} removed`].filter(Boolean).join(", ")
  return {
    saved: true,
    summary: `Price table saved: ${parts || "no change"}.`,
    what: `The unit table of "${done.row.name}" was saved (${parts || "no change"}); it now has ${done.units.length} row${done.units.length === 1 ? "" : "s"}.${isLiveRow(done.row) ? " The project is live, so the page shows it now." : ""}`,
    project,
    next: nextStep(project.missing, done.row),
  }
}

async function extras(a: ExtrasInput & { project: string }, c: DeveloperCaller) {
  const admin = createAdminSupabase()
  const company = await companyOf(admin, c)
  const p = await target(admin, a.project, c)
  const { project: _ref, ...x } = a
  void _ref
  const done = await saveProjectExtras(admin, { developerId: c.developerId, projectId: p.id, extras: x, meta: meta(c) })
  if (!done) throw new Problem({ saved: false, problem: "That project was not found.", do: "Call fhi_my_projects and use an id from the list." })
  if ("problems" in done) refuse(done.problems)
  const project = await describe(admin, done.row, company, c)
  return { saved: true, summary: `Saved: ${done.saved.join(", ")}.`, what: `Saved on "${done.row.name}": ${done.saved.join(", ")}.`, notes: done.notes, project, next: nextStep(project.missing, done.row) }
}

async function publish(a: { project: string; action: "publish" | "unpublish" }, c: DeveloperCaller) {
  const admin = createAdminSupabase()
  const company = await companyOf(admin, c)
  const p = await target(admin, a.project, c)

  if (a.action === "publish") {
    if (isLiveRow(p)) {
      const project = await describe(admin, p, company, c)
      return { saved: false, published: true, summary: "Already live.", what: `"${p.name}" is already live.`, project, next: nextStep(project.missing, p) }
    }
    // Switched off (is_active false) is the dashboard's or an admin's decision: publishing here would flip a flag and show nothing.
    if (p.is_active === false) {
      throw new Problem({ saved: false, published: false, problem: `"${p.name}" was switched off in the dashboard, so it cannot be put live from here.`, do: "Tell the person to switch it on in the dashboard first (open_in_dashboard, Settings), or to ask their FHI Global admin.", open_in_dashboard: editUrl(p, c) })
    }
    const before = await describe(admin, p, company, c)
    const needed = before.missing.filter((m) => m.needed)
    if (needed.length) {
      throw new Problem({
        saved: false,
        published: false,
        problem: `"${p.name}" cannot go live yet: it still needs ${needed.map((m) => m.what).join(", ")}.`,
        missing: needed,
        open_in_dashboard: before.open_in_dashboard,
        do: "Tell the person what is needed and how each is fixed. Photos: the Add photos button on the project's card (call fhi_project_check to show it), or the dashboard.",
      })
    }
  } else if (!p.is_published) {
    const project = await describe(admin, p, company, c)
    return { saved: false, published: false, summary: "Already a draft.", what: `"${p.name}" is already a draft.`, project, next: nextStep(project.missing, p) }
  }

  const done = await setProjectPublished(admin, { developerId: c.developerId, projectId: p.id, publish: a.action === "publish", meta: meta(c) })
  if (!done) throw new Problem({ saved: false, problem: "That project was not found.", do: "Call fhi_my_projects and use an id from the list." })
  const project = await describe(admin, done.row, company, c)
  if (a.action === "unpublish") {
    return { saved: true, published: false, summary: "Back to draft. The page is hidden.", what: `"${done.row.name}" was taken offline: its page on fhiglobal.ae is hidden and it is a draft again. Nothing was deleted.`, project, next: nextStep(project.missing, done.row) }
  }
  // The dashboard's own reminder: a reminder, not a block — hundreds of live projects have no permit yet.
  const permit = isDubaiCity(done.row.city) && !isPlausiblePermitNumber(done.row.trakheesi_permit_number)
  return {
    saved: true,
    published: true,
    summary: "Published. It is live on fhiglobal.ae.",
    what: `"${done.row.name}" is live${project.page ? ` at ${project.page}` : ""}.`,
    ...(permit ? { reminder: "Dubai advertising needs a Trakheesi permit: tell the person to add its number and QR in the dashboard, under Overview › Trakheesi Permit." } : {}),
    project,
    next: nextStep(project.missing, done.row),
  }
}

async function companyUpdate(a: CompanyFieldsInput, c: DeveloperCaller) {
  const admin = createAdminSupabase()
  const { patch, problems } = cleanCompanyFields(a)
  if (problems.length) refuse(problems)
  if (!Object.keys(patch).length) throw new Problem({ saved: false, problem: "Nothing to change was sent.", do: "Send the fields that change: description, website, phone, email or address." })
  const done = await updateCompanyInfo(admin, { developerId: c.developerId, patch, actor: c.actor, source: "claude", request: c.request })
  if (!done) throw new Problem({ saved: false, problem: "This login is not linked to a developer company on FHI any more.", do: "Tell the person to contact their FHI Global admin." })
  const words = done.changed.map((k) => COMPANY_FIELD_WORDS[k] ?? k)
  return {
    saved: done.changed.length > 0,
    what: done.changed.length ? `Changed on ${done.name}'s company profile: ${words.join(", ")}. The company page shows it now.` : "The company profile already had these values, so nothing changed.",
    changed: words,
    ...(await myCompany(c)),
  }
}

/* ───────────────────────── the server ───────────────────────── */

const READS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
const CHANGES = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }

const REF = z.string().min(1).max(300)
const DAY = z.string().describe("YYYY-MM-DD")

/** The details a project has, in the words a developer uses. Ranges are checked on save, with a plain reason. */
const FIELDS = {
  status: z.enum(PROJECT_STATUSES).optional().describe("pre_launch (not on sale yet), launch (on sale now), under_construction, completed. A new project is pre_launch unless said."),
  description: z.string().optional().describe("Short description, one to three sentences: the first text on the page and on cards. You may write it from the person's material; facts only, no promise about returns."),
  about: z.string().optional().describe("The longer text about the project, two to four paragraphs."),
  area: z.string().optional().describe("The area or address, e.g. Dubai Marina"),
  community: z.string().optional().describe("The master community, e.g. Business Bay"),
  sub_community: z.string().optional(),
  city: z.string().optional().describe("e.g. Dubai"),
  country: z.string().optional().describe("UAE unless said"),
  price_from: z.number().nullable().optional().describe("Starting price, a plain number in the project's currency (1.2M = 1200000). null clears it."),
  price_to: z.number().nullable().optional().describe("Highest price, when stated. null clears it."),
  currency: z.string().optional().describe("Three-letter code; AED unless said"),
  down_payment_percent: z.number().nullable().optional().describe("Down payment in percent, e.g. 20"),
  government_fee_percent: z.number().nullable().optional().describe("Government / DLD fee in percent, e.g. 4"),
  payment_plan: z.string().optional().describe("The payment plan in words, e.g. 20% on booking, 50% during construction, 30% on handover"),
  installments: z.boolean().optional().describe("true when the price can be paid in instalments"),
  launch_date: DAY.nullable().optional().describe("The sales launch date, YYYY-MM-DD"),
  construction_start: DAY.nullable().optional(),
  completion_date: DAY.nullable().optional().describe("Expected completion, YYYY-MM-DD"),
  handover_date: DAY.nullable().optional().describe("The handover date when an exact day is given, YYYY-MM-DD"),
  handover_quarter: z.string().optional().describe("The handover quarter, e.g. Q4 2028 — use this when only a quarter is given"),
  buildings: z.number().nullable().optional().describe("Number of buildings or towers"),
  total_units: z.number().nullable().optional().describe("Total number of units in the project"),
  floors: z.number().nullable().optional(),
  freehold: z.boolean().optional(),
  ownership_type: z.string().optional().describe("e.g. Freehold, Leasehold"),
  sales_phone: z.string().optional().describe("The developer's sales phone, with country code"),
  sales_email: z.string().optional(),
  video_url: z.string().optional().describe("A video link (https), e.g. YouTube"),
}

const UNIT = z.object({
  unit_type: z.string().describe("e.g. Studio, 1 Bedroom, 2 Bedrooms, 3 Bedroom Townhouse"),
  layout_name: z.string().optional().describe("Only when the same type comes in several layouts, e.g. Type A"),
  bedrooms: z.number().optional().describe("0 for a studio"),
  bathrooms: z.number().optional(),
  size_sqft: z.number().optional().describe("Size in square feet; from square metres multiply by 10.764. When a range is given, the smallest."),
  price_from: z.number().optional().describe("Starting price of this type, a plain number in the project's currency"),
  price_to: z.number().optional().describe("Highest price of this type, when stated"),
  available_units: z.number().optional().describe("How many of this type are available, when stated"),
})

function instructions(c: DeveloperCaller, companyName: string): string {
  const person = c.actor.name?.replace(/\s+/g, " ").trim()
  const who = person ? `${person} of ${companyName}` : companyName
  const read = [
    `You are connected to FHI Global, a Dubai real-estate company that markets developers' projects on fhiglobal.ae, as ${who} — a developer partner. Every tool reaches only ${companyName}'s own company profile and projects; other developers' data is not here.`,
    "fhi_my_company gives the company profile and totals, fhi_my_projects lists the projects (live and draft) with what each is missing, fhi_project_check gives one project in full. Prices are in the project's currency (AED unless stated). `views` is how many times a project's page was opened.",
  ]
  if (!c.canWrite) {
    return [...read, "This connection only reads: nothing here writes to FHI. If the person wants Claude to add or change projects, they disconnect in Connect Claude in their FHI dashboard, remove this connector and add it again with the projects box ticked."].join(" ")
  }
  return [
    ...read,
    "You can also add and change this company's projects with fhi_project_create, fhi_project_update, fhi_project_units, fhi_project_extras and fhi_project_publish, and the company's own description and contact details with fhi_company_update.",
    "When the person asks to add a project and has given its name, call fhi_project_create straight away with everything they said or that is in the file they attached (a brochure, a fact sheet, a price list). Do not ask them to confirm first: it is only saved as a draft that their company alone can see, and anything can be changed afterwards. Ask a question only when the name is missing.",
    "Take every figure exactly from what the person said or attached: never invent a price, a size, a date or a number of units. Leave out what is not stated and say so. You may write the description yourself from their material, in plain factual sentences with no promise about returns.",
    "A price list or unit schedule goes to fhi_project_units, one row per unit type (per layout when a type has several). Amenities and property types are picked from FHI's own short lists, named in fhi_project_extras; anything else worth saying goes in add_features.",
    "After every save the answer lists what is still `missing`, and for each item whether you can fill it here or only the dashboard can. Tell the person briefly and offer to fill what you can.",
    "You cannot pass a picture from the chat to FHI. When a draft needs photos, tell the person to press Add photos on the project's card (it uploads from their device; the first photo becomes the cover), or to use the dashboard. The map pin and the Trakheesi permit are added only in the FHI dashboard: give the open_in_dashboard link.",
    "Publish only when the person asks for it. fhi_project_publish is refused, with the list, until the project has a description, a location and a cover photo. Nothing can be deleted from here; taking a project offline (unpublish) keeps everything.",
    "Each project tool also shows the person a card in the chat with the project's photo, status, location, price, handover, what is missing and an Open in dashboard button. Do not repeat the card field by field: say in a sentence or two what happened and what the next step is.",
    "A change to a LIVE project shows on fhiglobal.ae at once. Before changing a price or a date on a live project, say the old value and the new one in your answer.",
  ].join(" ")
}

export async function buildDeveloperMcpServer(c: DeveloperCaller): Promise<McpServer> {
  // The company's name for the instructions; a login whose company is gone still gets a server that says so on each call.
  const admin = createAdminSupabase()
  const { data } = await admin.from("developers").select("name").eq("id", c.developerId).is("deleted_at", null).maybeSingle<{ name: string | null }>()
  const companyName = data?.name?.trim() || "your company"

  const server = new McpServer({ name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION, title: "FHI Global" }, { instructions: instructions(c, companyName) })
  // The card Claude shows with each project answer; the project tools below point at it.
  registerProjectCard(server, c.origin)

  server.registerTool(
    "fhi_my_company",
    {
      title: "FHI · my company",
      description: "The developer company's profile as FHI shows it (name, description, website, contact, public page) and its totals: projects live and draft, units, page views.",
      inputSchema: z.object({}),
      annotations: READS,
    },
    async () => run("my_company", c, () => myCompany(c)),
  )
  server.registerTool(
    "fhi_my_projects",
    {
      title: "FHI · my projects",
      description: "The company's projects on FHI, newest change first: state (Live / Draft), status, area, starting price, handover, unit types, photos, page views, the public page, and what each is still missing. Use it for questions like which projects are missing a price list, how many views each got, or what is still a draft.",
      inputSchema: z.object({
        show: z.enum(["all", "live", "draft"]).optional().describe("all (default), only live, or only drafts"),
        search: z.string().max(120).optional().describe("Words from the name, the area, the community or the city"),
        incomplete_only: z.boolean().optional().describe("true = only the projects with something missing"),
        limit: z.number().optional().describe("How many to list (default 60, at most 200)"),
      }),
      annotations: READS,
    },
    async (args) => run("my_projects", c, () => myProjects(args as { show?: "all" | "live" | "draft"; search?: string; incomplete_only?: boolean; limit?: number }, c)),
  )
  server.registerTool(
    "fhi_project_check",
    {
      title: "FHI · check a project",
      description: "One of the company's projects as the FHI dashboard has it — live or draft — in full: texts, location, prices, payment plan, dates, the unit table, amenities, property types, features, nearby places, photo count, permit, page views, and what it still needs with where each item is fixed.",
      inputSchema: z.object({ project: REF.describe("The project: its id (best), its page link, or its name / words from it") }),
      annotations: READS,
      _meta: PROJECT_CARD_TOOL_META,
    },
    async (args) => run("check", c, () => check(args as { project: string }, c)),
  )
  if (!c.canWrite) return server

  const [amenities, types] = await Promise.all([amenityList(admin).catch(() => []), propertyTypeList(admin).catch(() => [])])
  const amenityNames = amenities.map((a) => a.name).join(", ")
  const typeNames = types.map((t) => t.name).join(", ")

  server.registerTool(
    "fhi_project_create",
    {
      title: "FHI · add a project (draft)",
      description: "Add a new project for the company as a DRAFT (never public). Call it directly once the name is known, with every detail the person gave or that is in the file they attached — without asking them to confirm first; a draft can be changed afterwards. Needs only a name. A project with the same name is not made twice: the answer hands back the one that is there. Answers with the saved project, the dashboard link, and what is still missing with how to fix each item. The unit table, amenities and nearby places have their own tools; photos are added by the person with the card's Add photos button.",
      inputSchema: z.object({ name: z.string().describe("The project's name, as the developer writes it"), ...FIELDS }),
      annotations: WRITES,
      _meta: PROJECT_CARD_TOOL_META,
    },
    async (args) => run("create", c, () => create(args as ProjectFieldsInput, c)),
  )
  server.registerTool(
    "fhi_project_update",
    {
      title: "FHI · change a project's details",
      description: "Change the details of one of the company's projects, draft or live: send only the fields that change. An empty text clears that field; null clears a number or a date. A live project's page shows the change at once, and a change that would leave a live page without its description or location is refused. Cannot change photos, the map pin, the permit or the page address (the dashboard does); going live or offline is fhi_project_publish.",
      inputSchema: z.object({ project: REF.describe("The project: its id (best), its page link, or its name / words from it"), name: z.string().optional().describe("A new name (the page address stays the same)"), ...FIELDS }),
      annotations: CHANGES,
      _meta: PROJECT_CARD_TOOL_META,
    },
    async (args) => run("update", c, () => update(args as ProjectFieldsInput & { project: string }, c)),
  )
  server.registerTool(
    "fhi_project_units",
    {
      title: "FHI · save a project's unit and price table",
      description: `Save the unit and price table of one of the company's projects: one row per unit type (per layout when a type has several), up to ${MAX_UNIT_ROWS} rows. A row whose unit type (and layout name) is already in the table is updated with the fields sent; a new one is added; the other rows stay. Set replace_table only when the person asks to replace the whole table: the rows not sent are then removed. Take sizes and prices exactly from the person's price list.`,
      inputSchema: z.object({
        project: REF.describe("The project: its id (best), its page link, or its name / words from it"),
        units: z.array(UNIT).describe("The rows to save"),
        replace_table: z.boolean().optional().describe("true = the rows sent become the whole table (rows not sent are removed). Only when the person asked for that."),
      }),
      annotations: CHANGES,
      _meta: PROJECT_CARD_TOOL_META,
    },
    async (args) => run("units", c, () => units(args as { project: string; units: UnitInput[]; replace_table?: boolean }, c)),
  )
  server.registerTool(
    "fhi_project_extras",
    {
      title: "FHI · save a project's amenities, types, features and nearby places",
      description: `Save what else a project page shows. amenities and property_types are picked from FHI's own lists and each is the COMPLETE list for the project (what is sent replaces the selection). Amenities: ${amenityNames || "see the dashboard"}. Property types: ${typeNames || "see the dashboard"}. add_features adds short selling points (anything not on the amenity list goes here); add_nearby adds places with their travel time, like "Dubai Mall - 10 min". Features and nearby places are only added here (up to ${MAX_EXTRA_LINES} each per call, repeats skipped); removing one is done in the dashboard.`,
      inputSchema: z.object({
        project: REF.describe("The project: its id (best), its page link, or its name / words from it"),
        amenities: z.array(z.string()).optional().describe("The complete list of the project's amenities, names from FHI's list"),
        property_types: z.array(z.string()).optional().describe("The complete list of its property types, names from FHI's list"),
        add_features: z.array(z.string()).optional().describe("Short selling points to add, a few words each"),
        add_nearby: z.array(z.string()).optional().describe('Nearby places to add, each with its travel time, e.g. "Dubai Mall - 10 min"'),
      }),
      annotations: CHANGES,
      _meta: PROJECT_CARD_TOOL_META,
    },
    async (args) => run("extras", c, () => extras(args as ExtrasInput & { project: string }, c)),
  )
  server.registerTool(
    "fhi_project_publish",
    {
      title: "FHI · publish or unpublish a project",
      description: 'action "publish" puts one of the company\'s draft projects LIVE on fhiglobal.ae — only when the person asked for it. It is refused, with the list of what is needed, unless the project has a description, a location and a cover photo. action "unpublish" takes a live project back to draft: its page is hidden and nothing is deleted.',
      inputSchema: z.object({
        project: REF.describe("The project: its id (best), its page link, or its name / words from it"),
        action: z.enum(["publish", "unpublish"]),
      }),
      annotations: CHANGES,
      _meta: PROJECT_CARD_TOOL_META,
    },
    async (args) => run("publish", c, () => publish(args as { project: string; action: "publish" | "unpublish" }, c)),
  )
  server.registerTool(
    "fhi_company_update",
    {
      title: "FHI · change the company's details",
      description: "Change the developer company's own public details on FHI: its description, website, phone, email and address. Send only the fields that change; an empty text clears a field. The company page shows the change at once. The company's name, logo and page address are changed in the dashboard (Company Info).",
      inputSchema: z.object({
        description: z.string().optional().describe("About the company, a few sentences to a few paragraphs. You may write it from the person's material; facts only."),
        website: z.string().optional().describe("The company website, starting with https://"),
        phone: z.string().optional().describe("With country code, e.g. +971 4 000 0000"),
        email: z.string().optional(),
        address: z.string().optional(),
      }),
      annotations: CHANGES,
    },
    async (args) => run("company_update", c, () => companyUpdate(args as CompanyFieldsInput, c)),
  )
  return server
}
