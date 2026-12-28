/**
 * Persistent state: all server state lives under one data directory. A small
 * JSON index maps Slug → Pad and is rewritten atomically on every change
 * (write to a temp file, rename over the target).
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SlugTakenError } from "./slug.ts";
import { padRole, type EncryptionParameters } from "./pad-access.ts";
import { isNotFound, messageOf } from "./errors.ts";
import { SPACE_ID_PATTERN } from "./space-identity.ts";

/**
 * A blob ID: 32 hex characters, server-generated (crypto.randomBytes) and
 * validated wherever one enters from the outside.
 */
export const BLOB_ID_PATTERN = /^[0-9a-f]{32}$/;

export interface BlobRecord {
  pending?: true;
  /** Size of the stored blob in bytes. */
  size: number;
  createdAt: string;
}

/** Server-side PIN material: scrypt salt and digest (hex) — never the PIN itself. */
export interface PinRecord {
  salt: string;
  hash: string;
}

export type GrantRole = "read" | "edit";

export interface PadGrant {
  username: string;
  role: GrantRole;
  unreadId?: string;
}

export interface PadAccessRequest {
  id: string;
  username: string;
}

export interface GuestLink {
  token: string;
  expiresAt: string;
  proofHash: string;
  passwordSalt?: string;
  snapshot?: { ciphertext: string; capturedAt: string; displayName: string; files: Record<string, string> };
  oneTime: boolean;
  redemption?: { at: string; sessionHash: string };
}

export interface NavigationPreferences {
  favorites: string[];
  start: string | null;
  revision: number;
}

export interface PadRecord {
  /** Account settings live only on the personal Default record. */
  navigation?: NavigationPreferences;
  /** Immutable identity, independent of the reusable public slug. */
  readonly spaceId: string;
  guestLink?: GuestLink;
  seenRevisions?: Record<string, number>;
  owner?: string;
  grants?: PadGrant[];
  accessRequests?: PadAccessRequest[];
  slug: string;
  displayName?: string;
  kind: "plain" | "encrypted";
  encryption?: EncryptionParameters;
  createdAt: string;
  /**
   * When the Pad's TTL ends, as an ISO timestamp; null means the Pad never
   * expires. Persisted per Pad (spec: TTL and cleanup).
   */
  expiresAt: string | null;
  /**
   * The Pad's optional PIN, present only as salted scrypt material (spec:
   * PIN security). When set, a Share Link alone is read-only and the PIN
   * unlocks editing and management.
   */
  pin?: PinRecord;
  /**
   * Server-side blob bookkeeping for this Pad's Attachments: blob ID → size.
   * Blob IDs are visible metadata (they appear in the Pad's Yjs attachment
   * list); blob contents never are — see ADR-0002 and the ticket's scope.
   */
  blobs?: Record<string, BlobRecord>;
  /** Deleted attachment identities are never assigned again in this Space. */
  retiredBlobIds?: Record<string, true>;
}

export interface PadIndex {
  multiuser?: boolean;
  knownUsers?: string[];
  version: 1;
  /** Maps Slug → Pad. */
  pads: Record<string, PadRecord>;
}

/**
 * The public address of the permanent, unencrypted entry Pad.
 */
export const DEFAULT_PAD_SLUG = "default";

// Underscores are excluded from public slugs.
const PERSONAL_DEFAULT_PREFIX = "default_";

export function isDefaultPad(slug: string): boolean {
  return slug === DEFAULT_PAD_SLUG || slug.startsWith(PERSONAL_DEFAULT_PREFIX);
}

export function publicPadSlug(slug: string): string {
  return isDefaultPad(slug) ? DEFAULT_PAD_SLUG : slug;
}

const INDEX_VERSION = 1;

export class PadStore {
  readonly dataDir: string;
  #bytes = 0;
  readonly #indexFile: string;
  #index: PadIndex;
  readonly #deleting = new Map<string, Promise<boolean>>();

  private constructor(dataDir: string, indexFile: string, index: PadIndex) {
    this.dataDir = dataDir;
    this.#indexFile = indexFile;
    this.#index = index;
  }

