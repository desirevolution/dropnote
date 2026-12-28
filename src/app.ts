import { matchesSpaceId } from "./space-identity.ts";
import { detectLanguage } from "./locale.ts";
import { fileURLToPath } from "node:url";
import express, { type Express, type ErrorRequestHandler, type RequestHandler } from "express";
import { type GrantRole, type PadRecord, type PadStore } from "./store.ts";
import { renderNotFoundPage, renderPadPage } from "./pages.ts";
import { attachmentsRouter } from "./attachments.ts";
import type { PinAuthority } from "./pin.ts";
import { RateLimitCounter, rateLimiter } from "./ratelimit.ts";
import { scriptIngest, type ScriptIngest } from "./script-ingest.ts";
import { getPadOrAnswer404, requestUsername } from "./pad-request.ts";
import { canEdit, padRole } from "./pad-access.ts";
import { proxyUsername, validRequestOrigin } from "./proxy-user.ts";
import type { PadRevision } from "./update-log.ts";
import { guestManagement, guestRouter, isGuestHost } from "./guest.ts";
import type { Config } from "./config.ts";

import { registerSpaceRoutes } from "./space-routes.ts";
import { registerAccessRoutes } from "./access-routes.ts";
import { registerReferenceRoutes } from "./reference-routes.ts";

export interface AppOptions {
  /** The PIN authority every gated route and the relay share. */
  pins: PinAuthority;
  /** Notified when a Pad is deleted early — the relay drops its room. */
  onPadDeleted?: (slug: string) => Promise<void> | void;
  onGrantChanged?: (slug: string, username: string, role: GrantRole | null) => void;
  notifyAccount?: (username: string, event?: "preferences-changed") => void;
  onAttachmentChanged?: (slug: string) => void;
  guestUpdates?: (pad: PadRecord) => Buffer[];
  referenceUpdates?: (pad: PadRecord) => Buffer[] | null;
  scriptUpdate?: ScriptIngest["update"];
  padRevision?: (pad: PadRecord) => PadRevision;
  onExpiryChanged?: (slug: string, expiresAt: string | null) => void;
}

