/**
 * A project's address from its name. Pure, so the browser's project service
 * (lib/project-service.ts, which re-exports it) and the server-side save
 * (lib/projects/write.ts) cut the same slug.
 */
export function generateProjectSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
}