  /** Opens (or creates) the data directory and loads the JSON index. */
  static open(dataDir: string, multiuser = false): PadStore {
    try {
      mkdirSync(dataDir, { recursive: true });
    } catch (cause) {
      throw new Error(`Could not create the data directory DATA_DIR=${dataDir}: ${messageOf(cause)}`);
    }

    const indexFile = path.join(dataDir, "index.json");
    let index = readIndex(indexFile);
    if (index === null) {
      const root = path.join(dataDir, "pads");
      if (existsSync(root) && readdirSync(root).some(name => name.startsWith(".delete-"))) {
        throw new Error("Cannot recover staged deletions without index.json");
      }
      index = { version: INDEX_VERSION, pads: {}, ...(multiuser ? { multiuser } : {}) };
    } else if ((index.multiuser ?? false) !== multiuser) {
      throw new Error("DATA_DIR belongs to a different MULTIUSER mode. Use a separate data directory.");
    }
    const store = new PadStore(dataDir, indexFile, index);
    store.#normalize();
    store.#recover();
    for (const pad of Object.values(index.pads)) store.#bytes += blobBytes(pad);
    store.ensureDefaultPad();
    return store;
  }

  /** Fills in fields added after an index was written (older records first). */
  #normalize(): void {
    let changed = false;
    const ids = new Set<string>();
    for (const pad of Object.values(this.#index.pads)) {
      if (pad.spaceId === undefined) {
        Object.assign(pad, { spaceId: randomUUID() });
        changed = true;
      }
      if (typeof pad.spaceId !== "string" || !SPACE_ID_PATTERN.test(pad.spaceId) || ids.has(pad.spaceId)) {
        throw new Error("Invalid or duplicate Space identity in data index");
      }
      ids.add(pad.spaceId);
      if (pad.expiresAt === undefined) {
        pad.expiresAt = null;
        changed = true;
      }
    }
    if (changed) this.#save();
  }

