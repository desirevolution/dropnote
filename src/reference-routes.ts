import { referenceReplay } from "./reference-replay.ts";
import type { Express, RequestHandler, Request, Response } from "express";
import { isDefaultPad, publicPadSlug, type PadStore } from "./store.ts";
import { jsonNoPad, requestUsername } from "./pad-request.ts";
import { canEdit, hasPadProof, padRole } from "./pad-access.ts";
import type { Config } from "./config.ts";
import type { AppOptions } from "./app.ts";

export function registerReferenceRoutes(app: Express, store: PadStore, config: Config, options: AppOptions, limitLookups: RequestHandler): void {
  function lookup(req: Request, res: Response) {
    res.set("Cache-Control", "private, no-store");
    const pad = store.getLivePadById(req.params.id as string);
    if (!pad || !padRole(pad, requestUsername(res)) || (pad.kind === "encrypted" && !pad.encryption)) {
      jsonNoPad(res);
      return;
    }
    return pad;
  }

  // The ID is an address, not a capability. Match the regular ACL and TTL.
  app.get("/api/space-references/:id", limitLookups, (req, res) => {
    const pad = lookup(req, res);
    if (!pad) return;
    const username = requestUsername(res);
    const path = isDefaultPad(pad.slug) ? "/default" : `${config.padPath}/${pad.slug}`;
    res.json({
      spaceId: pad.spaceId, slug: publicPadSlug(pad.slug), path,
      displayName: pad.displayName ?? null, createdAt: pad.createdAt, expiresAt: pad.expiresAt,
      encrypted: pad.kind === "encrypted", canEdit: canEdit(pad, username),
      ...(pad.encryption ? { encryption: { salt: pad.encryption.salt, check: pad.encryption.check } } : {}),
    });
  });

  // Explicit read-only replay. PINs gate editing, not reading. The proof and
  // account ACL are checked on every request, independently of client caches.
  app.get("/api/space-references/:id/files", limitLookups, (req, res) => {
    const pad = lookup(req, res);
    if (!pad) return;
    if (!hasPadProof(pad, req.headers["x-pad-proof"])) {
      res.status(403).json({ error: "Unlock the encrypted Pad first" });
      return;
    }
    if (!options.referenceUpdates) {
      res.status(503).json({ error: "Reference data is unavailable" });
      return;
    }
    const updates = options.referenceUpdates(pad);
    const replay = updates && referenceReplay(updates, Object.keys(pad.blobs ?? {}));
    if (!replay) {
      res.status(413).json({ error: "Reference data is too large. Open the space directly." });
      return;
    }
    res.json({ spaceId: pad.spaceId, ...replay });
  });
}
