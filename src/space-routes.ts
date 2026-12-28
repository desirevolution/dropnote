import { parseDisplayName } from "./space-label.ts";
import { type Language } from "./locale.ts";
import type { Express, RequestHandler, Request, Response } from "express";
import { isDefaultPad, publicPadSlug, type PadRecord, type PadStore, type PinRecord } from "./store.ts";
import { generateSlug, SlugTakenError, validateCustomSlug } from "./slug.ts";
import { PIN_PATTERN, hashPin } from "./pin.ts";
import type { PinAuthority } from "./pin.ts";
import { secureEquals } from "./secure-compare.ts";
import { clientIpOf } from "./ratelimit.ts";
import { getPadOrAnswer404, jsonNoPad, requestUsername } from "./pad-request.ts";
import { messageOf } from "./errors.ts";
import { canEdit, hasPadProof, padRole, parseEncryption, writeFailure } from "./pad-access.ts";
import { guestStatus } from "./guest.ts";
import type { Config } from "./config.ts";
import type { AppOptions } from "./app.ts";

/** How often Pad creation retries a generated two-word Slug on collision. */
const GENERATED_SLUG_ATTEMPTS = 10;

export function registerSpaceRoutes(app: Express, store: PadStore, config: Config, options: AppOptions, limitLookups: RequestHandler): void {
  app.post("/api/pads", (req, res) => {
    const body = (req.body ?? {}) as { slug?: unknown; displayName?: unknown; ttl?: unknown; encrypted?: unknown; encryption?: unknown; pin?: unknown; instancePin?: unknown };

    // The instance PIN (if one is set) gates only Pad creation — reading and
    // editing existing Pads never require it (ticket 06). It travels as
    // `instancePin`; the request's `pin` is the optional per-Pad PIN.
    const pinFailure = instancePinFailureOf(body.instancePin, config.instancePin);
    if (pinFailure !== null) {
      res.status(403).json({ error: pinFailure });
      return;
    }

    const displayName = body.displayName === undefined ? null : parseDisplayName(body.displayName);
    if (displayName === undefined) {
      res.status(400).json({ error: "Enter a display name on one line with up to 80 characters." });
      return;
    }

    const ttlSeconds = ttlFrom(body.ttl, config.defaultTtlSeconds, config.maxTtlSeconds, res);
    if (ttlSeconds === undefined) return; // an invalid TTL was already answered

    if (body.encrypted !== undefined && typeof body.encrypted !== "boolean") {
      res.status(400).json({ error: "The encrypted flag must be a boolean" });
      return;
    }
    const kind = body.encrypted ? "encrypted" : "plain";
    const encryption = body.encrypted ? parseEncryption(body.encryption) : undefined;
    if (body.encrypted && !encryption) {
      res.status(400).json({ error: "Encrypted Pads require valid passphrase parameters" });
      return;
    }

    let pin: PinRecord | undefined;
    if (body.pin !== undefined) {
      if (typeof body.pin !== "string" || !PIN_PATTERN.test(body.pin)) {
        res.status(400).json({ error: "The PIN must be a string of 4–10 digits" });
        return;
      }
      pin = hashPin(body.pin); // only scrypt material is stored, never the PIN
    }

    let slug: string;
    if (body.slug === undefined) {
      const generated = generateUniqueSlug(store, res.locals.language);
      if (generated === null) {
        res.status(500).json({ error: "Could not find a free two-word Slug — try a custom one" });
        return;
      }
      slug = generated;
    } else if (typeof body.slug === "string") {
      try {
        validateCustomSlug(body.slug);
      } catch (cause) {
        res.status(400).json({ error: messageOf(cause) });
        return;
      }
      slug = body.slug;
    } else {
      res.status(400).json({ error: "The Slug must be a string (or left out to have one generated)" });
      return;
    }

    try {
      const pad = store.createPad(slug, { displayName, ttlSeconds, kind, pin, encryption, owner: requestUsername(res) ?? undefined });
      res.status(201).json({
        spaceId: pad.spaceId,
        slug: pad.slug,
        path: `${config.padPath}/${pad.slug}`,
        displayName: pad.displayName ?? null,
        createdAt: pad.createdAt,
        expiresAt: pad.expiresAt,
        encrypted: pad.kind === "encrypted",
        pinProtected: pad.pin !== undefined,
      });
    } catch (cause) {
      if (cause instanceof SlugTakenError) {
        res.status(409).json({ error: messageOf(cause) });
        return;
      }
      throw cause;
    }
  });

  app.get("/api/my-spaces", (_req, res) => {
    const username = requestUsername(res);
    const summary = (pad: PadRecord) => {
      const { revision, updatedAt } = options.padRevision?.(pad) ?? { revision: 0, updatedAt: null };
      const seen = store.seenRevision(pad, username);
      return {
        spaceId: pad.spaceId,
        slug: pad.slug,
        path: `${config.padPath}/${pad.slug}`,
        displayName: pad.displayName ?? null,
        createdAt: pad.createdAt,
        expiresAt: pad.expiresAt,
        encrypted: pad.kind === "encrypted",
        updatedAt,
        changed: seen !== undefined && revision > seen,
      };
    };
    const spaces = store.ownedPads(username).map((pad) => ({
      ...summary(pad),
      accessRequestCount: pad.accessRequests?.length ?? 0,
      ...(config.guestOrigin ? { guestStatus: guestStatus(pad) } : {}),
      sharedWith: (pad.grants ?? []).map((grant) => grant.username),
    }));
    res.set("Cache-Control", "private, no-store").json({
      spaces,
      ...(_req.query.navigation === "1" && username !== null ? { navigation: store.navigationFor(username) } : {}),
      ...(_req.query.references === "1" || _req.query.navigation === "1" ? { defaultSpace: { ...summary(store.ensureDefaultPad(username)), slug: "default", path: "/default" } } : {}),
      ...(username !== null ? {
        sharedSpaces: store.sharedPads(username).map(({ pad, grant }) => ({
          ...summary(pad), sharedBy: pad.owner, canEdit: grant.role === "edit", isNew: Boolean(grant.unreadId),
        })),
      } : {}),
    });
  });

  app.get("/api/pads/:slug", limitLookups, (req, res) => {
    const pad = getPadOrAnswer404(store, req.params.slug as string, res);
    if (!pad || (pad.kind === "encrypted" && !pad.encryption)) {
      if (pad) jsonNoPad(res);
      return;
    }
    const role = padRole(pad, requestUsername(res));
    res.set("Cache-Control", "private, no-store").json({
      spaceId: pad.spaceId,
      slug: publicPadSlug(pad.slug),
      path: isDefaultPad(pad.slug) ? "/default" : `${config.padPath}/${pad.slug}`,
      displayName: pad.displayName ?? null,
      createdAt: pad.createdAt,
      expiresAt: pad.expiresAt,
      encrypted: pad.kind === "encrypted",
      ...(pad.owner && (role === "read" || role === "edit") ? { sharedBy: pad.owner, canEdit: role === "edit" } : {}),
    });
  });

  // The PIN gate (ticket 05): a correct PIN exchanges for a short-lived
  // capability token that unlocks relay writes and management on this Pad.
  // Failures are counted per client IP and Pad; five in a row lock out.
  app.post("/api/pads/:slug/pin", (req, res) => {
    const pad = getPadOrAnswer404(store, req.params.slug as string, res);
    if (!pad) return;
    if (!canEdit(pad, requestUsername(res))) {
      res.status(403).json({ error: "You have read-only access to this space" });
      return;
    }
    if (!hasPadProof(pad, req.headers["x-pad-proof"])) {
      res.status(403).json({ error: "Unlock the encrypted Pad before unlocking editing" });
      return;
    }
    if (!pad.pin) {
      res.status(400).json({ error: "This Pad has no PIN — its Share Link already grants editing and management" });
      return;
    }
    const pin = (req.body ?? {}) as { pin?: unknown };
    if (typeof pin.pin !== "string" || pin.pin.length === 0) {
      res.status(400).json({ error: "The PIN must be a string of 4–10 digits" });
      return;
    }
    const result = options.pins.authenticate(pad, pin.pin, clientIpOf(req), requestUsername(res));
    if (result.ok) {
      res.status(200).json({ token: result.token, expiresIn: result.expiresIn });
      return;
    }
    if (result.reason === "locked") {
      res.set("retry-after", String(result.retryAfterSeconds));
      res.status(423).json({ error: `Too many failed PIN attempts — try again in ${result.retryAfterSeconds} seconds` });
      return;
    }
    res.status(403).json({ error: "The PIN is wrong", attemptsRemaining: result.attemptsRemaining });
  });

  // Deletion only needs management rights. The stored contents can stay locked.
  app.delete("/api/pads/:slug", async (req, res) => {
    const slug = req.params.slug as string;
    const pad = getPadOrAnswer404(store, slug, res);
    if (!pad) return;
    if (isDefaultPad(pad.slug)) {
      res.status(403).json({ error: "The Default Pad cannot be deleted" });
      return;
    }
    if (padRole(pad, requestUsername(res)) !== "owner") {
      res.status(403).json({ error: "Only the owner can manage this space" });
      return;
    }
    const expectedCreation = req.get("x-pad-created-at");
    if (expectedCreation && expectedCreation !== pad.createdAt) {
      res.status(409).json({ error: "This address now belongs to a different space. Reopen My spaces and try again." });
      return;
    }
    if (!await store.removePad(slug, options.onPadDeleted)) {
      jsonNoPad(res);
      return;
    }
    res.status(204).end();
  });

  app.patch("/api/pads/:slug", (req, res) => {
    const pad = getPadOrAnswer404(store, req.params.slug as string, res);
    if (!pad) return;
    if (isDefaultPad(pad.slug)) {
      res.status(403).json({ error: "Default cannot be renamed." });
      return;
    }
    if (!requireCapability(req, res, pad, options.pins)) return;
    const name = parseDisplayName(req.body?.displayName);
    if (name === undefined) {
      res.status(400).json({ error: "Enter a display name on one line with up to 80 characters." });
      return;
    }
    store.renamePad(pad, name);
    res.json({ displayName: pad.displayName ?? null });
  });

  app.post("/api/pads/:slug/ttl", (req, res) => {
    const pad = getPadOrAnswer404(store, req.params.slug as string, res);
    if (!pad) return;
    if (isDefaultPad(pad.slug)) {
      res.status(403).json({ error: "The Default Pad does not expire" });
      return;
    }
    if (!requireCapability(req, res, pad, options.pins)) return;
    const body = (req.body ?? {}) as { ttl?: unknown; expiresAt?: unknown; expectedExpiresAt?: unknown };
    if (body.expectedExpiresAt !== undefined && body.expectedExpiresAt !== pad.expiresAt) {
      res.status(409).json({ error: "Expiry changed. Reopen the dialog." });
      return;
    }
    let updated;
    if (body.expiresAt !== undefined) {
      const now = Date.now();
      const target = typeof body.expiresAt === "string" ? Date.parse(body.expiresAt) : NaN;
      if (typeof body.expiresAt !== "string" || !(target > now) || new Date(target).toISOString() !== body.expiresAt || body.ttl !== undefined) {
        res.status(400).json({ error: "Choose a future date." });
        return;
      }
      if (config.maxTtlSeconds !== null && target - now > config.maxTtlSeconds * 1000) {
        res.status(400).json({ error: "Expiry exceeds MAX_TTL." });
        return;
      }
      updated = store.setExpiry(pad.slug, body.expiresAt);
    } else {
      const seconds = ttlFrom(body.ttl, config.defaultTtlSeconds, config.maxTtlSeconds, res);
      if (seconds === undefined) return;
      updated = store.extendPad(pad.slug, seconds);
    }
    options.onExpiryChanged?.(pad.slug, updated?.expiresAt ?? null);
    res.status(200).json({ slug: pad.slug, expiresAt: updated?.expiresAt ?? null });
  });
}

