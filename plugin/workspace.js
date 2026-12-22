const $ = id => document.getElementById(id);
const io = window.arguments?.[0];
const plugin = io?.plugin;
const frame = $("board-frame");
const token = io?.token;
const panel = { _zhesstyToken: token, _zhesstyPayload: null };
let entries = [];
let selectedKey = null;
let frameReady = false;
let pending = null;

function message(text) { $("selection").textContent = text; }

function deliver() {
  if (!frameReady || !panel._zhesstyPayload) return;
  frame.contentWindow.postMessage({
    source: "zhessty-plugin", token, action: "open", payload: panel._zhesstyPayload,
  }, "*");
}

function choose(entry) {
  if (pending) return;
  const payload = {
    key: entry.annotationKey,
    attachmentID: entry.attachmentID,
    attachmentKey: entry.data.attachmentKey,
    libraryID: entry.libraryID,
    page: entry.page,
    annotationComment: entry.data.annotationComment || "",
    investigation: entry.data,
    ...(entry.free ? { free: true, parentItemID: entry.parentID, sourceLabel: entry.data.sourceLabel || entry.page } : {}),
  };
  pending = { payload, entry };
  message(`Opening ${entry.title} · ${entry.label}…`);
  if (frameReady) frame.contentWindow.postMessage({ source: "zhessty-plugin", token, action: "open", payload }, "*");
}

// A new study that is not tied to a PDF annotation (clipboard image, image file, typed FEN).
function loadFree(entry) {
  if (!entry?.payload) return;
  if (pending) { message("Still opening the previous study. Try again in a moment."); return; }
  const label = entry.payload.sourceLabel;
  pending = { payload: entry.payload, entry: { title: entry.title, label, noteKey: null } };
  message(`Opening a new study under ${entry.title} · ${label}…`);
  if (frameReady) frame.contentWindow.postMessage({
    source: "zhessty-plugin", token, action: "open", payload: entry.payload,
  }, "*");
}
window.zhesstyLoad = loadFree;

function render() {
  const list = $("list");
  list.replaceChildren();
  const needle = $("filter").value.trim().toLocaleLowerCase();
  const matches = entries.filter(entry =>
    `${entry.title} ${entry.label || entry.page} ${entry.opening || ""}`.toLocaleLowerCase().includes(needle));
  if (!matches.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = entries.length ? "No investigations match." : "No saved investigations found.";
    list.append(empty);
  }
  for (const entry of matches) {
    const card = document.createElement("div");
    card.className = `entry${selectedKey === entry.noteKey ? " selected" : ""}`;
    const title = document.createElement("strong");
    title.textContent = entry.title;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = `${entry.label} · ${entry.savedAt ? entry.savedAt.slice(0, 10) : "saved"}`;
    const opening = document.createElement("span");
    opening.className = "meta opening-meta";
    opening.textContent = entry.opening || "";
    opening.hidden = !entry.opening;
    const actions = document.createElement("div");
    actions.className = "actions";
    const analyse = document.createElement("button");
    analyse.type = "button";
    analyse.textContent = "Analyse here";
    analyse.addEventListener("click", () => choose(entry));
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = entry.free ? (entry.attachmentID ? "Open the book" : "Show in library") : "Open PDF at page";
    open.disabled = entry.free ? !(entry.attachmentID || entry.parentID) : !entry.attachmentID;
    open.addEventListener("click", async () => {
      try {
        const exact = await plugin.openInvestigationPage(entry);
        if (!exact && !entry.free) message("PDF opened. The original annotation is unavailable, so Zotero could not jump to its exact page.");
      }
      catch (error) { message(`Could not open PDF: ${error.message || error}`); }
    });
    actions.append(analyse, open);
    card.append(title, meta, opening, actions);
    list.append(card);
  }
}

async function refresh() {
  try {
    entries = await plugin.listInvestigations();
    render();
    if (selectedKey && !entries.some(entry => entry.noteKey === selectedKey)) selectedKey = null;
    if (!selectedKey) message(`${entries.length} saved investigation${entries.length === 1 ? "" : "s"}. Choose one to analyse.`);
  } catch (error) {
    message(`Could not list investigations: ${error.message || error}`);
  }
}

window.addEventListener("message", event => {
  if (event.data?.source !== "zhessty-panel" || event.data.token !== token) return;
  if (event.data.action === "ready") {
    frameReady = true;
    if (pending) frame.contentWindow.postMessage({
      source: "zhessty-plugin", token, action: "open", payload: pending.payload,
    }, "*");
    else deliver();
  } else if (event.data.action === "save") {
    if (!panel._zhesstyPayload) return;
    plugin.saveInvestigation(panel, frame, event.data.payload);
  } else if (event.data.action === "close") {
    window.close();
  } else if (event.data.action === "workspace") {
    window.focus();
  } else if (event.data.action === "updated") {
    void refresh();
  } else if (event.data.action === "open-result" && pending) {
    if (event.data.accepted) {
      panel._zhesstyPayload = pending.payload;
      selectedKey = pending.entry.noteKey;
      message(`${pending.entry.title} · ${pending.entry.label} — save ${pending.entry.noteKey ? "updates its" : "creates a"} Zotero note.`);
      render();
    } else {
      message("Kept the current unsaved investigation. Save it before switching.");
    }
    pending = null;
  }
});

if (!plugin || !token) {
  message("Zhessty could not connect to Zotero. Reopen this window from Tools.");
} else {
  // Resource pages inside chrome dialogs do not always deliver their ready
  // postMessage across the privileged compartment. The iframe load event
  // provides a second handoff path.
  frame.addEventListener("load", () => {
    frameReady = true;
    if (pending) frame.contentWindow.postMessage({
      source: "zhessty-plugin", token, action: "open", payload: pending.payload,
    }, "*");
    else deliver();
  });
  frame.src = `chrome://zhessty/content/panel.html?workspace=1#${encodeURIComponent(token)}`;
  $("refresh").addEventListener("click", refresh);
  $("export-pgn").addEventListener("click", async () => {
    const result = await plugin.exportAllPGN(window);
    if (result) message(`Exported ${result.count} stud${result.count === 1 ? "y" : "ies"} to ${result.path}${result.skipped ? ` (${result.skipped} older note${result.skipped === 1 ? "" : "s"} without PGN skipped)` : ""}.`);
  });
  $("new-clipboard").addEventListener("click", () => void plugin.newFromImage("clipboard", window));
  $("new-file").addEventListener("click", () => void plugin.newFromImage("file", window));
  $("new-blank").addEventListener("click", () => void plugin.newFromImage("blank", window));
  if (io.entry) loadFree(io.entry);
  $("filter").addEventListener("input", render);
  void refresh();
}
