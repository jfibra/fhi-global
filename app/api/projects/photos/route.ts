import { NextRequest, NextResponse } from "next/server"
import { createAdminSupabase } from "@/lib/admin-supabase"
import { isDeveloperRole } from "@/lib/app-roles"
import { logAuditEvent, requestContextFromRequest } from "@/lib/audit-log"
import { isInactiveProfile } from "@/lib/auth"
import { COVER_MAX_BYTES, normalizeCoverPhoto, storeEventImage } from "@/lib/events/cover"
import { MAX_PROJECT_PHOTOS, readPhotoTicket } from "@/lib/projects/photos"
import { allowRequest, clientIp } from "@/lib/rate-limit"
import { purgeProjectPages } from "@/lib/seo-purge"

/**
 * POST /api/projects/photos?t=<ticket> — the project card's "Add photos"
 * button (2026-12-18). The card runs in a frame inside Claude: it has no FHI
 * session and Claude cannot hand a picture to a tool, so the developer picks
 * photos in the card and the card posts each one here with the signed ticket
 * the project tools put in their answer (lib/mcp/developer.ts →
 * lib/projects/photos.ts).
 *
 * The ticket names ONE project, ONE developer company and ONE person and
 * lasts twelve hours. It is only the way in — every upload re-reads all
 * three:
 *   · the account is active, still a developer login, still linked to that
 *     company;
 *   · the project exists, belongs to that company, and is still a DRAFT — a
 *     live project's photos are changed in the dashboard.
 * The picture is decoded and re-encoded by sharp (so only a real image is
 * ever stored) and saved where the dashboard puts project files
 * (FHI_GLOBAL/<developer>/<project>/…). It is ADDED to the gallery — nothing
 * is replaced or removed — and becomes the cover only when the project has
 * none (the dashboard's addProjectImage rule).
 *
 * Open to other origins on purpose (the frame's origin is a Claude sandbox
 * host that changes per conversation): there are no cookies here, and the
 * ticket is the only credential. sharp → listed in outputFileTracingIncludes.
 */

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 30

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "600" }
const HEADERS = { ...CORS, "cache-control": "no-store" }
const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers: HEADERS })

type ProfileRow = { id: string; fullname: string | null; role: string | null; status: string | null; is_deleted: boolean | null; metadata: Record<string, unknown> | null }
type ProjectRow = { id: number; name: string; slug: string; main_image: string | null; is_published: boolean | null; developers: { slug: string | null } | null }

export async function POST(req: NextRequest) {
  const ticket = readPhotoTicket(req.nextUrl.searchParams.get("t"))
  if (!ticket) return fail("This Add photos button has expired. Ask Claude to show the project again, then press it.", 401)
  if (!allowRequest(`project-photos:${ticket.projectId}`, 40, 10 * 60_000) || !allowRequest(`project-photos-ip:${clientIp(req.headers)}`, 60, 10 * 60_000)) {
    return fail("Too many photos in a short time. Wait a few minutes and try again.", 429)
  }

  const admin = createAdminSupabase()
  const { data: profile } = await admin.from("profiles").select("id, fullname, role, status, is_deleted, metadata").eq("id", ticket.actorId).maybeSingle<ProfileRow>()
  if (!profile || isInactiveProfile(profile)) return fail("This FHI account is not active.", 403)
  if (!isDeveloperRole(profile.role) || profile.metadata?.developer_id !== ticket.developerId) return fail("This account can no longer change this company's projects.", 403)

  const { data: project, error } = await admin
    .from("projects")
    .select("id, name, slug, main_image, is_published, developers(slug)")
    .eq("id", ticket.projectId)
    .eq("developer_id", ticket.developerId)
    .is("deleted_at", null)
    .maybeSingle<ProjectRow>()
  if (error) return fail("FHI could not read the project. Try again.", 500)
  if (!project) return fail("This project is no longer there.", 404)
  if (project.is_published === true) return fail("This project is live. Add its photos in the dashboard.", 409)

  const { count, error: countErr } = await admin.from("project_images").select("id", { count: "exact", head: true }).eq("project_id", project.id)
  if (countErr) return fail("FHI could not read the project's photos. Try again.", 500)
  const have = count ?? 0
  if (have >= MAX_PROJECT_PHOTOS) return fail(`This project already has ${have} photos. Manage them in the dashboard.`, 409)

  const length = Number(req.headers.get("content-length") ?? 0)
  if (length > COVER_MAX_BYTES) return fail("That photo is too large. Choose one under 4 MB.", 413)
  const raw = Buffer.from(await req.arrayBuffer())
  if (!raw.length) return fail("No photo arrived. Try again.", 400)
  if (raw.length > COVER_MAX_BYTES) return fail("That photo is too large. Choose one under 4 MB.", 413)

  const photo = await normalizeCoverPhoto(raw)
  if (!photo) return fail("That file is not a photo FHI can read. Choose a JPG, PNG or WebP picture.", 415)

  // Beside the dashboard's own project uploads (app/api/upload/project): FHI_GLOBAL/<developer>/<project>/<file>.
  const folder = `FHI_GLOBAL/${project.developers?.slug || "developer"}/${project.slug}`
  let url: string | null
  try {
    url = await storeEventImage(`${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${photo.ext}`, photo.body, photo.contentType)
  } catch (e) {
    console.error("[projects/photos] store", e instanceof Error ? e.message : e)
    return fail("FHI could not save the photo. Try again.", 500)
  }
  if (!url) return fail("File storage is not configured.", 500)

  // The dashboard's rule (addProjectImage): the first photo is the main one and the project's cover.
  const first = have === 0
  const { error: insErr } = await admin.from("project_images").insert({ project_id: project.id, url, thumb: null, rank: have + 1, is_main: first })
  if (insErr) {
    console.error("[projects/photos] insert", insErr.message)
    return fail("FHI could not save the photo. Try again.", 500)
  }
  const cover = first || !project.main_image?.trim()
  const now = new Date().toISOString()
  await admin
    .from("projects")
    .update(cover ? { main_image: url, updated_at: now, updated_by: profile.id } : { updated_at: now, updated_by: profile.id })
    .eq("id", project.id)
    .eq("developer_id", ticket.developerId)

  await logAuditEvent({
    category: "projects",
    event: "photo_added",
    source: "claude",
    actor: { id: profile.id, name: profile.fullname, role: profile.role },
    subjectType: "project",
    subjectId: String(project.id),
    subjectLabel: project.name,
    description: `${profile.fullname?.replace(/\s+/g, " ").trim() || "A developer"} added a photo to "${project.name}" via Claude${cover ? " (now the cover)" : ""}`,
    newValues: { url, cover },
    ...requestContextFromRequest(req),
  })
  await purgeProjectPages(admin, project.id)

  return NextResponse.json({ ok: true, photo: url, photos: have + 1, cover }, { headers: HEADERS })
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS })
}
