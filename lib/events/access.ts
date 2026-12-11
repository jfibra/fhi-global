import { NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { requireActiveSession, type GuardResult } from "@/lib/auth-guard"
import { createAdminSupabase } from "@/lib/admin-supabase"
import { canManageEvents, canManageOwnEvents, canManageTeamEvents } from "@/lib/app-roles"

/**
 * Who a dashboard events request acts for (migration 057):
 *   · all — admin staff: every event, company and agents' own.
 *   · own — Website Builder users: only events whose agent_id is theirs.
 *   · team — team secretaries: every event owned by someone in their team,
 *     subteams included (agentIds; empty when they're in no team). They
 *     can't create events — an event belongs to the agent who runs it.
 * Every app/api/admin/events route and the event upload route go through
 * requireEventAccess(); an "own" or "team" caller is pinned to their events
 * by canAccessEvent() / the agent_id filter, never by what the client sends.
 */
export type EventScope =
  | { kind: "all" }
  | { kind: "own"; agentId: string }
  | { kind: "team"; agentIds: string[]; teamName: string | null }

/**
 * The people whose events a team secretary manages: everyone in their team —
 * the latest active membership, as on Team Sales — and its subteams at any
 * depth, the secretary included. null when they're in no team. Throws on a
 * failed read, so a hiccup never shows as "no events".
 */
export async function teamEventOwners(admin: SupabaseClient, userId: string): Promise<{ teamName: string | null; agentIds: string[] } | null> {
  const { data: mine, error: mineErr } = await admin
    .from("team_memberships")
    .select("team_id")
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("joined_at", { ascending: false })
    .limit(1)
  if (mineErr) throw new Error(mineErr.message)
  const teamId = mine?.[0]?.team_id as string | undefined
  if (!teamId) return null

  const { data: teams, error: teamsErr } = await admin.from("teams").select("id, name, parent_id").limit(2000)
  if (teamsErr) throw new Error(teamsErr.message)
  const ids = new Set([teamId])
  for (let grew = true; grew; ) {
    grew = false
    for (const t of teams ?? []) if (t.parent_id && ids.has(t.parent_id) && !ids.has(t.id)) { ids.add(t.id); grew = true }
  }

  const agentIds = new Set<string>([userId])
  for (let page = 0; page < 10; page++) {
    const { data, error } = await admin
      .from("team_memberships")
      .select("user_id")
      .in("team_id", [...ids])
      .is("left_at", null)
      .range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(error.message)
    for (const m of data ?? []) if (m.user_id) agentIds.add(m.user_id as string)
    if (!data || data.length < 1000) break
  }
  const teamName = ((teams ?? []).find((t) => t.id === teamId)?.name as string | null | undefined) ?? null
  return { teamName, agentIds: [...agentIds] }
}

export async function requireEventAccess(): Promise<
  | { ok: true; context: GuardResult; scope: EventScope }
  | { ok: false; response: NextResponse }
> {
  const session = await requireActiveSession()
  if (!session.ok) return { ok: false, response: session.response }
  const { role } = session.context.profile
  if (canManageEvents(role)) return { ok: true, context: session.context, scope: { kind: "all" } }
  if (canManageOwnEvents(role)) {
    return { ok: true, context: session.context, scope: { kind: "own", agentId: session.context.userId } }
  }
  if (canManageTeamEvents(role)) {
    try {
      const team = await teamEventOwners(createAdminSupabase(), session.context.userId)
      return {
        ok: true,
        context: session.context,
        scope: { kind: "team", agentIds: team?.agentIds ?? [], teamName: team?.teamName ?? null },
      }
    } catch (e) {
      console.error("[events] team lookup failed:", e instanceof Error ? e.message : e)
      return { ok: false, response: NextResponse.json({ error: "Couldn't load your team. Try again." }, { status: 500 }) }
    }
  }
  return { ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) }
}

