import { test } from "node:test";
import assert from "node:assert/strict";
import { spaceMatcher, spaceOrder } from "../frontend/space-search.ts";

const pad = { slug: "meeting-notes", displayName: "Köln 2", path: "/p/meeting-notes", createdAt: "2026-01-01" };

test("space search matches the displayed label and original address", () => {
  for (const term of ["  KÖLN ", "meeting-", "/p/meeting", "https://example.test/p/meeting-notes?view=files#part"]) assert(spaceMatcher(term)(pad));
  assert(spaceMatcher("meeting notes")({ ...pad, displayName: null }));
  assert(!spaceMatcher("Berlin")(pad));
});

test("expiry excludes elapsed and permanent spaces and combines with the other filters", () => {
  const match = spaceMatcher("Köln", ["encrypted", "changed", "soon"], 0);
  const target = { ...pad, encrypted: true, changed: true, expiresAt: new Date(86400000).toISOString() };
  assert(match(target));
  for (const expiresAt of [null, new Date(0).toISOString(), new Date(86400001).toISOString()]) {
    assert(!match({ ...target, expiresAt }));
  }
  assert(!match({ ...target, changed: false }));
  assert(!match({ ...target, encrypted: false }));
  assert(!spaceMatcher("", [], 0)({ ...target, expiresAt: new Date(0).toISOString() }));
});

test("sorting is numeric by display name or newest first with creation as fallback", () => {
  const newer = { ...pad, displayName: "Köln 10", createdAt: "2026-01-02" };
  const updated = { ...pad, updatedAt: "2026-01-03" };
  assert.deepEqual([newer, updated].sort(spaceOrder("name", "de")), [updated, newer]);
  assert.deepEqual([updated, newer].sort(spaceOrder("created", "de")), [newer, updated]);
  assert.deepEqual([newer, updated].sort(spaceOrder("updated", "de")), [updated, newer]);
});
