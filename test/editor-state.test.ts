import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "../frontend/editor-state.ts";
import { generateKey } from "../frontend/crypto.js";
import { CHUNK_BYTES } from "../frontend/encrypted-attachments.js";

test("local read mode and PIN permissions cannot override server permissions", () => {
  const ui = new EditorState();
  assert.equal(ui.disabledActions["find-note"], true);
  ui.connection = "readonly";
  assert.equal(ui.canUnlock(true, false), false);
  assert.equal(ui.canUnlock(true, true), true);
  assert.equal(ui.disabledActions["find-note"], false);
  assert.equal(ui.disabledActions["paste-note"], true);
  ui.readMode = true;
  assert.equal(ui.canUnlock(true, true), false);
  ui.connection = "writable";
  assert.equal(ui.writable, false);
  assert.equal(ui.status.label, "Read only");
  ui.readMode = false;
  assert.equal(ui.writable, true);
  assert.equal(ui.disabledActions["paste-note"], false);
});

test("reconnect, pending edits and active transfers update editor actions", () => {
  const ui = new EditorState();
  ui.connection = "writable";
  ui.fileCount = 1;
  ui.canUndo = true;
  assert.equal(ui.disabledActions["clear-files"], false);
  ui.clearing = true;
  assert.equal(ui.disabledActions["clear-files"], true);
  assert.equal(ui.status.kind, "live");
  ui.changesPending = true;
  assert.equal(ui.status.kind, "pending");
  ui.connection = "reconnecting";
  assert.equal(ui.disabledActions["undo-note"], true);
  ui.connection = "unreadable";
  assert.equal(ui.status.kind, "error");
  ui.connection = "writable";
  ui.changesPending = false;
  assert.equal(ui.disabledActions["undo-note"], false);
  assert.equal(ui.status.kind, "live");
});

test("encrypted uploads report both chunks before switching to network progress", async () => {
  const { createFileTransfer } = await import("../frontend/file-transfer.js");
  const controller = new AbortController();
  const events: (string | number)[] = [];
  const transfer = createFileTransfer({
    slug: "test", spaceId: "test", key: generateKey(), signal: controller.signal,
    canEdit: () => true, writeHeaders: () => ({}),
  });
  const file = new Blob([new Uint8Array(CHUNK_BYTES + 1)]);
  await assert.rejects(transfer.upload(file, "id", (fraction: number) => events.push(fraction), () => {
    events.push("upload");
    controller.abort();
  }), { name: "AbortError" });
  assert.deepEqual(events, [CHUNK_BYTES / file.size, 1, "upload"]);
});
