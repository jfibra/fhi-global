import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"
import { logAuditEvent, type AuditActor, type AuditRequestContext } from "@/lib/audit-log"
import { generateProjectSlug } from "@/lib/projects/slug"
import { purgeProjectPages } from "@/lib/seo-purge"

/**
 * Saving a developer's project ON THE SERVER (2026-12-18) — the save behind
 * Claude's project tools (lib/mcp/developer.ts). The dashboard still saves
 * from the browser (lib/project-service.ts); this file keeps to the same
 * columns, defaults and slug rule so a project made here is indistinguishable
 * from one made there.
 *
 * Every function is PINNED to one developer company: the project is looked
 * up by id AND developer_id (never by id alone), so another company's
 * project answers "not found". Each save writes one audit row (category
 * `projects`, source = the caller's, "via Claude" in the sentence) and
 * purges the project's pages through lib/seo-purge.ts — a draft is purged
 * quietly, a live page is announced to IndexNow as the dashboard does.
 *
 * Out of reach on purpose: the slug (a rename would 404 the old address),
 * the map pin (picked on a map, never from typed text), the Trakheesi permit
 * (its QR is an upload), the admin-only fields (featured, premium,
 * agent_note, SEO titles) and deleting. Photos have their own upload
 * (lib/projects/photos.ts).
 */

export type ProjectWriteMeta = {
  /** The signed-in person the save is logged under. */
  actor: AuditActor
  /** Where it came from: "claude" for the MCP tools. */
  source: string
  request: Partial<AuditRequestContext>
}

export const PROJECT_STATUSES = ["pre_launch", "launch", "under_construction", "completed"] as const
export type ProjectStatus = (typeof PROJECT_STATUSES)[number]

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  pre_launch: "Pre-launch",
  launch: "Launch",
  under_construction: "Under construction",
  completed: "Completed",
}

/** What a caller may send; the names are Claude's, the columns the table's. `""` clears a text, `null` a number or a date. */
export type ProjectFieldsInput = {
  name?: string
  status?: ProjectStatus
  description?: string
  about?: string
  area?: string
  community?: string
  sub_community?: string
  city?: string
  country?: string
  price_from?: number | null
  price_to?: number | null
  currency?: string
  down_payment_percent?: number | null
  government_fee_percent?: number | null
  payment_plan?: string
  installments?: boolean
  launch_date?: string | null
  construction_start?: string | null
  completion_date?: string | null
  handover_date?: string | null
  handover_quarter?: string
  buildings?: number | null
  total_units?: number | null
  floors?: number | null
  freehold?: boolean
  ownership_type?: string
  sales_phone?: string
  sales_email?: string
  video_url?: string
}

