import { SMART_NOTE_CSS } from "./smart-note-styles.ts";

export const PAD_CSS = `
  @font-face { font-family: "IBM Plex Mono"; src: url("/fonts/IBMPlexMono-Regular.woff2") format("woff2"); font-style: normal; font-weight: 400; font-display: swap; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 1rem/1.5 system-ui, sans-serif; }
  a { color: var(--accent); }
  button, input, select, textarea { font: inherit; color: inherit; }
  button, .file-action {
    display: inline-flex; justify-content: center; align-items: center; gap: .4rem;
    min-height: 2.5rem; padding: .45rem .8rem; border: 1px solid var(--border);
    border-radius: .25rem; background: var(--surface); color: var(--fg);
    font-size: .875rem; font-weight: 600; cursor: pointer; text-decoration: none;
  }
  button:hover:not(:disabled), .file-action:hover { background: var(--panel); }
  button:disabled { opacity: .55; cursor: default; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .primary { background: var(--accent); color: var(--on-accent); border-color: transparent; }
  .primary:hover:not(:disabled) { background: var(--accent-hover); }

  .topbar { background: var(--surface); border-bottom: 1px solid var(--border); }
  .topbar-inner, main { width: calc(100% - 4rem); margin-inline: auto; }
  .topbar-inner { display: flex; align-items: center; justify-content: space-between; gap: .75rem; min-height: 3.5rem; }
  .brand { display: inline-flex; align-items: center; gap: .6rem; color: var(--fg); font-weight: 700; text-decoration: none; white-space: nowrap; }
  .brand-group { flex: none; display: flex; align-items: baseline; flex-wrap: wrap; gap: .25rem .6rem; min-width: 0; }
  .release-version { font-size: .75rem; color: var(--muted); overflow-wrap: anywhere; }
  .home-link { display: inline-flex; align-items: center; gap: .4rem; padding: .45rem .65rem; color: var(--fg); text-decoration: none; font-size: .875rem; font-weight: 600; border-radius: .25rem; min-height: 2.5rem; }
  .home-link:hover, .home-link[aria-current="page"] { background: var(--panel); }
  .brand-mark { display: inline-flex; color: var(--muted); }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
  .account-name { max-inline-size: 10rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-inline: .35rem; font-size: .875rem; }
  .topbar button:not(.primary), .quiet { background: transparent; border-color: transparent; }
  .icon-button { width: 2.5rem; padding: .4rem; }
  svg { width: 1.05rem; height: 1.05rem; flex: none; }
  .theme-sun, [data-theme="dark"] .theme-moon { display: none; }
  [data-theme="dark"] .theme-sun { display: block; }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme]) .theme-moon { display: none; }
    :root:not([data-theme]) .theme-sun { display: block; }
  }

  main { padding-block: 1.5rem 2rem; }
  .pad-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .75rem 1rem; margin-bottom: 1.35rem; }
  .pad-head.compact { margin-bottom: .85rem; }
  .pad-head.compact .pad-meta { margin-top: 0; }
  .visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  h1, h2, p { margin: 0; }
  h1 { font-size: clamp(1.45rem, 3.5vw, 1.9rem); line-height: 1.2; letter-spacing: -.02em; overflow-wrap: anywhere; }
  h2 { font-size: 1.05rem; letter-spacing: -.015em; }
  .pad-meta { display: flex; flex-wrap: wrap; gap: .35rem .75rem; margin-top: .55rem; color: var(--muted); font-size: .84rem; }
  .pad-mode { display: inline-flex; align-items: center; gap: .4rem; }
  .pad-mode svg { width: .9rem; height: .9rem; }
  .pad-mode.encrypted { color: var(--accent); font-weight: 650; }
  #expires-at { border-inline-start: 1px solid var(--border); padding-inline-start: .75rem; }

  .workspace-toolbar, .workspace-tabs, .transfer-notice { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem .6rem; }
  .workspace-toolbar { justify-content: space-between; margin-bottom: .75rem; }
  .workspace-actions { gap: .25rem; }
  .workspace-tabs [role="tab"][aria-selected="true"] { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); }
  .transfer-notice { justify-content: space-between; padding: .25rem .6rem; margin-bottom: .65rem; background: var(--panel); border-radius: .25rem; font-size: .875rem; }
  .card, .access-panel { min-width: 0; background: var(--surface); border: 1px solid var(--border); border-radius: .375rem; }
  .note-card { overflow: hidden; isolation: isolate; }
  #note .cm-editor { background: var(--surface); }
  #note[data-font-size="small"] { --note-font-size: .84rem; }
  #note[data-font-size="large"] { --note-font-size: 1.15rem; }
  #note .cm-scroller { font: var(--note-font-size, .96rem)/1.5 "IBM Plex Mono", ui-monospace, "DejaVu Sans Mono", monospace; }
  #note .note-link { color: var(--accent); text-decoration: underline; cursor: pointer; }
  #note .cm-content[contenteditable="true"] .note-link { cursor: text; }
  @media (pointer: coarse) { #note .cm-content[contenteditable="true"] .note-link { cursor: pointer; } }
  .note-card:focus-within { outline: 2px solid var(--accent); outline-offset: 1px; }
  #note .cm-editor.cm-focused, #note .cm-content:focus-visible { outline: none; }
  #note .cm-placeholder { color: var(--muted); }
  .remote-cursor { display: inline; position: relative; border-left: 2px solid var(--cursor); margin-inline: -1px; pointer-events: none; }
  .remote-cursor-name { position: absolute; z-index: 1; inset-block-end: 100%; inset-inline-start: -2px; max-inline-size: 10rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; background: var(--surface); color: var(--fg); border: 1px solid var(--cursor); border-radius: 3px; padding: 0 .25rem; font: 600 .7rem/1.2 system-ui, sans-serif; }
  .remote-cursor::before { content: ""; position: absolute; top: -.1em; left: -2px; width: 5px; height: 4px; background: var(--cursor); border-radius: 1px; }
  .workspace-footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .3rem 1rem; min-height: 2.65rem; align-items: center; padding: .45rem 0; color: var(--muted); font-size: .8rem; }
  #sync-status { display: inline-flex; align-items: center; gap: .45rem; }
  #sync-status svg { flex: none; width: 1.15rem; height: 1.15rem; }
  #sync-status[data-state="pending"], #expires-at[data-level="hours"] { color: var(--warning); }
  #sync-status[data-state="reconnecting"], #expires-at[data-level="minutes"] { color: var(--urgent); }
  #expires-at[data-level="critical"] { color: var(--error); }
  #quick-expiry { padding: 0; min-height: 0; font: inherit; color: inherit; }
  .ttl-choices { display: flex; flex-wrap: wrap; gap: .5rem; }
  @keyframes syncing { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: no-preference) {
    #sync-status[data-state="saving"] svg { animation: syncing 1s linear infinite; }
  }
  #sync-status[data-state="live"] { color: var(--positive); }
  #sync-status[data-state="error"] { color: var(--error); }

  .files-body { padding: clamp(.75rem, 2.5vw, 1.5rem); }
  .drop-zone {
    width: 100%; min-height: clamp(8rem, 20vh, 11rem); display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: .25rem; padding: 1rem; margin-bottom: 1.25rem;
    border: 1px dashed var(--border-strong); border-radius: .45rem; background: var(--panel);
  }
  .drop-zone svg { width: 1.4rem; height: 1.4rem; color: var(--accent); margin-bottom: .25rem; }
  .drop-zone-title { font-size: 1rem; }
  .drop-zone-hint, .files-empty { color: var(--muted); font-size: .875rem; font-weight: 400; }
  .drop-zone:hover:not(:disabled), .drop-zone.is-dragging { border-color: var(--accent); background: var(--accent-soft); }
  .drop-zone.is-dragging { outline: 2px solid var(--accent); outline-offset: -2px; }
  .files-empty { padding: .5rem 0; text-align: center; }
  #attachments, #attachment-uploads, .account-list { list-style: none; margin: 0; padding: 0; }
  #file-selection, .file-heading { display: flex; align-items: center; gap: .75rem; min-width: 0; }
  #file-selection { flex-wrap: wrap; margin-block-end: .75rem; font-size: .875rem; }
  #selected-count, #zip-warning { color: var(--muted); }
  #file-selection input, .file-select { width: 1.1rem; height: 1.1rem; flex: none; accent-color: var(--accent); cursor: pointer; }
  #attachments li:has(.file-select:checked) { background: var(--accent-soft); border-color: var(--accent); }
  #attachments { display: grid; gap: .65rem; }
  #attachments li {
    display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center;
    gap: .75rem 1rem; min-height: 5.5rem; padding: .85rem 1rem; border: 1px solid var(--border); border-radius: .375rem;
  }
  #attachment-uploads li {
    display: grid; grid-template-columns: minmax(0, 1fr) minmax(2.5rem, 4rem) auto; align-items: center;
    gap: .3rem; padding: .6rem .1rem; border-bottom: 1px solid var(--border);
  }
  .file-info { min-width: 0; }
  .attachment-name { display: block; font-weight: 600; overflow-wrap: anywhere; }
  .attachment-size { display: block; color: var(--muted); font-size: .85rem; overflow-wrap: anywhere; }
  .file-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: .4rem; }
  #attachment-uploads:not(:empty) { margin-bottom: .65rem; }
  #attachment-uploads progress { width: 100%; accent-color: var(--accent); }
  .file-action { min-height: 2.75rem; padding-inline: .8rem; }
  .file-download { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }
  .file-remove:hover:not(:disabled) { color: var(--error); }
  .attachment-error, .form-error, #sync-error { color: var(--error); font-size: .875rem; margin-top: .6rem; overflow-wrap: anywhere; }
  #sync-error { margin: 0 0 1rem; }
  #copy-status:not(:empty) { font-size: .84rem; color: var(--muted); }

  .access-panel { padding: 1rem; margin-bottom: 1rem; }
  .access-panel p { margin-top: .35rem; }
  .access-panel form { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin-top: .75rem; }
  #key-input { width: min(100%, 25rem); }
  #pin-input { width: 9rem; }
  input:not([type="checkbox"]), select {
    min-width: 0; min-height: 2.5rem; background: var(--surface); border: 1px solid var(--border-strong); border-radius: .45rem; padding: .4rem .6rem;
  }

  dialog { width: min(30rem, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); border: 1px solid var(--border); border-radius: .375rem; padding: 1.15rem; background: var(--surface); color: var(--fg); }
  dialog::backdrop { background: rgb(20 15 19 / 56%); }
  .dialog-head { display: flex; align-items: center; justify-content: space-between; gap: .5rem; margin-bottom: .75rem; }
  dialog h2 { font-size: 1.25rem; }
  dialog p { font-size: .9rem; color: var(--muted); }
  dialog .form-error { color: var(--error); }
  .dialog-actions { display: flex; flex-wrap: wrap; gap: .5rem; justify-content: flex-end; margin-top: 1rem; }
  #reference-picker { width: min(34rem, calc(100vw - 2rem)); max-height: min(34rem, calc(100dvh - 2rem)); }
  #reference-picker[data-anchored] { position: fixed; inset: auto; margin: 0; }
  #reference-picker[data-anchored]::backdrop { background: transparent; }
  .reference-picker-controls, #reference-unlock { display: grid; gap: .55rem; }
  .reference-filters { display: flex; flex-wrap: wrap; gap: .35rem; }
  .reference-filters button[aria-pressed="true"] { background: var(--accent-soft); border-color: var(--accent); }
  #reference-results { display: grid; gap: .25rem; overflow: auto; max-height: min(22rem, 45dvh); }
  #reference-results h3 { font-size: .85rem; margin: .4rem 0 0; color: var(--muted); }
  #reference-results button { text-align: left; white-space: normal; overflow-wrap: anywhere; min-height: 2.5rem; }
  #reference-results button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  @media (pointer: coarse), (max-width: 600px) {
    #reference-picker { width: calc(100vw - 1rem); max-height: calc(100dvh - 1rem); }
    #reference-results { max-height: 45dvh; }
  }
  #new-pad-form { display: grid; gap: .8rem; }
  #new-pad-form label { display: grid; gap: .3rem; font-size: .875rem; font-weight: 600; }
  #new-pad-form .new-pad-encrypted { display: flex; align-items: flex-start; gap: .6rem; padding: .65rem; background: var(--panel); border-radius: .45rem; }
  .new-pad-encrypted input { accent-color: var(--accent); margin: .3rem 0 0; }
  .new-pad-encrypted small { display: block; font-weight: 400; color: var(--muted); }
  #guest-link-dialog, #new-pad-dialog, #pad-qr-dialog, #space-access-dialog { width: min(34rem, calc(100vw - 2rem)); }
  #space-access-requests { margin-block-end: 1rem; }
  #space-access-requests h3 { margin: 0 0 .5rem; font-size: 1rem; }
  #space-access-request-list li { display: grid; gap: .45rem; padding: .6rem 0; }
  .request-actions { display: flex; flex-wrap: wrap; gap: .4rem; }
  #space-access-form { display: grid; gap: .7rem; }
  #space-access-form label { display: grid; gap: .25rem; }
  #space-access-form button { justify-self: start; }
  #space-access-status { margin-block: .65rem; }
  #space-access-status:empty { margin: 0; }
  .access-toast { position: fixed; z-index: 10; inset-inline-end: 1rem; inset-block-start: 1rem; display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; max-inline-size: calc(100vw - 2rem); padding: .65rem; background: var(--surface); border: 1px solid var(--accent); border-radius: .35rem; box-shadow: 0 .25rem 1rem #0003; }
  #reference-toast { inset-block-start: auto; inset-block-end: 1rem; }
  .request-count { min-inline-size: 1.4em; padding-inline: .25em; border-radius: 1em; background: var(--accent); color: var(--on-accent); text-align: center; }
  .account-list { max-height: 45vh; overflow-y: auto; }
  .account-list li { display: flex; align-items: center; justify-content: space-between; gap: .5rem; border-bottom: 1px solid var(--border); padding: .4rem .25rem; }
  #recent-section > summary { cursor: pointer; padding-block: .6rem; font-weight: 600; }
  .favorite-star { padding: .2rem; min-width: 2rem; font-size: 1.3rem; line-height: 1.2; }
  .favorite-star[aria-pressed="true"] { color: var(--accent, currentColor); }
  .space-row-info .favorite-star { margin-inline-end: .3rem; }
  .shared-spaces { margin-block-start: 1rem; border-top: 1px solid var(--border); }
  .shared-spaces h3 { font-size: 1rem; margin-block: .75rem .25rem; }
  #owned-spaces-list, #shared-spaces-list, .navigation-list { max-height: none; overflow: visible; }
  #owned-spaces-list li, #shared-spaces-list li, .navigation-list li {
    display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: .6rem;
  }
  .space-row-info { min-width: 0; overflow-wrap: anywhere; }
  .space-row-info > .start-marker, .space-row-info > .request-count { margin-inline-start: .35rem; }
  .space-row-info .my-pad-detail { margin-block-start: .2rem; }
  .space-guest-action, .space-row-info > a.request-count { display: inline-block; margin-top: .3rem; font-size: .85rem; }
  .space-row-menu .menu-items { max-width: min(15rem, calc(100vw - 5rem)); }
  .space-title { display: flex; align-items: center; position: relative; width: fit-content; max-width: 100%; }
  .space-title button { flex: none; padding: .3rem; min-height: 2rem; color: var(--muted); }
  .space-title button::after { content: ""; position: absolute; inset: 0; }
  .space-title:hover, .space-title:focus-within { color: var(--accent); }
  .compact .space-title h1 { font-size: 1.15rem; }
  .pad-head > div:first-child { min-width: 0; max-width: 100%; }
  #space-query, #switch-query { width: 100%; }
  #space-filters { display: flex; flex-wrap: wrap; gap: .35rem .85rem; font-size: .86rem; padding-bottom: .65rem; }
  #space-filters label { display: inline-flex; gap: .3rem; align-items: center; cursor: pointer; }
  #space-filters input { accent-color: var(--accent); margin: 0; }
  #space-switcher { width: min(36rem, calc(100vw - 1rem)); }
  #switch-results { overflow-y: auto; max-height: 52dvh; margin-block: .6rem; }
  #switch-results [role=option] { cursor: pointer; padding: .6rem .75rem; border-radius: .4rem; overflow-wrap: anywhere; }
  #switch-results [role=option]:hover { background: var(--panel); }
  #switch-results [aria-selected=true] { background: var(--accent-soft); box-shadow: inset 3px 0 var(--accent); }
  #switch-results small { display: block; color: var(--muted); }
  #switch-results strong { display: block; padding: .5rem .75rem .25rem; font-size: .82rem; color: var(--muted); }
  #switch-status:not(:empty), #space-empty { padding-block: .6rem; }
  @media (max-width: 36rem) {
    #space-switcher { margin: 5dvh auto auto; padding: .9rem; }
    #space-switcher input, #space-query { font-size: 1rem; }
    .switch-hint { display: none; }
  }
  .space-sort { display: flex; align-items: center; flex-wrap: wrap; gap: .35rem .65rem; padding-block: .55rem; }
  .spaces-section-title { margin: .75rem 0 0; font-size: 1rem; }
  #owned-spaces-list li .my-pad-detail:empty { display: none; }
  .account-list li > :first-child { min-width: 0; overflow-wrap: anywhere; }
  .navigation-list a { overflow-wrap: anywhere; }

  .pad-menu { position: relative; }
  .pad-menu summary { display: grid; place-items: center; min-width: 2.5rem; min-height: 2.5rem; list-style: none; border: 1px solid var(--border); border-radius: .25rem; background: var(--surface); cursor: pointer; }
  .pad-menu summary::-webkit-details-marker { display: none; }
  .menu-items { position: absolute; z-index: 3; inset-inline-end: 0; top: calc(100% + .4rem); width: max-content; max-width: calc(100vw - 2rem); padding: .3rem; border: 1px solid var(--border); border-radius: .25rem; background: var(--surface); box-shadow: 0 .2rem .65rem rgb(0 0 0 / 12%); }
  .menu-items button, .menu-items a { display: flex; justify-content: flex-start; width: 100%; border: 0; padding: .45rem .7rem; font-size: .875rem; color: var(--fg); }
  .menu-items a { text-decoration: none; border-radius: .25rem; }
  .menu-items a:hover { background: var(--panel); }
  .menu-items .danger, #owned-spaces-list .danger { color: var(--error); }
  #appearance-menu { z-index: 4; }
  #appearance-menu .menu-items { display: flex; align-items: center; gap: .5rem; padding-inline-end: .65rem; }
  #appearance-menu .menu-items button { width: auto; }
  #appearance-menu summary, .pad-head details[data-action-menu] > summary { padding-inline: .6rem; }
  #files-card.is-dragging { outline: 2px solid var(--accent); outline-offset: -2px; }
  #copy-status { min-height: 1.25em; text-align: end; color: var(--muted); font-size: .8rem; }
  #image-paste-fallback { margin-block-end: .5rem; }
  #image-paste-target { min-height: 2.75rem; margin-block-start: .3rem; padding: .5rem; border: 1px dashed var(--border-strong); border-radius: .25rem; }
  #image-paste-target:focus { outline: 2px solid var(--accent); }
  #image-paste-status { margin: 0 0 .65rem; color: var(--muted); font-size: .875rem; }
  .pad-notice { color: var(--muted); margin-bottom: .75rem; }
  .start-marker { display: inline-flex; align-items: center; gap: .3rem; width: fit-content; padding: .15rem .4rem; color: var(--accent); background: var(--accent-soft); border-radius: .25rem; font-size: .8rem; font-weight: 600; }
  .start-marker svg { width: .85rem; height: .85rem; }
  .menu-items hr { border: 0; border-top: 1px solid var(--border); margin: .25rem 0; }
  #note-view summary, #readable-export summary { display: flex; gap: .4rem; padding: .45rem .65rem; }
  .workspace-actions { flex: 1 1 25rem; min-width: 0; justify-content: flex-end; }
  #note-tools { position: relative; display: flex; flex-wrap: nowrap; gap: .2rem; width: 100%; justify-content: flex-end; min-width: 0; }
  .editor-direct-actions { display: flex; flex-wrap: nowrap; align-items: center; gap: .2rem; }
  #note-tools .editor-direct-actions > button, #note-tools .editor-direct-actions > details > summary, #editor-more > summary { width: 2.5rem; min-width: 2.5rem; min-height: 2.5rem; padding: .4rem; }
  .editor-direct-actions .editor-action-label { display: none; }
  .editor-direct-actions > #copy-note, .editor-direct-actions > #find-note { margin-inline-start: .25rem; border-inline-start: 1px solid var(--border); }
  #editor-more > .menu-items { max-height: min(65dvh, 30rem); overflow: auto; }
  #editor-more .menu-items details { position: static; }
  #editor-more .menu-items details > summary { display: flex; justify-content: flex-start; align-items: center; gap: .4rem; border: 0; font-size: .875rem; }
  #editor-more .menu-items details > .menu-items { position: static; width: auto; max-width: 100%; box-shadow: none; margin: .2rem 0; }
  #editor-more .menu-items label { white-space: normal; }
  #note-view .menu-items label { padding: .4rem .55rem; cursor: pointer; }
  #note-view .editor-font-option { display: grid; gap: .25rem; }
  #note-view input { accent-color: var(--accent); }
  #password-groups { display: block; color: var(--muted); margin-top: .5rem; font: .875rem ui-monospace, monospace; }
  .passphrase-actions { margin-top: .4rem; }
  #new-pad-expiry-summary { margin-inline-start: .5rem; color: var(--muted); }
  #share-secret-options { margin-bottom: .8rem; }
  #share-secret-warning { color: var(--muted); }
  #qr-status:empty { display: none; }
  .access-panel .passphrase-form { display: grid; justify-items: start; }
  .passphrase-form label:first-child { display: grid; gap: .25rem; width: min(100%, 25rem); }
  .checkbox-field { display: flex; align-items: center; gap: .35rem; }
  .pin-form { display: flex; flex-wrap: wrap; gap: .5rem; }
  .advanced-options { border: 1px solid var(--border); border-radius: .45rem; padding: .55rem .65rem; }
  .advanced-options summary { cursor: pointer; font-size: .875rem; }
  #new-pad-url-preview { overflow-wrap: anywhere; }
  .advanced-options label { margin-top: .6rem; }
  #new-pad-form small { font-weight: 400; color: var(--muted); }
  #ttl-form label { display: grid; gap: .3rem; }
  #guest-link-dialog input:not([type="checkbox"]) { display: block; width: 100%; box-sizing: border-box; }
  #guest-link-dialog > p + p { margin-block-start: .35rem; }
  #guest-link-state { font-weight: 600; margin-block-start: .65rem; }
  #guest-link-captured { color: var(--muted); font-size: .875rem; }
  #guest-link-active, #guest-link-form, #guest-link-confirm { margin-block-start: .8rem; }
  #guest-link-share, #guest-link-form { display: grid; gap: .5rem; }
  #guest-link-suggest { justify-self: start; }
  #guest-link-share .dialog-actions { justify-content: flex-start; margin-block-start: .15rem; }
  .guest-link-management { border-top: 1px solid var(--border); padding-block-start: .8rem; }
  #guest-link-confirm h3 { margin: 0 0 .35rem; font-size: 1rem; }
  #guest-link-feedback:not(:empty) { margin-block-start: .7rem; }
  #pad-qr, #guest-link-qr { display: block; width: min(280px, 100%); height: auto; margin: 0 auto .8rem; border-radius: .3rem; }
  #pad-qr-link { display: block; margin-bottom: .4rem; overflow-wrap: anywhere; font-size: .875rem; }
  #image-dialog { width: min(58rem, calc(100vw - 2rem)); }
  #image-title { overflow-wrap: anywhere; }
  #full-image { display: block; width: 100%; max-height: 67dvh; object-fit: contain; }
  #image-copy-status { align-self: center; margin-inline-end: auto; }
  #image-copy-status:empty { display: none; }
  .with-thumbnail { display: flex; align-items: center; gap: .85rem; }
  .file-description { min-width: 0; }
  .thumbnail-button { flex: none; padding: .2rem; width: 4.5rem; height: 3.75rem; overflow: hidden; background: var(--panel); }
  .thumbnail-button img { width: 100%; height: 100%; object-fit: contain; }
  .transfer-error { color: var(--error); font-size: .78rem; overflow-wrap: anywhere; }
  #attachment-uploads li.transfer-failed { grid-template-columns: minmax(0, 1fr) auto auto; }
  .shared-space-entry { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .4rem; padding: .65rem .25rem; border-bottom: 1px solid var(--border); }
  .my-pad-detail { display: block; color: var(--muted); font-size: .8rem; }
  .navigation-list .my-pad-info { min-width: 0; }

  @media (max-width: 46rem) {
    .topbar-inner, main { width: calc(100% - 2rem); }
    main { padding-top: 1.25rem; }
  }
  body { display: flex; flex-direction: column; min-height: 100vh; min-height: 100dvh; }
  main, .workspace { display: flex; flex: 1 0 auto; flex-direction: column; }
  .note-card, #note { display: flex; flex: 1 1 auto; flex-direction: column; }
  #note .cm-editor { flex: 1 1 auto; height: auto; min-height: min(13rem, var(--note-visible-height, 100dvh)); max-height: var(--note-visible-height, none); contain: size; }
  #note-status-bar { flex: none; }
  .space-history-actions { display: inline-flex; gap: .15rem; align-items: center; padding-inline-end: .4rem; border-inline-end: 1px solid var(--border); }
  @media (pointer: coarse) {
    .drop-zone-hint, #paste-image { display: none; }
  }
  .file-check:has(input[hidden]) { display: none; }
  @media (max-width: 50rem) {
    .topbar-inner { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
      grid-template-areas: "brand history home" "spaces appearance create"; gap: .2rem .35rem; padding-block: .35rem; }
    .topbar-inner > .actions { display: contents; }
    .brand-group { grid-area: brand; }
    .space-history-actions { grid-area: history; justify-self: center; padding: 0; border: 0; }
    .topbar .home-link { grid-area: home; justify-self: end; }
    .topbar [data-open-dialog="owned-spaces-dialog"] { grid-area: spaces; justify-self: start; }
    #appearance-menu { grid-area: appearance; justify-self: center; }
    .topbar .primary { grid-area: create; justify-self: end; }
    .topbar .account-name { grid-column: 1 / -1; max-inline-size: 100%; text-align: end; }
    .topbar .actions button { padding-inline: .35rem; }
    .topbar .actions > button { text-align: center; line-height: 1.2; min-width: 0; }
    .pad-head, .pad-head.compact { gap: .4rem; margin-bottom: .65rem; }
    main { padding-block: .6rem max(.5rem, env(safe-area-inset-bottom)); }
    #copy-status:empty { display: none; }
    .workspace-toolbar { margin-bottom: .4rem; }
    .pad-share-controls { max-width: 100%; }
    .pad-share-controls .actions { position: relative; gap: .35rem; }
    .pad-share-controls .pad-menu { position: static; }
    .pad-share-controls .menu-items { max-height: 55dvh; overflow-y: auto; }
    .file-actions { justify-content: flex-start; }
  }
  @media (max-width: 34rem) {
    .workspace-actions, #note-tools { width: 100%; }
    #note-tools { position: relative; column-gap: .25rem; }
    #note-view .menu-items, #readable-export .menu-items { max-width: calc(100vw - 2rem); }
    #files-tools { width: 100%; }
    #attachments li { grid-template-columns: minmax(0, 1fr); padding: .65rem; }
    .topbar-inner, main { width: calc(100% - 1.25rem); }
    .space-history-actions { grid-column: 1 / -1; }
    .topbar .primary svg { display: none; }
    .brand { gap: .25rem; }
    .pad-share-controls { width: 100%; }
    .pad-share-controls .actions > button { flex: 1 1 auto; padding-inline: .35rem; }
    .pad-share-controls .actions > details:not(#pad-menu) { flex: 1; }
    .pad-share-controls .actions > details:not(#pad-menu) summary { font-size: .875rem; }
    .workspace-tabs { width: 100%; gap: .35rem; }
    .workspace-tabs [role="tab"] { flex: 1; }
    .workspace-toolbar { gap: .3rem; }
    .editor-direct-actions > #note-view { position: static; }
    .editor-direct-actions > #note-view .menu-items { max-height: 55dvh; overflow-y: auto; }
    .editor-direct-actions { flex: 1; justify-content: space-around; }
    #files-tools button { flex: 1; }
    .file-actions > :is(button,a) { flex: 1 1 auto; padding-inline: .4rem; }
    .files-body { padding: .5rem; }
    #file-selection { gap: .4rem; }
    #file-selection button { flex: 1 1 auto; }
    #selected-count { margin-inline-start: auto; }
    dialog { padding: .8rem; overflow-wrap: anywhere; }
    dialog input, dialog select, dialog button { max-width: 100%; }
    dialog form, dialog label { min-width: 0; }
    .dialog-head .icon-button { flex: none; }
    .dialog-actions > button { flex: 1 1 auto; }
  }
  @media (pointer: coarse) {
    button, .file-action, .pad-menu summary, .checkbox-field, .home-link, .space-title button { min-height: 2.75rem; }
    #note-tools .editor-direct-actions > button, #note-tools .editor-direct-actions > details > summary,
    #editor-more > summary { min-height: 2.75rem; }
    .file-check { display: grid; place-items: center; min-width: 2.75rem; min-height: 2.75rem; margin-inline: -.5rem; }
    #quick-expiry { min-height: 2rem; }
    dialog input:not([type="checkbox"]), dialog select { font-size: 1rem; }
  }
  ${SMART_NOTE_CSS}
`;
