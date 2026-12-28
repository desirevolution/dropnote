import { workspaceViewKey, workspacePositionKey } from "../src/workspace-view.ts";
import { spaceLabel } from "../src/space-label.ts";
import { listMyPads, STORAGE_KEY as legacyKey } from "./my-pads.js";
import { SPACE_ID_PATTERN } from "../src/space-identity.ts";
import { language, t } from "./i18n.js";

const startKey = "dropnote:start-pad";
const $ = (id) => document.getElementById(id);

export function dateLabel(value) {
  const date = new Date(value);
  return Number.isFinite(+date) ? new Intl.DateTimeFormat(language() || undefined, { dateStyle: "medium", timeStyle: "short" }).format(date) : "";
}

let storageUser = null;

export function setStorageUser(username) {
  storageUser = username ?? null;
}

export function storageKey(key) {
  return storageUser ? `dropnote:user:${storageUser}:${key}` : key;
}

export function localValue(key) {
  try {
    return localStorage.getItem(storageKey(key));
  } catch {
    return null;
  }
}

export function saveLocal(key, value) {
  try {
    if (value === null) localStorage.removeItem(storageKey(key));
    else localStorage.setItem(storageKey(key), value);
    return true;
  } catch {
    return false;
  }
}

const favoritesKey = "dropnote:favorites";
const recentKey = "dropnote:recent";
let account = null;

function read(key) {
  try { return JSON.parse(localValue(key)); }
  catch { return null; }
}

function ids(key) {
  const values = read(key);
  return Array.isArray(values) ? values.filter(id => typeof id === "string" && SPACE_ID_PATTERN.test(id)) : [];
}

function samePad(saved, pad) {
  return saved?.spaceId ? saved.spaceId === pad.spaceId :
    saved?.slug === pad.slug && saved.createdAt === pad.createdAt;
}

function favoriteIds() {
  return storageUser ? account?.favorites ?? [] : ids(favoritesKey);
}

export function isStartPad(pad) {
  if (storageUser) return account?.start ? account.start === pad.spaceId : pad.slug === "default";
  const selected = read(startKey);
  return selected?.slug ? samePad(selected, pad) : pad.slug === "default";
}

export function notice(message) {
  $("pad-notice").textContent = message;
  $("pad-notice").hidden = !message;
}

/** Resolve only the home route. Shared addresses and the fixed pad bypass this choice. */
export async function openPersonalStartPad() {
  if (storageUser || location.pathname !== "/") return false;
  const selected = read(startKey);
  if (typeof selected?.slug !== "string" || selected.slug === "default") return false;
  try {
    const response = await fetch(`/api/pads/${encodeURIComponent(selected.slug)}`, { cache: "no-store" });
    if (response.status === 404) return forgetMissingStart();
    if (!response.ok) return false;
    const pad = await response.json();
    if (!samePad(selected, pad)) return forgetMissingStart();
    const path = pad.path;
    if (path?.startsWith("/") && !path.startsWith("//") && path !== "/") {
      location.replace(path + "?spaceId=" + encodeURIComponent(pad.spaceId));
      return true;
    }
  } catch {
    // The fixed Pad is still useful if the lookup fails temporarily.
  }
  return false;
}

function forgetMissingStart() {
  saveLocal(startKey, null);
  notice(t("Your start page is unavailable. Default is open instead."));
  return false;
}

export function startBadge(pad) {
  const badge = document.createElement("span");
  badge.className = "start-marker";
  badge.dataset.startId = pad.spaceId;
  badge.hidden = !isStartPad(pad);
  const icon = document.createElement("span");
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = "⌂";
  badge.append(icon, t("Start page"));
  return badge;
}

export function sharingLabel(pad) {
  return pad.sharedBy
    ? `${t("Shared by {name}", { name: pad.sharedBy })} · ${t(pad.canEdit ? "Can edit" : "Can read")}`
    : "";
}

