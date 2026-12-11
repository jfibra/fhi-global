"use client"

/**
 * Event manager: create/edit branded events (logo, photo, date, venue),
 * publish them, generate a branded flyer with the registration QR baked in,
 * and view who registered. Two scopes (migration 057):
 *   · all — admin staff: every event. Company events publish to /events;
 *     agents' own events are labelled with whose they are and where they show.
 *   · own — Website Builder users: only their own events. Each one goes where
 *     the agent chooses (074): fhiglobal.ae/events, their website, or both.
 *     No website yet → fhiglobal.ae only, with a nudge to build one; otherwise
 *     a guide to where the events go, with the website link + QR to share.
 *   · team — team secretaries: every event of someone in their team
 *     (subteams included), labelled with whose it is; they edit, publish and
 *     handle registrations, but don't create events (ROLES_EVENT_TEAM).
 * Every event carries its publicPath, so View, the flyer QR and sharing all
 * point at the right page.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  Check,
  AlertCircle, Award, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Download, ExternalLink, Eye, ImagePlus, Loader2,
  Globe, MapPin, MoreVertical, Pencil, Plus, QrCode, RefreshCw, ScanLine, Search, Trash2, Trophy, Users, X,
} from "lucide-react"
import { EventCertificateModal } from "./event-certificate-modal"
import { CertificateDesignPicker } from "./certificate-design-picker"
import { InlineInviterEdit } from "@/components/dashboard/inline-inviter-edit"
import { EventExportModal } from "./event-export-modal"
import { EventFlyerModal } from "./event-flyer-modal"
import { EventRaffle } from "./event-raffle"
import { EventsWebsiteGuide, NoWebsiteYet } from "./events-website-guide"
import { RegistrationFieldsEditor } from "./registration-fields-editor"
import { EventRegisterForm } from "@/components/public/event-register-form"
import { EVENT_BRANDS, eventBrand } from "@/lib/events/brands"
import { isAutoPosterUrl } from "@/lib/events/poster-url"
import {
  fieldProblems,
  formatAnswer,
  parseRegistrationFields,
  prepareFieldsForSave,
  type AnswerValue,
  type RegistrationField,
} from "@/lib/events/fields"
import { CERTIFICATE_DEFAULTS, type CertificateDesign, type CertificateSettings } from "@/lib/events/certificate"
import { compressImageForUpload } from "@/lib/upload/compress-image"
import { isPlayableVideoUrl } from "@/lib/video-embed"
import { VenueAutocomplete, type VenuePin } from "@/components/dashboard/venue-autocomplete"
import { eventDateRangeLabel, eventSchedule, eventWhenLabel, normalizeEventDays } from "@/lib/events/dates"
import { MAX_DAY_PAX, daysLabel, normalizeDayPax, type DaySeats } from "@/lib/events/pax"

type AdminEvent = {
  id: string
  slug: string | null
  registrationFields?: RegistrationField[]
  certificate?: CertificateSettings
  title: string
  description: string | null
  brand: string
  imageUrl: string | null
  /** Optional video LINK — played on the event page, never uploaded. */
  videoUrl: string | null
  eventDate: string | null
  /** Consecutive days the event runs (migration 071). */
  eventDays: number
  /** Per-day start times, day 1 first (072). */
  dayTimes: (string | null)[]
  /** Pax per date, day 1 first — null = no limit (075). */
  dayPax: (number | null)[]
  venue: string | null
  venueLat: number | null
  venueLng: number | null
  venuePlaceId: string | null
  status: string
  registrationOpen: boolean
  createdAt: string
  registrationCount: number
  viewCount: number
  qrScanCount: number
  /** null = company event (/events); otherwise the agent whose website it's on. */
  agentId: string | null
  ownerName: string | null
  /** An agent's event listed on fhiglobal.ae/events (067; the agent's choice since 074). */
  showOnMain: boolean
  /** An agent's event shown on their own website (074). */
  showOnWebsite: boolean
  /** The public page — the owner's website when it shows there, else /events/<slug>. */
  publicPath: string
}

/** Where an agent's event appears (074) — never nowhere. */
type Placement = "main" | "website" | "both"

const placementOf = (e: { showOnMain: boolean; showOnWebsite: boolean }): Placement =>
  e.showOnMain && e.showOnWebsite ? "both" : e.showOnMain ? "main" : "website"

type Registration = {
  id: string
  fullName: string
  email: string
  whatsapp: string | null
  invitedBy: string | null
  /** Answers to this event's extra fields, keyed by field key. */
  answers: Record<string, AnswerValue>
  /** The days they attend, day 1 first — every day unless they ticked some (075). */
  days: number[]
  createdAt: string
  certificateSentAt: string | null
}

/** A typed pax: a whole number ≥ 1, or null for no limit. */
const paxOf = (v: string | undefined): number | null => {
  const n = Math.floor(Number(v))
  return v?.trim() && Number.isFinite(n) && n >= 1 ? Math.min(MAX_DAY_PAX, n) : null
}

/** Every day of an event for a day picker — with its date and time once the start is set. */
const eventDayList = (e: Pick<AdminEvent, "eventDate" | "eventDays" | "dayTimes">) => {
  const schedule = eventSchedule(e.eventDate, e.eventDays, e.dayTimes)
  return Array.from({ length: normalizeEventDays(e.eventDays) }, (_, i) => ({
    day: i + 1,
    dateLabel: schedule[i]?.dateLabel ?? "",
    time: schedule[i]?.time ?? "",
  }))
}

/** One day's seats after its count changes (a registration removed). */
const withTaken = (s: DaySeats, taken: number): DaySeats => {
  const left = s.limit === null ? null : Math.max(0, s.limit - taken)
  return { ...s, taken, left, full: left === 0 }
}

type FormState = {
  title: string
  description: string
  brand: string
  imageUrl: string
  /** YouTube / Facebook / Drive / .mp4 link — optional. */
  videoUrl: string
  eventDate: string // datetime-local value
  /** 1 for a one-day event; 2, 3… for a multi-day one. */
  eventDays: number
  /** "HH:MM" start per day, index = day − 1; "" = same as day 1. Index 0 is unused (day 1 is the start above). */
  dayTimes: string[]
  /** Pax per date as typed, index = day − 1; "" = no limit (075). */
  dayPax: string[]
  venue: string
  /** The picked place's exact spot, or null when the venue was typed freely. */
  venuePin: VenuePin | null
  status: string
  registrationOpen: boolean
  /** Extra fields this event's registration form asks for. */
  registrationFields: RegistrationField[]
  /** Agents' events only: fhiglobal.ae/events, their website, or both. */
  placement: Placement
  /** Which of the four certificate designs this event's certificates use. */
  certificateDesign: CertificateDesign
}

const EMPTY_FORM: FormState = {
  title: "",
  description: "",
  brand: "fhiglobal",
  imageUrl: "",
  videoUrl: "",
  eventDate: "",
  eventDays: 1,
  dayTimes: [],
  dayPax: [],
  venue: "",
  venuePin: null,
  status: "draft",
  registrationOpen: true,
  registrationFields: [],
  placement: "both",
  certificateDesign: "classic",
}

// Event times are always Dubai time (GST, UTC+4 — no DST), regardless of the
// admin's machine timezone: entered as Dubai wall time, stored as the matching
// UTC instant, displayed back as Dubai time.
const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000

