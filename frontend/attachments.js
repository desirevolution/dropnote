import { fileSelection } from "./file-selection.js";
import { createFileTransfer } from "./file-transfer.js";
import { createFileRows, reconcileRows, previewTypes, button, formatBytes } from "./file-list.js";
import { KEEP_SAVED_MS, sweepStaleTemps } from "./transfer-sink.js";
import { t } from "./i18n.js";
/**
 * The Pad's flat attachment list (no folders, per the glossary): uploads with
 * progress, live list rendering from the shared Yjs document, downloads of
 * the original bytes and deletion. The blob bytes travel over the HTTP
 * endpoints in src/attachments.ts; the visible metadata (name, size, blob ID)
 * lives in the Pad's Yjs document (ADR-0002), so additions and removals
 * propagate live to every connected client through the same Live-Sync path
 * as the Note.
 *
 * On an Encrypted Pad (ADR-0001) nothing plaintext ever leaves the browser:
 * an upload is sealed chunk-wise first (frontend/encrypted-attachments.js)
 * and the sealed container — the only thing the server ever stores — is
 * sent through the same endpoint; a download opens the container back into
 * the original bytes. Transfer bodies above the spill threshold flow
 * through an OPFS temp file instead of memory, so a 1 GB-class file is
 * never held whole (the browser streams a File body from disk).
 * Plain Pads keep the direct upload/download they always had.
 */

import { createReferenceFiles, ReferenceAccessError } from "./reference-files.js";
import { DecryptionError } from "./crypto.js";
import { plaintextSize } from "./encrypted-attachments.js";

/** Must match test/helpers/sync-client.ts — the shared list's Yjs type name. */
const ATTACHMENTS_TYPE = "attachments";

const $ = (id) => document.getElementById(id);
const uploadArea = $("attachment-uploads");
const list = $("attachments");
const input = $("attachment-input");
const errorLine = $("attachment-error");
const dropZone = $("file-drop");
const choose = $("choose-files");
const pasteImage = $("paste-image");
const pasteStatus = $("image-paste-status");
const pasteFallback = $("image-paste-fallback");
const pasteTarget = $("image-paste-target");
const imageExtensions = new Map([["image/jpeg", "jpg"], ["image/png", "png"], ["image/gif", "gif"], ["image/webp", "webp"], ["image/avif", "avif"], ["image/bmp", "bmp"], ["image/svg+xml", "svg"]]);

