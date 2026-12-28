import { createTransferSink } from "./transfer-sink.js";
import { decryptAttachment, encryptAttachment } from "./encrypted-attachments.js";
import { ReferenceAccessError } from "./reference-files.js";
import { t } from "./i18n.js";

export function createFileTransfer({ slug, spaceId, key, signal, writeHeaders, canEdit }) {
  async function upload(file, id, progress, onSending) {
    let sink;
    try {
      let body = file;
      if (key) {
        sink = await createTransferSink(file.size);
        const stream = encryptAttachment(key, file, { onProgress: bytes => progress(bytes / file.size) });
        body = await sinkThrough(stream, sink, signal);
        onSending();
      }
      signal.throwIfAborted();
      if (!canEdit()) throw new Error(t("Wait until editing is available, then retry."));
      const request = await postAttachment(body, id, progress);
      if (request.status !== 201) throw new Error(errorMessageOf(request));
      return JSON.parse(request.responseText).blobId;
    } finally {
      await sink?.dispose();
    }
  }

  async function receive(entry, foreign, transferSignal, progress) {
    const transferKey = foreign ? foreign.key : key;
    let sink;
    try {
      transferSignal.throwIfAborted();
      const headers = foreign ? (foreign.proof ? { "x-pad-proof": foreign.proof } : {}) : transferKey ? writeHeaders() : undefined;
      const response = await fetch(attachmentUrl(foreign?.slug ?? slug, entry.blobId, null, foreign?.spaceId ?? spaceId), {
        signal: transferSignal, headers, ...(foreign ? { cache: "no-store", redirect: "error" } : {}),
      });
      if (!response.ok) {
        const message = await serverErrorOf(response);
        if (foreign) throw new ReferenceAccessError(response.status === 404 ? "unavailable" : response.status === 403 ? "denied" : "request-failed", message);
        throw new Error(message);
      }
      let body;
      if (transferKey || foreign) {
        sink = await createTransferSink(entry.size);
        if (transferKey) {
          let bytes = 0;
          for await (const chunk of decryptAttachment(transferKey, response.body)) {
            transferSignal.throwIfAborted();
            if (!chunk.ok) throw chunk.error;
            await sink.write(chunk.bytes);
            bytes += chunk.bytes.length;
            if (foreign && bytes > entry.size) throw new Error(t("The file size does not match the reference metadata."));
            progress(bytes);
          }
        } else {
          const reader = response.body.getReader();
          try {
            let bytes = 0;
            for (;;) {
              transferSignal.throwIfAborted();
              const { done, value } = await reader.read();
              if (done) break;
              await sink.write(value);
              bytes += value.length;
              if (bytes > entry.size) throw new Error(t("The file size does not match the reference metadata."));
              progress(bytes);
            }
          } finally { await reader.cancel().catch(() => {}); }
        }
        body = await sink.close();
      } else {
        body = await response.blob();
      }
      transferSignal.throwIfAborted();
      if (foreign && body.size !== entry.size) throw new Error(t("The file size does not match the reference metadata."));
      progress(body.size);
      return { body, dispose: () => sink?.dispose() };
    } catch (error) {
      await sink?.dispose();
      throw error;
    }
  }

  async function remove(entry) {
    const response = await fetch(attachmentUrl(slug, entry.blobId), {
      method: "DELETE", headers: writeHeaders(), signal,
    });
    if (response.status !== 204 && response.status !== 404) throw new Error(await serverErrorOf(response));
  }

  function postAttachment(body, id, onFraction) {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("POST", `/api/pads/${encodeURIComponent(slug)}/attachments`);
      request.setRequestHeader("content-type", "application/octet-stream");
      request.setRequestHeader("x-upload-id", id);
      request.setRequestHeader("x-upload-confirm", "sync");
      for (const [name, value] of Object.entries(writeHeaders())) request.setRequestHeader(name, value);
      const abort = () => request.abort();
      signal.addEventListener("abort", abort, { once: true });
      request.addEventListener("loadend", () => signal.removeEventListener("abort", abort));
      request.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable) onFraction(event.loaded / event.total);
      });
      request.addEventListener("load", () => resolve(request));
      request.addEventListener("abort", () => reject(new Error(t("Upload cancelled."))));
      request.addEventListener("error", () => reject(new Error(t("Could not reach the server. Try again."))));
      request.send(body);
    });
  }

  return { upload, receive, remove };
}

/** Feeds a stream chunk by chunk into a sink; resolves with the closed body. */
async function sinkThrough(stream, sink, signal) {
  const reader = stream.getReader();
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      await sink.write(value);
    }
    return await sink.close();
  } finally {
    await reader.cancel();
  }
}

export function attachmentUrl(slug, blobId, name = null, spaceId = null) {
  const base = `/api/pads/${encodeURIComponent(slug)}/attachments/${encodeURIComponent(blobId)}`;
  const params = new URLSearchParams();
  if (name !== null) params.set("name", name);
  if (spaceId) params.set("spaceId", spaceId);
  return params.size ? `${base}?${params}` : base;
}

/** The server's clear error text, or a fallback when the body is unreadable. */
function errorMessageOf(request) {
  try {
    const body = JSON.parse(request.responseText);
    if (typeof body.error === "string" && body.error.length > 0) return t(body.error);
  } catch {
    // fall through to the generic message
  }
  return t("Attaching the file failed.");
}

/** The download response's clear error text, or a fallback. */
async function serverErrorOf(response) {
  try {
    const body = await response.json();
    if (typeof body.error === "string" && body.error.length > 0) return t(body.error);
  } catch {
    // fall through to the generic message
  }
  return t("The Attachment could not be downloaded.");
}
