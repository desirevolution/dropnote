import * as Y from "yjs";
import { createUpdateCodec } from "./encrypted-sync.js";
import { decodeBase64url, encodeBase64url, decryptBlob, encryptBlob } from "./crypto.js";

const ACK_TIMEOUT_MS = 10_000;
const remote = Symbol("remote");
const encode = new TextEncoder();
const decode = new TextDecoder();

export function startLiveSync(doc, { metadata, key, proof, cursorKey, onState, onPendingChange, onPresence, onExpiry, onMissing, onUploads }) {
  const codec = key ? createUpdateCodec(key) : null;
  const pending = [];
  let socket;
  let ready = false;
  let writable = false;
  let pin = null;
  let retry;
  let attempts = 0;
  let stopped = false;
  let reconnecting = false;
  let flush = () => {};
  let markSeen = () => {};
  document.addEventListener("visibilitychange", scheduleSeen);

  function scheduleSeen() {
    markSeen();
  }

  doc.on("update", (update, origin) => {
    if (origin === remote || stopped) return;
    pending.push({ update, upload: origin?.upload });
    if (pending.length === 1) onPendingChange(true);
    flush();
  });

  function connect() {
    if (stopped) return;
    clearTimeout(retry);
    socket?.close();
    ready = writable = false;
    onPresence({ type: "reset" });
    onState(attempts ? "reconnecting" : "connecting");
    if (!navigator.onLine) return;
    const url = new URL(`/sync/${encodeURIComponent(metadata.slug)}`, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    if (metadata.spaceId) url.searchParams.set("spaceId", metadata.spaceId);
    if (pin) url.searchParams.set("token", pin);
    const connection = new WebSocket(url, proof ? ["dropnote", `proof.${proof}`] : ["dropnote"]);
    socket = connection;
    connection.binaryType = "arraybuffer";
    let incoming = Promise.resolve();
    let sending = false;
    let ackTimer;
    let seenTimer;
    let revision = -1;
    let sentRevision = -1;
    const active = () => !stopped && socket === connection && connection.readyState === WebSocket.OPEN;
    const timer = setTimeout(() => connection.close(), 12_000);

    markSeen = () => {
      if (seenTimer || !active() || !ready || document.hidden || revision <= sentRevision) return;
      seenTimer = setTimeout(() => {
        seenTimer = undefined;
        if (!active() || !ready || document.hidden) return;
        connection.send(`seen:${revision}`);
        sentRevision = revision;
      }, 500);
    };

    flush = async () => {
      if (!active() || !ready || !writable || sending || !pending.length) return;
      sending = true;
      try {
        const item = pending[0];
        item.frame ??= codec ? await codec.seal(item.update) : item.update;
        if (!active()) return;
        connection.send(item.frame);
        // Reconnect and replay if the server stops acknowledging writes.
        ackTimer = setTimeout(() => connection.close(), ACK_TIMEOUT_MS);
      } catch {
        connection.close();
      }
    };

    connection.addEventListener("message", ({ data }) => {
      if (!active()) return;
      const message = typeof data === "string" ? JSON.parse(data) : null;
      if (message?.type === "replay-done") clearTimeout(timer);
      incoming = incoming.then(async () => {
        if (!active()) return;
        if (data instanceof ArrayBuffer) {
          const bytes = new Uint8Array(data);
          const update = codec ? await codec.open(bytes) : bytes;
          if (active()) Y.applyUpdate(doc, update, remote);
          return;
        }
        if (!message) return;
        if (Number.isSafeInteger(message.revision) && message.type !== "seen-accepted") {
          revision = Math.max(revision, message.revision);
        }
        if (message.type === "pad-info") {
          if (message.createdAt !== metadata.createdAt || (metadata.spaceId && message.spaceId !== metadata.spaceId)) return unavailable();
          onExpiry(message.expiresAt);
        } else if (message.type === "replay-done") {
          attempts = 0;
          ready = true;
          writable = message.writable;
          if (!writable) pin = null;
          onState(writable ? "writable" : "readonly");
          if (writable) onUploads?.(message.uploads ?? [], id => {
            // A local, unacknowledged insertion also appears in the document.
            if (!pending.some(item => item.upload === id)) connection.send("uploaded:" + id);
          });
          flush();
        } else if (message.type === "update-accepted" && sending) {
          clearTimeout(ackTimer);
          const accepted = pending.shift();
          if (accepted.upload) connection.send("uploaded:" + accepted.upload);
          if (pending.length === 0) onPendingChange(false);
          sending = false;
          flush();
        } else if (message.type === "write-rejected") {
          pin = null;
          connect();
        } else if (message.type === "expiry") {
          onExpiry(message.expiresAt);
        } else if (message.type === "presence-left") {
          onPresence(message);
        } else if (message.type === "presence") {
          try {
            const bytes = decodeBase64url(message.data);
            const raw = cursorKey ? await decryptBlob(cursorKey, bytes) : bytes;
            if (active()) onPresence({ type: "cursor", peer: message.peer, username: message.username, position: JSON.parse(decode.decode(raw)) });
          } catch {
            // One invalid cursor cannot interrupt document sync.
          }
        }
        markSeen();
      }).catch(() => {
        if (socket === connection && !stopped) {
          stop();
          onState("unreadable");
        }
      });
    });

    connection.addEventListener("close", ({ code }) => {
      clearTimeout(timer);
      clearTimeout(ackTimer);
      clearTimeout(seenTimer);
      if (socket !== connection || stopped) return;
      ready = writable = false;
      onState("reconnecting");
      onPresence({ type: "reset" });
      if (code === 4004) return unavailable();
      if (code === 4003) return location.reload();
      const delay = Math.min(10_000, 500 * 2 ** attempts++);
      retry = setTimeout(checkAndReconnect, delay);
    });
  }

  async function checkAndReconnect() {
    if (stopped || reconnecting || !navigator.onLine) return;
    reconnecting = true;
    try {
      const response = await fetch(`/api/pads/${encodeURIComponent(metadata.slug)}`, {
        cache: "no-store", signal: AbortSignal.timeout(3_000),
        headers: metadata.spaceId ? { "x-space-id": metadata.spaceId } : {},
      });
      if (stopped) return;
      if (response.status === 404) return unavailable();
    } catch {
      // The socket retry handles temporary network failures.
    } finally {
      reconnecting = false;
    }
    connect();
  }

  function unavailable() {
    stop();
    onMissing();
  }

  function offline() {
    if (stopped) return;
    clearTimeout(retry);
    socket?.close();
    socket = null;
    ready = writable = false;
    onPresence({ type: "reset" });
    onState("reconnecting");
  }

  function stop() {
    stopped = true;
    clearTimeout(retry);
    socket?.close();
    document.removeEventListener("visibilitychange", scheduleSeen);
    window.removeEventListener("online", checkAndReconnect);
    window.removeEventListener("offline", offline);
  }

  let outgoingPresence = Promise.resolve();
  window.addEventListener("online", checkAndReconnect);
  window.addEventListener("offline", offline);
  connect();
  return {
    stop,
    setPin(token) {
      pin = token;
      connect();
    },
    presence(position) {
      if (!ready || !writable || socket?.readyState !== WebSocket.OPEN) return;
      const connection = socket;
      outgoingPresence = outgoingPresence.then(async () => {
        if (connection !== socket || !ready || !writable || stopped) return;
        const raw = encode.encode(JSON.stringify(position));
        const data = encodeBase64url(cursorKey ? await encryptBlob(cursorKey, raw) : raw);
        if (connection === socket && !stopped && connection.readyState === WebSocket.OPEN) {
          connection.send(JSON.stringify({ type: "presence", data }));
        }
      }).catch(() => {});
    },
  };
}