export function initAttachments(ydoc, slug, { key, spaceId, writeHeaders, onCount, onUploaded }) {
  const attachments = ydoc.getArray(ATTACHMENTS_TYPE);
  const references = createReferenceFiles();
  const activeTransfers = new AbortController();
  const { signal } = activeTransfers;
  let canEdit = false;
  let recoverable = [];
  let dragDepth = 0;
  let preview;
  let highlightedFile;
  let openingImage = false;
  let readingImages = false;
  const imageDialog = $("image-dialog");
  const fullImage = $("full-image");
  const copyImage = $("copy-image");
  const imageCopyStatus = $("image-copy-status");
  const canCopyImage = typeof navigator.clipboard?.write === "function" && typeof ClipboardItem === "function";

  const writable = () => canEdit && !signal.aborted;
  const transfer = createFileTransfer({ slug, spaceId, key, signal, writeHeaders, canEdit: writable });
  const rowFor = createFileRows({
    slug, spaceId, encrypted: !!key, download, removeAttachment, showError,
    canEdit: writable, noteText: () => ydoc.getText("note").toString(),
  });
  const updateSelection = fileSelection({
    signal, canEdit: writable, spaceId, noteText: () => ydoc.getText("note").toString(),
    receive: transfer.receive, removeAttachment, showError,
  });
  attachments.observe(render);
  render();
  void sweepStaleTemps();

  for (const button of [choose, dropZone]) {
    button.addEventListener("click", () => input.click(), { signal });
  }
  input.addEventListener("change", () => {
    uploadFiles(input.files);
    input.value = "";
  }, { signal });
  const filesPanel = $("files-card");
  filesPanel.addEventListener("dragenter", (event) => {
    if (!canEdit || !event.dataTransfer.types.includes("Files")) return;
    dragDepth += 1;
    filesPanel.classList.add("is-dragging");
  }, { signal });
  filesPanel.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) filesPanel.classList.remove("is-dragging");
  }, { signal });
  filesPanel.addEventListener("dragover", (event) => {
    if (!canEdit || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }, { signal });
  filesPanel.addEventListener("drop", (event) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    resetDrag();
    uploadFiles(event.dataTransfer.files);
  }, { signal });
  for (const type of ["dragover", "drop"]) {
    document.addEventListener(type, (event) => {
      if (event.dataTransfer.types.includes("Files")) event.preventDefault();
    }, { signal });
  }
  const note = $("note");
  document.addEventListener("paste", (event) => {
    if (!canEdit || event.defaultPrevented || document.querySelector("dialog[open]")) return;
    const target = event.target;
    if (pasteTarget.contains(target)) {
      event.preventDefault();
      if (!filesPanel.hidden && !pasteFallback.hidden) {
        const images = clipboardEventImages(event.clipboardData);
        if (images.length) uploadImages(images);
        else imagePasteStatus("No image in the clipboard. Use Add files to choose an image.");
      }
      return;
    }
    if (!note.contains(target)) {
      if (filesPanel.hidden) return;
      if (target instanceof Element &&
          (target.isContentEditable || target.closest("input, textarea, select, dialog"))) return;
    }
    const images = clipboardEventImages(event.clipboardData);
    if (!images.length) return;
    event.preventDefault();
    uploadImages(images);
  }, { capture: true, signal });

  function clipboardEventImages(clipboard) {
    const files = clipboard?.files.length ? Array.from(clipboard.files) : Array.from(clipboard?.items ?? [])
      .filter((item) => item.kind === "file").map((item) => item.getAsFile());
    return files.filter((file) => file?.type.startsWith("image/"));
  }

  function showPasteFallback(message) {
    pasteFallback.hidden = false;
    pasteTarget.focus();
    imagePasteStatus(message);
  }

  function imagePasteStatus(message) {
    pasteStatus.textContent = message ? t(message) : "";
    pasteStatus.hidden = !message || filesPanel.hidden;
  }

  pasteImage.addEventListener("click", async () => {
    if (!canEdit || readingImages || filesPanel.hidden) return;
    const stillInFiles = () => !signal.aborted && canEdit && !filesPanel.hidden &&
      !document.querySelector("dialog[open]");
    readingImages = true;
    pasteImage.disabled = true;
    imagePasteStatus("");
    try {
      if (!navigator.clipboard?.read) throw new Error();
      const items = await navigator.clipboard.read();
      const images = [];
      for (const item of items) {
        const mime = item.types.find((type) => type.startsWith("image/"));
        if (mime) images.push(await item.getType(mime));
      }
      if (!stillInFiles()) return;
      if (images.length) uploadImages(images);
      else showPasteFallback("No image was read. Use the device’s Paste action or Add files.");
    } catch {
      if (stillInFiles()) showPasteFallback("Use the device’s Paste action or Add files.");
    } finally {
      readingImages = false;
      if (!signal.aborted) pasteImage.disabled = !canEdit;
    }
  }, { signal });

  pasteTarget.addEventListener("beforeinput", (event) => event.preventDefault(), { signal });
  pasteTarget.addEventListener("input", () => pasteTarget.replaceChildren(), { signal });

  function uploadImages(images) {
    if (document.activeElement === pasteTarget) {
      (pasteImage.disabled ? choose : pasteImage).focus();
    }
    pasteFallback.hidden = true;
    imagePasteStatus("");
    const timestamp = new Date().toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "-");
    uploadFiles(images.map((file, index) => {
      if (file.name && !/^image\.(png|jpe?g|webp)$/i.test(file.name)) return file;
      const extension = imageExtensions.get(file.type) ?? "img";
      return new File([file], `image-${timestamp}${index ? `-${index + 1}` : ""}.${extension}`, { type: file.type });
    }));
  }

  imageDialog.addEventListener("close", () => {
    if (!imageDialog.open) closePreview();
  }, { signal });

  copyImage.addEventListener("click", async () => {
    const source = preview;
    if (!source || !canCopyImage) return;
    copyImage.disabled = true;
    imageCopyStatus.textContent = "";
    const png = source.blob.type === "image/png" ? source.blob : imageAsPng(fullImage, source.url);
    try {
      // Start the clipboard write in the click handler, before awaiting conversion.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      if (preview === source) imageCopyStatus.textContent = t("Image copied.");
    } catch {
      if (preview === source) imageCopyStatus.textContent = t("Could not copy the image. Download it from the file list.");
    } finally {
      if (png instanceof Promise) void png.catch(() => {});
      if (preview === source) copyImage.disabled = false;
    }
  }, { signal });

  function closePreview() {
    if (!preview) return;
    fullImage.removeAttribute("src");
    URL.revokeObjectURL(preview.url);
    void preview.dispose();
    preview = null;
    copyImage.disabled = true;
    imageCopyStatus.textContent = "";
  }

  function resetDrag() {
    dragDepth = 0;
    filesPanel.classList.remove("is-dragging");
  }

  function uploadFiles(files) {
    if (!canEdit || !files?.length) return;
    showError(null);
    for (const file of files) {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      void uploadFile(file, id);
    }
  }

  function render() {
    const entries = attachments.toArray().filter((entry) =>
      entry && typeof entry.name === "string" && /^[0-9a-f]{32}$/.test(entry.blobId));
    dropZone.hidden = !canEdit || entries.length > 0;
    $("files-empty").hidden = canEdit || entries.length !== 0;
    entries.reverse().sort((left, right) => String(right.addedAt ?? "").localeCompare(String(left.addedAt ?? "")));
    const rows = entries.map(entry => rowFor(entry, highlightedFile));
    if (canEdit && recoverable.length) {
      const known = new Set(entries.map(entry => entry.blobId));
      recoverable = recoverable.filter(upload => !known.has(upload.blobId));
      for (const upload of recoverable) {
        const { blobId, size, createdAt } = upload;
        const row = document.createElement("li");
        row.className = "interrupted-upload";
        row.textContent = t("Interrupted upload") + " · " + formatBytes(size) + " · " + blobId.slice(0, 8);
        row.append(button("Recover file", () => {
          if (!canEdit || signal.aborted || attachments.toArray().some(entry => entry?.blobId === blobId)) return;
          ydoc.transact(() => attachments.push([{
            blobId, name: "recovered-" + blobId.slice(0, 8) + ".bin",
            size: key ? plaintextSize(size) : size, addedAt: createdAt, contentType: "application/octet-stream",
          }]), { upload: blobId });
        }));
        rows.push(row);
      }
    }
    reconcileRows(list, rows);
    updateSelection(entries);
    onCount(entries.length);
  }

  async function uploadFile(file, id) {
    const row = progressRowFor(file, key ? "Encrypting" : "Uploading");
    uploadArea.append(row);
    try {
      const thumbnail = await makeThumbnail(file);
      const blobId = await transfer.upload(file, id, fraction => setProgress(row, fraction),
        () => setTransferPhase(row, "Uploading"));
      if (signal.aborted) return;
      if (!attachments.toArray().some((entry) => entry.blobId === blobId)) {
        ydoc.transact(() => attachments.push([{
          blobId,
          name: file.name,
          size: file.size,
          contentType: file.type || "application/octet-stream",
          addedAt: new Date().toISOString(),
          ...(thumbnail ? { thumbnail } : {}),
        }]), { upload: blobId });
      }
      row.remove();
      onUploaded();
    } catch (error) {
      if (signal.aborted) return;
      row.classList.add("transfer-failed");
      const status = row.querySelector(".transfer-phase");
      status.className = "transfer-error";
      status.setAttribute("role", "status");
      status.textContent = error.message || t("Upload failed.");
      const retry = button("Retry", () => {
        if (!canEdit) return;
        row.remove();
        void uploadFile(file, id);
      });
      retry.className = "retry-upload";
      retry.disabled = !canEdit;
      row.replaceChildren(row.firstElementChild, retry, button("Dismiss", () => row.remove()));
    }
  }

  async function download(entry, view, foreign = null, onProgress = null) {
    if (view && openingImage) {
      if (foreign) throw new ReferenceAccessError("busy", "An image preview is already loading.");
      return;
    }
    if (view) openingImage = true;
    showError(null);
    const transferKey = foreign ? foreign.key : key;
    const transferSignal = foreign ? AbortSignal.any([signal, foreign.signal]) : signal;
    const row = progressRowFor(entry, transferKey ? "Downloading and decrypting" : "Downloading");
    uploadArea.append(row);
    const progress = bytes => {
      const fraction = entry.size ? Math.min(1, bytes / entry.size) : 1;
      setProgress(row, fraction);
      onProgress?.(bytes, entry.size);
    };
    let dispose;
    let retained = false;
    try {
      const result = await transfer.receive(entry, foreign, transferSignal, progress);
      dispose = result.dispose;
      transferSignal.throwIfAborted();
      const body = result.body;
      const blob = view ? body.slice(0, body.size, entry.contentType) : body;
      const url = URL.createObjectURL(blob);
      if (view) {
        closePreview();
        preview = { url, blob, foreign: Boolean(foreign && foreign.spaceId !== spaceId), dispose };
        copyImage.disabled = !canCopyImage;
        imageCopyStatus.textContent = canCopyImage ? "" : t("Image copying is unavailable here. Download it from the file list.");
        $("image-title").textContent = entry.name;
        fullImage.alt = entry.name;
        fullImage.src = url;
        try { if (!imageDialog.open) imageDialog.showModal(); }
        catch (error) { closePreview(); throw error; }
        retained = true;
      } else {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = entry.name;
        try { anchor.click(); }
        finally {
          setTimeout(() => {
            URL.revokeObjectURL(url);
            void dispose?.();
          }, KEEP_SAVED_MS);
          retained = true;
        }
      }
    } catch (error) {
      if (foreign) throw error;
      if (!transferSignal.aborted) showError(error instanceof DecryptionError ? t("This file could not be decrypted.") : error.message);
    } finally {
      row.remove();
      if (view) openingImage = false;
      if (!retained) await dispose?.();
    }
  }

  async function removeAttachment(entry) {
    await transfer.remove(entry);
    const index = attachments.toArray().findIndex((candidate) => candidate.blobId === entry.blobId);
    if (index >= 0) attachments.delete(index, 1);
  }

  return {
    highlightReferenceFile(blobId) {
      const row = [...list.children].find(item => item.dataset.blobId === blobId);
      if (!row) return false;
      highlightedFile = blobId;
      for (const item of list.children) item.classList.toggle("reference-file-highlight", item === row);
      row.scrollIntoView({ block: "nearest" });
      return true;
    },
    // Shared by the reference picker and inline file actions in the next packages.
    browseReferences(id, options) { return references.browse(id, options); },
    localReferenceFiles() {
      return attachments.toArray().filter(entry => entry && typeof entry.name === "string" && /^[0-9a-f]{32}$/.test(entry.blobId));
    },
    referenceName(id, blobId) {
      return id === spaceId && blobId ? attachments.toArray().find(entry => entry?.blobId === blobId)?.name : references.name(id, blobId);
    },
    clearReferenceCache() {
      references.clear();
      if (preview?.foreign) {
        closePreview();
        if (imageDialog.open) imageDialog.close();
      }
    },
    openReferencedFile(id, blobId, { action = "open", onProgress, ...options } = {}) {
      if (id === spaceId) {
        const entry = attachments.toArray().find(item => item?.blobId === blobId);
        if (!entry) return Promise.reject(new ReferenceAccessError("unavailable", "The referenced file is no longer available."));
        // Use the current document's key, not another password prompt.
        return download(entry, action !== "download" && previewTypes.has(entry.contentType), {
          slug, spaceId, key, proof: writeHeaders()["x-pad-proof"], signal: options.signal ?? signal,
        }, onProgress);
      }
      return references.open(id, blobId, options, (entry, context) =>
        download(entry, action !== "download" && previewTypes.has(entry.contentType), context, onProgress));
    },
    reconcile(uploads, confirm) {
      const known = new Set(attachments.toArray().map(entry => entry?.blobId));
      recoverable = uploads.filter(upload => {
        if (known.has(upload.blobId)) {
          confirm(upload.blobId);
          return false;
        }
        return Date.now() - Date.parse(upload.createdAt) >= 86400000;
      });
      if (uploads.length || list.querySelector(".interrupted-upload")) render();
    },
    setEditing(enabled) {
      if (enabled === canEdit) return;
      canEdit = enabled;
      input.disabled = choose.disabled = dropZone.disabled = !enabled;
      pasteImage.disabled = !enabled || readingImages;
      if (!enabled) {
        pasteFallback.hidden = true;
        imagePasteStatus("");
      }
      for (const retry of uploadArea.querySelectorAll(".retry-upload")) retry.disabled = !enabled;
      resetDrag();
      render();
    },
    async clear() {
      showError(null);
      for (const entry of attachments.toArray()) {
        if (!canEdit) {
          showError(t("Editing is unavailable. Remaining files were kept."));
          return;
        }
        try {
          await removeAttachment(entry);
        } catch (error) {
          showError(error.message);
          return;
        }
      }
    },
    destroy() {
      references.clear();
      activeTransfers.abort();
      attachments.unobserve(render);
      closePreview();
      if (imageDialog.open) imageDialog.close();
      pasteFallback.hidden = true;
      imagePasteStatus("");
      pasteImage.disabled = true;
      uploadArea.replaceChildren();
      list.replaceChildren();
      $("file-selection").hidden = true;
      showError(null);
    },
  };
}