/** The words a person knows each field by (answers and audit sentences). */
export const PROJECT_FIELD_WORDS: Record<string, string> = {
  name: "name",
  status: "status",
  description: "description",
  about_project: "about text",
  location: "area",
  community: "community",
  sub_community: "sub-community",
  city: "city",
  country: "country",
  launch_price_from: "starting price",
  launch_price_to: "top price",
  currency: "currency",
  down_payment_percentage: "down payment",
  government_fee_percentage: "government fee",
  payment_plan_details: "payment plan",
  installment_available: "instalments",
  booking_date: "launch date",
  construction_start_date: "construction start",
  expected_completion_date: "completion date",
  delivery_date: "handover date",
  delivery_quarter: "handover quarter",
  number_of_buildings: "buildings",
  total_units: "total units",
  floors: "floors",
  freehold: "freehold",
  ownership_type: "ownership type",
  sales_contact_phone: "sales phone",
  sales_contact_email: "sales email",
  video_url: "video link",
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const QUARTER_RE = /^Q([1-4])\s*[-/ ]?\s*(20\d{2})$/i
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** A real calendar day: "2026-02-31" parses in some engines and silently becomes March. */
function realDay(s: string): boolean {
  if (!DAY_RE.test(s)) return false
  const ms = Date.parse(`${s}T00:00:00Z`)
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s
}

/**
 * Turns what a caller sent into table columns. Only the keys that were sent
 * come back (a field left out is not touched); `problems` lists every value
 * that was refused, in words the person can act on — nothing is saved when
 * it is not empty.
 */
export function cleanProjectFields(input: ProjectFieldsInput): { patch: Record<string, unknown>; problems: string[] } {
  const patch: Record<string, unknown> = {}
  const problems: string[] = []

  const str = (key: keyof ProjectFieldsInput, column: string, max: number, required = false) => {
    const v = input[key]
    if (v === undefined) return
    const s = String(v ?? "").replace(/\s+\n/g, "\n").trim()
    if (!s) {
      if (required) problems.push(`The ${PROJECT_FIELD_WORDS[column]} cannot be empty.`)
      else patch[column] = null
      return
    }
    if (s.length > max) {
      problems.push(`The ${PROJECT_FIELD_WORDS[column]} is ${s.length} characters; the limit is ${max}.`)
      return
    }
    patch[column] = s
  }
  const num = (key: keyof ProjectFieldsInput, column: string, min: number, max: number, whole = false) => {
    const v = input[key]
    if (v === undefined) return
    if (v === null) {
      patch[column] = null
      return
    }
    const n = Number(v)
    if (!Number.isFinite(n) || n < min || n > max || (whole && !Number.isInteger(n))) {
      problems.push(`The ${PROJECT_FIELD_WORDS[column]} (${String(v)}) must be ${whole ? "a whole number " : ""}between ${min.toLocaleString("en-AE")} and ${max.toLocaleString("en-AE")}.`)
      return
    }
    patch[column] = n
  }
  const day = (key: keyof ProjectFieldsInput, column: string) => {
    const v = input[key]
    if (v === undefined) return
    if (v === null || v === "") {
      patch[column] = null
      return
    }
    if (typeof v !== "string" || !realDay(v)) {
      problems.push(`The ${PROJECT_FIELD_WORDS[column]} (${String(v)}) is not a real date; send it as YYYY-MM-DD.`)
      return
    }
    patch[column] = v
  }

  str("name", "name", 160, true)
  if (input.status !== undefined) {
    if ((PROJECT_STATUSES as readonly string[]).includes(input.status)) patch.status = input.status
    else problems.push(`The status must be one of: ${PROJECT_STATUSES.join(", ")}.`)
  }
  str("description", "description", 2000)
  str("about", "about_project", 8000)
  str("area", "location", 200)
  str("community", "community", 120)
  str("sub_community", "sub_community", 120)
  str("city", "city", 120)
  str("country", "country", 120)
  num("price_from", "launch_price_from", 1_000, 10_000_000_000)
  num("price_to", "launch_price_to", 1_000, 10_000_000_000)
  if (input.currency !== undefined) {
    const c = String(input.currency ?? "").trim().toUpperCase()
    if (/^[A-Z]{3}$/.test(c)) patch.currency = c
    else problems.push("The currency must be a three-letter code such as AED.")
  }
  num("down_payment_percent", "down_payment_percentage", 0, 100)
  num("government_fee_percent", "government_fee_percentage", 0, 100)
  str("payment_plan", "payment_plan_details", 3000)
  if (input.installments !== undefined) patch.installment_available = input.installments === true
  day("launch_date", "booking_date")
  day("construction_start", "construction_start_date")
  day("completion_date", "expected_completion_date")
  day("handover_date", "delivery_date")
  if (input.handover_quarter !== undefined) {
    const raw = String(input.handover_quarter ?? "").trim()
    const m = QUARTER_RE.exec(raw)
    if (!raw) patch.delivery_quarter = null
    else if (m) patch.delivery_quarter = `Q${m[1]} ${m[2]}`
    else problems.push(`The handover quarter (${raw}) must look like Q4 2028.`)
  }
  num("buildings", "number_of_buildings", 0, 10_000, true)
  num("total_units", "total_units", 0, 1_000_000, true)
  num("floors", "floors", 0, 1_000, true)
  if (input.freehold !== undefined) patch.freehold = input.freehold === true
  str("ownership_type", "ownership_type", 60)
  str("sales_phone", "sales_contact_phone", 40)
  if (input.sales_email !== undefined) {
    const e = String(input.sales_email ?? "").trim()
    if (!e) patch.sales_contact_email = null
    else if (EMAIL_RE.test(e) && e.length <= 160) patch.sales_contact_email = e
    else problems.push(`The sales email (${e}) is not an email address.`)
  }
  if (input.video_url !== undefined) {
    const u = String(input.video_url ?? "").trim()
    if (!u) patch.video_url = null
    else if (/^https:\/\/[^\s]+$/i.test(u) && u.length <= 500) patch.video_url = u
    else problems.push("The video link must be an https:// address.")
  }

  const from = patch.launch_price_from
  const to = patch.launch_price_to
  if (typeof from === "number" && typeof to === "number" && to < from) problems.push("The top price is lower than the starting price.")

  return { patch, problems }
}

/* ───────────────────────── the project row ───────────────────────── */

export const PROJECT_ROW =
  "id, name, slug, status, listing_type, developer_id, description, about_project, location, region, community, sub_community, city, country, latitude, longitude, launch_price_from, launch_price_to, currency, government_fee_percentage, down_payment_percentage, payment_plan_details, installment_available, booking_date, construction_start_date, expected_completion_date, delivery_date, delivery_quarter, number_of_buildings, total_units, floors, main_image, video_url, views_count, freehold, ownership_type, sales_contact_phone, sales_contact_email, trakheesi_permit_number, trakheesi_permit_url, is_active, is_published, published_at, created_at, updated_at"

export type ProjectRow = {
  id: number
  name: string
  slug: string
  status: ProjectStatus
  listing_type: string | null
  developer_id: string | null
  description: string | null
  about_project: string | null
  location: string | null
  region: string | null
  community: string | null
  sub_community: string | null
  city: string | null
  country: string | null
  latitude: string | null
  longitude: string | null
  launch_price_from: number | null
  launch_price_to: number | null
  currency: string | null
  government_fee_percentage: number | null
  down_payment_percentage: number | null
  payment_plan_details: string | null
  installment_available: boolean | null
  booking_date: string | null
  construction_start_date: string | null
  expected_completion_date: string | null
  delivery_date: string | null
  delivery_quarter: string | null
  number_of_buildings: number | null
  total_units: number | null
  floors: number | null
  main_image: string | null
  video_url: string | null
  views_count: number | null
  freehold: boolean | null
  ownership_type: string | null
  sales_contact_phone: string | null
  sales_contact_email: string | null
  trakheesi_permit_number: string | null
  trakheesi_permit_url: string | null
  is_active: boolean | null
  is_published: boolean | null
  published_at: string | null
  created_at: string
  updated_at: string
}

/** One of the company's own projects, or null — the ONLY way this file reaches a project. */
export async function ownProject(admin: SupabaseClient, developerId: string, projectId: number): Promise<ProjectRow | null> {
  const { data, error } = await admin
    .from("projects")
    .select(PROJECT_ROW)
    .eq("id", projectId)
    .eq("developer_id", developerId)
    .is("deleted_at", null)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return (data as unknown as ProjectRow | null) ?? null
}

export const isLiveRow = (p: Pick<ProjectRow, "is_published" | "is_active">) => p.is_published === true && p.is_active !== false

// Stored names carry stray double spaces from registration ("John  Maizo").
const who = (meta: ProjectWriteMeta) => meta.actor.name?.replace(/\s+/g, " ").trim() || "A developer"
const via = (meta: ProjectWriteMeta) => (meta.source === "claude" ? " via Claude" : "")

async function slugTaken(admin: SupabaseClient, slug: string): Promise<boolean> {
  const { count, error } = await admin.from("projects").select("id", { count: "exact", head: true }).eq("slug", slug)
  return error ? true : (count ?? 0) > 0
}

/** A slug no project row has, soft-deleted ones included (lib/project-service.ts allocateUniqueProjectSlug). */
async function allocateSlug(admin: SupabaseClient, name: string): Promise<string> {
  const base = generateProjectSlug(name).replace(/^-+|-+$/g, "") || "project"
  if (!(await slugTaken(admin, base))) return base
  for (let attempt = 0; attempt < 25; attempt++) {
    const candidate = `${base}-${Math.random().toString(36).slice(2, 8)}`
    if (!(await slugTaken(admin, candidate))) return candidate
  }
  return `${base}-${Date.now()}`
}

/* ───────────────────────── create ───────────────────────── */

/**
 * A new project for the company — ALWAYS a draft (is_published false), with
 * the defaults the dashboard's "New project" form sends. `patch` comes from
 * cleanProjectFields and must hold a name.
 */
export async function createDraftProject(
  admin: SupabaseClient,
  opts: { developerId: string; patch: Record<string, unknown>; meta: ProjectWriteMeta },
): Promise<ProjectRow> {
  const name = String(opts.patch.name ?? "").trim()
  if (!name) throw new Error("A project needs a name")
  const slug = await allocateSlug(admin, name)
  const now = new Date().toISOString()
  const { data, error } = await admin
    .from("projects")
    .insert({
      status: "pre_launch",
      currency: "AED",
      country: "UAE",
      ...opts.patch,
      name,
      slug,
      listing_type: "sale",
      developer_id: opts.developerId,
      is_active: true,
      is_published: false,
      is_featured: false,
      is_premium: false,
      direct_from_developer: true,
      installment_available: opts.patch.installment_available === true,
      freehold: opts.patch.freehold === true,
      created_by: opts.meta.actor.id,
      updated_by: opts.meta.actor.id,
      updated_at: now,
    })
    .select(PROJECT_ROW)
    .single()
  if (error) throw new Error(error.message)
  const row = data as unknown as ProjectRow

  await logAuditEvent({
    category: "projects",
    event: "created",
    source: opts.meta.source,
    actor: opts.meta.actor,
    subjectType: "project",
    subjectId: String(row.id),
    subjectLabel: row.name,
    description: `${who(opts.meta)} created the draft project "${row.name}"${via(opts.meta)}`,
    newValues: opts.patch,
    ...opts.meta.request,
  })
  await purgeProjectPages(admin, row.id)
  return row
}

/** How many projects this person created from `source` since `sinceIso` (the daily limit's count). */
export async function projectsCreatedSince(admin: SupabaseClient, actorId: string, source: string, sinceIso: string): Promise<number> {
  const { count, error } = await admin
    .from("audit_logs")
    .select("id", { count: "exact", head: true })
    .eq("category", "projects")
    .eq("event", "created")
    .eq("source", source)
    .eq("actor_id", actorId)
    .gte("created_at", sinceIso)
  if (error) throw new Error(error.message)
  return count ?? 0
}

/* ───────────────────────── details ───────────────────────── */

/**
 * Changes the details of one of the company's projects. Only the columns
 * whose value really differs are written; `changed` names them. A live
 * project may be edited (the dashboard allows it), and the page is purged
 * and announced.
 */
export async function updateProjectFields(
  admin: SupabaseClient,
  opts: { developerId: string; projectId: number; patch: Record<string, unknown>; meta: ProjectWriteMeta },
): Promise<{ row: ProjectRow; changed: string[] } | null> {
  const before = await ownProject(admin, opts.developerId, opts.projectId)
  if (!before) return null
  const prev = before as unknown as Record<string, unknown>
  const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null) || (typeof a === "number" && Number(b) === a)
  const changed = Object.keys(opts.patch).filter((k) => !same(opts.patch[k], prev[k]))
  if (!changed.length) return { row: before, changed: [] }

  const write: Record<string, unknown> = { updated_at: new Date().toISOString(), updated_by: opts.meta.actor.id }
  for (const k of changed) write[k] = opts.patch[k]
  const { data, error } = await admin
    .from("projects")
    .update(write)
    .eq("id", before.id)
    .eq("developer_id", opts.developerId)
    .select(PROJECT_ROW)
    .single()
  if (error) throw new Error(error.message)
  const row = data as unknown as ProjectRow

  await logAuditEvent({
    category: "projects",
    event: "updated",
    source: opts.meta.source,
    actor: opts.meta.actor,
    subjectType: "project",
    subjectId: String(row.id),
    subjectLabel: row.name,
    description: `${who(opts.meta)} changed the ${changed.map((k) => PROJECT_FIELD_WORDS[k] ?? k).join(", ")} of "${row.name}"${via(opts.meta)}`,
    oldValues: Object.fromEntries(changed.map((k) => [k, prev[k] ?? null])),
    newValues: Object.fromEntries(changed.map((k) => [k, opts.patch[k] ?? null])),
    changedKeys: changed,
    ...opts.meta.request,
  })
  await purgeProjectPages(admin, row.id)
  return { row, changed }
}

