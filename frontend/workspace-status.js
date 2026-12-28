import { language, t } from "./i18n.js";

const paths = {
  live: "M4 12l5 5L20 6",
  saving: "M20 12a8 8 0 1 1-8-8M16 4h4v4",
  pending: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  locked: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3",
  error: "M12 4 2 21h20zM12 10v4m0 3v.1",
};

export function syncIndicator(element, ui) {
  let delay, pending;
  function paint(state, text, compact = false) {
    if (element.dataset.state === state && element.title === text) return;
    element.dataset.state = state;
    element.title = text;
    element.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[state] ?? paths.pending}"/></svg><span></span>`;
    element.lastChild.className = compact ? "visually-hidden" : "";
    element.lastChild.textContent = text;
  }
  return () => {
    const { kind, label } = ui.status;
    if (ui.writable && ui.changesPending) {
      if (delay) return;
      paint("waiting", t("Saving…"), true);
      delay = setTimeout(() => paint("saving", t("Saving…"), true), 300);
      pending = setTimeout(() => paint("pending", t("Changes pending"), true), 2000);
      return;
    }
    clearTimeout(delay);
    clearTimeout(pending);
    delay = undefined;
    const state = kind === "error" ? kind : ui.connection === "reconnecting" ? "reconnecting"
      : ui.readOnly || ui.connection === "locked" ? "locked" : kind;
    paint(state, t(label) + (ui.changesPending ? " · " + t("Changes pending") : ""), state === "live");
  };
}

export function expiryIndicator(label, quick, metadata, save) {
  const get = id => document.getElementById(id);
  const dialog = get("ttl-dialog");
  const select = get("manage-ttl");
  const date = get("expiry-date");
  const form = get("ttl-form");
  const shortcuts = get("ttl-shortcuts");
  let base, timer;
  function refresh() {
    clearTimeout(timer);
    if (!label) return;
    const iso = metadata.expiresAt;
    (quick ?? label).hidden = !iso;
    if (!iso) return;
    const remaining = Date.parse(iso) - Date.now();
    const [unit, size, level] = remaining >= 86400000 ? ["day", 86400000, "days"]
      : remaining >= 3600000 ? ["hour", 3600000, "hours"]
      : ["minute", 60000, remaining < 600000 ? "critical" : "minutes"];
    label.dateTime = iso;
    label.dataset.level = level;
    label.textContent = remaining <= 0 ? t("Expired") : new Intl.RelativeTimeFormat(language(), { style: "short" })
      .format(Math.ceil(remaining / size), unit);
    label.title = t("Expires {date}", { date: new Date(iso).toLocaleString(language()) });
    if (remaining > 0) timer = setTimeout(refresh, Math.min(60000, remaining % size + 50));
  }
  function toggleDate() {
    date.disabled = get("expiry-date-label").hidden = select.value !== "custom";
  }
  select.addEventListener("change", toggleDate);
  function open(short) {
    base = metadata.expiresAt;
    get("ttl-error").hidden = true;
    form.hidden = short;
    shortcuts.hidden = !short;
    form.reset();
    date.value = "";
    toggleDate();
    const max = metadata.maxTtlSeconds;
    for (const button of shortcuts.querySelectorAll("[data-add]")) {
      button.disabled = max !== null && Date.parse(base) + Number(button.dataset.add) * 1000 > Date.now() + max * 1000;
    }
  }
  get("change-ttl")?.addEventListener("click", () => open(false));
  quick?.addEventListener("click", () => {
    open(true);
    dialog.showModal();
  });
  get("custom-expiry").addEventListener("click", () => {
    shortcuts.hidden = true;
    form.hidden = false;
    select.value = "custom";
    toggleDate();
    date.focus();
  });
  for (const button of shortcuts.querySelectorAll("[data-add]")) {
    button.addEventListener("click", () => {
      const add = button.dataset.add;
      const choice = add === "never" ? { ttl: "never" } :
        { expiresAt: new Date(Date.parse(base) + Number(add) * 1000).toISOString() };
      save({ ...choice, expectedExpiresAt: base });
    });
  }
  return { refresh, expected: () => base };
}
