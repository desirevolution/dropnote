import { makeZip } from "client-zip";
import { archiveNames } from "./archive-names.ts";
import { createTransferSink, KEEP_SAVED_MS } from "./transfer-sink.js";
import { referenceDeleteMessage } from "./reference-deletion.js";
import { formatBytes } from "./file-list.js";
import { t } from "./i18n.js";

const $ = id => document.getElementById(id);
const total = files => files.reduce((sum, file) => sum + Number(file.size), 0);

async function saveZip(files, receive, signal, progress) {
  const name = archiveNames();
  const sink = await createTransferSink(total(files) + files.length * 600);
  let current;
  async function* inputs() {
    for (const [index, file] of files.entries()) {
      signal.throwIfAborted();
      progress(index + 1);
      current = await receive(file, null, signal, () => {});
      try {
        if (current.body.size !== file.size) throw new Error(t("The file size does not match the reference metadata."));
        yield { name: name(file.name), input: current.body };
      } finally {
        await current.dispose();
        current = null;
      }
    }
  }
  let saved = false;
  try {
    await makeZip(inputs()).pipeTo(new WritableStream({ write: part => sink.write(part) }), { signal });
    const blob = await sink.close();
    signal.throwIfAborted();
    const link = document.createElement("a");
    link.download = "dropnote.zip";
    link.href = URL.createObjectURL(blob);
    try {
      link.click();
      saved = true;
    } finally {
      setTimeout(() => { URL.revokeObjectURL(link.href); void sink.dispose(); }, KEEP_SAVED_MS);
    }
  } finally {
    if (!saved) await sink.dispose();
    await current?.dispose();
  }
}

export function fileSelection({ signal, canEdit, spaceId, noteText, receive, removeAttachment, showError }) {
  const selected = new Set();
  const all = $("select-files");
  const zip = $("zip-files");
  const remove = $("remove-selected");
  const cancel = $("cancel-zip");
  const status = $("selected-count");
  let files = [];
  let busy = false;
  let controller;
  const chosen = () => files.filter(file => selected.has(file.blobId));

  function refresh() {
    const active = chosen();
    const count = active.length;
    const visible = files.length > 1 || count > 0 || busy;
    $("file-selection").hidden = !visible;
    all.checked = count > 0 && count === files.length;
    all.indeterminate = count > 0 && !all.checked;
    all.disabled = busy;
    zip.hidden = busy || count < 2;
    remove.hidden = busy || !canEdit() || !count;
    cancel.hidden = !controller;
    $("zip-warning").hidden = zip.hidden;
    if (!busy) status.textContent = count ? t("{count} selected", { count }) + " · " + formatBytes(total(active)) : "";
    for (const box of $("attachments").querySelectorAll(".file-select")) {
      box.hidden = !visible;
      box.checked = selected.has(box.closest("li").dataset.blobId);
      box.disabled = busy;
    }
  }
  all.addEventListener("change", () => {
    selected.clear();
    if (all.checked) for (const file of files) selected.add(file.blobId);
    refresh();
  }, { signal });
  $("attachments").addEventListener("change", event => {
    const box = event.target;
    if (!box.matches(".file-select")) return;
    const id = box.closest("li").dataset.blobId;
    if (box.checked) selected.add(id);
    else selected.delete(id);
    refresh();
  }, { signal });
  cancel.addEventListener("click", () => controller?.abort(), { signal });

  async function run(deleting) {
    const batch = chosen();
    if (busy || (deleting ? !canEdit() || !batch.length : batch.length < 2)) return;
    if (deleting && !confirm(referenceDeleteMessage(t("Remove selected files ({count})?", { count: batch.length }),
      noteText(), spaceId, selected))) return;
    busy = true;
    if (!deleting) controller = new AbortController();
    showError(null);
    refresh();
    try {
      if (deleting) {
        for (const [index, file] of batch.entries()) {
          if (!canEdit()) throw new Error(t("Editing is unavailable. Remaining files were kept."));
          status.textContent = t("Removing {index} of {count}", { index: index + 1, count: batch.length });
          if (selected.has(file.blobId)) await removeAttachment(file);
        }
      } else {
        await saveZip(batch, receive, AbortSignal.any([signal, controller.signal]), index => {
          status.textContent = t("ZIP · {index} of {count}", { index, count: batch.length });
        });
      }
    } catch (error) {
      if (!signal.aborted && !controller?.signal.aborted) showError(error.message || t("The request could not be completed."));
    } finally {
      busy = false;
      controller = null;
      if (!signal.aborted) refresh();
    }
  }
  zip.addEventListener("click", () => run(false), { signal });
  remove.addEventListener("click", () => run(true), { signal });
  return entries => {
    files = entries;
    const ids = new Set(files.map(file => file.blobId));
    for (const id of selected) if (!ids.has(id)) selected.delete(id);
    refresh();
  };
}