/**
 * Checks a creation request's PIN against the instance PIN. With no instance
 * PIN configured (the default), creation is open and any PIN field is
 * ignored; returns the error message when creation must be refused, null
 * otherwise. The comparison is constant-time.
 */
function instancePinFailureOf(provided: unknown, instancePin: string | null): string | null {
  if (instancePin === null) return null;
  if (typeof provided !== "string") return "Creating a Pad on this instance requires the instance PIN";
  if (!secureEquals(provided, instancePin)) return "The instance PIN is incorrect";
  return null;
}

/**
 * Parses the creation request's TTL: absent means the instance default,
 * a number is seconds, "never" means no expiry. The instance's MAX_TTL
 * bounds the answer: a TTL above it (or "never" when a bound is set) is
 * refused. Answers the request itself and returns undefined when the value
 * is invalid.
 */
function ttlFrom(ttl: unknown, defaultTtlSeconds: number | null, maxTtlSeconds: number | null, res: Response): number | null | undefined {
  if (ttl === undefined) return defaultTtlSeconds; // creation without a choice = instance default
  if (ttl === null || ttl === "never") {
    if (maxTtlSeconds !== null) {
      res.status(400).json({ error: 'The TTL is bounded by this instance\'s MAX_TTL — "never" is not allowed' });
      return undefined;
    }
    return null;
  }
  if (typeof ttl === "number" && Number.isInteger(ttl) && ttl >= 1) {
    if (maxTtlSeconds !== null && ttl > maxTtlSeconds) {
      res.status(400).json({ error: `The TTL exceeds this instance's MAX_TTL (${maxTtlSeconds} seconds)` });
      return undefined;
    }
    return ttl;
  }
  res.status(400).json({ error: 'The TTL must be a positive number of seconds or "never"' });
  return undefined;
}

/** Generates a two-word Slug and retries if it collides with an existing Pad. */
function generateUniqueSlug(store: PadStore, language: Language): string | null {
  for (let attempt = 0; attempt < GENERATED_SLUG_ATTEMPTS; attempt++) {
    const slug = generateSlug(language);
    if (!store.getPad(slug)) return slug;
  }
  return null;
}

function requireCapability(req: Request, res: Response, pad: PadRecord, pins: PinAuthority): boolean {
  const username = requestUsername(res);
  if (padRole(pad, username) !== "owner") {
    res.status(403).json({ error: "Only the owner can manage this space" });
    return false;
  }
  const failure = writeFailure(pad, pins, req.headers, username);
  if (!failure) return true;
  res.status(403).json({ error: failure });
  return false;
}
