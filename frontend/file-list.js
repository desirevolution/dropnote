import { referenceDeleteMessage } from "./reference-deletion.js";
import { formatReference } from "../src/internal-references.ts";
import { copyText } from "./pad-actions.js";
import { language, t } from "./i18n.js";
import { attachmentUrl } from "./file-transfer.js";

const $ = (id) => document.getElementById(id);
export const previewTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp", "image/x-icon"]);

// Yjs preserves object identity for unchanged JSON array entries.
// Remove obsolete rows first to avoid moving a focused sibling on deletion.
export function reconcileRows(list, rows) {
  const wanted = new Set(rows);
  for (const child of [...list.children]) if (!wanted.has(child)) child.remove();
  let next = list.firstElementChild;
  for (const row of rows) {
    if (row === next) next = next.nextElementSibling;
    else list.insertBefore(row, next);
  }
}

export function createFileRows({ slug, spaceId, encrypted, download, removeAttachment, showError, canEdit, noteText }) {
  const cache = new WeakMap();
  return (entry, highlightedFile) => {
    const editable = canEdit();
    let cached = cache.get(entry);
    if (!cached || cached.editable !== editable) {
      cached = { editable, row: rowFor(entry, editable) };
      cache.set(entry, cached);
    }
    cached.row.classList.toggle("reference-file-highlight", entry.blobId === highlightedFile);
    return cached.row;
  };

  function rowFor(entry, editable) {
    const row = document.createElement("li");
    row.dataset.blobId = entry.blobId;
    const info = document.createElement("div");
    info.className = "file-info";

    if (previewTypes.has(entry.contentType)) {
      const open = button("View", () => download(entry, true));
      open.className = "file-action thumbnail-button";
      open.setAttribute("aria-label", t("View {name}", { name: entry.name }));
      if (typeof entry.thumbnail === "string" && entry.thumbnail.length <= 48_000 &&
          /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(entry.thumbnail)) {
        const image = document.createElement("img");
        image.alt = "";
        image.loading = "lazy";
        image.src = entry.thumbnail;
        open.replaceChildren(image);
      }
      info.classList.add("with-thumbnail");
      info.append(open);
    }
    const name = document.createElement("span");
    name.className = "attachment-name";
    name.textContent = entry.name;
    const size = document.createElement("span");
    size.className = "attachment-size";
    const date = new Date(entry.addedAt);
    size.textContent = Number.isFinite(+date)
      ? `${formatBytes(entry.size)} · ${date.toLocaleString(language(), { dateStyle: "short", timeStyle: "medium" })}`
      : formatBytes(entry.size);
    const description = document.createElement("div");
    description.className = "file-description";
    description.append(name, size);
    info.append(description);

    const action = encrypted ? button("Download", () => download(entry, false)) : document.createElement("a");
    if (!encrypted) {
      action.href = attachmentUrl(slug, entry.blobId, entry.name, spaceId);
      action.download = entry.name;
      action.textContent = t("Download");
    }
    action.className = "file-action file-download";
    action.setAttribute("aria-label", t("Download {name}", { name: entry.name }));
    const actions = document.createElement("div");
    actions.className = "file-actions";
    const reference = button("Copy reference", () => {
      try {
        void copyText(formatReference({ kind: "file", spaceId, blobId: entry.blobId, label: entry.name, alias: false }), $("copy-status"), t("Reference copied."));
      } catch { showError(t("The reference name is invalid or too long.")); }
    });
    reference.className = "file-action quiet";
    actions.append(action, reference);
    const select = document.createElement("input");
    select.type = "checkbox";
    select.className = "file-select";
    select.setAttribute("aria-label", t("Select {name}", { name: entry.name }));
    const group = document.createElement("div");
    group.className = "file-heading";
    const check = document.createElement("label");
    check.className = "file-check";
    check.append(select);
    group.append(check, info);
    row.append(group, actions);
    if (editable) {
      const remove = button("Remove", async () => {
        if (!canEdit() || !window.confirm(referenceDeleteMessage(t("Remove “{name}” from this pad?", { name: entry.name }),
          noteText(), spaceId, new Set([entry.blobId])))) return;
        remove.disabled = true;
        try {
          showError(null);
          await removeAttachment(entry);
        } catch (error) {
          showError(error.message);
        } finally {
          remove.disabled = false;
        }
      });
      remove.className = "file-action quiet file-remove";
      remove.setAttribute("aria-label", t("Remove {name}", { name: entry.name }));
      actions.append(remove);
    }
    return row;
  }
}

export function button(label, action) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = t(label);
  element.addEventListener("click", action);
  return element;
}

export function formatBytes(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}
