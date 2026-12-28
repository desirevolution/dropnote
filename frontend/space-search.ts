import { spaceLabel } from "../src/space-label.ts";

type Space = {
  slug: string;
  path: string;
  displayName?: string | null;
  createdAt: string;
  updatedAt?: string | null;
  expiresAt?: string | null;
  encrypted?: boolean;
  changed?: boolean;
};

function normalize(text: string) {
  return text.normalize("NFC").trim().toLowerCase();
}

export function spaceMatcher(query: string, filters: string[] = [], now = Date.now()) {
  // A pasted sharing link may also include the view, identity or fragment.
  let address = query.trim();
  if (/^https?:\/\//i.test(address)) {
    try { address = new URL(address).pathname; }
    catch { /* Continue matching partially typed names. */ }
  }
  const needle = normalize(address);
  return (space: Space) => {
    const expires = space.expiresAt ? Date.parse(space.expiresAt) : Infinity;
    if (expires <= now || (filters.includes("soon") && expires > now + 86_400_000)) return false;
    if (filters.includes("encrypted") && !space.encrypted) return false;
    if (filters.includes("changed") && !space.changed) return false;
    return !needle || [spaceLabel(space.slug, space.displayName), space.path, space.slug]
      .some(value => normalize(value).includes(needle));
  };
}

export function spaceOrder(sort: string, locale: string) {
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const date = (space: Space) => sort === "updated" ? space.updatedAt ?? space.createdAt : space.createdAt;
  return (a: Space, b: Space) => {
    const byName = names.compare(spaceLabel(a.slug, a.displayName), spaceLabel(b.slug, b.displayName));
    return (sort === "name" ? byName : date(b).localeCompare(date(a)) || byName) || a.slug.localeCompare(b.slug);
  };
}
