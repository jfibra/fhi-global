import "server-only"

import { revalidatePath, revalidateTag } from "next/cache"
import { after } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { logAuditEvent, type AuditActor, type AuditRequestContext } from "@/lib/audit-log"
import { submitToIndexNow } from "@/lib/indexnow"
import { SITE_URL } from "@/lib/seo"
import { SEO_NOW } from "@/lib/seo-purge"

/**
 * A developer company's public details saved ON THE SERVER for one company
 * (2026-12-18, Claude's fhi_company_update — lib/mcp/developer.ts): the
 * description, website, phone, email and address. The same columns, audit
 * row and purge as the dashboard's own save (PATCH /api/developer/company),
 * minus what stays there on purpose: the name, the logo and the page
 * address (a slug change waits for an admin's approval).
 */

export type CompanyFieldsInput = { description?: string; website?: string; phone?: string; email?: string; address?: string }

export const COMPANY_FIELD_WORDS: Record<string, string> = { description: "description", website_url: "website", phone: "phone", email: "email", address: "address" }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Only the keys that were sent come back; an empty text clears the field. `problems` holds every refused value. */
export function cleanCompanyFields(input: CompanyFieldsInput): { patch: Record<string, string | null>; problems: string[] } {
  const patch: Record<string, string | null> = {}
  const problems: string[] = []
  const str = (v: string | undefined, column: string, max: number, ok?: (s: string) => boolean, shape?: string) => {
    if (v === undefined) return
    const s = String(v ?? "").trim()
    if (!s) patch[column] = null
    else if (s.length > max) problems.push(`The ${COMPANY_FIELD_WORDS[column]} is ${s.length} characters; the limit is ${max}.`)
    else if (ok && !ok(s)) problems.push(`The ${COMPANY_FIELD_WORDS[column]} (${s.slice(0, 80)}) ${shape}.`)
    else patch[column] = s
  }
  str(input.description, "description", 3000)
  str(input.website, "website_url", 300, (s) => /^https?:\/\/[^\s]+\.[^\s]+$/i.test(s), "must be a web address starting with https://")
  str(input.phone, "phone", 40, (s) => /^[+0-9][0-9 ()-]{5,}$/.test(s), "must be a phone number")
  str(input.email, "email", 160, (s) => EMAIL_RE.test(s), "is not an email address")
  str(input.address, "address", 300)
  return { patch, problems }
}

export async function updateCompanyInfo(
  admin: SupabaseClient,
  opts: { developerId: string; patch: Record<string, string | null>; actor: AuditActor; source: string; request: Partial<AuditRequestContext> },
): Promise<{ name: string; changed: string[] } | null> {
  const { data: before, error: loadErr } = await admin
    .from("developers")
    .select("id, name, slug, is_active, description, website_url, phone, email, address")
    .eq("id", opts.developerId)
    .is("deleted_at", null)
    .maybeSingle()
  if (loadErr) throw new Error(loadErr.message)
  if (!before) return null
  const prev = before as unknown as Record<string, unknown>
  const changed = Object.keys(opts.patch).filter((k) => (opts.patch[k] ?? null) !== (prev[k] ?? null))
  if (!changed.length) return { name: String(before.name), changed: [] }

  const write: Record<string, unknown> = { updated_at: new Date().toISOString() }
  for (const k of changed) write[k] = opts.patch[k]
  const { error } = await admin.from("developers").update(write).eq("id", opts.developerId)
  if (error) throw new Error(error.message)

  await logAuditEvent({
    category: "user_management",
    event: "updated",
    source: opts.source,
    actor: opts.actor,
    subjectType: "developers",
    subjectId: opts.developerId,
    subjectLabel: String(before.name),
    description: `Updated company information (${changed.map((k) => COMPANY_FIELD_WORDS[k] ?? k).join(", ")})${opts.source === "claude" ? " via Claude" : ""}`,
    oldValues: Object.fromEntries(changed.map((k) => [k, prev[k] ?? null])),
    newValues: Object.fromEntries(changed.map((k) => [k, opts.patch[k] ?? null])),
    changedKeys: changed,
    ...opts.request,
  })

  // The same purge as PATCH /api/developer/company: the company's page, the developers index and the cached lists.
  if (before.slug) {
    const livePath = `/${before.slug}`
    revalidatePath(livePath)
    revalidatePath("/developers")
    revalidateTag("projects", SEO_NOW)
    revalidateTag("home", SEO_NOW)
    if (before.is_active !== false) after(() => submitToIndexNow([`${SITE_URL.replace(/\/$/, "")}${livePath}`]))
  }
  return { name: String(before.name), changed }
}