/* ───────────────────────── publish ───────────────────────── */

/**
 * Puts one of the company's projects online, or takes it back to draft — the
 * dashboard's Publish button (toggleProjectPublish), on the server. Whether
 * the project is READY is the caller's check (lib/projects/checklist.ts);
 * this only flips the flag, logs it and purges: going live is announced to
 * IndexNow, going offline is announced as a removal.
 */
export async function setProjectPublished(
  admin: SupabaseClient,
  opts: { developerId: string; projectId: number; publish: boolean; meta: ProjectWriteMeta },
): Promise<{ row: ProjectRow; changed: boolean } | null> {
  const before = await ownProject(admin, opts.developerId, opts.projectId)
  if (!before) return null
  if ((before.is_published === true) === opts.publish) return { row: before, changed: false }
  const now = new Date().toISOString()
  const { data, error } = await admin
    .from("projects")
    .update({ is_published: opts.publish, published_at: opts.publish ? now : null, updated_at: now, updated_by: opts.meta.actor.id })
    .eq("id", before.id)
    .eq("developer_id", opts.developerId)
    .select(PROJECT_ROW)
    .single()
  if (error) throw new Error(error.message)
  const row = data as unknown as ProjectRow

  await logAuditEvent({
    category: "projects",
    event: opts.publish ? "published" : "unpublished",
    source: opts.meta.source,
    actor: opts.meta.actor,
    subjectType: "project",
    subjectId: String(row.id),
    subjectLabel: row.name,
    description: `${who(opts.meta)} ${opts.publish ? "published" : "took offline"} "${row.name}"${via(opts.meta)}`,
    oldValues: { is_published: before.is_published === true },
    newValues: { is_published: opts.publish },
    changedKeys: ["is_published"],
    ...opts.meta.request,
  })
  // Taking a page that was online off the site is a removal; a project that was switched off anyway is only purged.
  await purgeProjectPages(admin, row.id, { removed: !opts.publish && isLiveRow(before) })
  return { row, changed: true }
}

