/** Append-only storage for opaque Yjs updates and attachment change markers. */
import { setImmediate as yieldTurn } from "node:timers/promises";
import * as Y from "yjs";
import { renameSync, mkdirSync, readFileSync, writeFileSync, truncateSync, openSync, fstatSync, readSync, closeSync } from "node:fs";
import path from "node:path";
import { isNotFound } from "./errors.ts";

const LENGTH_PREFIX_BYTES = 4;
// Legacy frames have just a length. The high bit flags a timestamped frame.
const TIMESTAMP_FLAG = 0x80000000;
const TIMESTAMP_BYTES = 8;

export interface PadRevision {
  revision: number;
  updatedAt: string | null;
}

export interface UpdateLog {
  updates(): Buffer[];
  append(update: Buffer): PadRevision;
  current(): PadRevision;
  compactPlain(stillIdle?: () => boolean): Promise<void>;
}

export function openUpdateLog(padDir: string): UpdateLog {
  mkdirSync(padDir, { recursive: true });
  const file = path.join(padDir, "sync.log");
  const { frames, validBytes, lastUpdate, revision: initialRevision } = readFrames(file);
  let updatedAt = lastUpdate;
  let revision = initialRevision;
  const current = () => ({ revision, updatedAt });
  let offset = validBytes;
  let incompleteWrite = false;

  return {
    current,
    async compactPlain(stillIdle = () => true) {
      if (incompleteWrite || !updatedAt || frames.length < 1024) return;
      const doc = new Y.Doc({ gc: false });
      try {
        const initial = revision;
        for (let i = 0; i < frames.length; i++) {
          if (i % 256 === 0) {
            await yieldTurn();
            if (initial !== revision || incompleteWrite || !stillIdle()) return;
          }
          Y.applyUpdate(doc, frames[i]!);
        }
        // Keep the original frames if some causal dependencies have not arrived.
        if (doc.store.pendingStructs || doc.store.pendingDs) return;
        const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc));
        if (snapshot.length + 24 >= offset) return;
        // An empty timestamped first frame with a negative value records the
        // revision preceding the snapshot. Older readers ignore empty frames.
        const header = Buffer.alloc(24);
        header.writeUInt32BE(TIMESTAMP_FLAG);
        header.writeDoubleBE(1 - revision, 4);
        header.writeUInt32BE(TIMESTAMP_FLAG + snapshot.length, 12);
        header.writeDoubleBE(Date.parse(updatedAt), 16);
        const tmp = file + ".compact";
        writeFileSync(tmp, Buffer.concat([header, snapshot]), { flush: true });
        renameSync(tmp, file);
        offset = header.length + snapshot.length;
        frames.length = 0;
        frames.push(snapshot);
      } finally { doc.destroy(); }
    },
    updates() {
      return frames;
    },
    append(update) {
      if (incompleteWrite) {
        try {
          truncateSync(file, offset);
        } catch (error) {
          if (!isNotFound(error) || offset !== 0) throw error;
        }
      }
      const timestamp = Date.now();
      const frame = Buffer.alloc(LENGTH_PREFIX_BYTES + TIMESTAMP_BYTES + update.length);
      frame.writeUInt32BE(TIMESTAMP_FLAG + update.length, 0);
      frame.writeDoubleBE(timestamp, LENGTH_PREFIX_BYTES);
      update.copy(frame, LENGTH_PREFIX_BYTES + TIMESTAMP_BYTES);
      incompleteWrite = true;
      writeFileSync(file, frame, { flag: "a" });
      incompleteWrite = false;
      offset += frame.length;
      if (update.length) frames.push(update);
      revision++;
      updatedAt = new Date(timestamp).toISOString();
      return current();
    },
  };
}

function readFrames(file: string): { frames: Buffer[]; validBytes: number; lastUpdate: string | null; revision: number } {
  let raw: Buffer;
  try {
    raw = readFileSync(file);
  } catch (cause) {
    if (isNotFound(cause)) return { frames: [], validBytes: 0, lastUpdate: null, revision: 0 };
    throw cause;
  }

  const parsed = parseFrames(raw);
  // Remove a torn tail so subsequent appends remain replayable.
  if (parsed.validBytes < raw.length) truncateSync(file, parsed.validBytes);
  return parsed;
}

/** Read without creating a room/log, truncating a torn tail, or reading an unbounded file. */
export function readBoundedUpdates(padDir: string, maxBytes: number, maxFrames = 50_000): Buffer[] | null {
  let fd: number;
  try { fd = openSync(path.join(padDir, "sync.log"), "r"); }
  catch (error) { if (isNotFound(error)) return []; throw error; }
  try {
    const size = fstatSync(fd).size;
    if (size > maxBytes) return null;
    const raw = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const count = readSync(fd, raw, offset, size - offset, offset);
      if (!count) break;
      offset += count;
    }
    const parsed = parseFrames(raw.subarray(0, offset), maxFrames);
    return parsed.overflow ? null : parsed.frames;
  } finally { closeSync(fd); }
}

// Walk headers in bounded windows. No payload slices are retained by a listing.
export function readRevision(padDir: string): PadRevision {
  let fd: number;
  try { fd = openSync(path.join(padDir, "sync.log"), "r"); }
  catch (error) {
    if (isNotFound(error)) return { revision: 0, updatedAt: null };
    throw error;
  }
  try {
    const size = fstatSync(fd).size;
    const window = Buffer.allocUnsafe(Math.min(size, 64 * 1024));
    const { revision, lastUpdate } = parseFrames(window, Infinity, { fd, size });
    return { revision, updatedAt: lastUpdate };
  } finally { closeSync(fd); }
}

function parseFrames(raw: Buffer, maxFrames = Infinity, scan?: { fd: number; size: number }) {
  const size = scan?.size ?? raw.length;
  let base = 0, end = scan ? 0 : size, count = 0;
  const frames: Buffer[] = [];
  let offset = 0;
  let revision = 0;
  let timestampMs: number | null = null;
  let overflow = false;
  while (offset + LENGTH_PREFIX_BYTES <= size) {
    if (scan && end < Math.min(size, offset + 12)) {
      base = end = offset;
      while (end < Math.min(size, base + 12)) {
        const n = readSync(scan.fd, raw, end - base, raw.length - (end - base), end);
        if (!n) throw new Error("Sync log changed during revision scan");
        end += n;
      }
    }
    const header = raw.readUInt32BE(offset - base);
    const timestamped = header >= TIMESTAMP_FLAG;
    const length = timestamped ? header - TIMESTAMP_FLAG : header;
    const start = offset + LENGTH_PREFIX_BYTES + (timestamped ? TIMESTAMP_BYTES : 0);
    if (start + length > size) break;
    if (timestamped) {
      const timestamp = raw.readDoubleBE(offset - base + LENGTH_PREFIX_BYTES);
      if (!offset && !length && timestamp < 0 && Number.isSafeInteger(timestamp)) {
        revision = -timestamp;
        offset = start;
        continue;
      }
      // Validate Date's representable range without allocating an ISO string per edit.
      if (!Number.isFinite(timestamp) || Math.abs(timestamp) > 8.64e15) break;
      timestampMs = timestamp;
    }
    if (count++ >= maxFrames) { overflow = true; break; }
    if (!scan && (length || !timestamped)) frames.push(raw.subarray(start, start + length));
    revision++;
    offset = start + length;
  }
  const lastUpdate = timestampMs === null ? null : new Date(timestampMs).toISOString();
  return { frames, validBytes: offset, lastUpdate, revision, overflow };
}
