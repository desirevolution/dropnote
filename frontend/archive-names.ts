/** A space is flat. Keep remote names flat on Windows and Unix after extraction. */
export function archiveNames() {
  const used = new Set<string>();
  const next = new Map<string, number>();
  return (raw: string) => {
    let name = raw.normalize("NFC").replace(/[\x00-\x1f\x7f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, "_")
      .trim().replace(/[. ]+$/, "") || "file";
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = "_" + name;
    const dot = name.lastIndexOf(".");
    const extension = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
    const stem = Array.from(name.slice(0, name.length - extension.length)).slice(0, 180);
    const encoder = new TextEncoder();
    while (encoder.encode(stem.join("") + extension).length > 230) stem.pop();
    const base = stem.join("");
    const key = (base + extension).toLowerCase();
    let n = next.get(key) ?? 1;
    let candidate;
    do {
      candidate = base + (n === 1 ? "" : ` (${n})`) + extension;
      n++;
    } while (used.has(candidate.toLowerCase()));
    used.add(candidate.toLowerCase());
    next.set(key, n);
    return candidate;
  };
}
