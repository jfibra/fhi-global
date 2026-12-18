import "server-only"

import { createHmac, timingSafeEqual } from "node:crypto"

/**
 * The upload ticket behind the project card's "Add photos" button
 * (2026-12-18, POST /api/projects/photos). Claude cannot hand a picture to a
 * tool, and the card runs in a frame inside Claude with no FHI session — so
 * the project tools (lib/mcp/developer.ts) put a signed, twelve-hour link in
 * their answer's structuredContent, bound to ONE project, ONE developer
 * company and ONE person. The route trusts nothing else and re-reads all
 * three on every upload. Signed with CRON_SECRET, like the event card's
 * ticket (lib/events/cover.ts); without that secret no ticket is issued and
 * the card simply has no Add photos button.
 */

export type PhotoTicket = { projectId: number; developerId: string; actorId: string; expires: number }

export const PHOTO_TICKET_TTL_S = 12 * 60 * 60
/** How many photos a project may hold before this route says "use the dashboard". */
export const MAX_PROJECT_PHOTOS = 40

const secret = () => process.env.CRON_SECRET?.trim() || ""
const sign = (payload: string) => createHmac("sha256", secret()).update(`project-photos:${payload}`).digest("base64url")

export function signPhotoTicket(t: Omit<PhotoTicket, "expires">, ttlSeconds = PHOTO_TICKET_TTL_S): { token: string; expires: number } | null {
  if (!secret()) return null
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds
  const payload = Buffer.from(JSON.stringify({ p: t.projectId, d: t.developerId, u: t.actorId, x: expires }), "utf8").toString("base64url")
  return { token: `${payload}.${sign(payload)}`, expires }
}

/** The ticket's contents when the signature is ours and it has not expired; null otherwise. */
export function readPhotoTicket(token: string | null | undefined): PhotoTicket | null {
  if (!token || !secret()) return null
  const [payload, mac, ...rest] = token.split(".")
  if (!payload || !mac || rest.length) return null
  const expected = Buffer.from(sign(payload))
  const given = Buffer.from(mac)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  try {
    const raw = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { p?: unknown; d?: unknown; u?: unknown; x?: unknown }
    if (typeof raw.p !== "number" || !Number.isInteger(raw.p) || typeof raw.d !== "string" || typeof raw.u !== "string" || typeof raw.x !== "number") return null
    if (raw.x * 1000 < Date.now()) return null
    return { projectId: raw.p, developerId: raw.d, actorId: raw.u, expires: raw.x }
  } catch {
    return null
  }
}