function toDubaiInput(iso: string | null): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  const t = new Date(d.getTime() + DUBAI_OFFSET_MS)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`
}

function fromDubaiInput(value: string): string {
  // datetime-local gives "YYYY-MM-DDTHH:mm" (sometimes with seconds)
  const withSeconds = value.length === 16 ? `${value}:00` : value
  const d = new Date(`${withSeconds}+04:00`)
  return Number.isNaN(d.getTime()) ? "" : d.toISOString()
}

/** Registration timestamp, shown in Dubai time like everything else in events. */
function registeredLabel(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return (
    d.toLocaleDateString("en-AE", { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Dubai" }) +
    " · " +
    d.toLocaleTimeString("en-AE", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" }) +
    " GST"
  )
}

function eventDateLabel(iso: string | null, days: number = 1): string {
  return eventWhenLabel(iso, days, "short") ?? "Date TBA"
}

export function EventsClient({
  scope,
  website = null,
  websiteBuilderHref = "",
}: {
  scope: "all" | "own" | "team"
  /** "own" only: the agent's website, or null when they haven't built one. */
  website?: { slug: string; isPublished: boolean } | null
  websiteBuilderHref?: string
}) {
  const own = scope === "own"
  // A team secretary: the team's events, each labelled with whose it is (like the
  // admin view) — they manage them but don't create events.
  const team = scope === "team"
  const canCreate = !team
  // The secretary's team from the list response (null = in no team yet); undefined until loaded.
  const [teamInfo, setTeamInfo] = useState<{ name: string | null } | null | undefined>(undefined)
  const [events, setEvents] = useState<AdminEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Create / edit modal
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<AdminEvent | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  // The keys the event's fields had when the form opened. They never change on
  // save — collected answers hang off them; any other field is new and gets its
  // readable key from prepareFieldsForSave.
  const [savedKeys, setSavedKeys] = useState<ReadonlySet<string>>(() => new Set())
  // Set by the first Create / Save press: from then on the form marks what
  // still blocks saving, and the marks clear as each is fixed.
  const [checked, setChecked] = useState(false)
  // The registration form as attendees will see it (nothing is sent).
  const [formPreviewOpen, setFormPreviewOpen] = useState(false)
  // Full-size certificate preview from the form (the event may not be saved yet).
  const [certPreview, setCertPreview] = useState<string | null>(null)
  const [certPreviewLoading, setCertPreviewLoading] = useState(false)
  const openCertPreview = () => {
    const p = new URLSearchParams({
      design: form.certificateDesign,
      brand: form.brand,
      title: form.title,
      venue: form.venue,
      days: String(form.eventDays),
    })
    if (form.eventDate) p.set("date", fromDubaiInput(form.eventDate))
    if (editing) p.set("eventId", editing.id)
    p.set("t", String(Date.now()))
    setCertPreviewLoading(true)
    setCertPreview(`/api/admin/events/certificate-sample?${p.toString()}`)
  }

  // The description box grows with its text — typing, or opening an event
  // whose description is long — so the whole of it is always in view (the
  // modal scrolls, not the box). Before paint, so it never flickers.
  const descRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = descRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
  }, [form.description, modalOpen])

  // Flyer generator modal (carries the registration QR)
  const [origin, setOrigin] = useState("")
  const [flyerEvent, setFlyerEvent] = useState<AdminEvent | null>(null)

  // Registrations modal
  const [regEvent, setRegEvent] = useState<AdminEvent | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [certOpen, setCertOpen] = useState(false)
  // The fields this event asks for — drives both the extra table columns and
  // the export. Read from the event, so a field removed later simply stops
  // being shown while its answers stay in the database.
  const regFields = regEvent?.registrationFields ?? []
  const [registrations, setRegistrations] = useState<Registration[]>([])
  const [regsLoading, setRegsLoading] = useState(false)
  // Pax per date (075): each day's count against its limit (counted in the
  // database), and the day the list is narrowed to — null = everyone.
  const [regSeats, setRegSeats] = useState<DaySeats[]>([])
  const [regDay, setRegDay] = useState<number | null>(null)
  const regMultiDay = (regEvent?.eventDays ?? 1) > 1

  // Search + pagination over the registrations table
  const REG_PAGE_SIZE = 10
  const [regQuery, setRegQuery] = useState("")
  const [regPage, setRegPage] = useState(1)

  // The chosen day's attendees — what the table, the export and the raffle use.
  const dayRegs = useMemo(
    () => (regDay === null ? registrations : registrations.filter((r) => r.days?.includes(regDay))),
    [registrations, regDay],
  )
  const filteredRegs = useMemo(() => {
    const q = regQuery.trim().toLowerCase()
    if (!q) return dayRegs
    return dayRegs.filter(
      (r) => r.fullName.toLowerCase().includes(q) || r.email.toLowerCase().includes(q),
    )
  }, [dayRegs, regQuery])

  const regTotalPages = Math.max(1, Math.ceil(filteredRegs.length / REG_PAGE_SIZE))
  const regSafePage = Math.min(regPage, regTotalPages)
  const regPageItems = filteredRegs.slice((regSafePage - 1) * REG_PAGE_SIZE, regSafePage * REG_PAGE_SIZE)

  // Raffle (full-screen, drawn from the open event's registrations)
  const [raffleOpen, setRaffleOpen] = useState(false)

  // Registration row being deleted (dummy/test sign-ups cleanup)
  const [deletingRegId, setDeletingRegId] = useState<string | null>(null)

  // Per-row actions menu (kebab) — fixed-position so the table's overflow
  // container can't clip it; anchored to the button that opened it.
  const [regMenu, setRegMenu] = useState<{ id: string; x: number; y: number } | null>(null)

  // Edit-registration modal
  const [editingReg, setEditingReg] = useState<Registration | null>(null)
  const [regEditForm, setRegEditForm] = useState({ fullName: "", email: "", whatsapp: "", invitedBy: "" })
  const [regEditSaving, setRegEditSaving] = useState(false)
  const [regEditError, setRegEditError] = useState<string | null>(null)

  // Change days (076): re-pick which days of a multi-day event one person attends.
  const [daysReg, setDaysReg] = useState<Registration | null>(null)
  const [daysPick, setDaysPick] = useState<Set<number>>(() => new Set())
  const [daysSaving, setDaysSaving] = useState(false)
  const [daysError, setDaysError] = useState<string | null>(null)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  // Set by load() from ?registrations=; the effect below opens it once openRegistrations exists.
  const [deepLinkEvent, setDeepLinkEvent] = useState<AdminEvent | null>(null)
  // Set by load() from ?event=<id> — the "open in dashboard" link Claude's event tools hand out
  // (lib/mcp/events.ts): that event's form opens, once, so the missing photo or map pin is one click away.
  const [deepLinkEdit, setDeepLinkEdit] = useState<AdminEvent | null>(null)
  const deepLinkEditDone = useRef(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/admin/events", { cache: "no-store" })
      if (!res.ok) {
        // Say what the server said (e.g. the team couldn't be read), not just "failed".
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error ? `${body.error} (${res.status})` : `Error ${res.status}`)
      }
      const data = (await res.json()) as { events?: AdminEvent[]; team?: { name: string | null } | null }
      setEvents(data.events ?? [])
      if ("team" in data) setTeamInfo(data.team ?? null)
      // A link straight to one event's registrations (the admin bell).
      const wanted = new URLSearchParams(window.location.search).get("registrations")
      const hit = wanted ? (data.events ?? []).find((e) => e.id === wanted) : null
      if (hit) setDeepLinkEvent(hit)
      // A link straight to one event's form. Only the first load: a save reloads the list.
      const toEdit = deepLinkEditDone.current ? null : new URLSearchParams(window.location.search).get("event")
      const editHit = toEdit ? (data.events ?? []).find((e) => e.id === toEdit) : null
      deepLinkEditDone.current = true
      if (editHit) setDeepLinkEdit(editHit)
    } catch (e) {
      setError(`Couldn't load events — refresh to try again.${e instanceof Error && e.message !== "Failed to fetch" ? ` ${e.message}` : ""}`)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const openCreate = () => {
    setEditing(null)
    // Both places by default; fhiglobal.ae only until they have a website.
    setForm({ ...EMPTY_FORM, placement: own && !website ? "main" : "both" })
    setSavedKeys(new Set())
    setChecked(false)
    setFormError(null)
    setModalOpen(true)
  }

  const openEdit = (e: AdminEvent) => {
    setEditing(e)
    setForm({
      title: e.title,
      description: e.description ?? "",
      brand: e.brand,
      imageUrl: e.imageUrl ?? "",
      videoUrl: e.videoUrl ?? "",
      eventDate: toDubaiInput(e.eventDate),
      eventDays: normalizeEventDays(e.eventDays),
      dayTimes: (e.dayTimes ?? []).map((t, i) => (i === 0 ? "" : t ?? "")),
      dayPax: normalizeDayPax(e.dayPax, e.eventDays).map((v) => (v === null ? "" : String(v))),
      venue: e.venue ?? "",
      venuePin: e.venueLat != null && e.venueLng != null ? { lat: e.venueLat, lng: e.venueLng, placeId: e.venuePlaceId ?? "" } : null,
      status: e.status,
      registrationOpen: e.registrationOpen,
      registrationFields: e.registrationFields ?? [],
      placement: placementOf(e),
      certificateDesign: e.certificate?.design ?? "classic",
    })
    setSavedKeys(new Set((e.registrationFields ?? []).map((f) => f.key)))
    setChecked(false)
    setFormError(null)
    setModalOpen(true)
  }

  // Pax box for one day — blank = no limit (075).
  const paxInput = (day: number) => (
    <input
      type="number"
      inputMode="numeric"
      min={1}
      max={MAX_DAY_PAX}
      step={1}
      placeholder="No limit"
      aria-label={form.eventDays > 1 ? `Day ${day} pax` : "Pax"}
      value={form.dayPax[day - 1] ?? ""}
      onChange={(e) =>
        setForm((f) => {
          const next = Array.from({ length: f.eventDays }, (_, i) => f.dayPax[i] ?? "")
          next[day - 1] = e.target.value
          return { ...f, dayPax: next }
        })
      }
      className="w-[120px] shrink-0 border border-[#e5e7eb] bg-white px-2 py-1.5 text-xs text-[#111827] placeholder:text-[#9ca3af] focus:border-[#001f3f] focus:outline-none"
    />
  )

  // ── What still blocks saving — marked once Create / Save has been pressed ──
  // A field with no name, a dropdown with no choices (fieldProblems), and a
  // published event with no date (its page and certificates would have none).
  const fieldIssues = checked ? fieldProblems(form.registrationFields) : {}
  const dateMissing = checked && form.status === "published" && !form.eventDate
  const blockers = Object.keys(fieldIssues).length + (dateMissing ? 1 : 0)

  // The days a multi-day sign-up ticks, for the form preview (as event-detail.tsx).
  const previewDays = (() => {
    if (form.eventDays <= 1) return []
    const times = Array.from({ length: form.eventDays }, (_, i) => (i === 0 ? null : form.dayTimes[i] || null))
    const schedule = form.eventDate ? eventSchedule(fromDubaiInput(form.eventDate), form.eventDays, times) : []
    return Array.from({ length: form.eventDays }, (_, i) => ({
      day: i + 1,
      dateLabel: schedule[i]?.dateLabel ?? "",
      time: schedule[i]?.time ?? "",
    }))
  })()

  const handleUpload = async (file: File | null) => {
    if (!file) return
    setUploading(true)
    setFormError(null)
    try {
      // Shrink in the browser before it goes over the wire (fails open).
      const { file: toUpload } = await compressImageForUpload(file)
      const fd = new FormData()
      fd.append("file", toUpload, toUpload.name)
      const res = await fetch("/api/upload/event", { method: "POST", body: fd })
      const data = (await res.json()) as { url?: string; error?: string }
      if (!res.ok || !data.url) throw new Error(data.error ?? "Upload failed")
      setForm((f) => ({ ...f, imageUrl: data.url as string }))
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Upload failed")
    } finally {
      setUploading(false)
    }
  }

  const handleSave = async () => {
    if (!form.title.trim()) {
      setFormError("Title is required")
      return
    }
    setChecked(true)
    if (Object.keys(fieldProblems(form.registrationFields)).length > 0 || (form.status === "published" && !form.eventDate)) {
      setFormError(null)
      // Bring the first thing to fix into view once its message has rendered.
      requestAnimationFrame(() =>
        document.querySelector("[data-form-problem], [data-field-problem]")?.scrollIntoView({ behavior: "smooth", block: "center" }),
      )
      return
    }
    setSaving(true)
    setFormError(null)
    try {
      const payload = {
        title: form.title,
        description: form.description,
        brand: form.brand,
        image_url: form.imageUrl,
        video_url: form.videoUrl.trim(),
        event_date: form.eventDate ? fromDubaiInput(form.eventDate) : "",
        event_days: form.eventDays,
        day_times: Array.from({ length: form.eventDays }, (_, i) => (i === 0 ? null : form.dayTimes[i] || null)),
        day_pax: Array.from({ length: form.eventDays }, (_, i) => paxOf(form.dayPax[i])),
        venue: form.venue,
        status: form.status,
        registration_open: form.registrationOpen,
        registration_fields: prepareFieldsForSave(form.registrationFields, savedKeys),
        venue_lat: form.venuePin?.lat ?? null,
        venue_lng: form.venuePin?.lng ?? null,
        venue_place_id: form.venuePin?.placeId ?? null,
        // Where an agent's event appears (074); company events are always on /events.
        ...(own || editing?.agentId
          ? { show_on_main: form.placement !== "website", show_on_website: form.placement !== "main" }
          : {}),
        // The certificate design: a new event starts from the defaults; an edit sends the
        // saved settings with the new design only when it changed (heading, signatories stay).
        ...(!editing
          ? { certificate: { ...CERTIFICATE_DEFAULTS, design: form.certificateDesign } }
          : form.certificateDesign !== (editing.certificate?.design ?? "classic")
            ? { certificate: { ...(editing.certificate ?? CERTIFICATE_DEFAULTS), design: form.certificateDesign } }
            : {}),
      }
      const res = editing
        ? await fetch(`/api/admin/events/${editing.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/admin/events", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(data.error ?? "Save failed")
      }
      setModalOpen(false)
      await load()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Save failed")
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (e: AdminEvent) => {
    if (!window.confirm(`Delete "${e.title}"? Its registrations are kept but the event disappears everywhere.`)) return
    const res = await fetch(`/api/admin/events/${e.id}`, { method: "DELETE" })
    if (res.ok) setEvents((prev) => prev.filter((x) => x.id !== e.id))
  }

  const toggleStatus = async (e: AdminEvent) => {
    // A published event needs its date: open the form at that question instead.
    if (e.status !== "published" && !e.eventDate) {
      openEdit(e)
      setForm((f) => ({ ...f, status: "published" }))
      setChecked(true)
      return
    }
    const status = e.status === "published" ? "draft" : "published"
    const res = await fetch(`/api/admin/events/${e.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: e.title,
        description: e.description ?? "",
        brand: e.brand,
        image_url: e.imageUrl ?? "",
        event_date: e.eventDate ?? "",
        venue: e.venue ?? "",
        status,
        registration_open: e.registrationOpen,
      }),
    })
    if (res.ok) setEvents((prev) => prev.map((x) => (x.id === e.id ? { ...x, status } : x)))
  }

  // Open/close registration without touching anything else on the event.
  const toggleRegistration = async (e: AdminEvent) => {
    const registrationOpen = !e.registrationOpen
    const res = await fetch(`/api/admin/events/${e.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: e.title,
        description: e.description ?? "",
        brand: e.brand,
        image_url: e.imageUrl ?? "",
        event_date: e.eventDate ?? "",
        venue: e.venue ?? "",
        status: e.status,
        registration_open: registrationOpen,
      }),
    })
    if (res.ok) {
      setEvents((prev) => prev.map((x) => (x.id === e.id ? { ...x, registrationOpen } : x)))
      setRegEvent((prev) => (prev && prev.id === e.id ? { ...prev, registrationOpen } : prev))
    }
  }

  // Admin staff: list an agent's event on fhiglobal.ae/events too, or take it
  // off again (the agent sets this in the editor; this is the quick switch).
  // Nothing else on the event changes. Not for an event on fhiglobal.ae only —
  // taking it off would leave it nowhere (the API refuses that too).
  const toggleShowOnMain = async (e: AdminEvent) => {
    if (e.showOnMain && !e.showOnWebsite) return
    const showOnMain = !e.showOnMain
    const res = await fetch(`/api/admin/events/${e.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: e.title,
        description: e.description ?? "",
        brand: e.brand,
        image_url: e.imageUrl ?? "",
        event_date: e.eventDate ?? "",
        venue: e.venue ?? "",
        status: e.status,
        registration_open: e.registrationOpen,
        show_on_main: showOnMain,
      }),
    })
    if (res.ok) setEvents((prev) => prev.map((x) => (x.id === e.id ? { ...x, showOnMain } : x)))
  }

  // Attendee lists already loaded this session — reopening an event shows
  // them instantly while a fresh copy loads in the background.
  const regsCacheRef = useRef<Record<string, Registration[]>>({})
  const seatsCacheRef = useRef<Record<string, DaySeats[]>>({})
  // Which event's registrations the modal is currently showing (guards a slow
  // response for event A from overwriting event B's list).
  const regOpenIdRef = useRef<string | null>(null)

  const openRegistrations = async (e: AdminEvent) => {
    setRegEvent(e)
    setRegQuery("")
    setRegPage(1)
    setRegDay(null)
    regOpenIdRef.current = e.id

    const cached = regsCacheRef.current[e.id]
    setRegSeats(seatsCacheRef.current[e.id] ?? [])
    if (cached) {
      setRegistrations(cached)
      setRegsLoading(false)
    } else {
      setRegistrations([])
      setRegsLoading(true)
    }

    try {
      const res = await fetch(`/api/admin/events/${e.id}/registrations`, { cache: "no-store" })
      const data = (await res.json()) as { registrations?: Registration[]; seats?: DaySeats[] }
      const fresh = data.registrations ?? []
      regsCacheRef.current[e.id] = fresh
      seatsCacheRef.current[e.id] = data.seats ?? []
      if (regOpenIdRef.current === e.id) {
        setRegistrations(fresh)
        setRegSeats(data.seats ?? [])
      }
    } catch {
      // keep whatever is shown (cached list or empty state)
    } finally {
      if (regOpenIdRef.current === e.id) setRegsLoading(false)
    }
  }

  // Opened by ?registrations=<eventId> (the admin bell) once the list has loaded.
  useEffect(() => {
    if (!deepLinkEvent) return
    const e = deepLinkEvent
    // Deferred a tick so no state is set synchronously in the effect body.
    const t = setTimeout(() => {
      setDeepLinkEvent(null)
      void openRegistrations(e)
    }, 0)
    return () => clearTimeout(t)
  }, [deepLinkEvent])

  // Opened by ?event=<eventId> (Claude's "open in dashboard" link) once the list has loaded.
  useEffect(() => {
    if (!deepLinkEdit) return
    const e = deepLinkEdit
    // Deferred a tick so no state is set synchronously in the effect body.
    const t = setTimeout(() => {
      setDeepLinkEdit(null)
      openEdit(e)
    }, 0)
    return () => clearTimeout(t)
  }, [deepLinkEdit])

  // Per-row certificate sending from the attendee table (same endpoint the
  // Certificates dialog uses, so the design and logging are identical).
  const [certSending, setCertSending] = useState<Set<string>>(() => new Set())
  const sendCertificateFor = async (r: Registration) => {
    if (!regEvent) return
    if (r.certificateSentAt && !window.confirm(`${r.fullName} already received a certificate. Send it again?`)) return
    setCertSending((s) => new Set(s).add(r.id))
    try {
      const res = await fetch(`/api/admin/events/${regEvent.id}/certificate/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ registrationId: r.id }),
      })
      const data = (await res.json().catch(() => ({}))) as { sentAt?: string; error?: string }
      if (!res.ok || !data.sentAt) throw new Error(data.error ?? "Send failed")
      setRegistrations((prev) => prev.map((x) => (x.id === r.id ? { ...x, certificateSentAt: data.sentAt! } : x)))
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Could not send the certificate")
    } finally {
      setCertSending((s) => {
        const n = new Set(s)
        n.delete(r.id)
        return n
      })
    }
  }

  const deleteRegistration = async (r: Registration) => {
    if (!regEvent) return
    if (!window.confirm(`Remove "${r.fullName}" from this event's registrations? They could register again later.`)) return
    setDeletingRegId(r.id)
    try {
      const res = await fetch(`/api/admin/events/${regEvent.id}/registrations`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ registrationId: r.id }),
      })
      if (!res.ok) throw new Error("failed")
      setRegistrations((prev) => prev.filter((x) => x.id !== r.id))
      // Keep the session cache, each day's seats and the "N registered" card count in sync.
      regsCacheRef.current[regEvent.id] = (regsCacheRef.current[regEvent.id] ?? []).filter((x) => x.id !== r.id)
      const freed = (seats: DaySeats[]) => seats.map((d) => (r.days?.includes(d.day) ? withTaken(d, Math.max(0, d.taken - 1)) : d))
      seatsCacheRef.current[regEvent.id] = freed(seatsCacheRef.current[regEvent.id] ?? [])
      setRegSeats(freed)
      setEvents((prev) =>
        prev.map((e) =>
          e.id === regEvent.id ? { ...e, registrationCount: Math.max(0, e.registrationCount - 1) } : e,
        ),
      )
    } catch {
      // row stays; nothing worse to do here
    } finally {
      setDeletingRegId(null)
    }
  }

  const openRegEdit = (r: Registration) => {
    setEditingReg(r)
    setRegEditForm({
      fullName: r.fullName,
      email: r.email,
      whatsapp: r.whatsapp ?? "",
      invitedBy: r.invitedBy ?? "",
    })
    setRegEditError(null)
    setRegMenu(null)
  }

  const openChangeDays = (r: Registration) => {
    setDaysReg(r)
    setDaysPick(new Set(r.days ?? []))
    setDaysError(null)
    setRegMenu(null)
  }

  const saveChangeDays = async () => {
    if (!regEvent || !daysReg) return
    setDaysSaving(true)
    setDaysError(null)
    try {
      const res = await fetch(`/api/admin/events/${regEvent.id}/registrations`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ registrationId: daysReg.id, days: [...daysPick].sort((a, b) => a - b) }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; days?: number[]; seats?: DaySeats[] }
      const days = data.days
      if (!res.ok || !days) {
        setDaysError(data.error ?? "Could not save — try again.")
        return
      }
      // The person's new days, and every day's count straight from the database.
      const apply = (x: Registration): Registration => (x.id === daysReg.id ? { ...x, days } : x)
      setRegistrations((prev) => prev.map(apply))
      regsCacheRef.current[regEvent.id] = (regsCacheRef.current[regEvent.id] ?? []).map(apply)
      if (data.seats) {
        setRegSeats(data.seats)
        seatsCacheRef.current[regEvent.id] = data.seats
      }
      setDaysReg(null)
    } catch {
      setDaysError("Could not save — check your connection and try again.")
    } finally {
      setDaysSaving(false)
    }
  }

  const saveRegEdit = async () => {
    if (!regEvent || !editingReg) return
    setRegEditSaving(true)
    setRegEditError(null)
    try {
      const res = await fetch(`/api/admin/events/${regEvent.id}/registrations`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          registrationId: editingReg.id,
          fullName: regEditForm.fullName,
          email: regEditForm.email,
          whatsapp: regEditForm.whatsapp,
          invitedBy: regEditForm.invitedBy,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        fullName?: string
        email?: string
        whatsapp?: string | null
        invitedBy?: string | null
      }
      if (!res.ok) {
        setRegEditError(data.error ?? "Could not save — try again.")
        return
      }
      // All four fields were sent, so the response echoes all four back.
      const apply = (x: Registration): Registration =>
        x.id === editingReg.id
          ? {
              ...x,
              fullName: data.fullName ?? x.fullName,
              email: data.email ?? x.email,
              whatsapp: data.whatsapp ?? null,
              invitedBy: data.invitedBy ?? null,
            }
          : x
      setRegistrations((prev) => prev.map(apply))
      regsCacheRef.current[regEvent.id] = (regsCacheRef.current[regEvent.id] ?? []).map(apply)
      setEditingReg(null)
    } catch {
      setRegEditError("Could not save — check your connection and try again.")
    } finally {
      setRegEditSaving(false)
    }
  }

  const inputCls =
    "w-full px-4 py-3 border border-[#e5e5e5] text-sm text-[#111827] placeholder:text-[#9ca3af] focus:outline-none focus:border-[#001f3f] transition-colors"
  const labelCls = "block text-xs font-bold uppercase tracking-wide text-[#6b7280] mb-1.5"
  // A column heading in the event form ("Event details", "Registration").
  const sectionCls = "border-b border-[#f0f0f0] pb-2 font-['Outfit'] text-base font-bold text-[#001f3f]"
  // Event-card toolbar controls, all 36px tall: labelled chips for the
  // everyday actions (non-technical staff should never have to guess an
  // icon), a square only for delete, whose red trash is universally read.
  const cardChipBtn =
    "inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap px-2.5 border border-[#e5e5e5] text-[11px] font-bold text-[#374151] hover:border-[#001f3f] hover:text-[#001f3f] transition-colors"
  const cardIconBtn =
    "inline-flex h-9 w-9 items-center justify-center border border-[#e5e5e5] text-[#374151] hover:border-[#001f3f] hover:text-[#001f3f] transition-colors"

  // The dashboard shell (sidebar + header) is rendered once by
  // app/dashboard/layout.tsx — this page renders only its content.
  return (
    <>
      <div className="w-full space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="font-['Outfit'] text-2xl font-bold text-[#0d1117] flex items-center gap-2">
              <CalendarDays className="w-6 h-6 text-[#001f3f]" />
              {own ? "My Events" : team ? (teamInfo?.name ? `${teamInfo.name} — Events` : "Team Events") : "Events"}
            </h1>
            <p className="text-sm text-[#6b7280] mt-1">
              {team ? (
                <>
                  Every event run by someone in your team, subteams included: edit them, publish them, share their
                  flyer and see who signed up. New events are created by the agent who runs them.
                </>
              ) : own ? (
                <>
                  Create events for your clients, share a flyer with its registration QR, and see who signed
                  up. Each event appears where you choose — <strong className="text-[#374151]">fhiglobal.ae/events</strong>,{" "}
                  <strong className="text-[#374151]">your website</strong>, or both.
                </>
              ) : (
                <>
                  Create branded events, generate a share-ready flyer with its registration QR, and see
                  who signed up. Company events appear on the public Events page; agents&apos; own events
                  appear where each agent chose — fhiglobal.ae/events, their website, or both.
                </>
              )}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-2 px-4 py-2.5 border border-[#e5e5e5] text-sm font-semibold text-[#374151] hover:border-[#001f3f] transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            {canCreate && (
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#001f3f] text-white text-sm font-bold hover:bg-[#00356b] transition-colors"
              >
                <Plus className="w-4 h-4" />
                New event
              </button>
            )}
          </div>
        </div>

        {/* No website yet: events still go on fhiglobal.ae; a website adds the second place. */}
        {own && !website && <NoWebsiteYet websiteBuilderHref={websiteBuilderHref} />}
        {own && website && (
          <EventsWebsiteGuide
            siteSlug={website.slug}
            isPublished={website.isPublished}
            origin={origin}
            websiteBuilderHref={websiteBuilderHref}
          />
        )}

        {error && (
          <div className="border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
        )}

        {loading ? (
          <div className="border border-[#e8eaed] bg-white p-12 text-center text-sm text-[#9ca3af]">
            Loading events…
          </div>
        ) : events.length === 0 ? (
          <div className="border border-[#e8eaed] bg-white p-12 text-center">
            <p className="text-[#6b7280] mb-4">
              {team
                ? teamInfo === null
                  ? "You're not in a team yet. Once an admin adds you to one, your team's events show here."
                  : "Nobody in your team has created an event yet. When they do, it shows here."
                : own
                  ? `You haven't created an event yet — publish one and it appears on fhiglobal.ae/events${website ? ", your website, or both" : ""}.`
                  : "No events yet."}
            </p>
            {canCreate && (
              <button type="button" onClick={openCreate} className="text-sm font-semibold text-[#001f3f] hover:underline">
                Create your first event
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {events.map((e) => {
              const brand = eventBrand(e.brand)
              return (
                <div key={e.id} className="group relative bg-white border border-[#e5e8ec] overflow-hidden transition-shadow duration-300 hover:shadow-[0_14px_40px_-16px_rgba(0,20,40,0.25)]">
                  <span className="absolute top-0 left-0 right-0 h-[3px] bg-[#d6b357] z-10" aria-hidden="true" />
                  {/* Whole poster shown (contained) over a blurred fill — faces never cropped */}
                  <div className="relative h-60 bg-[#0d1b2e] overflow-hidden">
                    {e.imageUrl ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={e.imageUrl}
                          alt=""
                          aria-hidden="true"
                          className="absolute inset-0 h-full w-full object-cover blur-xl scale-110 opacity-50"
                        />
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={e.imageUrl} alt={e.title} className="relative h-full w-full object-contain" />
                      </>
                    ) : (
                      <div className="h-full w-full flex items-center justify-center text-[#b8bfc9]">
                        <CalendarDays className="w-8 h-8" />
                      </div>
                    )}
                    <span className="absolute top-3 right-3 flex flex-col items-end gap-1.5">
                      <span
                        className={`px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                          e.status === "published"
                            ? "bg-emerald-50 text-emerald-800"
                            : e.status === "draft"
                              ? "bg-amber-50 text-amber-800"
                              : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {e.status}
                      </span>
                      {!e.registrationOpen && (
                        <span className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider bg-rose-50 text-rose-700">
                          Registration closed
                        </span>
                      )}
                    </span>
                    {/* Not over an automatic poster: it carries the brand's logo itself, and the chip would sit on its date. */}
                    {!isAutoPosterUrl(e.imageUrl) && (
                      <span
                        className="absolute bottom-3 left-3 px-2 py-1.5 flex items-center border border-black/5"
                        style={{ backgroundColor: brand.logoIsWhite ? "#001f3f" : "rgba(255,255,255,0.95)" }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={brand.logo} alt={brand.name} className="h-5 w-auto object-contain" />
                      </span>
                    )}
                  </div>
                  <div className="p-4">
                    {/* Where it shows — admins see company and agents' events side by side */}
                    {!own && (
                      <p
                        className={`mb-1.5 inline-flex max-w-full items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                          e.agentId ? "bg-[#d6b357]/15 text-[#8a6d2a]" : "bg-[#001f3f]/5 text-[#001f3f]"
                        }`}
                        title={
                          !e.agentId
                            ? "Company event, shown on fhiglobal.ae/events"
                            : e.showOnWebsite
                              ? "An agent's own event, shown on their website"
                              : "An agent's own event, shown on fhiglobal.ae/events only"
                        }
                      >
                        <Globe className="h-3 w-3 shrink-0" />
                        <span className="truncate">
                          {!e.agentId ? "Company · /events" : e.showOnWebsite ? `${e.ownerName ?? "Agent"}'s website` : `${e.ownerName ?? "Agent"} · fhiglobal.ae only`}
                        </span>
                      </p>
                    )}
                    {/* An agent's event on the main Events page (the agent's choice since 074) —
                        admins can switch it here too, unless it's the event's only place. */}
                    {!own && e.agentId && e.showOnWebsite && (
                      <button
                        type="button"
                        onClick={() => void toggleShowOnMain(e)}
                        aria-pressed={e.showOnMain}
                        className={`mb-1.5 ml-1.5 inline-flex max-w-full items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider transition-colors ${
                          e.showOnMain
                            ? "border border-emerald-200 bg-emerald-50 text-emerald-700 hover:border-emerald-300 hover:bg-emerald-100"
                            : "border border-dashed border-[#d1d5db] text-[#6b7280] hover:border-[#001f3f] hover:text-[#001f3f]"
                        }`}
                        title={
                          e.showOnMain
                            ? "Also listed on fhiglobal.ae/events — click to take it off the main page"
                            : "Only on the agent's website — click to list it on fhiglobal.ae/events too"
                        }
                      >
                        {e.showOnMain ? <Check className="h-3 w-3 shrink-0" /> : <Plus className="h-3 w-3 shrink-0" />}
                        <span className="truncate">{e.showOnMain ? "On fhiglobal.ae" : "Add to fhiglobal.ae"}</span>
                      </button>
                    )}
                    {/* The agent's own view: where this event appears (074). */}
                    {own && (
                      <p className="mb-1.5 inline-flex max-w-full items-center gap-1 bg-[#001f3f]/5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#001f3f]">
                        <Globe className="h-3 w-3 shrink-0" />
                        <span className="truncate">
                          {placementOf(e) === "both" ? "fhiglobal.ae + your website" : placementOf(e) === "main" ? "fhiglobal.ae only" : "Your website only"}
                        </span>
                      </p>
                    )}
                    <h3 className="font-['Outfit'] font-bold text-[#111827] truncate">{e.title}</h3>
                    <p className="text-xs text-[#6b7280] mt-1">{eventDateLabel(e.eventDate, e.eventDays)}</p>
                    {e.venue && (
                      <p className="text-xs text-[#6b7280] truncate mt-0.5 inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-[#d6b357]" /> {e.venue}
                      </p>
                    )}
                    {/* Visit stats: page views + how many arrived via QR scan */}
                    <div className="mt-2 flex items-center gap-3 text-xs text-[#6b7280]">
                      <span className="inline-flex items-center gap-1" title="Page visits">
                        <Eye className="w-3.5 h-3.5 text-[#001f3f]" />
                        <span className="font-bold text-[#111827]">{e.viewCount}</span> visits
                      </span>
                      <span className="inline-flex items-center gap-1" title="Visits from QR scans">
                        <ScanLine className="w-3.5 h-3.5 text-[#b8913f]" />
                        <span className="font-bold text-[#111827]">{e.qrScanCount}</span> QR scans
                      </span>
                    </div>
                    {/* Card toolbar. Two fixed rows so nothing can ever overflow
                        the card: the attendee count with Delete kept apart on the
                        right, then the everyday actions as equal-width chips — a
                        2×2 block on the ~320px cards of the desktop grid, one row
                        when the card is wider (container query, not viewport). */}
                    <div className="@container mt-3 border-t border-[#f0f0f0] pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => void openRegistrations(e)}
                          className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap px-3 border border-[#001f3f]/15 bg-[#001f3f]/5 text-[#001f3f] text-xs font-bold hover:bg-[#001f3f] hover:text-white transition-colors"
                          title="View registrations"
                        >
                          <Users className="w-4 h-4" />
                          {e.registrationCount} registered
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(e)}
                          className={`${cardIconBtn} border-rose-200 text-rose-600 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700`}
                          aria-label="Delete event"
                          title="Delete event"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-1.5 @md:flex">
                        {e.status === "published" && (
                          <a
                            href={e.publicPath}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={cardChipBtn}
                            title={e.agentId && e.showOnWebsite ? "Open the event on the website in a new tab" : "Open the public event page in a new tab"}
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            View
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => setFlyerEvent(e)}
                          className={cardChipBtn}
                          title="Generate a share-ready flyer with the registration QR"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          Flyer
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleStatus(e)}
                          className={`${cardChipBtn} ${
                            e.status === "published"
                              ? "border-amber-200 text-amber-700 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800"
                              : "border-emerald-200 text-emerald-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800"
                          }`}
                          title={e.status === "published" ? "Take the event off the public site" : "Publish to the public Events page"}
                        >
                          {e.status === "published" ? "Unpublish" : "Publish"}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(e)}
                          className={`${cardChipBtn} border-[#001f3f]/40 text-[#001f3f] hover:bg-[#001f3f] hover:text-white`}
                          title="Edit this event — details, photo, extra fields"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* ── Create / edit modal ──
          Full screen on a phone; from sm up a dialog that widens with the
          screen, in two columns from lg. The title bar and the buttons stay put
          while the form scrolls. The backdrop does not close it — a stray click
          lost a half-filled form; ✕ and Cancel do. */}
      {modalOpen && (
        <div className="fixed inset-0 z-[80] flex items-stretch justify-center sm:items-center sm:p-4">
          <div className="absolute inset-0 bg-black/45 backdrop-blur-sm" aria-hidden="true" />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="event-form-title"
            className="relative flex h-[100dvh] w-full flex-col bg-white shadow-2xl sm:h-auto sm:max-h-[92dvh] sm:max-w-2xl sm:border sm:border-[#e8eaed] md:max-w-3xl lg:max-w-5xl xl:max-w-6xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#f0f0f0] px-5 py-4 sm:px-6">
              <div className="min-w-0">
                <h2 id="event-form-title" className="font-['Outfit'] text-lg font-bold text-[#001f3f]">
                  {editing ? "Edit event" : "New event"}
                </h2>
                <p className="mt-0.5 text-xs text-[#6b7280]">
                  {editing ? "Changes show on the event page once you save." : "Fill in the event, then press Create event."}
                </p>
              </div>
              <button type="button" onClick={() => setModalOpen(false)} className="p-2 -mr-2 -mt-1 text-[#6b7280] hover:bg-[#f5f5f5]" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
              <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
                {/* What the event is, when and where */}
                <section className="space-y-4" aria-labelledby="event-form-details">
                  <h3 id="event-form-details" className={sectionCls}>Event details</h3>
                  {/* Brand picker */}
                  <div>
                    <p className={labelCls}>Brand</p>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      {EVENT_BRANDS.map((b) => (
                        <button
                          key={b.key}
                          type="button"
                          onClick={() => setForm((f) => ({ ...f, brand: b.key }))}
                          className={`border-2 p-2 transition-all ${
                            form.brand === b.key ? "border-[#001f3f] shadow-md" : "border-[#e5e5e5] hover:border-[#9ca3af]"
                          }`}
                          title={b.name}
                        >
                          <span
                            className="h-10 flex items-center justify-center px-1"
                            style={{ backgroundColor: b.logoIsWhite ? "#001f3f" : "#f6f7f9" }}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={b.logo} alt={b.name} className="max-h-7 max-w-full object-contain" />
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className={labelCls}>Event title *</label>
                    <input className={inputCls} value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder="FHI Global Investor Night" maxLength={160} />
                  </div>

                  <div>
                    <label className={labelCls}>Description</label>
                    <textarea
                      ref={descRef}
                      className={`${inputCls} resize-y overflow-y-auto`}
                      rows={4}
                      value={form.description}
                      onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                      placeholder="What's happening, who should come, what to expect…"
                      maxLength={5000}
                    />
                  </div>

                  {/* A video LINK, never an upload — uploaded videos are heavy to store and slow to play. */}
                  <div>
                    <label className={labelCls}>Video link (optional)</label>
                    <input
                      className={inputCls}
                      type="url"
                      value={form.videoUrl}
                      onChange={(e) => setForm((f) => ({ ...f, videoUrl: e.target.value }))}
                      placeholder="https://www.youtube.com/watch?v=…"
                      maxLength={1000}
                    />
                    {form.videoUrl.trim() && !isPlayableVideoUrl(form.videoUrl.trim()) ? (
                      <p className="mt-1.5 text-xs font-semibold text-rose-600">
                        This link can&apos;t be played. Use a YouTube, Facebook, Instagram, TikTok, Vimeo or Google Drive
                        video link.
                      </p>
                    ) : (
                      <p className="mt-1.5 text-xs text-[#9ca3af]">
                        Paste a YouTube or Facebook video link straight from the address bar — Instagram, TikTok, Vimeo and
                        Google Drive (shared &ldquo;Anyone with the link&rdquo;) work too. Visitors get a &ldquo;Watch
                        video&rdquo; button on the event page.
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1">
                    <div>
                      <label className={labelCls}>{form.eventDays > 1 ? "Starts — date & time (Dubai time, GST)" : "Date & time (Dubai time, GST)"}</label>
                      <input
                        type="datetime-local"
                        className={`${inputCls} ${dateMissing ? "border-rose-400" : ""}`}
                        value={form.eventDate}
                        onChange={(e) => setForm((f) => ({ ...f, eventDate: e.target.value }))}
                      />
                      {dateMissing && (
                        <p data-form-problem="" className="mt-1.5 flex items-start gap-1.5 text-xs font-semibold text-rose-700">
                          <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
                          A published event needs its date — pick it here, or save the event as Draft.
                        </p>
                      )}
                      <div className="mt-3">
                        <p className="mb-1.5 text-xs font-semibold text-[#374151]">How many days?</p>
                        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="How many days the event runs">
                          {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                            <button
                              key={n}
                              type="button"
                              role="radio"
                              aria-checked={form.eventDays === n}
                              onClick={() => setForm((f) => ({ ...f, eventDays: n }))}
                              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${form.eventDays === n ? "border-[#001f3f] bg-[#001f3f] text-white" : "border-[#e5e7eb] bg-white text-[#374151] hover:border-[#d6b357]"}`}
                            >
                              {n === 1 ? "1 day" : `${n} days`}
                            </button>
                          ))}
                        </div>
                        <p className="mt-1.5 text-[11px] text-[#6b7280]">
                          {form.eventDate
                            ? `Runs ${eventDateRangeLabel(fromDubaiInput(form.eventDate), form.eventDays, "short")}${form.eventDays > 1 ? ` — ${form.eventDays} days in a row` : ""}`
                            : "Pick the first day above; the last day is worked out for you."}
                        </p>
                        {form.eventDays > 1 && form.eventDate && (
                          <div className="mt-3 border border-[#e5e7eb] bg-[#fafbfc]">
                            <p className="border-b border-[#e5e7eb] px-3 py-2 text-xs font-semibold text-[#374151]">Start time each day <span className="font-normal text-[#9ca3af]">— change a day if it starts later or earlier</span></p>
                            {eventSchedule(fromDubaiInput(form.eventDate), form.eventDays, Array.from({ length: form.eventDays }, (_, i) => (i === 0 ? null : form.dayTimes[i] || null))).map((d) => (
                              <div key={d.day} className="flex items-center gap-3 border-b border-[#eef0f3] px-3 py-2 last:border-b-0">
                                <span className="w-12 shrink-0 text-xs font-bold text-[#001f3f]">Day {d.day}</span>
                                <span className="min-w-0 flex-1 text-xs text-[#6b7280]">{d.dateLabel}</span>
                                {d.day === 1 ? (
                                  <span className="w-[120px] shrink-0 px-2 text-right text-xs font-semibold text-[#374151]" title="Day 1 starts at the time set above">{d.time}</span>
                                ) : (
                                  <input
                                    type="time"
                                    aria-label={`Day ${d.day} start time`}
                                    value={form.dayTimes[d.day - 1] || form.eventDate.slice(11, 16)}
                                    onChange={(e) =>
                                      setForm((f) => {
                                        const next = Array.from({ length: f.eventDays }, (_, i) => f.dayTimes[i] ?? "")
                                        next[d.day - 1] = e.target.value
                                        return { ...f, dayTimes: next }
                                      })
                                    }
                                    className="w-[120px] shrink-0 border border-[#e5e7eb] bg-white px-2 py-1 text-xs text-[#111827] focus:border-[#001f3f] focus:outline-none"
                                  />
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    <div>
                      <label className={labelCls}>Venue</label>
                      <VenueAutocomplete
                        inputClassName={inputCls}
                        value={form.venue}
                        pin={form.venuePin}
                        onChange={(venue, venuePin) => setForm((f) => ({ ...f, venue, venuePin }))}
                        placeholder="Search a hotel, building or address…"
                      />
                    </div>
                  </div>

                  {/* Image */}
                  <div>
                    <p className={labelCls}>Event photo</p>
                    <div className="flex items-center gap-3">
                      {form.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={form.imageUrl} alt="Event" className="h-20 w-32 object-cover border border-[#e5e5e5]" />
                      ) : (
                        <div className="h-20 w-32 border border-dashed border-[#d1d5db] flex items-center justify-center text-[#b8bfc9]">
                          <ImagePlus className="w-6 h-6" />
                        </div>
                      )}
                      <label className="inline-flex items-center gap-2 px-4 py-2.5 border border-[#e5e5e5] text-sm font-semibold text-[#374151] hover:border-[#001f3f] transition-colors cursor-pointer">
                        {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4" />}
                        {form.imageUrl ? "Replace photo" : "Upload photo"}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          disabled={uploading}
                          onChange={(e) => {
                            void handleUpload(e.target.files?.[0] ?? null)
                            e.target.value = ""
                          }}
                        />
                      </label>
                    </div>
                  </div>
                </section>

                {/* Who can sign up, and what the form asks */}
                <section className="space-y-4 lg:border-l lg:border-[#f0f0f0] lg:pl-8" aria-labelledby="event-form-registration">
                  <h3 id="event-form-registration" className={sectionCls}>Registration</h3>
                  <div className="flex flex-wrap gap-6">
                    <div>
                      <p className={labelCls}>Status</p>
                      <div className="inline-flex border border-[#e5e5e5] overflow-hidden">
                        {["draft", "published"].map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => setForm((f) => ({ ...f, status: s }))}
                            className={`px-4 py-2 text-sm font-bold capitalize transition-colors ${
                              form.status === s ? "bg-[#001f3f] text-white" : "bg-white text-[#374151] hover:bg-[#f3f4f6]"
                            }`}
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className={labelCls}>Registration</p>
                      <div className="inline-flex border border-[#e5e5e5] overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setForm((f) => ({ ...f, registrationOpen: true }))}
                          className={`px-4 py-2 text-sm font-bold transition-colors ${
                            form.registrationOpen ? "bg-emerald-600 text-white" : "bg-white text-[#374151] hover:bg-[#f3f4f6]"
                          }`}
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => setForm((f) => ({ ...f, registrationOpen: false }))}
                          className={`px-4 py-2 text-sm font-bold transition-colors ${
                            !form.registrationOpen ? "bg-rose-600 text-white" : "bg-white text-[#374151] hover:bg-[#f3f4f6]"
                          }`}
                        >
                          Closed
                        </button>
                      </div>
                      <p className="text-[11px] text-[#9ca3af] mt-1.5">
                        Also closes automatically the day after the event{form.eventDays > 1 ? "’s last day" : ""}.
                      </p>
                    </div>
                  </div>

                  {/* Pax per date (075): the most people each date takes — blank = no limit.
                      A full date closes on its own; the other dates stay open. */}
                  <div>
                    <p className={labelCls}>{form.eventDays > 1 ? "Pax per date" : "Pax"}</p>
                    {form.eventDays > 1 ? (
                      <div className="max-w-md border border-[#e5e7eb] bg-[#fafbfc]">
                        {(form.eventDate
                          ? eventSchedule(fromDubaiInput(form.eventDate), form.eventDays, null)
                          : Array.from({ length: form.eventDays }, (_, i) => ({ day: i + 1, dateLabel: "" }))
                        ).map((d) => (
                          <div key={d.day} className="flex items-center gap-3 border-b border-[#eef0f3] px-3 py-2 last:border-b-0">
                            <span className="w-12 shrink-0 text-xs font-bold text-[#001f3f]">Day {d.day}</span>
                            <span className="min-w-0 flex-1 text-xs text-[#6b7280]">{d.dateLabel}</span>
                            {paxInput(d.day)}
                          </div>
                        ))}
                      </div>
                    ) : (
                      paxInput(1)
                    )}
                    <p className="mt-1.5 max-w-md text-[11px] text-[#6b7280]">
                      {form.eventDays > 1
                        ? "Each date takes its own sign-ups. A full date closes on the event page and the other dates stay open; someone who picks several dates takes a seat on each."
                        : "When it’s full, the event page shows “Fully booked”."}{" "}
                      Blank means no limit. Setting it below who’s already registered only stops new sign-ups.
                    </p>
                  </div>

                  {/* Where an agent's event appears (074) — the agent's choice, never nowhere.
                      Company events (admins, new or editing one) don't get this: always /events. */}
                  {(own || editing?.agentId) && (
                    <div>
                      <p className={labelCls}>Where should it appear?</p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Where the event appears">
                        {(
                          [
                            { value: "main", label: "fhiglobal.ae", hint: "The company Events page, fhiglobal.ae/events" },
                            {
                              value: "website",
                              label: own ? "My website" : `${editing?.ownerName ?? "The agent"}'s website`,
                              hint: own ? "The Events section of your website" : "The Events section of their website",
                            },
                            { value: "both", label: "Both", hint: own ? "fhiglobal.ae/events and your website" : "fhiglobal.ae/events and their website" },
                          ] as const
                        ).map((p) => {
                          const on = form.placement === p.value
                          // Only the agent's own form knows they have no website yet.
                          const disabled = own && !website && p.value !== "main"
                          return (
                            <button
                              key={p.value}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              disabled={disabled}
                              onClick={() => setForm((f) => ({ ...f, placement: p.value }))}
                              className={`border-2 px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                                on ? "border-[#001f3f] bg-[#001f3f]/[0.04]" : "border-[#e5e5e5] enabled:hover:border-[#9ca3af]"
                              }`}
                            >
                              <span className="flex items-center gap-1.5 text-sm font-bold text-[#0d1117]">
                                {on && <Check className="h-3.5 w-3.5 text-[#001f3f]" />}
                                {p.label}
                              </span>
                              <span className="mt-0.5 block text-[11px] leading-snug text-[#6b7280]">{p.hint}</span>
                            </button>
                          )
                        })}
                      </div>
                      {own && !website && (
                        <p className="mt-1.5 text-[11px] text-[#9ca3af]">
                          Build your website in the Website Builder to show your events there too.
                        </p>
                      )}
                    </div>
                  )}

                  <div className="border-t border-[#f0f0f0] pt-5">
                    <RegistrationFieldsEditor
                      fields={form.registrationFields}
                      onChange={(registrationFields) => setForm((f) => ({ ...f, registrationFields }))}
                      problems={fieldIssues}
                      onPreview={() => setFormPreviewOpen(true)}
                    />
                  </div>
                </section>

                <div className="lg:col-span-2">
                  {/* Certificate design — one of four looks for this event's certificates */}
                  <div className="border-t border-[#f0f0f0] pt-4">
                    <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
                      <div>
                        <p className={labelCls}>Certificate design</p>
                        <p className="text-xs text-[#6b7280] -mt-0.5">Attendees&apos; certificates use this look. You can change it later in Certificates.</p>
                      </div>
                      <button
                        type="button"
                        onClick={openCertPreview}
                        className="inline-flex items-center gap-1.5 border border-[#e5e5e5] px-3 py-1.5 text-xs font-bold text-[#001f3f] hover:border-[#001f3f]"
                      >
                        <Eye className="w-3.5 h-3.5" /> Preview with this event
                      </button>
                    </div>
                    <CertificateDesignPicker value={form.certificateDesign} onChange={(certificateDesign) => setForm((f) => ({ ...f, certificateDesign }))} />
                  </div>
                </div>
              </div>
            </div>

            <div className="shrink-0 border-t border-[#f0f0f0] bg-white px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4">
              {(formError || blockers > 0) && (
                <p className="mb-3 border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
                  {formError ?? (blockers === 1 ? "Fix the item marked in red to save." : `Fix the ${blockers} items marked in red to save.`)}
                </p>
              )}
              <div className="flex gap-2 sm:justify-end">
                <button type="button" onClick={() => setModalOpen(false)} className="shrink-0 px-5 py-2.5 border border-[#e5e5e5] text-sm font-semibold text-[#374151] hover:bg-[#f5f5f5]">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving || uploading}
                  className="inline-flex flex-1 items-center justify-center gap-2 px-6 py-2.5 bg-[#001f3f] text-white text-sm font-bold hover:bg-[#00356b] transition-colors disabled:opacity-50 sm:flex-none"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {editing ? "Save changes" : "Create event"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── The registration form as attendees will see it (nothing is sent) ── */}
      {formPreviewOpen && (
        <div className="fixed inset-0 z-[95] flex items-stretch justify-center sm:items-center sm:p-6">
          <button type="button" className="absolute inset-0 bg-black/60 backdrop-blur-sm" aria-label="Close preview" onClick={() => setFormPreviewOpen(false)} />
          <div role="dialog" aria-modal="true" aria-labelledby="event-form-preview-title" className="relative flex h-[100dvh] w-full flex-col bg-white shadow-2xl sm:h-auto sm:max-h-[90dvh] sm:max-w-lg">
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#f0f0f0] px-5 py-4">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#b7913a]">Preview · nothing is sent</p>
                <h3 id="event-form-preview-title" className="mt-0.5 truncate font-['Outfit'] text-lg font-bold text-[#001f3f]">
                  {form.title.trim() || "Your event"}
                </h3>
                <p className="text-xs text-[#6b7280]">The registration form, as attendees will see it.</p>
              </div>
              <button type="button" onClick={() => setFormPreviewOpen(false)} className="p-2 -mr-2 -mt-1 text-[#6b7280] hover:bg-[#f5f5f5]" aria-label="Close preview">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
              <EventRegisterForm
                preview
                eventId=""
                eventTitle={form.title.trim() || "this event"}
                fields={parseRegistrationFields(prepareFieldsForSave(form.registrationFields, savedKeys))}
                days={previewDays}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── Certificate preview from the event form ── */}
      {certPreview && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-4 sm:p-8">
          <button type="button" className="absolute inset-0 bg-black/70 backdrop-blur-sm" aria-label="Close preview" onClick={() => setCertPreview(null)} />
          <div className="relative w-full max-w-5xl">
            <div className="mb-2 flex items-center justify-between gap-3 text-white">
              <p className="text-sm font-semibold">
                Certificate preview <span className="font-normal text-white/70">· sample attendee name</span>
              </p>
              <button type="button" onClick={() => setCertPreview(null)} className="p-1.5 hover:bg-white/10" aria-label="Close preview">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="relative aspect-[1754/1240] bg-[#0b1d33] shadow-2xl">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={certPreview}
                alt="Certificate preview"
                className={`h-full w-full object-contain transition-opacity ${certPreviewLoading ? "opacity-0" : "opacity-100"}`}
                onLoad={() => setCertPreviewLoading(false)}
                onError={() => setCertPreviewLoading(false)}
              />
              {certPreviewLoading && (
                <div className="absolute inset-0 flex items-center justify-center text-white/80">
                  <Loader2 className="w-7 h-7 animate-spin" />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Flyer generator modal ── */}
      {flyerEvent && (
        <EventFlyerModal event={flyerEvent} origin={origin} onClose={() => setFlyerEvent(null)} />
      )}

      {/* ── Live raffle (full-screen, above the registrations modal) ── */}
      {raffleOpen && regEvent && (
        <EventRaffle
          eventId={regEvent.id}
          eventTitle={regDay ? `${regEvent.title} · Day ${regDay}` : regEvent.title}
          entries={dayRegs.map((r) => ({ id: r.id, fullName: r.fullName, email: r.email }))}
          onClose={() => setRaffleOpen(false)}
        />
      )}

      {/* ── Export dialog (sits above the registrations modal) ── */}
      {regEvent && exportOpen && (
        <EventExportModal
          event={{ title: regEvent.title, slug: regEvent.slug, venue: regEvent.venue, eventDateText: eventDateLabel(regEvent.eventDate, regEvent.eventDays), brand: regEvent.brand }}
          registrations={filteredRegs}
          fields={regFields}
          eventDays={regEvent.eventDays}
          filterLabel={[regDay ? `Day ${regDay}` : "", regQuery.trim()].filter(Boolean).join(" · ") || undefined}
          onClose={() => setExportOpen(false)}
        />
      )}

      {regEvent && certOpen && (
        <EventCertificateModal
          event={{ id: regEvent.id, slug: regEvent.slug, title: regEvent.title, brand: regEvent.brand, eventDateText: regEvent.eventDate ? eventDateLabel(regEvent.eventDate, regEvent.eventDays) : null, venue: regEvent.venue, certificate: regEvent.certificate }}
          registrations={registrations}
          onClose={() => setCertOpen(false)}
          onSaved={(certificate) => {
            setEvents((prev) => prev.map((x) => (x.id === regEvent.id ? { ...x, certificate } : x)))
            setRegEvent((cur) => (cur ? { ...cur, certificate } : cur))
          }}
          onSent={(registrationId, sentAt) =>
            setRegistrations((prev) => prev.map((r) => (r.id === registrationId ? { ...r, certificateSentAt: sentAt } : r)))
          }
        />
      )}

      {/* ── Registrations modal ── */}
      {regEvent && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <button type="button" className="absolute inset-0 bg-black/45 backdrop-blur-sm" aria-label="Close" onClick={() => setRegEvent(null)} />
          <div className="relative bg-white border border-[#e8eaed] shadow-2xl w-full max-w-5xl max-h-[85vh] overflow-y-auto p-6">
            <div className="flex items-start justify-between mb-4 gap-3">
              <div className="min-w-0">
                <h3 className="font-['Outfit'] font-bold text-[#001f3f] truncate">{regEvent.title}</h3>
                <p className="text-xs text-[#6b7280] mt-0.5">
                  {regsLoading ? "Loading…" : `${registrations.length} registration${registrations.length !== 1 ? "s" : ""}`}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void toggleRegistration(regEvent)}
                  title={regEvent.registrationOpen ? "Stop accepting new registrations" : "Accept registrations again"}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold transition-colors ${
                    regEvent.registrationOpen
                      ? "border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                      : "border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                  }`}
                >
                  {regEvent.registrationOpen ? "Close registration" : "Reopen registration"}
                </button>
                <button
                  type="button"
                  onClick={() => setExportOpen(true)}
                  disabled={regsLoading || filteredRegs.length === 0}
                  title="Export as PDF or CSV — choose the columns and preview first"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#001f3f]/15 bg-[#001f3f]/5 text-[#001f3f] text-xs font-bold hover:bg-[#001f3f]/10 transition-colors disabled:opacity-40"
                >
                  <Download className="w-4 h-4" />
                  Export
                </button>
                <button
                  type="button"
                  onClick={() => setCertOpen(true)}
                  disabled={regsLoading}
                  title="Design and email certificates of attendance"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#001f3f]/15 bg-[#001f3f]/5 text-[#001f3f] text-xs font-bold hover:bg-[#001f3f]/10 transition-colors disabled:opacity-40"
                >
                  <Award className="w-4 h-4" />
                  Certificates
                </button>
                <button
                  type="button"
                  onClick={() => setRaffleOpen(true)}
                  disabled={regsLoading || dayRegs.length === 0}
                  title={regDay ? `Start a live raffle among Day ${regDay}'s attendees` : "Start a live raffle — pick a random winner"}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#d6b357] text-[#001f3f] text-xs font-bold hover:bg-[#c8a544] transition-colors disabled:opacity-40"
                >
                  <Trophy className="w-4 h-4" />
                  Raffle
                </button>
                <button type="button" onClick={() => setRegEvent(null)} className="p-2 -mr-2 -mt-2 text-[#6b7280] hover:bg-[#f5f5f5]" aria-label="Close">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Pax per date (075): each day's sign-ups against its limit. On a
                multi-day event the days filter the list — and the export and
                raffle with it. */}
            {!regsLoading && regSeats.length > 0 && (regMultiDay || regSeats[0].limit !== null) && (
              <div className="mb-4 flex flex-wrap items-center gap-1.5">
                {regMultiDay ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setRegDay(null)
                        setRegPage(1)
                      }}
                      className={`border px-3 py-1.5 text-xs font-bold transition-colors ${regDay === null ? "border-[#001f3f] bg-[#001f3f] text-white" : "border-[#e5e7eb] bg-white text-[#374151] hover:border-[#d6b357]"}`}
                    >
                      All days · {registrations.length}
                    </button>
                    {regSeats.map((d) => {
                      const date = eventSchedule(regEvent.eventDate, regEvent.eventDays, regEvent.dayTimes)[d.day - 1]?.dateLabel
                      const on = regDay === d.day
                      return (
                        <button
                          key={d.day}
                          type="button"
                          onClick={() => {
                            setRegDay(d.day)
                            setRegPage(1)
                          }}
                          title={d.limit === null ? `${d.taken} registered — no limit` : `${d.taken} of ${d.limit} seats taken`}
                          className={`inline-flex items-center gap-1.5 border px-3 py-1.5 text-xs font-bold transition-colors ${on ? "border-[#001f3f] bg-[#001f3f] text-white" : "border-[#e5e7eb] bg-white text-[#374151] hover:border-[#d6b357]"}`}
                        >
                          Day {d.day}
                          {date && <span className={`font-semibold ${on ? "text-white/70" : "text-[#9ca3af]"}`}>{date}</span>}
                          <span>· {d.limit === null ? d.taken : `${d.taken}/${d.limit}`}</span>
                          {d.full && <span className={`px-1.5 py-px text-[10px] uppercase tracking-wide ${on ? "bg-white/15 text-white" : "bg-rose-50 text-rose-700"}`}>Full</span>}
                        </button>
                      )
                    })}
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1.5 border border-[#e5e7eb] bg-white px-3 py-1.5 text-xs font-bold text-[#374151]">
                    <Users className="h-3.5 w-3.5 text-[#9ca3af]" />
                    {regSeats[0].taken} of {regSeats[0].limit} seats taken
                    {regSeats[0].full && <span className="bg-rose-50 px-1.5 py-px text-[10px] uppercase tracking-wide text-rose-700">Full</span>}
                  </span>
                )}
              </div>
            )}

            {/* Search — filters the table, the export follows it */}
            {!regsLoading && registrations.length > 0 && (
              <div className="relative mb-4">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#9ca3af]" />
                <input
                  value={regQuery}
                  onChange={(e) => {
                    setRegQuery(e.target.value)
                    setRegPage(1)
                  }}
                  placeholder="Search by name or email…"
                  className="w-full pl-10 pr-4 py-2.5 border border-[#e5e5e5] text-sm text-[#111827] placeholder:text-[#9ca3af] focus:outline-none focus:border-[#001f3f] transition-colors"
                />
              </div>
            )}

            {regsLoading ? (
              <p className="text-sm text-[#9ca3af] py-8 text-center flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading registrations…
              </p>
            ) : registrations.length === 0 ? (
              <p className="text-sm text-[#9ca3af] py-8 text-center">
                No one has registered yet — share the QR code to get sign-ups.
              </p>
            ) : dayRegs.length === 0 ? (
              <p className="text-sm text-[#9ca3af] py-8 text-center">
                No one has registered for Day {regDay} yet.
              </p>
            ) : filteredRegs.length === 0 ? (
              <p className="text-sm text-[#9ca3af] py-8 text-center">
                No registrations match <span className="font-semibold text-[#374151]">&ldquo;{regQuery.trim()}&rdquo;</span> — try another name or email.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#f0f0f0] text-left text-xs font-bold uppercase tracking-wide text-[#6b7280]">
                      <th className="px-3 py-2">Name</th>
                      {regMultiDay && <th className="px-3 py-2">Days</th>}
                      <th className="px-3 py-2">Email</th>
                      <th className="px-3 py-2">WhatsApp</th>
                      <th className="px-3 py-2">Invited by</th>
                      {regFields.map((f) => (
                        <th key={f.key} className="px-3 py-2">{f.label}</th>
                      ))}
                      <th className="px-3 py-2">Registered</th>
                      <th className="px-3 py-2">Certificate</th>
                      <th className="px-3 py-2" aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {regPageItems.map((r) => (
                      <tr key={r.id} className="border-b border-[#f7f7f7]">
                        <td className="px-3 py-2.5 font-semibold text-[#111827]">{r.fullName}</td>
                        {regMultiDay && (
                          <td className="px-3 py-2.5 text-[#374151] whitespace-nowrap">{daysLabel(r.days ?? [], regEvent.eventDays) || "—"}</td>
                        )}
                        <td className="px-3 py-2.5 text-[#374151]">
                          <a href={`mailto:${r.email}`} className="hover:text-[#001f3f] hover:underline">{r.email}</a>
                        </td>
                        <td className="px-3 py-2.5 text-[#374151]">
                          {r.whatsapp ? (
                            <a
                              href={`https://wa.me/${r.whatsapp.replace(/[^0-9]/g, "")}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:text-[#166534] hover:underline"
                            >
                              {r.whatsapp}
                            </a>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[#374151]">
                          <InlineInviterEdit
                            value={r.invitedBy}
                            onSave={async (next) => {
                              if (!regEvent) return
                              const res = await fetch(`/api/admin/events/${regEvent.id}/registrations`, {
                                method: "PATCH",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ registrationId: r.id, invitedBy: next }),
                              })
                              const data = (await res.json().catch(() => ({}))) as { invitedBy?: string | null; error?: string }
                              if (!res.ok) {
                                window.alert(data.error ?? "Could not save")
                                return
                              }
                              setRegistrations((prev) => prev.map((x) => (x.id === r.id ? { ...x, invitedBy: data.invitedBy ?? null } : x)))
                            }}
                          />
                        </td>
                        {regFields.map((f) => (
                          <td key={f.key} className="px-3 py-2.5 text-[#374151]">
                            {formatAnswer(r.answers?.[f.key]) || "—"}
                          </td>
                        ))}
                        <td className="px-3 py-2.5 text-[#6b7280] whitespace-nowrap">
                          {registeredLabel(r.createdAt)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {certSending.has(r.id) ? (
                            <span className="inline-flex items-center gap-1 text-xs text-[#6b7280]"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Sending…</span>
                          ) : r.certificateSentAt ? (
                            <button
                              type="button"
                              onClick={() => void sendCertificateFor(r)}
                              title="Sent — click to send again"
                              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Sent {new Date(r.certificateSentAt).toLocaleDateString("en-AE", { day: "numeric", month: "short", timeZone: "Asia/Dubai" })}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void sendCertificateFor(r)}
                              title="Email this person their certificate"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-[#001f3f]/30 text-[11px] font-bold text-[#001f3f] hover:bg-[#001f3f] hover:text-white transition-colors"
                            >
                              <Award className="w-3.5 h-3.5" /> Send
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect()
                              setRegMenu((prev) =>
                                prev?.id === r.id ? null : { id: r.id, x: rect.right, y: rect.bottom },
                              )
                            }}
                            disabled={deletingRegId === r.id}
                            className="p-1.5 text-[#374151] hover:bg-[#f3f4f6] transition-colors disabled:opacity-50"
                            aria-label={`Actions for ${r.fullName}`}
                            aria-haspopup="menu"
                            title="Actions"
                          >
                            {deletingRegId === r.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <MoreVertical className="w-4 h-4" />
                            )}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Pagination */}
                {regTotalPages > 1 && (
                  <div className="flex items-center justify-between gap-3 mt-4 pt-4 border-t border-[#f0f2f5]">
                    <p className="text-xs text-[#9ca3af]">
                      Showing <span className="font-bold text-[#374151]">{(regSafePage - 1) * REG_PAGE_SIZE + 1}–{Math.min(regSafePage * REG_PAGE_SIZE, filteredRegs.length)}</span> of{" "}
                      <span className="font-bold text-[#374151]">{filteredRegs.length}</span>
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setRegPage(regSafePage - 1)}
                        disabled={regSafePage <= 1}
                        className="inline-flex items-center gap-1 px-3 py-1.5 border border-[#e5e5e5] text-xs font-bold text-[#374151] hover:border-[#001f3f] transition-colors disabled:opacity-40"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Prev
                      </button>
                      <span className="text-xs font-bold text-[#001f3f] px-1">
                        Page {regSafePage} of {regTotalPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setRegPage(regSafePage + 1)}
                        disabled={regSafePage >= regTotalPages}
                        className="inline-flex items-center gap-1 px-3 py-1.5 border border-[#e5e5e5] text-xs font-bold text-[#374151] hover:border-[#001f3f] transition-colors disabled:opacity-40"
                      >
                        Next
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Registration row actions menu (fixed so the table's overflow can't clip it) ── */}
      {regMenu && (() => {
        const row = registrations.find((x) => x.id === regMenu.id)
        if (!row) return null
        return (
          <>
            <button
              type="button"
              className="fixed inset-0 z-[89] cursor-default"
              aria-label="Close menu"
              onClick={() => setRegMenu(null)}
            />
            <div
              role="menu"
              className="fixed z-[90] w-40 bg-white border border-[#e5e5e5] shadow-xl py-1"
              style={{ top: regMenu.y + 4, left: Math.max(8, regMenu.x - 160) }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => openRegEdit(row)}
                className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-sm font-semibold text-[#374151] hover:bg-[#f9fafb] hover:text-[#001f3f] transition-colors"
              >
                <Pencil className="w-4 h-4" /> Edit
              </button>
              {regMultiDay && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => openChangeDays(row)}
                  className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-sm font-semibold text-[#374151] hover:bg-[#f9fafb] hover:text-[#001f3f] transition-colors"
                >
                  <CalendarDays className="w-4 h-4" /> Change days
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setRegMenu(null)
                  void deleteRegistration(row)
                }}
                className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-sm font-semibold text-rose-600 hover:bg-rose-50 transition-colors"
              >
                <Trash2 className="w-4 h-4" /> Delete
              </button>
            </div>
          </>
        )
      })()}

      {/* ── Edit registration modal ── */}
      {editingReg && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/45 backdrop-blur-sm"
            aria-label="Close"
            onClick={() => setEditingReg(null)}
          />
          <div className="relative bg-white border border-[#e8eaed] shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-start justify-between gap-3 mb-5">
              <div className="min-w-0">
                <h3 className="font-['Outfit'] font-bold text-[#001f3f]">Edit registration</h3>
                <p className="text-xs text-[#6b7280] mt-0.5 truncate">
                  Registered {registeredLabel(editingReg.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingReg(null)}
                aria-label="Close"
                className="shrink-0 p-1.5 text-[#6b7280] hover:text-[#111827] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className={labelCls} htmlFor="reg-edit-name">Full name</label>
                <input
                  id="reg-edit-name"
                  value={regEditForm.fullName}
                  onChange={(e) => setRegEditForm((f) => ({ ...f, fullName: e.target.value }))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="reg-edit-email">Email</label>
                <input
                  id="reg-edit-email"
                  type="email"
                  value={regEditForm.email}
                  onChange={(e) => setRegEditForm((f) => ({ ...f, email: e.target.value }))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="reg-edit-whatsapp">WhatsApp</label>
                <input
                  id="reg-edit-whatsapp"
                  value={regEditForm.whatsapp}
                  onChange={(e) => setRegEditForm((f) => ({ ...f, whatsapp: e.target.value }))}
                  placeholder="Optional"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="reg-edit-invited-by">Invited by</label>
                <input
                  id="reg-edit-invited-by"
                  value={regEditForm.invitedBy}
                  onChange={(e) => setRegEditForm((f) => ({ ...f, invitedBy: e.target.value }))}
                  placeholder="Leave empty to clear"
                  className={inputCls}
                />
              </div>
            </div>

            {regEditError && (
              <p className="mt-4 text-sm font-semibold text-rose-600" role="alert">{regEditError}</p>
            )}

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setEditingReg(null)}
                disabled={regEditSaving}
                className="px-4 py-2.5 border border-[#e5e5e5] text-sm font-bold text-[#374151] hover:border-[#001f3f] hover:text-[#001f3f] transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void saveRegEdit()}
                disabled={regEditSaving || !regEditForm.fullName.trim() || !regEditForm.email.trim()}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#001f3f] text-sm font-bold text-white hover:bg-[#00356b] transition-colors disabled:opacity-50"
              >
                {regEditSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                Save changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Change days (076): which days of a multi-day event one person attends ── */}
      {daysReg && regEvent && (() => {
        const had = new Set(daysReg.days ?? [])
        const changed = daysPick.size !== had.size || [...daysPick].some((d) => !had.has(d))
        return (
          <div className="fixed inset-0 z-[95] flex items-center justify-center p-4">
            <button
              type="button"
              className="absolute inset-0 bg-black/45 backdrop-blur-sm"
              aria-label="Close"
              onClick={() => setDaysReg(null)}
            />
            <div className="relative bg-white border border-[#e8eaed] shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
              <div className="flex items-start justify-between gap-3 mb-5">
                <div className="min-w-0">
                  <h3 className="font-['Outfit'] font-bold text-[#001f3f]">Change days</h3>
                  <p className="text-xs text-[#6b7280] mt-0.5 truncate">
                    {daysReg.fullName} · {daysReg.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDaysReg(null)}
                  aria-label="Close"
                  className="shrink-0 p-1.5 text-[#6b7280] hover:text-[#111827] transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="border border-[#e5e7eb]">
                {eventDayList(regEvent).map((d) => {
                  const seat = regSeats.find((x) => x.day === d.day)
                  // A full day can't be added; one they already hold stays theirs.
                  const blocked = !had.has(d.day) && !!seat?.full
                  return (
                    <label
                      key={d.day}
                      className={`flex items-center gap-3 border-b border-[#eef0f3] px-3.5 py-2.5 last:border-b-0 ${
                        blocked ? "cursor-not-allowed bg-[#f9fafb] opacity-60" : "cursor-pointer hover:bg-[#fafbfc]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={daysPick.has(d.day)}
                        disabled={blocked || daysSaving}
                        onChange={() =>
                          setDaysPick((prev) => {
                            const next = new Set(prev)
                            if (next.has(d.day)) next.delete(d.day)
                            else next.add(d.day)
                            return next
                          })
                        }
                        className="h-4 w-4 shrink-0 rounded border-[#d1d5db] text-[#001f3f] focus:ring-[#001f3f]/30"
                      />
                      <span className="w-12 shrink-0 text-xs font-bold text-[#001f3f]">Day {d.day}</span>
                      <span className="min-w-0 flex-1 text-xs text-[#6b7280]">
                        {[d.dateLabel, d.time].filter(Boolean).join(" · ")}
                      </span>
                      {seat && (
                        <span className={`shrink-0 text-[11px] font-bold ${blocked ? "text-rose-600" : "text-[#6b7280]"}`}>
                          {blocked ? "Full" : seat.limit === null ? `${seat.taken} registered` : `${seat.taken}/${seat.limit} taken`}
                        </span>
                      )}
                    </label>
                  )
                })}
              </div>
              <p className="mt-2 text-[11px] leading-snug text-[#6b7280]">
                Each day they&apos;re on takes one seat. A full day can&apos;t be added — raise its pax in Edit event first.
              </p>

              {daysError && (
                <p className="mt-4 text-sm font-semibold text-rose-600" role="alert">{daysError}</p>
              )}

              <div className="mt-6 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setDaysReg(null)}
                  disabled={daysSaving}
                  className="px-4 py-2.5 border border-[#e5e5e5] text-sm font-bold text-[#374151] hover:border-[#001f3f] hover:text-[#001f3f] transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void saveChangeDays()}
                  disabled={daysSaving || daysPick.size === 0 || !changed}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#001f3f] text-sm font-bold text-white hover:bg-[#00356b] transition-colors disabled:opacity-50"
                >
                  {daysSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Save days
                </button>
              </div>
            </div>
          </div>
        )
      })()}
    </>
  )
}