/* ───────────────────────── the unit and price table ───────────────────────── */

export type UnitInput = {
  unit_type: string
  layout_name?: string
  bedrooms?: number
  bathrooms?: number
  size_sqft?: number
  price_from?: number
  price_to?: number
  available_units?: number
}

export type UnitRow = {
  id: number
  unit_type: string
  layout_name: string | null
  bedrooms: number | null
  bathrooms: number | null
  size_sqft: number | null
  size_sqm: number | null
  price_from: number | null
  price_to: number | null
  floor_plan_image: string | null
  available_units: number | null
  is_available: boolean | null
}

const UNIT_ROW = "id, unit_type, layout_name, bedrooms, bathrooms, size_sqft, size_sqm, price_from, price_to, floor_plan_image, available_units, is_available"
export const MAX_UNIT_ROWS = 60

const unitKey = (type: string, layout?: string | null) => `${type.trim().toLowerCase().replace(/\s+/g, " ")}|${(layout ?? "").trim().toLowerCase().replace(/\s+/g, " ")}`

/** Checks a price table before anything is written; the answer names the row at fault. */
export function unitProblems(units: UnitInput[]): string[] {
  const problems: string[] = []
  if (!units.length) problems.push("The table is empty: send at least one unit type.")
  if (units.length > MAX_UNIT_ROWS) problems.push(`The table has ${units.length} rows; the limit is ${MAX_UNIT_ROWS}.`)
  const seen = new Set<string>()
  units.forEach((u, i) => {
    const label = `Row ${i + 1}${u.unit_type?.trim() ? ` (${u.unit_type.trim()})` : ""}`
    const type = String(u.unit_type ?? "").trim()
    if (!type || type.length > 60) problems.push(`${label}: the unit type is needed (up to 60 characters), for example Studio or 2 Bedrooms.`)
    const key = unitKey(type, u.layout_name)
    if (seen.has(key)) problems.push(`${label}: this unit type is in the table twice. Give each row its own layout name, or merge them.`)
    seen.add(key)
    const range = (v: number | undefined, what: string, min: number, max: number, whole = false) => {
      if (v === undefined) return
      if (!Number.isFinite(v) || v < min || v > max || (whole && !Number.isInteger(v))) problems.push(`${label}: the ${what} (${v}) must be between ${min.toLocaleString("en-AE")} and ${max.toLocaleString("en-AE")}.`)
    }
    range(u.bedrooms, "bedrooms", 0, 20, true)
    range(u.bathrooms, "bathrooms", 0, 20, true)
    range(u.size_sqft, "size in sq ft", 50, 200_000)
    range(u.price_from, "price", 1_000, 10_000_000_000)
    range(u.price_to, "top price", 1_000, 10_000_000_000)
    range(u.available_units, "available units", 0, 100_000, true)
    if (u.price_from !== undefined && u.price_to !== undefined && u.price_to < u.price_from) problems.push(`${label}: the top price is lower than the price.`)
    if ((u.layout_name ?? "").length > 80) problems.push(`${label}: the layout name is longer than 80 characters.`)
  })
  return problems
}