async function imageAsPng(image, expectedUrl) {
  await image.decode();
  if (image.src !== expectedUrl) throw new Error(t("The image preview has changed."));
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d").drawImage(image, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error(t("Could not encode the image as PNG.")));
    }, "image/png");
  });
}

async function makeThumbnail(file) {
  if (!previewTypes.has(file.type) || typeof createImageBitmap !== "function") return null;
  let image;
  try {
    image = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 96 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const thumbnail = canvas.toDataURL("image/webp", 0.72);
    return thumbnail.length <= 48_000 ? thumbnail : null;
  } catch {
    return null;
  } finally {
    image?.close();
  }
}

function progressRowFor(item, phase) {
  const row = document.createElement("li");
  row.dataset.name = item.name;
  const name = document.createElement("span");
  name.className = "attachment-name";
  name.textContent = item.name;
  const status = document.createElement("span");
  status.className = "transfer-phase attachment-size";
  status.textContent = t(phase);
  const info = document.createElement("div");
  info.className = "file-info";
  info.append(name, status);
  const bar = document.createElement("progress");
  bar.max = 100;
  bar.value = 0;
  bar.setAttribute("aria-label", `${t(phase)} ${item.name}`);
  const percent = document.createElement("span");
  percent.className = "attachment-size";
  percent.textContent = "0%";
  row.append(info, bar, percent);
  return row;
}

function setTransferPhase(row, phase) {
  row.querySelector(".transfer-phase").textContent = t(phase);
  row.querySelector("progress").setAttribute("aria-label", `${t(phase)} ${row.dataset.name}`);
  setProgress(row, 0);
}

function setProgress(row, fraction) {
  const percent = Number.isFinite(fraction) ? Math.min(100, Math.round(fraction * 100)) : 0;
  const bar = row.querySelector("progress");
  if (bar.value !== percent) bar.value = percent;
  const label = `${percent}%`;
  if (row.lastElementChild.textContent !== label) row.lastElementChild.textContent = label;
}

/** Shows (or clears, with null) the upload/removal error line. */
function showError(message) {
  if (message === null) {
    errorLine.hidden = true;
    errorLine.textContent = "";
    return;
  }
  errorLine.textContent = message;
  errorLine.hidden = false;
}
