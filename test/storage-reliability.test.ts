import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import { PadStore } from "../src/store.ts";
import { startCleanupSweep } from "../src/cleanup.ts";
import { openUpdateLog, readRevision, readBoundedUpdates } from "../src/update-log.ts";
import { plaintextSize } from "../frontend/encrypted-attachments.js";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "dropnote-storage-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const store = PadStore.open(dir);
  const pad = store.createPad("sample", { ttlSeconds: null });
  const id = "a".repeat(32);
  mkdirSync(store.attachmentDir(pad.slug), { recursive: true });
  const file = store.blobPath(pad.slug, id);
  writeFileSync(file, "abc");
  store.recordBlob(pad.slug, id, 3, true);
  return { dir, store, pad, file, id };
}

test("failed index writes preserve TTL, upload, file and space on disk and in memory", async t => {
  const { dir, store, pad, file, id } = fixture(t);
  const live = store.getPad(pad.slug)!;
  mkdirSync(join(dir, "index.json." + process.pid + ".tmp"));
  assert.throws(() => store.extendPad(pad.slug, 1));
  assert.equal(live.expiresAt, null);
  assert.throws(() => store.confirmUpload(live, id));
  assert.equal(live.blobs![id]!.pending, true);
  assert.throws(() => store.deleteBlob(pad.slug, id));
  await assert.rejects(store.removePad(pad.slug));
  assert.equal(readFileSync(file, "utf8"), "abc");
  for (const current of [store, PadStore.open(dir)]) {
    assert.equal(current.usageBytes(), 3);
    assert.deepEqual(current.getPad(pad.slug), live);
  }
});

test("recovery restores staged data before commit and purges it after commit", async t => {
  const { dir, store, pad, file, id } = fixture(t);
  const stage = store.padDir(".delete-" + pad.spaceId);
  renameSync(file, file + ".deleting");
  writeFileSync(file + ".1234567890abcdef.part", "partial");
  renameSync(store.padDir(pad.slug), stage);
  const reopened = PadStore.open(dir);
  assert.equal(readFileSync(file, "utf8"), "abc");
  assert(!existsSync(file + ".1234567890abcdef.part"));
  reopened.confirmUpload(reopened.getPad(pad.slug)!, id);
  assert.equal(PadStore.open(dir).getPad(pad.slug)?.blobs?.[id]?.pending, undefined);
  reopened.deleteBlob(pad.slug, id);
  assert.equal(reopened.usageBytes(), 0);
  writeFileSync(file + ".deleting", "abc");
  PadStore.open(dir);
  assert(!existsSync(file + ".deleting"));
  reopened.recordBlob(pad.slug, "b".repeat(32), 20);
  assert.equal(reopened.usageBytes(), 20);
  await reopened.removePad(pad.slug);
  assert.equal(reopened.usageBytes(), 0);
  mkdirSync(stage);
  PadStore.open(dir);
  assert(!existsSync(stage));
});

test("a failed deletion does not starve later expired spaces", async t => {
  const { store } = fixture(t);
  store.extendPad("sample", 0);
  store.createPad("second", { ttlSeconds: 0 });
  const sweep = startCleanupSweep({ store, intervalMs: 60000,
    onPadDeleted(slug) { if (slug === "sample") throw Error("simulated failure"); } });
  t.after(() => sweep.stop());
  t.mock.method(console, "error", () => {});
  assert.deepEqual(await sweep.runOnce(), ["second"]);
  assert(store.getPad("sample"));
});

