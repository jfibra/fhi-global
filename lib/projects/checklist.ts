import { isTestRecord } from "@/lib/listing-publish-checks"
import { isDubaiCity, isPlausiblePermitNumber } from "@/lib/permit-rules"

/**
 * What a project page still needs (2026-12-18) — the list Claude's project
 * tools read out to a developer (lib/mcp/developer.ts). Pure and
 * dependency-free. It follows the dashboard's Data tab
 * (features/dashboard/projects/project-data-tab.tsx: photos, units,
 * amenities, property types, features, nearby places, the Trakheesi permit)
 * and adds the written details the public page is built from.
 *
 * `needed` marks the few things a page cannot do without (a description, a
 * location, a cover photo); the rest make the page fuller. `fix` says where
 * it is fixed: "claude" = one of the project tools can fill it, "dashboard"
 * = only the dashboard can (a photo, the permit QR, the map pin).
 */

export type ChecklistProject = {
  name: string
  description: string | null
  about_project: string | null
  location: string | null
  community: string | null
  city: string | null
  latitude: string | null
  longitude: string | null
  launch_price_from: number | null
  delivery_date: string | null
  delivery_quarter: string | null
  expected_completion_date: string | null
  main_image: string | null
  trakheesi_permit_number: string | null
  trakheesi_permit_url: string | null
}

export type ChecklistCounts = {
  images: number
  units: number
  /** The lowest price in the unit table, when any row has one. */
  cheapestUnit: number | null
  amenities: number
  propertyTypes: number
  features: number
  nearby: number
}

export type MissingItem = {
  what: string
  /** The page cannot be public without it. */
  needed: boolean
  fix: "claude" | "dashboard"
  how_to_fix: string
}

/** A description shorter than this is a stub (the listings' rule, lib/listing-publish-checks.ts MIN_LISTING_DESCRIPTION). */
export const MIN_PROJECT_DESCRIPTION = 120

const text = (s: string | null | undefined) => (s ?? "").trim()

/** The words the page is written from: the short description plus the longer "about" text. */
export function projectWords(p: Pick<ChecklistProject, "description" | "about_project">): number {
  const d = text(p.description)
  const a = text(p.about_project)
  return d.length + (a && a !== d ? a.length : 0)
}

export function projectMissing(p: ChecklistProject, c: ChecklistCounts): MissingItem[] {
  const out: MissingItem[] = []

  if (isTestRecord({ title: p.name })) {
    out.push({
      what: "The name reads like a test",
      needed: true,
      fix: "claude",
      how_to_fix: "A name with a word such as test, demo or sample is treated as test data on FHI: listings on it are hidden and FHI's own tools leave it out. Give it its real name with fhi_project_update.",
    })
  }

  const words = projectWords(p)
  if (words === 0) {
    out.push({ what: "Description", needed: true, fix: "claude", how_to_fix: "Write two or three paragraphs about the project from what the person tells you and save them with fhi_project_update (description, about)." })
  } else if (words < MIN_PROJECT_DESCRIPTION) {
    out.push({ what: "A longer description", needed: true, fix: "claude", how_to_fix: `The text is ${words} characters; a page needs at least ${MIN_PROJECT_DESCRIPTION}. Add to it with fhi_project_update (description, about).` })
  }

  if (!text(p.location) && !text(p.community)) {
    out.push({ what: "Location", needed: true, fix: "claude", how_to_fix: "Ask which area or community it is in (for example Dubai Marina) and save it with fhi_project_update (area, community, city)." })
  } else if (!text(p.city)) {
    out.push({ what: "City", needed: false, fix: "claude", how_to_fix: "Save the city with fhi_project_update (city), for example Dubai." })
  }

  if (!text(p.main_image) || c.images === 0) {
    out.push({
      what: c.images === 0 ? "Photos" : "A cover photo",
      needed: true,
      fix: "dashboard",
      how_to_fix: "A picture cannot be passed through Claude. On a draft the person presses Add photos on the project's card (the first photo becomes the cover); otherwise the dashboard's Images tab (open_in_dashboard).",
    })
  }

  if (c.units === 0) {
    out.push({ what: "Unit and price table", needed: false, fix: "claude", how_to_fix: "Ask for the unit types with sizes and prices, or for the price list file, and save them with fhi_project_units." })
  }

  const headline = p.launch_price_from != null && p.launch_price_from > 0 ? p.launch_price_from : null
  if (headline == null && c.cheapestUnit == null) {
    out.push({ what: "Starting price", needed: false, fix: "claude", how_to_fix: "Ask for the starting price and save it with fhi_project_update (price_from), or save the price table with fhi_project_units." })
  } else if (headline != null && c.cheapestUnit != null && Math.abs(headline - c.cheapestUnit) > c.cheapestUnit * 0.1) {
    out.push({
      what: "Starting price does not match the price table",
      needed: false,
      fix: "claude",
      how_to_fix: `The starting price is ${Math.round(headline).toLocaleString("en-AE")} and the cheapest unit in the table is ${Math.round(c.cheapestUnit).toLocaleString("en-AE")}. Ask which is right and correct the other one.`,
    })
  }

  if (!text(p.delivery_date) && !text(p.delivery_quarter) && !text(p.expected_completion_date)) {
    out.push({ what: "Handover date", needed: false, fix: "claude", how_to_fix: "Ask when it is handed over and save it with fhi_project_update (handover_quarter such as Q4 2028, or handover_date)." })
  }

  if (c.propertyTypes === 0) out.push({ what: "Property types", needed: false, fix: "claude", how_to_fix: "Save them with fhi_project_extras (property_types)." })
  if (c.amenities === 0) out.push({ what: "Amenities", needed: false, fix: "claude", how_to_fix: "Save them with fhi_project_extras (amenities)." })
  if (c.features === 0) out.push({ what: "Features", needed: false, fix: "claude", how_to_fix: "Save a few short selling points with fhi_project_extras (add_features)." })
  if (c.nearby === 0) out.push({ what: "Nearby places", needed: false, fix: "claude", how_to_fix: "Save places with their travel time, like \"Dubai Mall - 10 min\", with fhi_project_extras (add_nearby)." })

  if (!text(p.latitude) || !text(p.longitude)) {
    out.push({ what: "Map pin", needed: false, fix: "dashboard", how_to_fix: "The pin is picked on the map, never from typed text: Overview tab in the dashboard (open_in_dashboard)." })
  }

  if (isDubaiCity(p.city)) {
    const hasNumber = isPlausiblePermitNumber(p.trakheesi_permit_number)
    const hasQr = Boolean(text(p.trakheesi_permit_url))
    if (!hasNumber || !hasQr) {
      const which = [!hasNumber && "number", !hasQr && "QR"].filter(Boolean).join(" and ")
      out.push({ what: `Trakheesi permit ${which}`, needed: false, fix: "dashboard", how_to_fix: "Dubai advertising needs the DLD permit number and its QR: Overview tab › Trakheesi Permit in the dashboard (open_in_dashboard)." })
    }
  }

  return out
}