export function createApp(store: PadStore, config: Config, options: AppOptions): Express {
  const app = express();
  app.disable("x-powered-by");
  if (config.guestOrigin) {
    const guests = guestRouter(store, config, config.guestOrigin, options.guestUpdates);
    app.use((req, res, next) => {
      if (isGuestHost(req.headers.host, config.guestOrigin)) guests(req, res, next);
      else if (req.path === "/g" || req.path.startsWith("/g/")) res.sendStatus(404);
      else next();
    });
  }
  if (config.trustedProxies) {
    app.use((req, res, next) => {
      res.set("Cache-Control", "private, no-store");
      const username = proxyUsername(req, config.trustedProxies);
      if (!username) {
        res.status(403).json({ error: "Authentication through a trusted proxy is required" });
        return;
      }
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !validRequestOrigin(req, config.baseUrl)) {
        res.status(403).json({ error: "Request origin is not allowed" });
        return;
      }
      res.locals.username = username;
      next();
    });
  }
  app.use((req, res, next) => {
    res.locals.language = detectLanguage(req.get("Accept-Language"));
    res.vary("Accept-Language");
    next();
  });
  if (config.guestOrigin) app.use("/api/pads", guestManagement(store, config));
  app.get("/api/words/:language", (req, res) => {
    const language = req.params.language;
    if (language !== "en" && language !== "de") {
      res.sendStatus(404);
      return;
    }
    res.type("text").sendFile(fileURLToPath(new URL(`./wordlists/${language}.txt`, import.meta.url)));
  });

  // Always-on rate limiting (ticket 06): one shared per-client-IP budget
  // for the attempts that can be automated — Slug guessing (GETs under the
  // public Pad path), Pad creation and Attachment uploads (POSTs under the
  // API root). Reads of the site itself and Live-Sync are not counted.
  const limits = new RateLimitCounter({
    windowMs: config.rateLimitWindowSeconds * 1_000,
    max: config.rateLimitMax,
  });
  const limitLookups = rateLimiter(limits, { counts: (req) => req.method === "GET" || req.method === "HEAD" });
  const limitCreations = rateLimiter(limits, { counts: (req) => req.method === "POST" });
  app.use(config.padPath, limitLookups);
  app.use("/api/pads", limitCreations);

  const pageOptions = {
    releaseTag: process.env.DROPNOTE_RELEASE_TAG,
    defaultTtlSeconds: config.defaultTtlSeconds,
    maxTtlSeconds: config.maxTtlSeconds,
    instancePinRequired: config.instancePin !== null,
    padPath: config.padPath,
    guestEnabled: Boolean(config.guestOrigin),
  };

  // Attachment bytes for any Pad (ticket 03); Pad creation lives at the
  // router's root (/api/pads) and is registered separately below.
  const scripts = config.trustedProxies && options.scriptUpdate ? scriptIngest(store, config, {
    update: options.scriptUpdate, onPadDeleted: options.onPadDeleted, notifyAccount: options.notifyAccount,
  }) : undefined;
  if (scripts) app.post("/api/pads/:slug/script/text", scripts.readText, scripts.append);
  app.use("/api/pads", attachmentsRouter({ store, config, pins: options.pins, onAttachmentChanged: options.onAttachmentChanged, scripts }));
  app.use(express.json());

  app.get(["/", "/default"], (_req, res) => {
    const username = requestUsername(res);
    if (username !== null && _req.method === "GET") store.rememberUser(username);
    if (username && _req.path === "/" && _req.query.spaceId === undefined) {
      const start = store.ensureDefaultPad(username).navigation?.start;
      const selected = start && store.getLivePadById(start);
      if (selected && padRole(selected, username)) {
        res.redirect(302, `${config.padPath}/${selected.slug}?spaceId=${selected.spaceId}`);
        return;
      }
    }
    const pad = store.ensureDefaultPad(username);
    if (!matchesSpaceId(pad.spaceId, _req.query.spaceId)) {
      res.status(404).type("html").send(renderNotFoundPage(undefined, res.locals.language));
      return;
    }
    res.type("html").send(renderPadPage(pad, {
      ...pageOptions,
      language: res.locals.language,
      username: requestUsername(res),
      canManage: padRole(pad, requestUsername(res)) === "owner",
      canEdit: canEdit(pad, requestUsername(res)),
    }));
  });

  registerSpaceRoutes(app, store, config, options, limitLookups);
  if (config.trustedProxies) registerAccessRoutes(app, store, config, options);
  registerReferenceRoutes(app, store, config, options, limitLookups);

  app.get("/fonts/IBMPlexMono-Regular.woff2", (_req, res) => {
    res.sendFile("IBMPlexMono-Regular.woff2", { root: publicDir("fonts") });
  });

  // Additional Pads live under the configured path prefix (PAD_PATH).
  const padPage: RequestHandler = (req, res) => {
    const username = requestUsername(res);
    if (username !== null && req.method === "GET") store.rememberUser(username);
    const slug = req.params.slug as string;
    const pad = getPadOrAnswer404(store, slug, res, (page) => {
      const filesView = req.query.view === "files" ? "?view=files" : "";
      const username = requestUsername(page);
      const access = username && req.query.spaceId === undefined ? {
        username,
        action: `/api/pads/${encodeURIComponent(slug)}/access-requests${filesView}`,
        checkPath: `/api/pads/${encodeURIComponent(slug)}`,
        requested: req.query.access === "requested",
        spacePath: `${config.padPath}/${encodeURIComponent(slug)}${filesView}`,
      } : undefined;
      page.status(404).type("html").send(renderNotFoundPage(access, page.locals.language));
    });
    if (!pad) return;
    if (pad.kind === "encrypted" && !pad.encryption) {
      res.status(404).type("html").send(renderNotFoundPage(undefined, res.locals.language));
      return;
    }
    res.type("html").send(renderPadPage(pad, {
      ...pageOptions,
      language: res.locals.language,
      username: requestUsername(res),
      canManage: padRole(pad, requestUsername(res)) === "owner",
      canEdit: canEdit(pad, requestUsername(res)),
    }));
  };
  app.get(`${config.padPath}/:slug`, padPage);
  app.get(config.padPath, (_req, res) => {
    // The bare prefix addresses no Pad — show the not-found page.
    res.status(404).type("html").send(renderNotFoundPage(undefined, res.locals.language));
  });

  // The bundled editor frontend (vanilla JS + Yjs).
  app.use("/js", express.static(publicDir("js"), { fallthrough: false }));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({ error: `Not found: ${req.method} ${req.path}` });
};

function publicDir(subdir: string): string {
  return fileURLToPath(new URL(`../public/${subdir}`, import.meta.url));
}

/**
 * Every error leaves the server as a clear JSON body — never an HTML page
 * with a stack trace.
 */
const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const failure = err as { status?: unknown; type?: unknown; message?: unknown };
  if (failure.type === "entity.parse.failed") {
    res.status(400).json({ error: "Malformed request body: expected valid JSON" });
    return;
  }
  if (failure.type === "entity.too.large") {
    res.status(413).json({ error: "Request body is too large" });
    return;
  }

  const status = typeof failure.status === "number" && failure.status >= 400 && failure.status < 500 ? failure.status : 500;
  if (status === 500) {
    // Details go to the server log only; clients get a clear, safe message.
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
    return;
  }
  res.status(status).json({ error: typeof failure.message === "string" ? failure.message : "Bad request" });
};
