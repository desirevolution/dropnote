type Connection = "connecting" | "reconnecting" | "writable" | "readonly" | "unreadable" | "missing" | "locked";

/** The UI reads permissions directly from the latest connection and local preference. */
export class EditorState {
  connection: Connection = "connecting";
  readMode = false;
  changesPending = false;
  fileCount = 0;
  clearing = false;
  managing = false;
  readingClipboard = false;
  canUndo = false;
  canRedo = false;
  noteText = "";

  get active() { return this.connection === "writable" || this.connection === "readonly"; }
  get writable() { return this.connection === "writable" && !this.readMode; }
  get readOnly() { return this.connection === "readonly" || this.readMode; }
  canUnlock(pinProtected: boolean, canEdit?: boolean) {
    return this.connection === "readonly" && !this.readMode && pinProtected && canEdit !== false;
  }

  get status() {
    const failed = this.connection === "unreadable" || this.connection === "missing";
    const label = {
      writable: this.readMode ? "Read only" : "Synced",
      readonly: "Read only",
      connecting: "Connecting…",
      reconnecting: "Connection lost · reconnecting…",
      unreadable: "Sync unavailable",
      missing: "Space unavailable",
      locked: "Locked",
    }[this.connection];
    return { label, kind: failed ? "error" : this.active && !this.changesPending ? "live" : "pending" };
  }

  get disabledActions() {
    const blocked = !this.writable;
    return {
      "insert-reference": blocked,
      "editor-help": !this.active,
      "find-note": !this.active,
      "paste-note": blocked || this.readingClipboard,
      "undo-note": blocked || !this.canUndo,
      "redo-note": blocked || !this.canRedo,
      "rename-space": blocked || this.managing,
      "clear-note": blocked || !this.noteText,
      "clear-files": blocked || !this.fileCount || this.clearing,
      "change-ttl": blocked || this.managing,
      "delete-pad": this.managing,
    };
  }
}
