import "server-only"

import type { McpServer } from "@modelcontextprotocol/server"
import { MCP_APP_MIME, photoOrigins } from "@/lib/mcp/event-card"

/**
 * The project card (2026-12-18): what a developer SEES in the Claude chat
 * when one of the project tools runs (lib/mcp/developer.ts) — the cover
 * photo, name, Draft or Live, where, price, handover, photos, what is still
 * missing, a button to open it in the dashboard and "Add photos".
 *
 * It is the event card's sibling (lib/mcp/event-card.ts) and follows the
 * same rules, for the same reasons — read that file's header first:
 * one self-contained page that speaks the MCP Apps protocol itself, reads
 * the tool's own JSON text, writes with textContent only, loads nothing but
 * the cover photo (from `_meta.ui.csp.resourceDomains`), opens links through
 * the host, and has NO button that calls a tool (a call from a card skips
 * Claude's approval, so publishing stays a sentence the person says).
 *
 * The one thing it does itself: "Add photos". Claude cannot pass a picture
 * from the chat to a tool, so the developer picks up to ten files here, the
 * card shrinks each on a canvas and posts it to POST /api/projects/photos
 * with the signed link the tool put in structuredContent (which the model
 * does not read). Drafts only; the route decides everything.
 *
 * The protocol half of the script is the event card's, copied rather than
 * shared: that page is live in people's chats under a versioned address and
 * must not change by accident. After changing THIS page, bump the version
 * in PROJECT_CARD_URI and keep the old address in PROJECT_CARD_URIS_BEFORE.
 */

export const PROJECT_CARD_URI = "ui://fhi-global/project-card-v1"
/** Addresses earlier tool lists point at: they serve the same, current page. */
const PROJECT_CARD_URIS_BEFORE: string[] = []

/** What a tool's definition carries so the host shows the card (the nested key, plus the flat one older hosts read). */
export const PROJECT_CARD_TOOL_META = { ui: { resourceUri: PROJECT_CARD_URI }, "ui/resourceUri": PROJECT_CARD_URI } as const

/** `origin` is this site (the issuer the route computed): the one place the card may send a photo to. */
export function registerProjectCard(server: McpServer, origin: string): void {
  const read = async (uri: URL) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: MCP_APP_MIME,
        text: PROJECT_CARD_HTML,
        _meta: { ui: { csp: { resourceDomains: photoOrigins(), connectDomains: [origin] }, prefersBorder: true } },
      },
    ],
  })
  const about = { title: "FHI project card", description: "The card Claude shows for a developer's project on FHI: photo, status, location, price, handover, what is still missing, and Add photos.", mimeType: MCP_APP_MIME }
  server.registerResource("FHI project card", PROJECT_CARD_URI, about, read)
  PROJECT_CARD_URIS_BEFORE.forEach((uri, i) => server.registerResource(`FHI project card (earlier address ${i + 1})`, uri, about, read))
}