test("revision scans and snapshot preserve Yjs content, markers, old clients and next revision", async t => {
  const { dir } = fixture(t);
  const log = openUpdateLog(dir);
  const doc = new Y.Doc();
  const note = doc.getText("note");
  doc.on("update", update => log.append(Buffer.from(update)));
  for (let i = 0; i < 2500; i++) note.insert(note.length, "abc");
  note.delete(0, 5);
  doc.getArray("attachments").push([{ name: "test" }]);
  const before = log.append(Buffer.alloc(0));
  const file = join(dir, "sync.log");
  const size = statSync(file).size;
  assert(size > 65536);
  assert.deepEqual(readRevision(dir), before);
  await log.compactPlain();
  assert(statSync(file).size < size);
  assert.deepEqual(readRevision(dir), before);
  const restored = openUpdateLog(dir);
  assert.deepEqual(restored.current(), before);
  const client = new Y.Doc();
  for (const update of readBoundedUpdates(dir, size, 2)!) Y.applyUpdate(client, update);
  assert.equal(client.getText("note").toString(), note.toString());
  assert.deepEqual(client.getArray("attachments").toJSON(), [{ name: "test" }]);
  client.getText("note").insert(0, "edit");
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(client, Y.encodeStateVector(doc)));
  assert.equal(note.toString(), client.getText("note").toString());
  assert.equal(openUpdateLog(dir).current().revision, before.revision + 1);
});

test("encrypted recovery computes the original size at chunk boundaries", () => {
  for (const n of [0, 1, 1048575, 1048576, 1048577, 2097152]) {
    assert.equal(plaintextSize(n + Math.ceil(n / 1048576) * 33), n);
  }
});

test("reopening during compaction cancels replacement of the live log", async t => {
  const { dir } = fixture(t);
  const old = openUpdateLog(dir);
  const doc = new Y.Doc();
  doc.on("update", update => old.append(Buffer.from(update)));
  for (let i = 0; i < 1024; i++) doc.getText("note").insert(i, "x");
  let idle = true;
  const compact = old.compactPlain(() => idle);
  idle = false;
  const latest = openUpdateLog(dir).append(Buffer.alloc(0));
  await compact;
  assert.deepEqual(readRevision(dir), latest);
  assert.equal(openUpdateLog(dir).updates().length, 1024);
});

test("failed metadata changes restore absent fields, live identity and the persisted index", t => {
  const { dir, store, pad } = fixture(t);
  const live = store.getPad(pad.slug)!;
  const before = store.getIndex();
  const blocked = join(dir, "index.json." + process.pid + ".tmp");
  mkdirSync(blocked);
  for (const change of [
    () => store.rememberUser("alex"),
    () => store.renamePad(live, "new name"),
    () => store.requestPadAccess(live, "alex"),
    () => store.markRevisionSeen(live, "alex", 17),
    () => store.createPad("another", { ttlSeconds: null }),
    () => store.ensureDefaultPad("alex"),
    () => store.recordBlob("default", "b".repeat(32), 42),
    () => store.setGuestLink(live, { token: "test", proofHash: "test", expiresAt: live.createdAt, oneTime: true }),
  ]) {
    assert.throws(change, { code: "EISDIR" });
    assert.equal(store.getPad(pad.slug), live);
    assert.deepEqual(store.getIndex(), before);
    assert.equal(store.usageBytes(), 3);
  }
  rmSync(blocked, { recursive: true });
  assert.deepEqual(PadStore.open(dir).getIndex(), before);
  store.renamePad(live, "retry");
  assert.equal(PadStore.open(dir).getPad(pad.slug)?.displayName, "retry");
});

test("grant and access request commit together and failed read receipts remain unread", t => {
  const { dir, store, pad } = fixture(t);
  const live = store.getPad(pad.slug)!;
  store.requestPadAccess(live, "alex");
  const request = live.accessRequests![0]!;
  const before = store.getIndex();
  const blocked = join(dir, "index.json." + process.pid + ".tmp");
  mkdirSync(blocked);
  assert.throws(() => store.resolvePadAccessRequest(live, request.id, "edit"));
  assert.deepEqual(store.getIndex(), before);
  rmSync(blocked, { recursive: true });
  store.resolvePadAccessRequest(live, request.id, "edit");
  const grant = live.grants![0]!;
  const unread = grant.unreadId;
  assert.ok(unread);
  assert.deepEqual(live.accessRequests, []);
  mkdirSync(blocked);
  assert.throws(() => store.markPadGrantSeen(live, "alex", unread));
  assert.equal(grant.unreadId, unread);
  assert.deepEqual(PadStore.open(dir).getIndex(), store.getIndex());
});
