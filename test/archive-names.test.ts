import { test } from "node:test";
import assert from "node:assert/strict";
import { archiveNames } from "../frontend/archive-names.ts";

test("archive entries stay flat and avoid reserved names", () => {
  const name = archiveNames();
  for (const raw of ["../tmp/test", "C:\\folder\\file", "..", "  ", "a\0b", "/etc/test"]) {
    assert.doesNotMatch(name(raw), /[\\/:\0]|^\.*$/);
  }
  assert.equal(name("con.txt"), "_con.txt");
  assert.ok(Buffer.byteLength(name("🌊".repeat(200) + ".txt")) <= 255);
});

test("archive numbering handles case, Unicode normalization and existing numbered files", () => {
  const name = archiveNames();
  assert.equal(name("Ä.txt"), "Ä.txt");
  assert.equal(name("Ä (2).txt"), "Ä (2).txt");
  assert.equal(name("a\u0308.TXT"), "ä (3).TXT");
  assert.equal(name("Ä.txt"), "Ä (4).txt");
});