export function forgetPad(pad) {
  saveLocal(workspaceViewKey(pad), null);
  saveLocal(workspacePositionKey(pad), null);
  for (const key of storageUser ? [recentKey] : [recentKey, favoritesKey]) {
    const values = ids(key);
    if (values.includes(pad.spaceId)) saveLocal(key, JSON.stringify(values.filter(id => id !== pad.spaceId)));
  }
  if (!storageUser && samePad(read(startKey), pad)) saveLocal(startKey, null);
}

async function updateAccount(change) {
  const response = await fetch("/api/my-preferences", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change), signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Preference update failed");
  const next = await response.json();
  if (!account || next.revision >= account.revision) account = next;
}

export function initPadNavigation(metadata) {
  const setStart = $("set-start-pad");
  const home = $("home-link");
  const menuStar = $("favorite-space");
  const dialog = $("owned-spaces-dialog");
  const spaces = new Map([[metadata.spaceId, metadata]]);
  let busy = false;
  let snapshot;
  let migrating = false;

  function reportFailure() {
    const message = t("Could not save your preferences.");
    if (!dialog.open) return notice(message);
    $("navigation-error").textContent = message;
    $("navigation-error").hidden = false;
  }

  function paint(button, pad, selected) {
    const label = t(selected ? "Remove from favorites" : "Add to favorites");
    const star = selected ? "★" : "☆";
    button.disabled = busy || Boolean(storageUser && !account);
    button.setAttribute("aria-pressed", String(selected));
    button.title = label;
    const text = button === menuStar ? star + " " + label : star;
    if (button.textContent !== text) button.textContent = text;
    if (button !== menuStar) button.setAttribute("aria-label", t("Favorite {name}", {
      name: spaceLabel(pad.slug, pad.displayName),
    }));
  }

  function star(pad, button = document.createElement("button")) {
    button.type = "button";
    button.className = "quiet favorite-star";
    button.dataset.favoriteId = pad.spaceId;
    paint(button, pad, favoriteIds().includes(pad.spaceId));
    return button;
  }

  function section(id, pads) {
    $(id + "-section").hidden = !pads.length;
    $(id + "-list").replaceChildren(...pads.map(pad => {
      const row = document.createElement("li");
      const info = document.createElement("div");
      info.className = "space-row-info";
      const link = document.createElement("a");
      link.href = pad.path + "?spaceId=" + encodeURIComponent(pad.spaceId);
      link.textContent = spaceLabel(pad.slug, pad.displayName);
      info.append(star(pad), link, startBadge(pad));
      if (pad.sharedBy) {
        const detail = document.createElement("span");
        detail.className = "my-pad-detail";
        detail.textContent = sharingLabel(pad);
        info.append(detail);
      }
      row.append(info);
      return row;
    }));
  }

  function groups() {
    const favorites = new Set(favoriteIds());
    const pinned = [...favorites].map(id => spaces.get(id)).filter(Boolean);
    const recent = ids(recentKey).filter(id => !favorites.has(id)).map(id => spaces.get(id)).filter(Boolean);
    return { favorites, pinned, recent };
  }

  function refresh() {
    const { favorites, pinned, recent } = groups();
    const summary = ({ spaceId, path, displayName, sharedBy, canEdit }) => [spaceId, path, displayName, sharedBy, canEdit];
    const next = JSON.stringify([pinned.map(summary), recent.map(summary), storageUser ? account?.start : read(startKey)]);
    if (next !== snapshot) {
      snapshot = next;
      section("favorite", pinned);
      section("recent", recent);
    }
    for (const button of dialog.querySelectorAll("[data-favorite-id]")) {
      const pad = spaces.get(button.dataset.favoriteId);
      if (pad) paint(button, pad, favorites.has(pad.spaceId));
      else button.disabled = true;
    }
    for (const marker of dialog.querySelectorAll("[data-start-id]")) {
      const pad = spaces.get(marker.dataset.startId);
      marker.hidden = !pad || !isStartPad(pad);
    }
    paint(menuStar, metadata, favorites.has(metadata.spaceId));
    const current = isStartPad(metadata);
    $("start-pad-marker").hidden = !current;
    $("shared-start-marker").hidden = storageUser ? Boolean(account?.start) : Boolean(read(startKey));
    if (current) home.setAttribute("aria-current", "page");
    else home.removeAttribute("aria-current");
    dialog.dispatchEvent(new Event("navigation-refresh"));
    setStart.disabled = busy || Boolean(storageUser && !account) || (metadata.slug === "default" && current);
    setStart.textContent = t(current && metadata.slug !== "default" ? "Reset start page" : "Set as start page");
  }

  async function change(pad, action) {
    if (!pad || busy) return;
    busy = true;
    refresh();
    $("navigation-error").hidden = true;
    const favorites = new Set(favoriteIds());
    const enabled = !favorites.has(pad.spaceId);
    const reset = action === "start" && (pad.slug === "default" || isStartPad(pad));
    try {
      if (storageUser) {
        const spaceId = reset ? defaultId : pad.spaceId;
        await updateAccount({ action, spaceId, enabled });
      } else if (action === "favorite") {
        if (enabled) favorites.add(pad.spaceId);
        else favorites.delete(pad.spaceId);
        if (!saveLocal(favoritesKey, JSON.stringify([...favorites]))) return reportFailure();
      } else {
        const { slug, createdAt, spaceId } = pad;
        if (!saveLocal(startKey, reset ? null : JSON.stringify({ slug, createdAt, spaceId }))) return reportFailure();
      }
      if (action === "start") notice(t("{name} is now your start page.", {
        name: reset ? spaceLabel("default") : spaceLabel(pad.slug, pad.displayName),
      }));
    } catch { reportFailure(); }
    finally { busy = false; refresh(); }
  }

  let defaultId;
  function catalog(list, defaultSpace, saved) {
    defaultId = defaultSpace.spaceId;
    spaces.clear();
    for (const pad of [defaultSpace, ...list]) spaces.set(pad.spaceId, pad);
    if (saved && (!account || saved.revision >= account.revision)) account = saved;
    if (saved && !saved.revision && !migrating && (localValue(legacyKey) || localValue(startKey))) {
      const old = listMyPads({ getItem: localValue }).filter(pad => pad.sharedBy && !pad.createdHere);
      const favorites = list.filter(pad => pad.sharedBy && old.some(item => samePad(item, pad))).map(pad => pad.spaceId);
      const selected = read(startKey);
      const spaceId = list.find(pad => samePad(selected, pad))?.spaceId;
      if (favorites.length || spaceId) {
        migrating = true;
        updateAccount({ action: "import", favorites, spaceId }).then(() => {
          saveLocal(legacyKey, null);
          saveLocal(startKey, null);
          refresh();
        }).catch(reportFailure).finally(() => { migrating = false; });
      }
    }
    const button = $("default-favorite");
    star(defaultSpace, button);
    button.hidden = false;
    refresh();
  }

  home.addEventListener("click", event => {
    if (home.getAttribute("aria-current") === "page" &&
        !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) event.preventDefault();
  });
  menuStar.addEventListener("click", () => change(metadata, "favorite"));
  setStart.addEventListener("click", () => change(metadata, "start"));
  dialog.addEventListener("click", event => {
    const button = event.target.closest("[data-favorite-id]");
    if (button) void change(spaces.get(button.dataset.favoriteId), "favorite");
  });
  window.addEventListener("storage", event => {
    if (!event.key || [recentKey, startKey, favoritesKey].some(key => event.key === storageKey(key))) refresh();
  });
  refresh();
  return { refresh, star, catalog, groups, spaces, currentId: metadata.spaceId, visit() {
    const recent = new Set([metadata.spaceId, ...ids(recentKey)]);
    saveLocal(recentKey, JSON.stringify([...recent].slice(0, 5)));
    refresh();
  } };
}