export async function projectUnits(admin: SupabaseClient, projectId: number): Promise<UnitRow[]> {
  const { data, error } = await admin.from("project_units").select(UNIT_ROW).eq("project_id", projectId).order("price_from", { ascending: true, nullsFirst: false }).order("id")
  if (error) throw new Error(error.message)
  return (data ?? []) as unknown as UnitRow[]
}

/**
 * Saves the unit and price table. A row is matched to an existing one by its
 * unit type and layout name: a match is updated (only the fields sent), a
 * new one is added. `replace` also removes the rows that are not in the new
 * table — only when the person asked for the whole table to be replaced; the
 * removed rows stay in the audit log. A matched row keeps its floor plan.
 */
export async function saveProjectUnits(
  admin: SupabaseClient,
  opts: { developerId: string; projectId: number; units: UnitInput[]; replace: boolean; meta: ProjectWriteMeta },
): Promise<{ row: ProjectRow; units: UnitRow[]; added: number; updated: number; removed: number } | null> {
  const project = await ownProject(admin, opts.developerId, opts.projectId)
  if (!project) return null
  const existing = await projectUnits(admin, project.id)
  const byKey = new Map<string, UnitRow>()
  for (const e of existing) if (!byKey.has(unitKey(e.unit_type, e.layout_name))) byKey.set(unitKey(e.unit_type, e.layout_name), e)

  const now = new Date().toISOString()
  const kept = new Set<number>()
  const inserts: Record<string, unknown>[] = []
  let updated = 0
  for (const u of opts.units) {
    const fields: Record<string, unknown> = { unit_type: u.unit_type.trim(), updated_at: now }
    if (u.layout_name !== undefined) fields.layout_name = u.layout_name.trim()
    if (u.bedrooms !== undefined) fields.bedrooms = u.bedrooms
    if (u.bathrooms !== undefined) fields.bathrooms = u.bathrooms
    if (u.size_sqft !== undefined) fields.size_sqft = u.size_sqft
    if (u.price_from !== undefined) fields.price_from = u.price_from
    if (u.price_to !== undefined) fields.price_to = u.price_to
    if (u.available_units !== undefined) fields.available_units = u.available_units
    const match = byKey.get(unitKey(u.unit_type, u.layout_name))
    if (match) {
      kept.add(match.id)
      // The row keeps the name it has ("1 Bedroom" stays, whatever capitals were sent).
      delete fields.unit_type
      delete fields.layout_name
      const { error } = await admin.from("project_units").update(fields).eq("id", match.id).eq("project_id", project.id)
      if (error) throw new Error(error.message)
      updated++
    } else {
      inserts.push({ project_id: project.id, is_available: true, layout_name: "", ...fields })
    }
  }
  if (inserts.length) {
    const { error } = await admin.from("project_units").insert(inserts)
    if (error) throw new Error(error.message)
  }
  const gone = opts.replace ? existing.filter((e) => !kept.has(e.id)) : []
  if (gone.length) {
    const { error } = await admin.from("project_units").delete().in("id", gone.map((g) => g.id)).eq("project_id", project.id)
    if (error) throw new Error(error.message)
  }
  await admin.from("projects").update({ updated_at: now, updated_by: opts.meta.actor.id }).eq("id", project.id).eq("developer_id", opts.developerId)

  const parts = [inserts.length && `${inserts.length} added`, updated && `${updated} updated`, gone.length && `${gone.length} removed`].filter(Boolean).join(", ")
  await logAuditEvent({
    category: "projects",
    event: "units_saved",
    source: opts.meta.source,
    actor: opts.meta.actor,
    subjectType: "project",
    subjectId: String(project.id),
    subjectLabel: project.name,
    description: `${who(opts.meta)} saved the unit table of "${project.name}"${via(opts.meta)} (${parts || "no change"})`,
    oldValues: gone.length ? { removed: gone } : null,
    newValues: { units: opts.units, replace: opts.replace },
    ...opts.meta.request,
  })
  await purgeProjectPages(admin, project.id)
  return { row: project, units: await projectUnits(admin, project.id), added: inserts.length, updated, removed: gone.length }
}