// String.raw: the script below is sent exactly as written (no escapes are processed here).
export const PROJECT_CARD_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>FHI project</title>
<style>
  /* Fallbacks for a host that sends no style variables; Claude's own win when present. */
  :root {
    color-scheme: light dark;
    --f-t1: #1a1a18; --f-t2: #5e5d59; --f-t3: #7c7b75;
    --f-bg2: #f3f2ed; --f-bd: rgba(20, 20, 19, 0.14);
    --f-ok: #17663f; --f-okbg: #e3f3ea; --f-warn: #7d5200; --f-warnbg: #fbf0d9; --f-bad: #a32a22; --f-badbg: #fdecea;
    --f-inv: #1a1a18; --f-invt: #faf9f5;
    --gold: #a47c2c;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --f-t1: #f3f2ee; --f-t2: #bdbcb5; --f-t3: #96958e;
      --f-bg2: #2c2b28; --f-bd: rgba(250, 249, 245, 0.16);
      --f-ok: #74d3a0; --f-okbg: #1c3527; --f-warn: #e8b959; --f-warnbg: #3a2f16; --f-bad: #f0938b; --f-badbg: #3b1f1c;
      --f-inv: #f3f2ee; --f-invt: #1a1a18;
      --gold: #d6b357;
    }
  }
  :root[data-theme="dark"] {
    --f-t1: #f3f2ee; --f-t2: #bdbcb5; --f-t3: #96958e;
    --f-bg2: #2c2b28; --f-bd: rgba(250, 249, 245, 0.16);
    --f-ok: #74d3a0; --f-okbg: #1c3527; --f-warn: #e8b959; --f-warnbg: #3a2f16; --f-bad: #f0938b; --f-badbg: #3b1f1c;
    --f-inv: #f3f2ee; --f-invt: #1a1a18;
    --gold: #d6b357;
  }
  :root {
    --t1: var(--color-text-primary, var(--f-t1));
    --t2: var(--color-text-secondary, var(--f-t2));
    --t3: var(--color-text-tertiary, var(--f-t3));
    --bg2: var(--color-background-secondary, var(--f-bg2));
    --bd: var(--color-border-secondary, var(--f-bd));
    --ok: var(--color-text-success, var(--f-ok));
    --okbg: var(--color-background-success, var(--f-okbg));
    --warn: var(--color-text-warning, var(--f-warn));
    --warnbg: var(--color-background-warning, var(--f-warnbg));
    --bad: var(--color-text-danger, var(--f-bad));
    --badbg: var(--color-background-danger, var(--f-badbg));
    --inv: var(--color-background-inverse, var(--f-inv));
    --invt: var(--color-text-inverse, var(--f-invt));
    --r: var(--border-radius-lg, 10px);
    --rs: var(--border-radius-md, 8px);
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: transparent; }
  body {
    font-family: var(--font-sans, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif);
    font-size: var(--font-text-sm-size, 14px);
    line-height: var(--font-text-sm-line-height, 1.45);
    color: var(--t1);
    -webkit-font-smoothing: antialiased;
    -webkit-text-size-adjust: 100%;
  }
  .card { padding: 14px 16px 16px; min-height: 44px; }
  .head { display: flex; gap: 14px; align-items: flex-start; }
  .head .info { flex: 1 1 auto; min-width: 0; }
  .photo { flex: 0 0 176px; border-radius: var(--rs); overflow: hidden; background: var(--bg2); aspect-ratio: 16 / 10; }
  .photo img { display: block; width: 100%; height: 100%; object-fit: cover; }
  @media (max-width: 480px) { .head { flex-direction: column; gap: 12px; } .photo { flex: none; width: 100%; aspect-ratio: 16 / 9; } }
  .top { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .pill { display: inline-flex; align-items: center; gap: 6px; padding: 2px 10px; border-radius: 9999px; font-size: 12px; font-weight: var(--font-weight-semibold, 600); line-height: 20px; white-space: nowrap; }
  .pill i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; display: inline-block; }
  .pill.draft { color: var(--warn); background: var(--warnbg); }
  .pill.live { color: var(--ok); background: var(--okbg); }
  .pill.off { color: var(--t2); background: var(--bg2); }
  .by { font-size: 12px; color: var(--gold); font-weight: var(--font-weight-medium, 500); }
  h1 { margin: 8px 0 0; font-size: var(--font-heading-sm-size, 18px); line-height: var(--font-heading-sm-line-height, 1.3); font-weight: var(--font-weight-semibold, 600); overflow-wrap: anywhere; }
  .note { margin: 6px 0 0; color: var(--t2); overflow-wrap: anywhere; }
  .note.bad { color: var(--bad); }
  dl { margin: 12px 0 0; padding: 0; border-top: var(--border-width-regular, 1px) solid var(--bd); }
  dl > div { display: flex; gap: 12px; padding: 8px 0; border-bottom: var(--border-width-regular, 1px) solid var(--bd); }
  dt { flex: 0 0 76px; color: var(--t3); }
  dd { margin: 0; flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
  dd small { display: block; color: var(--t3); font-size: 12px; }
  dd small.ok { color: var(--ok); }
  .sec { margin: 12px 0 0; font-size: 12px; font-weight: var(--font-weight-semibold, 600); color: var(--t2); text-transform: uppercase; letter-spacing: 0.04em; }
  ul { list-style: none; margin: 6px 0 0; padding: 0; }
  li { display: flex; align-items: baseline; gap: 8px; padding: 3px 0; overflow-wrap: anywhere; }
  li .dot { flex: 0 0 auto; width: 7px; height: 7px; border-radius: 50%; background: var(--t3); transform: translateY(-1px); }
  li.need .dot { background: var(--warn); }
  li .tag { flex: 0 0 auto; margin-left: auto; font-size: 12px; color: var(--t3); white-space: nowrap; }
  li.need .tag { color: var(--warn); }
  li.row { display: block; padding: 7px 0; border-bottom: var(--border-width-regular, 1px) solid var(--bd); }
  li.row:last-child { border-bottom: 0; padding-bottom: 0; }
  li.row b { font-weight: var(--font-weight-medium, 500); }
  li.row span { display: block; font-size: 12px; color: var(--t3); }
  .ready { margin: 12px 0 0; padding: 8px 10px; border-radius: var(--rs); color: var(--ok); background: var(--okbg); font-weight: var(--font-weight-medium, 500); }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
  button { appearance: none; font: inherit; font-weight: var(--font-weight-medium, 500); min-height: 44px; padding: 0 16px; border-radius: var(--rs); border: var(--border-width-regular, 1px) solid var(--bd); background: transparent; color: var(--t1); cursor: pointer; }
  button.primary { background: var(--inv); color: var(--invt); border-color: transparent; }
  button:focus-visible { outline: 2px solid var(--color-ring-primary, var(--gold)); outline-offset: 2px; }
  button[disabled] { opacity: 0.6; cursor: default; }
  .status { margin: 10px 0 0; font-size: 13px; color: var(--t2); min-height: 0; overflow-wrap: anywhere; }
  .status.bad { color: var(--bad); }
  .status.ok { color: var(--ok); }
  @media (max-width: 380px) { .actions button { flex: 1 1 100%; } dt { flex-basis: 64px; } }
  /* When the host gives a height limit and the card is taller: a small photo first, then none. */
  .card.compact .head { flex-direction: row; gap: 12px; }
  .card.compact .photo { flex: 0 0 96px; width: 96px; aspect-ratio: 16 / 10; }
  .card.compact dl { margin-top: 10px; }
  .card.compact dl > div { padding: 6px 0; }
  .card.compact .actions { margin-top: 10px; }
  .card.minimal .photo { display: none; }
  .card.minimal dd small, .card.minimal .tag { display: none; }
</style>
</head>
<body>
<div class="card" id="card" aria-live="polite"><p class="note">Loading the project…</p></div>
<script>
(function () {
  "use strict";
  var PROTOCOL = "2026-01-26";
  var MAX_FILES = 10;
  var host = window.parent;
  var card = document.getElementById("card");
  var nextId = 1;
  var waiting = {};
  var caps = {};      /* what the host offers (from ui/initialize) */
  var shown = null;   /* the project on the card now: { p, e, ui } */

  /* ── the protocol: JSON-RPC over postMessage (the event card's, lib/mcp/event-card.ts) ── */
  function post(message) { message.jsonrpc = "2.0"; host.postMessage(message, "*"); }
  function request(method, params) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      waiting[id] = { resolve: resolve, reject: reject };
      post({ id: id, method: method, params: params });
    });
  }
  function notify(method, params) { post(params === undefined ? { method: method } : { method: method, params: params }); }

  window.addEventListener("message", function (ev) {
    if (ev.source !== host) return;
    var m = ev.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (typeof m.method === "string") {
      if (m.id !== undefined && m.id !== null) {
        /* a request from the host: answer the two we know, refuse the rest */
        if (m.method === "ping" || m.method === "ui/resource-teardown") post({ id: m.id, result: {} });
        else post({ id: m.id, error: { code: -32601, message: "Method not found" } });
        return;
      }
      var p = m.params || {};
      if (m.method === "ui/notifications/tool-result") showResult(p);
      else if (m.method === "ui/notifications/tool-input") showWorking(p.arguments || {});
      else if (m.method === "ui/notifications/tool-cancelled") showNote("Cancelled. Nothing was changed.", false);
      else if (m.method === "ui/notifications/host-context-changed") applyContext(p);
      return;
    }
    var w = waiting[m.id];
    if (!w) return;
    delete waiting[m.id];
    if (m.error) w.reject(new Error(m.error.message || "The host refused")); else w.resolve(m.result);
  });

  /* ── the host's look: theme, style variables, fonts, safe areas ── */
  function applyContext(ctx) {
    if (!ctx) return;
    var root = document.documentElement;
    if (ctx.theme === "light" || ctx.theme === "dark") { root.setAttribute("data-theme", ctx.theme); root.style.colorScheme = ctx.theme; }
    var styles = ctx.styles || {};
    var vars = styles.variables || {};
    for (var name in vars) { if (Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null) root.style.setProperty(name, String(vars[name])); }
    if (styles.css && styles.css.fonts && !document.getElementById("__mcp-host-fonts")) {
      var st = document.createElement("style"); st.id = "__mcp-host-fonts"; st.textContent = styles.css.fonts; document.head.appendChild(st);
    }
    var s = ctx.safeAreaInsets;
    if (s) document.body.style.padding = [s.top, s.right, s.bottom, s.left].map(function (n) { return (Number(n) || 0) + "px"; }).join(" ");
    var box = ctx.containerDimensions;
    if (box && typeof box.maxHeight === "number" && box.maxHeight > 0) limit = box.maxHeight;
    else if (box && typeof box.height === "number" && box.height > 0) limit = box.height;
    fit();
  }

  /* ── stay inside the host's height limit: the host clips what is taller ── */
  var limit = 0;
  function fit() {
    card.classList.remove("compact", "minimal");
    if (limit) {
      var pad = document.body.getBoundingClientRect().height - card.getBoundingClientRect().height;
      if (card.getBoundingClientRect().height + pad > limit) card.classList.add("compact");
      if (card.getBoundingClientRect().height + pad > limit) card.classList.add("minimal");
    }
    measure();
  }

  /* ── tell the host how tall the card is (never 0) ── */
  var sizeQueued = false, lastW = 0, lastH = 0, connected = false;
  function measure() {
    if (!connected || sizeQueued) return;
    sizeQueued = true;
    requestAnimationFrame(function () {
      sizeQueued = false;
      var root = document.documentElement, before = root.style.height;
      root.style.height = "max-content";
      var h = Math.ceil(root.getBoundingClientRect().height);
      root.style.height = before;
      var w = Math.ceil(window.innerWidth);
      if (h < 1) return;
      if (w !== lastW || h !== lastH) { lastW = w; lastH = h; notify("ui/notifications/size-changed", { width: w, height: h }); }
    });
  }

  /* ── small DOM helpers: text only, never markup ── */
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = String(text); return n; }
  function clear() { while (card.firstChild) card.removeChild(card.firstChild); }
  function isHttps(u) { return typeof u === "string" && /^https:\/\//i.test(u); }
  function isWeb(u) { return typeof u === "string" && /^https?:\/\//i.test(u); }
  function money(n, cur) { var v = Number(n); return isFinite(v) && v > 0 ? (cur || "AED") + " " + Math.round(v).toLocaleString("en-US") : ""; }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function openLink(url) {
    request("ui/open-link", { url: url }).catch(function () { try { window.open(url, "_blank", "noopener"); } catch (e) { /* the host decides */ } });
  }
  function button(label, url, primary) {
    var b = el("button", primary ? "primary" : "", label);
    b.type = "button";
    b.addEventListener("click", function () { openLink(url); });
    return b;
  }

  function showNote(text, bad) { clear(); card.appendChild(el("p", bad ? "note bad" : "note", text)); measure(); }
  function showWorking(args) { if (card.getAttribute("data-done")) return; showNote(args && args.name ? "Working on “" + args.name + "”…" : "Working on it…", false); }

  function missingList(items, title, plain) {
    var frag = document.createDocumentFragment();
    frag.appendChild(el("p", "sec", title));
    var ul = el("ul");
    items.forEach(function (m) {
      var li = el("li", m.needed ? "need" : "");
      li.appendChild(el("span", "dot"));
      li.appendChild(el("span", "", m.what));
      if (!plain) li.appendChild(el("span", "tag", m.needed ? "needed to publish" : m.fix === "dashboard" ? "in the dashboard" : "nice to have"));
      ul.appendChild(li);
    });
    frag.appendChild(ul);
    return frag;
  }

  function showProject(p, e, ui) {
    shown = { p: p, e: e, ui: ui || null };
    clear();
    var head = el("div", "head"), info = el("div", "info");
    if (isHttps(e.cover_photo)) {
      var box = el("div", "photo"), img = document.createElement("img");
      img.alt = ""; img.decoding = "async";
      img.addEventListener("load", fit);
      img.addEventListener("error", function () { if (box.parentNode) box.parentNode.removeChild(box); fit(); });
      img.src = e.cover_photo;
      box.appendChild(img); head.appendChild(box);
    }
    head.appendChild(info);
    card.appendChild(head);
    var top = el("div", "top");
    var live = e.state === "Live", draft = e.state === "Draft";
    var pill = el("span", "pill " + (live ? "live" : draft ? "draft" : "off"));
    pill.appendChild(el("i")); pill.appendChild(document.createTextNode(String(e.state || "")));
    top.appendChild(pill);
    if (e.company) top.appendChild(el("span", "by", e.company));
    info.appendChild(top);
    info.appendChild(el("h1", "", e.name));
    var line = p.summary || (p.saved === false && p.problem ? p.problem : "");
    if (line) info.appendChild(el("p", p.saved === false && p.problem && !p.already_there ? "note bad" : "note", line));

    var dl = el("dl");
    function row(label, value, small, smallOk) {
      var d = el("div"); d.appendChild(el("dt", "", label));
      var dd = el("dd", "", value);
      if (small) dd.appendChild(el("small", smallOk ? "ok" : "", small));
      d.appendChild(dd); dl.appendChild(d);
    }
    var loc = e.location || {}, price = e.price || {}, dates = e.dates || {};
    var where = [loc.community || loc.area, loc.city].filter(function (x) { return !!x; }).join(", ");
    row("Where", where || "Not set yet", where ? (loc.map_pin ? "Map pin set" : "No map pin yet") : "", !!loc.map_pin);
    var from = money(price.from, price.currency) || money(price.cheapest_unit, price.currency);
    var types = Array.isArray(e.units) ? e.units.length : 0;
    row("Price", from ? "From " + from : "Not set yet", types ? plural(types, "unit type", "unit types") + " in the price table" : "No price table yet", types > 0);
    row("Handover", dates.handover_quarter || dates.handover_date || dates.completion || "Not set yet", e.status || "");
    var photos = Number(e.photos) || 0;
    row("Photos", photos ? plural(photos, "photo", "photos") : "None yet", photos ? (e.has_cover_photo ? "Cover set" : "No cover yet") : "", !!e.has_cover_photo);
    if (live) row("Views", String(Number(e.views) || 0), "times the page was opened");
    card.appendChild(dl);

    var missing = Array.isArray(e.missing) ? e.missing : [];
    if (live) {
      if (missing.length) card.appendChild(missingList(missing, "Would make the page better", true));
    } else if (missing.length) {
      /* a draft that already has what a page needs: the rest only makes it better */
      card.appendChild(missingList(missing, missing.some(function (m) { return m.needed; }) ? "Still missing" : "Would make the page better"));
    }
    if (!live && e.ready) card.appendChild(el("p", "ready", missing.length ? "It has what a page needs. Say “publish it” when you are ready." : "Nothing is missing. Say “publish it” when you are ready."));

    var actions = el("div", "actions");
    if (isWeb(e.open_in_dashboard)) actions.appendChild(button("Open in dashboard", e.open_in_dashboard, true));
    if (live && isWeb(e.page)) actions.appendChild(button("View page", e.page, false));
    var ticket = !live && ui && ui.add_photos && isWeb(ui.add_photos.url) ? ui.add_photos : null;
    if (ticket) {
      var add = el("button", "", "Add photos");
      add.type = "button";
      add.addEventListener("click", function () { pickPhotos(ticket, add); });
      actions.appendChild(add);
    }
    if (actions.firstChild) card.appendChild(actions);
    var st = el("p", "status"); st.id = "status"; st.setAttribute("role", "status");
    card.appendChild(st);
    fit();
  }

  /* ── Add photos: pick, shrink each on a canvas, post them one by one to FHI with the signed link ── */
  function say(text, kind) {
    var st = document.getElementById("status");
    if (!st) return;
    st.className = "status" + (kind ? " " + kind : "");
    st.textContent = text || "";
    fit();
  }
  function pickPhotos(ticket, btn) {
    if (ticket.expires && Date.now() > ticket.expires * 1000) { say("This button has expired. Ask Claude to show the project again, then press it.", "bad"); return; }
    var input = document.createElement("input");
    input.type = "file"; input.accept = "image/*"; input.multiple = true; input.style.display = "none";
    input.addEventListener("change", function () {
      var files = input.files ? Array.prototype.slice.call(input.files) : [];
      if (input.parentNode) input.parentNode.removeChild(input);
      if (files.length) sendPhotos(files, ticket, btn);
    });
    document.body.appendChild(input);
    input.click();
  }
  /* at most 1920 px on the long side, as JPEG; a browser without createImageBitmap sends the file as it is */
  function shrink(file) {
    if (typeof createImageBitmap !== "function") return Promise.resolve(file);
    return createImageBitmap(file).then(function (bmp) {
      var scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
      var c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
      var g = c.getContext("2d");
      g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      return new Promise(function (resolve) { c.toBlob(function (b) { resolve(b || file); }, "image/jpeg", 0.88); });
    }).catch(function () { return file; });
  }
  function sendOne(file, ticket) {
    if (!/^image\//.test(file.type || "")) return Promise.reject(new Error("“" + file.name + "” is not a picture."));
    return shrink(file).then(function (blob) {
      if (blob.size > 4 * 1024 * 1024) throw new Error("“" + file.name + "” is too large. Choose photos under 4 MB.");
      return fetch(ticket.url, { method: "POST", mode: "cors", credentials: "omit", headers: { "content-type": blob.type || "image/jpeg" }, body: blob });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok || !j.photo) throw new Error(j.error || "FHI could not save the photo. Try again.");
        return j;
      });
    });
  }
  function sendPhotos(files, ticket, btn) {
    var skipped = files.length > MAX_FILES ? files.length - MAX_FILES : 0;
    files = files.slice(0, MAX_FILES);
    btn.disabled = true;
    var done = 0, last = null, firstCover = null, failure = "";
    function step(i) {
      if (i >= files.length) return Promise.resolve();
      say("Sending photo " + (i + 1) + " of " + files.length + "…", "");
      return sendOne(files[i], ticket).then(function (j) {
        done++; last = j;
        if (j.cover && !firstCover) firstCover = j.photo;
        return step(i + 1);
      }, function (err) {
        failure = err && err.message ? String(err.message) : "";
        if (/Failed to fetch|NetworkError|Load failed/i.test(failure) || !failure) failure = "The photos could not be sent from here. Use Open in dashboard to upload them.";
      });
    }
    step(0).then(function () {
      var s = shown;
      btn.disabled = false;
      if (!s) return;
      if (done) {
        s.e.photos = last && typeof last.photos === "number" ? last.photos : (Number(s.e.photos) || 0) + done;
        if (firstCover) { s.e.cover_photo = firstCover; s.e.has_cover_photo = true; }
        if (Array.isArray(s.e.missing)) {
          s.e.missing = s.e.missing.filter(function (m) { return m.what !== "Photos" && !(m.what === "A cover photo" && s.e.has_cover_photo); });
          s.e.ready = !s.e.missing.some(function (m) { return m.needed; });
        }
        showProject({ saved: true, summary: plural(done, "photo", "photos") + " added." + (firstCover ? " The first one is the cover." : "") }, s.e, s.ui);
        /* let Claude know, quietly: it could not see the upload */
        if (caps && caps.updateModelContext) {
          request("ui/update-model-context", { content: [{ type: "text", text: "The person added " + plural(done, "photo", "photos") + " to the FHI project “" + s.e.name + "” from the card. It now has " + plural(Number(s.e.photos) || done, "photo", "photos") + (s.e.has_cover_photo ? " and a cover photo." : ".") }] }).catch(function () {});
        }
      }
      if (failure) say((done ? plural(done, "photo was", "photos were") + " added. " : "") + failure, "bad");
      else if (skipped) say("Added the first " + MAX_FILES + ". Press Add photos again for the rest.", "ok");
      else if (done) say("Done.", "ok");
    });
  }

  function rows(title, list) {
    var frag = document.createDocumentFragment();
    frag.appendChild(el("p", "sec", title + " (" + list.length + ")"));
    var ul = el("ul");
    list.slice(0, 6).forEach(function (r) {
      var li = el("li", "row");
      li.appendChild(el("b", "", r.name));
      li.appendChild(el("span", "", r.state || ""));
      ul.appendChild(li);
    });
    frag.appendChild(ul);
    if (list.length > 6) frag.appendChild(el("p", "note", "+ " + (list.length - 6) + " more"));
    return frag;
  }

  function showResult(result) {
    card.setAttribute("data-done", "1");
    var p = null;
    var blocks = (result && result.content) || [];
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i] && blocks[i].type === "text") { try { p = JSON.parse(blocks[i].text); } catch (e) { p = null; } break; }
    }
    /* card-only extras (the Add photos link) ride in structuredContent, which the model does not read */
    var sc = result && result.structuredContent && typeof result.structuredContent === "object" ? result.structuredContent : null;
    if (!p && sc && sc.project) p = sc;
    var ui = sc && sc.ui && typeof sc.ui === "object" ? sc.ui : null;
    shown = null;
    if (!p || typeof p !== "object") { showNote("Done. See Claude’s answer below.", false); return; }
    if (p.project && typeof p.project === "object") { showProject(p, p.project, ui); return; }
    clear();
    if (Array.isArray(p.matches)) {
      card.appendChild(el("h1", "", "Which project?"));
      if (p.problem) card.appendChild(el("p", "note", p.problem));
      card.appendChild(rows("Matches", p.matches));
    } else {
      /* a refusal: nothing was saved, and Claude is about to say why */
      card.appendChild(el("h1", "", p.published === false && p.saved === false ? "Not published yet" : p.saved === false ? "Not saved" : "FHI project"));
      card.appendChild(el("p", "note bad", p.problem || "Nothing was changed."));
      if (Array.isArray(p.missing) && p.missing.length) card.appendChild(missingList(p.missing, "Needed first", true));
      else if (Array.isArray(p.reasons) && p.reasons.length) {
        var ul = el("ul");
        p.reasons.slice(0, 8).forEach(function (r) { var li = el("li"); li.appendChild(el("span", "dot")); li.appendChild(el("span", "", r)); ul.appendChild(li); });
        card.appendChild(ul);
      }
    }
    fit();
  }

  /* ── start: listeners are set above, so nothing the host sends is lost ── */
  if (!host || host === window) { showNote("This card is shown inside Claude.", false); return; }
  request("ui/initialize", { appInfo: { name: "FHI project card", version: "1.0.0" }, appCapabilities: {}, protocolVersion: PROTOCOL })
    .then(function (res) {
      caps = (res && res.hostCapabilities) || {};
      applyContext(res && res.hostContext);
      notify("ui/notifications/initialized");
      connected = true;
      measure();
      if (typeof ResizeObserver === "function") { var ro = new ResizeObserver(measure); ro.observe(document.documentElement); ro.observe(document.body); }
      window.addEventListener("resize", measure);
    })
    .catch(function () { /* no host answered: the tool's text answer is still in the chat */ });
})();
</script>
</body>
</html>
`
