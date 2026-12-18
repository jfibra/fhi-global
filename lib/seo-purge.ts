import "server-only"

import { revalidatePath, revalidateTag } from "next/cache"
import { after } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { submitToIndexNow } from "@/lib/indexnow"
import { SITE_URL } from "@/lib/seo"

/**
 * The server half of the publish-time SEO hook, shared by the route the
 * browser pings (app/api/seo/revalidate) and by code that saves a project on
 * the server itself (lib/projects/write.ts — Claude's project tools): which
 * pages a project owns, whether it is online, and the purge + IndexNow that
 * follows. One rule, so a project saved from Claude leaves the caches exactly
 * as one saved in the dashboard does.
 */

/** { expire: 0 } = gone at once; the default stale-while-revalidate profile would serve the old list to the next visitor. */
export const SEO_NOW = { expire: 0 } as const

const abs = (path: string) => `${SITE_URL.replace(/\/$/, "")}${path}`

/** Every cache that carries a project card or a developer's name/logo/counts. */
export function expireCatalogueTags() {
  revalidateTag("projects", SEO_NOW) // the /projects grid + facets, llms.txt
  revalidateTag("home", SEO_NOW) // featured / hero rows
  revalidateTag("developers", SEO_NOW) // the /developers directory (project counts + map pins)
  // /buy and /rent keep their project cards under this tag (120 s); without dropping it an unpublished
  // project would stay linked from the indexable ?page=N pages.
  revalidateTag("buy-projects", SEO_NOW)
  // …and their agent-listing cards embed the project's price, photos and live flags (also 120 s).
  revalidateTag("agent-listings", SEO_NOW)
}

export type ProjectSeoState = {
  /** The company the project belongs to ("" when none) — the caller's ownership check. */
  developerId: string
  /** The project's page, its developer's page and, after a rename, the old address. Empty when it has no address yet. */
  paths: string[]
  /** Online right now: published, active and not deleted. */
  isPublic: boolean
  /** A soft-deleted row whose flags say it was online: a removal even when nobody said so. */
  deletedWhileLive: boolean
}

/**
 * Service role, because a soft-deleted or unpublished project is exactly the
 * row whose removal has to be announced. `fromSlug` is the slug the project
 * had before a rename (already shape-checked by the caller).
 */
export async function projectSeoState(admin: SupabaseClient, id: string | number, fromSlug = ""): Promise<ProjectSeoState | null> {
  const { data } = await admin
    .from("projects")
    .select("slug, developer_id, is_published, is_active, deleted_at, developers(slug)")
    .eq("id", id)
    .maybeSingle()
  if (!data) return null
  const paths: string[] = []
  let isPublic = false
  const dev = (data.developers as unknown as { slug: string | null } | null)?.slug
  if (data.slug && dev) {
    paths.push(`/${dev}/${data.slug}`)
    // The developer's own page lists its projects.
    paths.push(`/${dev}`)
    // A rename: the old address 404s now — purge it and announce it as gone along with the new one.
    if (fromSlug && fromSlug !== data.slug) paths.push(`/${dev}/${fromSlug}`)
    isPublic = Boolean(data.is_published && data.is_active && !data.deleted_at)
  }
  return {
    developerId: String(data.developer_id ?? ""),
    paths,
    isPublic,
    // A soft delete leaves the publish flags as they were, so the row tells whether the page was online:
    // deleting a draft is purged but never announced.
    deletedWhileLive: Boolean(data.deleted_at && data.is_published && data.is_active),
  }
}

/**
 * After a project was saved ON THE SERVER: purge its pages, and when
 * something public changed (it is online, or `removed` says it just went
 * offline) drop the cached lists and tell IndexNow. A draft that was never
 * online is purged and never announced. Call it inside a request (a route
 * handler), where revalidatePath and after() are available.
 */
export async function purgeProjectPages(admin: SupabaseClient, id: string | number, opts: { removed?: boolean } = {}): Promise<void> {
  const state = await projectSeoState(admin, id)
  if (!state || state.paths.length === 0) return
  for (const path of state.paths) revalidatePath(path)
  if (state.isPublic || opts.removed === true || state.deletedWhileLive) {
    expireCatalogueTags()
    const urls = state.paths.map(abs)
    // after() keeps the serverless function alive for the ping; a bare floating promise could be killed at response time.
    after(() => submitToIndexNow(urls))
  }
}