/* ───────────────────────── amenities, property types, features, nearby places ───────────────────────── */

export type ExtrasInput = {
  /** The COMPLETE list of the project's amenities, by name from FHI's list. */
  amenities?: string[]
  /** The COMPLETE list of its property types, by name from FHI's list. */
  property_types?: string[]
  /** Selling points to add (those already there are skipped). */
  add_features?: string[]
  /** Nearby places to add, each with its travel time ("Dubai Mall - 10 min"). */
  add_nearby?: string[]
}

type Named = { id: number; name: string }

export async function amenityList(admin: SupabaseClient): Promise<Named[]> {
  const { data, error } = await admin.from("amenities").select("id, name").order("name")
  if (error) throw new Error(error.message)
  return (data ?? []) as Named[]
}

export async function propertyTypeList(admin: SupabaseClient): Promise<Named[]> {
  const { data, error } = await admin.from("property_types").select("id, name").order("name")
  if (error) throw new Error(error.message)
  return (data ?? []) as Named[]
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

/** Names → ids from one of FHI's fixed lists; a name that is not on the list comes back in `unknown`. */
function pick(names: string[], list: Named[]): { ids: number[]; unknown: string[] } {
  const byName = new Map(list.map((l) => [norm(l.name), l.id]))
  const ids = new Set<number>()
  const unknown: string[] = []
  for (const n of names) {
    const id = byName.get(norm(n))
    if (id === undefined) unknown.push(n)
    else ids.add(id)
  }
  return { ids: [...ids], unknown }
}

export const MAX_EXTRA_LINES = 20
const MAX_LINE = 160

export async function saveProjectExtras(
  admin: SupabaseClient,
  opts: { developerId: string; projectId: number; extras: ExtrasInput; meta: ProjectWriteMeta },
): Promise<{ row: ProjectRow; saved: string[]; notes: string[] } | { problems: string[] } | null> {
  const project = await ownProject(admin, opts.developerId, opts.projectId)
  if (!project) return null
  const x = opts.extras
  const problems: string[] = []
  const notes: string[] = []
  const saved: string[] = []

  const lines = (list: string[] | undefined, what: string): string[] => {
    const out = [...new Set((list ?? []).map((l) => String(l ?? "").replace(/\s+/g, " ").trim()).filter(Boolean))]
    if (out.length > MAX_EXTRA_LINES) problems.push(`Send at most ${MAX_EXTRA_LINES} ${what} in one go.`)
    for (const l of out) if (l.length > MAX_LINE) problems.push(`This ${what.replace(/s$/, "")} is longer than ${MAX_LINE} characters: "${l.slice(0, 60)}…"`)
    return out
  }
  const features = lines(x.add_features, "features")
  const nearby = lines(x.add_nearby, "nearby places")

  const amenities = x.amenities ? pick(x.amenities, await amenityList(admin)) : null
  const types = x.property_types ? pick(x.property_types, await propertyTypeList(admin)) : null
  if (amenities?.unknown.length) problems.push(`Not on FHI's amenity list: ${amenities.unknown.join(", ")}. Use only names from the list, and put anything else in add_features.`)
  if (types?.unknown.length) problems.push(`Not on FHI's property type list: ${types.unknown.join(", ")}.`)
  if (problems.length) return { problems }

  if (amenities) {
    const { error: delErr } = await admin.from("project_amenities").delete().eq("project_id", project.id)
    if (delErr) throw new Error(delErr.message)
    if (amenities.ids.length) {
      const { error } = await admin.from("project_amenities").insert(amenities.ids.map((amenity_id) => ({ project_id: project.id, amenity_id })))
      if (error) throw new Error(error.message)
    }
    saved.push(`amenities (${amenities.ids.length})`)
  }
  if (types) {
    const { error: delErr } = await admin.from("project_property_types").delete().eq("project_id", project.id)
    if (delErr) throw new Error(delErr.message)
    if (types.ids.length) {
      const { error } = await admin.from("project_property_types").insert(types.ids.map((property_type_id) => ({ project_id: project.id, property_type_id })))
      if (error) throw new Error(error.message)
    }
    saved.push(`property types (${types.ids.length})`)
  }
  if (features.length) {
    const { data: have, error } = await admin.from("project_features").select("description").eq("project_id", project.id)
    if (error) throw new Error(error.message)
    const there = new Set((have ?? []).map((h) => norm(String(h.description ?? ""))))
    const fresh = features.filter((f) => !there.has(norm(f)))
    if (fresh.length) {
      const { error: insErr } = await admin.from("project_features").insert(fresh.map((description) => ({ project_id: project.id, description })))
      if (insErr) throw new Error(insErr.message)
    }
    saved.push(`features (${fresh.length} added)`)
    if (fresh.length < features.length) notes.push(`${features.length - fresh.length} feature${features.length - fresh.length === 1 ? " was" : "s were"} already there and skipped.`)
  }
  if (nearby.length) {
    const { data: have, error } = await admin.from("project_neighbors").select("description").eq("project_id", project.id)
    if (error) throw new Error(error.message)
    const there = new Set((have ?? []).map((h) => norm(String(h.description ?? ""))))
    const fresh = nearby.filter((n) => !there.has(norm(n)))
    if (fresh.length) {
      const { error: insErr } = await admin.from("project_neighbors").insert(fresh.map((description) => ({ project_id: project.id, description })))
      if (insErr) throw new Error(insErr.message)
    }
    saved.push(`nearby places (${fresh.length} added)`)
    if (fresh.length < nearby.length) notes.push(`${nearby.length - fresh.length} nearby place${nearby.length - fresh.length === 1 ? " was" : "s were"} already there and skipped.`)
  }
  if (!saved.length) return { problems: ["Nothing to save: send amenities, property_types, add_features or add_nearby."] }

  await admin.from("projects").update({ updated_at: new Date().toISOString(), updated_by: opts.meta.actor.id }).eq("id", project.id).eq("developer_id", opts.developerId)
  await logAuditEvent({
    category: "projects",
    event: "extras_saved",
    source: opts.meta.source,
    actor: opts.meta.actor,
    subjectType: "project",
    subjectId: String(project.id),
    subjectLabel: project.name,
    description: `${who(opts.meta)} saved the ${saved.join(", ")} of "${project.name}"${via(opts.meta)}`,
    newValues: x,
    ...opts.meta.request,
  })
  await purgeProjectPages(admin, project.id)
  return { row: project, saved, notes }
}