  getPad(slug: string): PadRecord | undefined {
    return Object.hasOwn(this.#index.pads, slug) ? this.#index.pads[slug] : undefined;
  }

  getLivePad(slug: string): PadRecord | undefined {
    const pad = this.getPad(slug);
    if (this.#deleting.has(slug) || !pad || (pad.expiresAt !== null && Date.parse(pad.expiresAt) <= Date.now())) return undefined;
    return pad;
  }

  /** Internal lookup only; callers must enforce the same ACL as slug lookup. */
  getLivePadById(id: string): PadRecord | undefined {
    if (!SPACE_ID_PATTERN.test(id)) return undefined;
    return Object.values(this.#index.pads).find(pad => pad.spaceId === id && this.getLivePad(pad.slug) === pad);
  }

  padForGuestToken(token: string): PadRecord | undefined {
    return Object.values(this.#index.pads).find((pad) => pad.guestLink?.token === token && this.getLivePad(pad.slug));
  }

  setGuestLink(pad: PadRecord, guestLink?: GuestLink): void {
    this.#commit(pad, { guestLink });
  }

  accessibleIds(username: string): Set<string> {
    const home = this.ensureDefaultPad(username);
    const accessible = new Set([home.spaceId]);
    for (const pad of Object.values(this.#index.pads)) {
      if (isDefaultPad(pad.slug) || !this.getLivePad(pad.slug)) continue;
      if (padRole(pad, username)) accessible.add(pad.spaceId);
    }
    return accessible;
  }

  navigationFor(username: string, accessible?: Set<string>): NavigationPreferences {
    const saved = this.ensureDefaultPad(username).navigation;
    if (!saved) return { favorites: [], start: null, revision: 0 };
    const allowed = accessible ?? this.accessibleIds(username);
    return {
      favorites: saved.favorites.filter(id => allowed.has(id)),
      start: saved.start && allowed.has(saved.start) ? saved.start : null,
      revision: saved.revision,
    };
  }

  saveNavigation(username: string, navigation: NavigationPreferences): void {
    this.#commit(this.ensureDefaultPad(username), { navigation });
  }

  ownedPads(username: string | null): PadRecord[] {
    return Object.values(this.#index.pads)
      .filter((pad) => !isDefaultPad(pad.slug) && (username === null || pad.owner === username) && this.getLivePad(pad.slug))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  rememberUser(username: string): void {
    const previous = this.#index.knownUsers ?? [];
    if (previous.includes(username)) return;
    this.#commit(this.#index, { knownUsers: [...previous, username] });
  }

  eligibleUsers(pad: PadRecord): string[] {
    const excluded = new Set([pad.owner, ...(pad.grants ?? []).map((grant) => grant.username),
      ...(pad.accessRequests ?? []).map((request) => request.username)]);
    return (this.#index.knownUsers ?? []).filter((name) => !excluded.has(name)).sort();
  }

  seenRevision(pad: PadRecord, username: string | null): number | undefined {
    const key = ":" + (username ?? "");
    return pad.seenRevisions?.[key];
  }

  markRevisionSeen(pad: PadRecord, username: string | null, revision: number): boolean {
    const previous = pad.seenRevisions;
    if ((this.seenRevision(pad, username) ?? -1) >= revision) return false;
    const key = ":" + (username ?? "");
    this.#commit(pad, { seenRevisions: { ...previous, [key]: revision } });
    return true;
  }

  sharedPads(username: string) {
    return Object.values(this.#index.pads).flatMap((pad) => {
      if (isDefaultPad(pad.slug) || !pad.owner || pad.owner === username || !this.getLivePad(pad.slug)) return [];
      const grant = pad.grants?.find((entry) => entry.username === username);
      return grant ? [{ pad, grant }] : [];
    });
  }

  markPadGrantSeen(pad: PadRecord, username: string, unreadId: unknown): void {
    const grant = pad.grants?.find((entry) => entry.username === username);
    if (!grant?.unreadId || grant.unreadId !== unreadId) return;
    this.#commit(grant, { unreadId: undefined });
  }

  setPadGrant(pad: PadRecord, username: string, role: GrantRole | null): boolean {
    const previous = pad.grants;
    const current = previous?.find((grant) => grant.username === username);
    if ((current?.role ?? null) === role) return false;
    const grants = (previous ?? []).filter(grant => grant.username !== username);
    if (role) grants.push({ username, role, unreadId: current ? current.unreadId : randomUUID() });
    const accessRequests = role ? pad.accessRequests?.filter(request => request.username !== username) : pad.accessRequests;
    this.#commit(pad, { grants, accessRequests });
    return true;
  }

  requestPadAccess(pad: PadRecord, username: string): boolean {
    const requests = pad.accessRequests ?? [];
    if (requests.some((request) => request.username === username)) return false;
    this.#commit(pad, { accessRequests: [...requests, { id: randomUUID(), username }] });
    return true;
  }

  resolvePadAccessRequest(pad: PadRecord, id: string, role: GrantRole | null): PadAccessRequest | undefined {
    const requests = pad.accessRequests ?? [];
    const request = requests.find((item) => item.id === id);
    if (!request) return undefined;
    if (role) this.setPadGrant(pad, request.username, role);
    else this.#commit(pad, { accessRequests: requests.filter(item => item.id !== id) });
    return request;
  }

  /** Total bytes of Attachment blobs stored across every Pad. */
  usageBytes(): number {
    return this.#bytes;
  }

  // A staged deletion is committed exactly when the index no longer owns it.
  #recover(): void {
    const root = path.join(this.dataDir, "pads");
    if (!existsSync(root)) return;
    for (const name of readdirSync(root)) {
      if (!name.startsWith(".delete-")) continue;
      const id = name.slice(8);
      if (!SPACE_ID_PATTERN.test(id)) continue;
      const pad = Object.values(this.#index.pads).find(item => item.spaceId === id);
      const staged = path.join(root, name);
      if (pad) renameSync(staged, this.padDir(pad.slug));
      else purge(staged);
    }
    for (const pad of Object.values(this.#index.pads)) {
      const dir = this.attachmentDir(pad.slug);
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir)) {
        const file = path.join(dir, name);
        if (/^[a-f0-9]{32}\.[a-f0-9]{16}\.part$/.test(name)) purge(file);
        if (!name.endsWith(".deleting")) continue;
        const id = name.slice(0, -9);
        if (!BLOB_ID_PATTERN.test(id)) continue;
        if (pad.blobs?.[id]) renameSync(file, this.blobPath(pad.slug, id));
        else purge(file);
      }
    }
  }

  deleteBlob(slug: string, id: string): void {
    const file = this.blobPath(slug, id);
    const staged = file + ".deleting";
    const moved = stage(file, staged);
    try { this.forgetBlob(slug, id, true); }
    catch (error) {
      if (moved) renameSync(staged, file);
      throw error;
    }
    if (moved) purge(staged);
  }

  /** Records a stored blob in the index (its size counts toward the global limit). */
  recordBlob(slug: string, blobId: string, size: number, pending = false): void {
    const pad = this.#index.pads[slug];
    if (!pad) throw new Error(`Cannot record a blob for unknown Pad "${slug}"`);
    if (pad.retiredBlobIds?.[blobId]) throw new Error("Cannot reuse a deleted Attachment ID");
    const previous = pad.blobs?.[blobId];
    const blob: BlobRecord = { size, createdAt: new Date().toISOString(), ...(pending ? { pending: true } : {}) };
    if (pad.blobs) this.#commit(pad.blobs, { [blobId]: blob });
    else this.#commit(pad, { blobs: { [blobId]: blob } });
    this.#bytes += size - (previous?.size ?? 0);
  }

  confirmUpload(pad: PadRecord, id: string): void {
    const blob = pad.blobs?.[id];
    if (!blob?.pending) return;
    this.#commit(blob, { pending: undefined });
  }

  /** Forgets a blob in the index; the caller removes the file itself.
   * User-visible deletions retire the ID; failed upload rollbacks do not.
   */
  forgetBlob(slug: string, blobId: string, retire = false): void {
    const pad = this.#index.pads[slug];
    const previous = pad?.blobs?.[blobId];
    if (!pad?.blobs || !previous) return;
    const blobs = { ...pad.blobs };
    delete blobs[blobId];
    const retiredBlobIds = retire ? { ...pad.retiredBlobIds, [blobId]: true as const } : pad.retiredBlobIds;
    this.#commit(pad, { blobs, retiredBlobIds });
    this.#bytes -= previous.size;
  }

  /** The directory holding a Pad's Attachment blobs. */
  attachmentDir(slug: string): string {
    return path.join(this.padDir(slug), "attachments");
  }

  /** The file holding one Attachment blob. Blob IDs are server-generated hex. */
  blobPath(slug: string, blobId: string): string {
    if (!BLOB_ID_PATTERN.test(blobId)) {
      throw new Error(`Not a blob ID: "${blobId}"`);
    }
    return path.join(this.attachmentDir(slug), blobId);
  }

  /** The directory holding a Pad's data (sync log, later its Attachments). */
  padDir(slug: string): string {
    return path.join(this.dataDir, "pads", slug);
  }

  getIndex(): PadIndex {
    return structuredClone(this.#index);
  }

  /** Resolve a public address to the account's private storage key. */
  resolvePad(slug: string, username: string | null): PadRecord | undefined {
    if (slug === DEFAULT_PAD_SLUG) return this.ensureDefaultPad(username);
    if (isDefaultPad(slug)) return undefined;
    return this.getLivePad(slug);
  }

  ensureDefaultPad(username: string | null = null): PadRecord {
    const slug = username === null ? DEFAULT_PAD_SLUG :
      PERSONAL_DEFAULT_PREFIX + createHash("sha256").update(username).digest("hex");
    const existing = this.getPad(slug);
    if (existing) return existing;
    const pad: PadRecord = {
      spaceId: randomUUID(),
      slug,
      ...(username !== null ? { owner: username } : {}),
      kind: "plain",
      createdAt: new Date().toISOString(),
      expiresAt: null,
    };
    this.#commit(this.#index.pads, { [slug]: pad });
    return pad;
  }

  /**
   * Adds a Pad to the index. The Slug must already be validated (format and
   * reserved names); uniqueness is enforced here — a taken Slug throws
   * SlugTakenError.
   */
  createPad(slug: string, options: { displayName?: string | null; ttlSeconds: number | null; kind?: "plain" | "encrypted"; pin?: PinRecord; encryption?: EncryptionParameters; owner?: string }): PadRecord {
    if (this.getPad(slug)) {
      throw new SlugTakenError(`The Slug "${slug}" is already taken by another Pad`);
    }
    const now = Date.now();
    const record: PadRecord = {
      spaceId: randomUUID(),
      slug,
      kind: options.kind ?? "plain",
      createdAt: new Date(now).toISOString(),
      expiresAt: options.ttlSeconds === null ? null : new Date(now + options.ttlSeconds * 1_000).toISOString(),
    };
    if (options.displayName) record.displayName = options.displayName;
    if (options.owner) record.owner = options.owner;
    if (options.encryption) record.encryption = options.encryption;
    if (options.pin) {
      record.pin = options.pin;
    }
    this.#commit(this.#index.pads, { [slug]: record });
    return structuredClone(record);
  }

  renamePad(pad: PadRecord, displayName: string | null): void {
    this.#commit(pad, { displayName: displayName ?? undefined });
  }

  /** Sets a new expiry for a still-live Pad (management: TTL extension). */
  extendPad(slug: string, ttlSeconds: number | null): PadRecord | undefined {
    return this.setExpiry(slug, ttlSeconds === null ? null : new Date(Date.now() + ttlSeconds * 1_000).toISOString());
  }

  setExpiry(slug: string, expiresAt: string | null): PadRecord | undefined {
    const pad = this.#index.pads[slug];
    if (!pad) return undefined;
    this.#commit(pad, { expiresAt });
    return structuredClone(pad);
  }

  /** Pads whose TTL has ended by `now` (the Default Pad never appears). */
  expiredPads(now: Date): PadRecord[] {
    return Object.values(this.#index.pads).filter(
      (pad) => pad.expiresAt !== null && Date.parse(pad.expiresAt) <= now.getTime(),
    );
  }

  /** Stops access before draining live writes and removing the Pad's data. */
  removePad(slug: string, onDelete?: (slug: string) => Promise<void> | void): Promise<boolean> {
    const pending = this.#deleting.get(slug);
    if (pending) return pending;
    if (!this.getPad(slug)) return Promise.resolve(false);
    const removal = Promise.resolve().then(async () => {
      await onDelete?.(slug);
      const pad = this.#index.pads[slug]!;
      const dir = this.padDir(slug);
      const staged = this.padDir(".delete-" + pad.spaceId);
      const moved = stage(dir, staged);
      try {
        this.#commit(this.#index.pads, { [slug]: undefined });
      } catch (error) {
        if (moved) renameSync(staged, dir);
        throw error;
      }
      this.#bytes -= blobBytes(pad);
      if (moved) purge(staged);
      return true;
    }).finally(() => this.#deleting.delete(slug));
    this.#deleting.set(slug, removal);
    return removal;
  }

  /** Replace fields in place so active requests retain the same Pad identity.
   * Undefined removes a field. Nested changes must supply a new value. */
  #commit<T extends object>(target: T, changes: Partial<T>): void {
    const keys = Object.keys(changes) as (keyof T)[];
    const before = keys.map(key => ({ key, present: Object.hasOwn(target, key), value: target[key] }));
    for (const key of keys) {
      const value = changes[key];
      if (value === undefined) delete target[key];
      else target[key] = value;
    }
    try {
      this.#save();
    } catch (error) {
      for (const { key, present, value } of before) {
        if (present) target[key] = value;
        else delete target[key];
      }
      throw error;
    }
  }

  /** Atomic rewrite: write a temp file, then rename it over the index. */
  #save(): void {
    const tmpFile = `${this.#indexFile}.${process.pid}.tmp`;
    writeFileSync(tmpFile, `${JSON.stringify(this.#index, null, 2)}\n`, "utf8");
    renameSync(tmpFile, this.#indexFile);
  }
}

function readIndex(indexFile: string): PadIndex | null {
  let raw: string;
  try {
    raw = readFileSync(indexFile, "utf8");
  } catch (cause) {
    if (isNotFound(cause)) return null;
    throw new Error(`Could not read the data index at ${indexFile}: ${messageOf(cause)}`);
  }


  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new Error(`The data index at ${indexFile} is not valid JSON: ${messageOf(cause)}`);
  }
  const index = parsed as PadIndex;
  if (
    typeof index !== "object" ||
    index === null ||
    index.version !== INDEX_VERSION ||
    typeof index.pads !== "object" ||
    index.pads === null
  ) {
    throw new Error(`The data index at ${indexFile} has an unrecognized format (expected version ${INDEX_VERSION})`);
  }
  return index;
}

function blobBytes(pad: PadRecord): number {
  return Object.values(pad.blobs ?? {}).reduce((sum, blob) => sum + blob.size, 0);
}

function stage(file: string, target: string): boolean {
  try { renameSync(file, target); return true; }
  catch (error) { if (isNotFound(error)) return false; throw error; }
}

function purge(staged: string): void {
  try { rmSync(staged, { recursive: true, force: true }); }
  catch (error) { console.error("Cleanup deferred until restart", staged, error); }
}