/**
 * Narrow an events query for an "own" caller (agent_id = them). A team scope
 * is NOT filtered in the query — a team can be hundreds of people, and that
 * many ids in the request (`agent_id=in.(…)`) is longer than the database
 * accepts — so every reader must also check each row with inEventScope().
 */
type Filterable = { eq(col: string, v: string): Filterable }
export function scopeEventQuery<Q>(query: Q, scope: EventScope): Q {
  // Supabase's builder types are too deep to constrain generically; it has eq.
  if (scope.kind === "own") return (query as unknown as Filterable).eq("agent_id", scope.agentId) as unknown as Q
  return query
}

/** Is an event owned by `agentId` (null = a company event) one this scope may see? Check every row read. */
export function inEventScope(agentId: string | null | undefined, scope: EventScope): boolean {
  if (scope.kind === "all") return true
  if (!agentId) return false
  if (scope.kind === "own") return agentId === scope.agentId
  return scope.agentIds.includes(agentId)
}

/**
 * May this caller act on the event? Admin staff: yes (unchanged behaviour —
 * the route does its own existence checks). An owner: only a live event they
 * own; a team secretary: only a live event of their team; anything else
 * answers as if it didn't exist.
 */
export async function canAccessEvent(admin: SupabaseClient, eventId: string, scope: EventScope): Promise<boolean> {
  if (scope.kind === "all") return true
  const { data, error } = await scopeEventQuery(
    admin.from("events").select("id, agent_id").eq("id", eventId).is("deleted_at", null),
    scope,
  ).maybeSingle<{ id: string; agent_id: string | null }>()
  return !error && Boolean(data) && inEventScope(data?.agent_id, scope)
}

/** 404 for an event this caller may not touch — never reveals that it exists. */
export const eventNotFound = () => NextResponse.json({ error: "Event not found" }, { status: 404 })

/** An agent's Website Builder site, or null when they haven't created one yet. */
export async function agentWebsite(
  admin: SupabaseClient,
  agentId: string,
): Promise<{ slug: string; isPublished: boolean } | null> {
  const { data, error } = await admin
    .from("website_builder")
    .select("slug, is_published")
    .eq("agent_id", agentId)
    .maybeSingle()
  if (error || !data) return null
  return { slug: data.slug as string, isPublished: data.is_published !== false }
}

/**
 * What's wrong with where an agent's event would appear (migration 074), as
 * plain data — null when it's fine. An agent's event has to be somewhere
 * (fhiglobal.ae/events, their website, or both), and only an agent with a
 * website can show it there. The one rule behind the create and update
 * routes and lib/events/write.ts.
 */
export function placementIssue(onMain: boolean, onWebsite: boolean, hasWebsite: boolean): { error: string; code: string; status: number } | null {
  if (!onMain && !onWebsite) {
    return { error: "Choose where the event appears — fhiglobal.ae, your website, or both.", code: "no_placement", status: 400 }
  }
  if (onWebsite && !hasWebsite) {
    return { error: "Create your website in the Website Builder first to show events on it — or choose fhiglobal.ae only.", code: "no_website", status: 409 }
  }
  return null
}

/** placementIssue() as the response to send, or null when it's fine. */
export function placementProblem(onMain: boolean, onWebsite: boolean, hasWebsite: boolean): NextResponse | null {
  const issue = placementIssue(onMain, onWebsite, hasWebsite)
  return issue ? NextResponse.json({ error: issue.error, code: issue.code }, { status: issue.status }) : null
}

/** agent_id → published site slug, for handing each listed event its public path. */
export async function publishedSiteSlugs(admin: SupabaseClient, agentIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const ids = [...new Set(agentIds.filter(Boolean))]
  if (ids.length === 0) return out
  const { data } = await admin
    .from("website_builder")
    .select("agent_id, slug")
    .in("agent_id", ids)
    .eq("is_published", true)
  for (const row of data ?? []) out.set(String(row.agent_id), String(row.slug))
  return out
}
