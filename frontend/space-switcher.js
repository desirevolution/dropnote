import { language, t } from "./i18n.js";
import { spaceLabel } from "../src/space-label.ts";
import { spaceMatcher, spaceOrder } from "./space-search.ts";

const $ = id => document.getElementById(id);

export function initSpaceSwitcher(navigation, load) {
  const dialog = $("space-switcher");
  const input = $("switch-query");
  const list = $("switch-results");
  const status = $("switch-status");
  let choices = [];
  let selected = -1;
  let generation = 0;
  let ready = false;

  function select(index) {
    choices[selected]?.row.setAttribute("aria-selected", "false");
    selected = index;
    const row = choices[index]?.row;
    if (!row) return input.removeAttribute("aria-activedescendant");
    row.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", row.id);
    row.scrollIntoView({ block: "nearest" });
  }

  function openChoice(space) {
    dialog.close();
    if (space.spaceId !== navigation.currentId) {
      location.assign(space.path + "?spaceId=" + encodeURIComponent(space.spaceId));
    }
  }

  function render() {
    if (!dialog.open || !ready) return;
    const previous = choices[selected]?.space.spaceId;
    choices = [];
    selected = -1;
    const matches = spaceMatcher(input.value);
    const fragment = document.createDocumentFragment();
    function group(title, spaces) {
      if (!spaces.length) return;
      const section = document.createElement("div");
      section.setAttribute("role", "group");
      section.setAttribute("aria-label", title);
      const heading = document.createElement("strong");
      heading.textContent = title;
      section.append(heading);
      for (const space of spaces) {
        const row = document.createElement("div");
        row.id = "switch-option-" + choices.length;
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", "false");
        row.textContent = spaceLabel(space.slug, space.displayName);
        const detail = document.createElement("small");
        detail.textContent = [space.path, space.encrypted && t("Encrypted"), space.changed && t("Changed"),
          space.sharedBy && t("Shared by {name}", { name: space.sharedBy })].filter(Boolean).join(" · ");
        row.append(detail);
        row.addEventListener("click", () => openChoice(space));
        choices.push({ space, row });
        section.append(row);
      }
      fragment.append(section);
    }
    const { pinned, recent } = navigation.groups();
    if (!input.value.trim()) {
      const other = space => space.spaceId !== navigation.currentId && matches(space);
      group(t("Favorites"), pinned.filter(other));
      group(t("Recently used"), recent.filter(other));
    }
    if (!choices.length) {
      group(t("My spaces"), [...navigation.spaces.values()].filter(matches).sort(spaceOrder("name", language())));
    }
    list.replaceChildren(fragment);
    status.textContent = choices.length ? "" : t("No matching spaces");
    select(Math.max(0, choices.findIndex(item => item.space.spaceId === previous)));
  }

  async function open() {
    if (document.querySelector("dialog[open]")) return;
    const request = ++generation;
    ready = false;
    choices = [];
    select(-1);
    input.value = "";
    list.replaceChildren();
    status.textContent = t("Loading…");
    dialog.showModal();
    input.focus();
    try {
      await load();
      if (request !== generation || !dialog.open) return;
      ready = true;
      render();
    } catch {
      if (request === generation) status.textContent = t("My spaces could not be loaded.");
    }
  }

  $("switch-space").addEventListener("click", open);
  window.addEventListener("keydown", event => {
    if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.isComposing ||
        event.code !== "Space" || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) void open();
  }, true);
  input.addEventListener("input", () => { selected = -1; render(); });
  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      dialog.close();
    } else if (choices.length && ["ArrowUp", "ArrowDown", "Enter"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "Enter") openChoice(choices[selected].space);
      else select((selected + (event.key === "ArrowUp" ? -1 : 1) + choices.length) % choices.length);
    }
  });
  return render;
}
