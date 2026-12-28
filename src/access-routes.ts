import type { Express, RequestHandler } from "express";
import { isDefaultPad, type PadRecord, type PadStore } from "./store.ts";
import { RateLimitCounter } from "./ratelimit.ts";
import { getPadOrAnswer404, requestUsername } from "./pad-request.ts";
import { padRole } from "./pad-access.ts";
import { USERNAME_PATTERN } from "./proxy-user.ts";
import type { Config } from "./config.ts";
import type { AppOptions } from "./app.ts";

export function registerAccessRoutes(app: Express, store: PadStore, config: Config, options: AppOptions): void {
  // Apply one intent to the current account state, so two open devices
  // starring different spaces cannot overwrite each other's changes.
  app.put("/api/my-preferences", (req, res) => {
    const username = requestUsername(res)!;
    const { action, spaceId, enabled } = req.body ?? {};
    const allowed = store.accessibleIds(username);
    const current = store.navigationFor(username, allowed);
    const accessible = (id: unknown) => {
      const pad = typeof id === "string" && store.getLivePadById(id);
      return pad && padRole(pad, username) ? pad : null;
    };
    const favorites = new Set(current.favorites);
    let start = current.start;
    if (action === "import") {
      const ids = req.body.favorites;
      if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) {
        res.sendStatus(400);
        return;
      }
      if (current.revision) { res.json(current); return; }
      for (const id of ids) if (allowed.has(id)) favorites.add(id);
      const legacy = accessible(spaceId);
      if (legacy && !isDefaultPad(legacy.slug)) start = legacy.spaceId;
    } else if (action === "favorite" || action === "start") {
      const pad = accessible(spaceId);
      if (!pad) { res.sendStatus(404); return; }
      if (action === "start") start = isDefaultPad(pad.slug) ? null : pad.spaceId;
      else if (enabled === true) favorites.add(pad.spaceId);
      else if (enabled === false) favorites.delete(pad.spaceId);
      else { res.sendStatus(400); return; }
    } else {
      res.sendStatus(400);
      return;
    }
    const next = { favorites: [...favorites], start, revision: current.revision + 1 };
    store.saveNavigation(username, next);
    options.notifyAccount?.(username, "preferences-changed");
    res.json(next);
  });

  const requestLimits = new RateLimitCounter({ windowMs: 60_000, max: 10 });
  app.post("/api/pads/:slug/access-requests", (req, res) => {
    const username = requestUsername(res)!;
    const verdict = requestLimits.hit(username);
    if (!verdict.allowed) {
      res.set("Retry-After", String(verdict.retryAfterSeconds))
        .status(429).type("text").send("Too many access requests. Try again in a minute.");
      return;
    }
    const slug = req.params.slug as string;
    const pad = isDefaultPad(slug) ? undefined : store.getLivePad(slug);
    if (pad?.owner && !padRole(pad, username)) {
      store.rememberUser(username);
      if (store.requestPadAccess(pad, username)) options.notifyAccount?.(pad.owner);
    }
    // Give the same response for missing, private and already accessible spaces.
    const filesView = req.query.view === "files" ? "&view=files" : "";
    res.redirect(303, `${config.padPath}/${encodeURIComponent(slug)}?access=requested${filesView}`);
  });

  app.put("/api/pads/:slug/access-seen", (req, res) => {
    const pad = getPadOrAnswer404(store, req.params.slug as string, res);
    if (!pad) return;
    const username = requestUsername(res)!;
    store.markPadGrantSeen(pad, username, req.body?.unreadId);
    options.notifyAccount?.(username);
    res.status(204).end();
  });

  const accessState = (pad: PadRecord) => ({
    grants: (pad.grants ?? []).map(({ username, role }) => ({ username, role })),
    requests: pad.accessRequests ?? [],
    eligibleUsers: store.eligibleUsers(pad),
  });
  const ownerAccess: RequestHandler = (req, res, next) => {
    const pad = getPadOrAnswer404(store, req.params.slug as string, res);
    if (!pad) return;
    if (isDefaultPad(pad.slug) || padRole(pad, requestUsername(res)) !== "owner") {
      res.status(403).json({ error: "Only the owner can manage access to this space" });
      return;
    }
    res.locals.ownedPad = pad;
    next();
  };
  app.get("/api/pads/:slug/access", ownerAccess, (_req, res) => {
    const pad: PadRecord = res.locals.ownedPad;
    res.json(accessState(pad));
  });
  app.put("/api/pads/:slug/access", ownerAccess, (req, res) => {
    const pad: PadRecord = res.locals.ownedPad;
    const { username, role, createOnly } = req.body ?? {};
    if (typeof username !== "string" || !USERNAME_PATTERN.test(username) || username === pad.owner ||
        (role !== "read" && role !== "edit" && role !== null)) {
      res.status(400).json({ error: "Provide another username and a read, edit or null role" });
      return;
    }
    const alreadyGranted = pad.grants?.some((grant) => grant.username === username);
    if (role && (alreadyGranted ? createOnly === true : !store.eligibleUsers(pad).includes(username))) {
      res.status(409).json({ error: "This account is no longer eligible for a direct share." });
      return;
    }
    if (store.setPadGrant(pad, username, role)) {
      options.onGrantChanged?.(pad.slug, username, role);
      if (pad.owner) options.notifyAccount?.(pad.owner);
    }
    res.json(accessState(pad));
  });
  app.put("/api/pads/:slug/access-requests/:id", ownerAccess, (req, res) => {
    const pad: PadRecord = res.locals.ownedPad;
    const { role } = req.body ?? {};
    if (role !== "read" && role !== "edit" && role !== null) {
      res.status(400).json({ error: "Choose read, edit or null to decline" });
      return;
    }
    const request = store.resolvePadAccessRequest(pad, req.params.id as string, role);
    if (!request) {
      res.status(404).json({ error: "This access request is no longer open" });
      return;
    }
    if (role) options.onGrantChanged?.(pad.slug, request.username, role);
    if (pad.owner) options.notifyAccount?.(pad.owner);
    res.json(accessState(pad));
  });
}
