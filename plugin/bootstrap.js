var Zhessty = {
  id: "zhessty@utkubilen.de",
  rootURI: null,
  resourceHandler: null,
  chromeHandle: null,
  menuItems: [],
  workspaceWindow: null,
  hooks: [],
  panels: new Map(),

  async startup(data) {
    this.rootURI = data.rootURI;
    this.resourceHandler = Cc["@mozilla.org/network/protocol;1?name=resource"]
      .getService(Ci.nsISubstitutingProtocolHandler);
    this.resourceHandler.setSubstitutionWithFlags(
      "zhessty",
      Services.io.newURI(this.rootURI + "content/"),
      this.resourceHandler.ALLOW_CONTENT_ACCESS
    );
    this.chromeHandle = Cc["@mozilla.org/addons/addon-manager-startup;1"]
      .getService(Ci.amIAddonManagerStartup)
      .registerChrome(Services.io.newURI(this.rootURI + "manifest.json"),
        [["content", "zhessty", "content/"]]);
    await Zotero.initializationPromise;
    this.addToAllWindows();
    this.register("createViewContextMenu", ({ reader, append }) => {
      if (reader?.type === "epub") {
        append({
          label: "Open diagram in Zhessty",
          onCommand: () => void this.openEpubDiagram(reader, true),
        });
      }
      append({
        label: "Open clipboard image in Zhessty",
        onCommand: () => void this.newFromImage("clipboard"),
      });
    });
    this.register("createAnnotationContextMenu", ({ reader, params, append }) => {
      if (params.ids?.length !== 1) return;
      const attachment = Zotero.Items.get(reader.itemID);
      const annotation = attachment ? Zotero.Items.getByLibraryAndKey(attachment.libraryID, params.ids[0]) : null;
      const ours = annotation && (annotation.annotationType === "image"
        || annotation.annotationComment?.startsWith("♞ Zhessty study"));
      if (!ours) return;
      append({
        label: "Open diagram in Zhessty",
        onCommand: () => void this.openAnnotation(reader, params.ids[0]),
      });
    });
    // Selected book text ("12.Nf3 Bb7 13.Qe2 (13.c4!?)") can be played on the open board.
    this.register("renderTextSelectionPopup", ({ reader, doc, params, append }) => {
      const panel = this.panels.get(reader);
      const text = params?.annotation?.text || "";
      if (!panel?.isConnected || !/[a-h][1-8]/.test(text)) return;
      const button = doc.createElement("button");
      button.textContent = "♞ Play in Zhessty";
      button.title = "Play the selected moves on the Zhessty board, from the selected position";
      button.style.cssText = "display:block;width:100%;margin:4px 0 0;padding:4px 8px;font:inherit;cursor:pointer";
      button.addEventListener("click", () => {
        panel.querySelector("iframe").contentWindow.postMessage({
          source: "zhessty-plugin", token: panel._zhesstyToken, action: "play-text", payload: { text },
        }, "*");
      });
      append(button);
    });
    // Remember which image in an EPUB was right-clicked.
    this.register("renderToolbar", ({ reader }) => void this.watchEpub(reader));
    for (const reader of Zotero.Reader._readers || []) void this.watchEpub(reader);
  },

  register(type, handler) {
    Zotero.Reader.registerEventListener(type, handler, this.id);
    this.hooks.push([type, handler]);
  },

  addMenuItem(win) {
    const popup = win?.document?.getElementById("menu_ToolsPopup");
    if (!popup) return;
    const doc = win.document;
    // Replace anything left by a previous version (old top-level items or an old submenu).
    for (const id of ["zhessty-menu", "zhessty-workspace-menu", "zhessty-epub-menu", "zhessty-clipboard-menu", "zhessty-export-menu"]) {
      doc.getElementById(id)?.remove();
    }
    const menu = doc.createXULElement("menu");
    menu.id = "zhessty-menu";
    menu.setAttribute("label", "Zhessty");
    const submenu = doc.createXULElement("menupopup");
    menu.append(submenu);
    const add = (id, label, run) => {
      const item = doc.createXULElement("menuitem");
      item.id = id;
      item.setAttribute("label", label);
      item.addEventListener("command", run);
      submenu.append(item);
    };
    add("zhessty-workspace-menu", "Workspace", () => this.openWorkspace());
    submenu.append(doc.createXULElement("menuseparator"));
    add("zhessty-epub-menu", "Diagram on this EPUB Page", () => void this.openEpubDiagram(null, false));
    add("zhessty-clipboard-menu", "Diagram from Clipboard Image", () => void this.newFromImage("clipboard"));
    submenu.append(doc.createXULElement("menuseparator"));
    add("zhessty-export-menu", "Export All Studies as PGN…", () => void this.exportFromMenu());
    popup.appendChild(menu);
    this.menuItems.push(menu);
  },

  async exportFromMenu() {
    const result = await this.exportAllPGN(null);
    if (result) {
      Services.prompt.alert(Zotero.getMainWindow(), "Zhessty",
        `Exported ${result.count} stud${result.count === 1 ? "y" : "ies"} to ${result.path}`
        + (result.skipped ? `\n(${result.skipped} older note${result.skipped === 1 ? "" : "s"} without PGN skipped.)` : ""));
    }
  },

  addToAllWindows() {
    for (const win of Zotero.getMainWindows?.() || [Zotero.getMainWindow()]) {
      if (win?.ZoteroPane) this.addMenuItem(win);
    }
  },

  onMainWindowLoad(win) {
    this.addMenuItem(win);
  },

  openWorkspace(entry = null) {
    if (this.workspaceWindow && !this.workspaceWindow.closed) {
      this.workspaceWindow.focus();
      if (entry) this.workspaceWindow.zhesstyLoad?.(entry);
      return;
    }
    this.workspaceWindow = Zotero.getMainWindow().openDialog(
      "chrome://zhessty/content/workspace.html",
      "zhessty-workspace",
      "chrome,centerscreen,resizable,width=1220,height=860",
      { plugin: this, token: Services.uuid.generateUUID().toString(), entry }
    );
  },

  // ---- Diagrams from any source (EPUB, web page, scan, photo): an image ----

  /** The library item a new study should be filed under, from the selection or the open reader. */
  resolveTarget() {
    const win = Zotero.getMainWindow();
    const tabs = win.Zotero_Tabs;
    let item = null;
    let reader = null;
    if (tabs?.selectedType === "reader") {
      reader = Zotero.Reader.getByTabID(tabs.selectedID) || null;
      item = reader ? Zotero.Items.get(reader.itemID) : null;
    } else {
      item = win.ZoteroPane?.getSelectedItems?.()[0] || null;
    }
    if (!item) return null;
    let attachment = null;
    if (item.isAttachment()) {
      attachment = item;
      item = item.parentItemID ? Zotero.Items.get(item.parentItemID) : null;
    }
    if (item && !item.isRegularItem()) return null;
    return { parent: item, attachment, reader, libraryID: (item || attachment).libraryID };
  },

  async readClipboardImage() {
    const clip = Services.clipboard;
    const toDataURI = (stream, mime) => {
      const binary = Cc["@mozilla.org/binaryinputstream;1"].createInstance(Ci.nsIBinaryInputStream);
      binary.setInputStream(stream);
      const bytes = binary.readByteArray(binary.available());
      let text = "";
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.slice(i, i + 0x8000));
      return `data:${mime};base64,${Zotero.getMainWindow().btoa(text)}`;
    };
    // Which flavour is offered depends on the platform: try the native image, then encoded images.
    for (const flavor of ["application/x-moz-nativeimage", "image/png", "image/jpeg"]) {
      if (!clip.hasDataMatchingFlavors([flavor], clip.kGlobalClipboard)) continue;
      const trans = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
      trans.init(null);
      trans.addDataFlavor(flavor);
      clip.getData(trans, clip.kGlobalClipboard);
      const data = {};
      trans.getTransferData(flavor, data);
      if (!data.value) continue;
      if (flavor === "application/x-moz-nativeimage") {
        const container = data.value.QueryInterface(Ci.imgIContainer);
        return toDataURI(Cc["@mozilla.org/image/tools;1"].getService(Ci.imgITools).encodeImage(container, "image/png"), "image/png");
      }
      return toDataURI(data.value.QueryInterface(Ci.nsIInputStream), flavor);
    }
    return null;
  },

  async readImageFile(parentWindow) {
    const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
    const picker = new FilePicker();
    picker.init(parentWindow || Zotero.getMainWindow(), "Choose a chess diagram image", picker.modeOpen);
    picker.appendFilters(picker.filterImages);
    if ((await picker.show()) !== picker.returnOK) return null;
    const path = picker.file;
    const types = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };
    const mime = types[String(path).split(".").pop().toLowerCase()];
    if (!mime) throw new Error("Choose a PNG, JPEG, GIF, WebP or BMP image.");
    return { dataURI: await Zotero.File.generateDataURI(path, mime), name: PathUtils.filename(path) };
  },

  // ---- EPUB: pick the diagram on the page, study it beside the page ----

  /** Pure: the index of the image to use, from client rects, or -1. */
  chooseVisibleImage(candidates, viewport) {
    let best = -1;
    let bestArea = 0;
    for (const c of candidates) {
      if (c.width < 60 || c.height < 60) continue;
      const w = Math.min(c.left + c.width, viewport.width) - Math.max(c.left, 0);
      const h = Math.min(c.top + c.height, viewport.height) - Math.max(c.top, 0);
      if (w <= 0 || h <= 0) continue;
      const area = w * h;
      if (area >= 0.25 * c.width * c.height && area > bestArea) { best = c.index; bestArea = area; }
    }
    return best;
  },

  async watchEpub(reader) {
    try {
      if (!reader || reader.type !== "epub") return;
      await reader._initPromise;
      const view = reader._internalReader?._primaryView;
      if (!view?._iframe) return;
      const attach = () => {
        const doc = view._iframeDocument;
        if (!doc || doc.__zhesstyWatched) return;
        doc.__zhesstyWatched = true;
        doc.addEventListener("contextmenu", event => {
          const el = event.target?.closest?.("img");
          this.lastEpubTarget = el ? { reader, el, time: Date.now() } : null;
        }, true);
      };
      attach();
      view._iframe.addEventListener("load", attach);
    } catch (error) {
      Zotero.logError(error);
    }
  },

  imageToDataURI(doc, img) {
    const scale = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = doc.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  },

  async openEpubDiagram(reader, preferClicked = false) {
    try {
      if (!reader) {
        const tabs = Zotero.getMainWindow().Zotero_Tabs;
        reader = tabs?.selectedType === "reader" ? Zotero.Reader.getByTabID(tabs.selectedID) : null;
      }
      if (!reader || reader.type !== "epub") throw new Error("Open an EPUB in the Zotero reader first.");
      await reader._initPromise;
      const view = reader._internalReader?._primaryView;
      const doc = view?._iframeDocument;
      if (!doc) throw new Error("The EPUB page is not ready yet. Try again in a moment.");
      let img = null;
      const clicked = this.lastEpubTarget;
      if (preferClicked && clicked?.reader === reader && Date.now() - clicked.time < 20000 && clicked.el.isConnected) img = clicked.el;
      if (!img) {
        const all = [...doc.querySelectorAll("img")];
        const view_ = doc.defaultView;
        const index = this.chooseVisibleImage(all.map((el, i) => {
          const r = el.getBoundingClientRect();
          return { index: i, left: r.left, top: r.top, width: r.width, height: r.height };
        }), { width: view_.innerWidth, height: view_.innerHeight });
        img = index >= 0 ? all[index] : null;
      }
      if (!img) throw new Error("No diagram is visible on this page. Scroll so the diagram is on screen, or screenshot it and use \"Diagram from Clipboard Image\".");
      const dataURI = this.imageToDataURI(doc, img);
      const range = doc.createRange();
      range.selectNode(img);
      const located = view.getAnnotationFromRange(range, "note", "#ffd400");
      if (!located?.position) throw new Error("Zotero could not locate this image in the book.");
      const attachment = Zotero.Items.get(reader.itemID);
      const parent = attachment.parentItemID ? Zotero.Items.get(attachment.parentItemID) : null;
      const base = {
        free: true,
        parentItemID: parent?.id || null,
        attachmentID: attachment.id,
        attachmentKey: attachment.key,
        libraryID: attachment.libraryID,
        annotationComment: "",
        locator: { position: located.position, sortIndex: located.sortIndex, pageLabel: located.pageLabel || "" },
      };
      // Already studied this diagram? Reopen that study instead of starting another.
      for (const entry of await this.listInvestigations()) {
        const annotationKey = entry.free && entry.data.locationAnnotationKey;
        if (!annotationKey || entry.libraryID !== attachment.libraryID) continue;
        const annotation = Zotero.Items.getByLibraryAndKey(entry.libraryID, annotationKey);
        let value = null;
        try { value = JSON.parse(annotation?.annotationPosition || "null")?.value; } catch { /* ignore */ }
        if (value && value === located.position.value) {
          this.showPanel(reader, {
            ...base, key: entry.annotationKey, page: entry.data.sourceLabel || "EPUB diagram",
            sourceLabel: entry.data.sourceLabel || "EPUB diagram", locationAnnotationKey: annotationKey,
            dataURI, investigation: entry.data,
          });
          return;
        }
      }
      this.showPanel(reader, {
        ...base,
        key: `ZH${Zotero.Utilities.randomString(8, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789")}`,
        page: "EPUB diagram", sourceLabel: "EPUB diagram", dataURI, investigation: null,
      });
    } catch (error) {
      Zotero.logError(error);
      Services.prompt.alert(Zotero.getMainWindow(), "Zhessty", String(error.message || error));
    }
  },

  /** A note annotation at the diagram, so the study can be found from the page again. */
  async createLocationAnnotation(attachment, locator, studyKey) {
    const annotation = new Zotero.Item("annotation");
    annotation.libraryID = attachment.libraryID;
    annotation.parentID = attachment.id;
    annotation.annotationType = "note";
    annotation.annotationComment = "♞ Zhessty study: right-click this annotation → Open diagram in Zhessty";
    annotation.annotationColor = "#ffd400";
    annotation.annotationPageLabel = locator.pageLabel || "";
    annotation.annotationSortIndex = locator.sortIndex;
    annotation.annotationPosition = JSON.stringify(locator.position);
    await annotation.saveTx();
    return annotation;
  },

  /** kind: "clipboard" | "file" | "blank" */
  async newFromImage(kind, parentWindow = null) {
    try {
      const target = this.resolveTarget();
      if (!target) throw new Error("Select a book or paper in your Zotero library (or open it in a reader tab) so the study can be saved under it.");
      if (!Zotero.Libraries.get(target.libraryID)?.editable) throw new Error("This Zotero library is read-only.");
      let dataURI = "";
      let sourceLabel = "typed position";
      if (kind === "clipboard") {
        dataURI = await this.readClipboardImage();
        if (!dataURI) throw new Error("There is no image on the clipboard. Copy or screenshot the diagram first (on macOS: Control + Command + Shift + 4).");
        sourceLabel = "image from clipboard";
      } else if (kind === "file") {
        const file = await this.readImageFile(parentWindow);
        if (!file) return;
        dataURI = file.dataURI;
        sourceLabel = `image ${file.name}`;
      }
      const key = `ZH${Zotero.Utilities.randomString(8, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789")}`;
      const title = target.parent?.getField("title") || target.attachment?.getField("title") || "Standalone item";
      const payload = {
        free: true,
        key,
        dataURI,
        page: sourceLabel,
        sourceLabel,
        parentItemID: target.parent?.id || null,
        attachmentID: target.attachment?.id || null,
        attachmentKey: target.attachment?.key || null,
        libraryID: target.libraryID,
        annotationComment: "",
        investigation: null,
      };
      // Beside the page when reading; in the workspace otherwise.
      if (target.reader && !parentWindow) this.showPanel(target.reader, payload);
      else this.openWorkspace({ free: true, title, payload });
    } catch (error) {
      Zotero.logError(error);
      Services.prompt.alert(parentWindow || Zotero.getMainWindow(), "Zhessty", String(error.message || error));
    }
  },

  async listInvestigations() {
    const ids = await Zotero.DB.columnQueryAsync(
      "SELECT itemID FROM itemNotes WHERE note LIKE ? AND itemID NOT IN (SELECT itemID FROM deletedItems)",
      ["%investigation-v1%"]
    );
    const entries = [];
    for (const id of ids) {
      const note = await Zotero.Items.getAsync(id);
      if (!note?.isNote?.()) continue;
      const html = note.getNote();
      if (!/zhessty-investigation-v1|zhess-investigation-v1/.test(html)) continue;
      const host = Zotero.getMainWindow().document.createElement("div");
      host.innerHTML = html;
      const pre = host.querySelector("pre[data-zhessty-investigation], pre[data-zhess-investigation]");
      if (!pre) continue;
      let data;
      try { data = JSON.parse(pre.textContent.trim()); }
      catch (error) { Zotero.logError(error); continue; }
      if (!this.isInvestigation(data)) continue;
      let attachment = null;
      if (data.attachmentKey) attachment = await Zotero.Items.getByLibraryAndKeyAsync(note.libraryID, data.attachmentKey);
      else if (data.attachmentID) attachment = await Zotero.Items.getAsync(data.attachmentID);
      const parentID = attachment?.parentID || note.parentID || null;
      const parent = parentID ? await Zotero.Items.getAsync(parentID) : null;
      const title = parent?.getField("title") || attachment?.getField("title") || "Standalone item";
      entries.push({
        noteID: note.id, noteKey: note.key, title, page: data.page || "?",
        free: !!data.free, parentID,
        label: data.free ? (data.sourceLabel || data.page || "image") : `PDF page ${data.page || "?"}`,
        savedAt: data.savedAt || "", attachmentID: attachment?.id || null,
        opening: data.opening ? `${data.opening.eco} ${data.opening.name}` : "",
        annotationKey: data.annotationKey, libraryID: note.libraryID,
        data,
      });
    }
    return entries.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  },

  /** All saved studies as one PGN text (variations and comments included), plus how many were skipped. */
  buildPgnExport(entries) {
    const games = [];
    let skipped = 0;
    for (const entry of entries) {
      const pgn = entry.data?.pgn;
      if (typeof pgn !== "string" || !pgn.includes("[FEN")) { skipped++; continue; }
      const event = `${entry.title} — ${entry.label}`.replace(/["\\\r\n]+/g, " ").replace(/\s+/g, " ").trim();
      games.push(pgn.replace(/^\[Event ".*"\]/m, `[Event "${event}"]`).trim());
    }
    return { text: games.length ? `${games.join("\n\n")}\n` : "", count: games.length, skipped };
  },

  async exportAllPGN(parentWindow = null) {
    try {
      const { text, count, skipped } = this.buildPgnExport(await this.listInvestigations());
      if (!count) throw new Error("There are no saved studies to export yet. Save a study first (older notes made before Zhessty stored PGN are skipped).");
      const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
      const picker = new FilePicker();
      picker.init(parentWindow || Zotero.getMainWindow(), "Export studies as PGN", picker.modeSave);
      picker.defaultString = "zhessty-studies.pgn";
      picker.appendFilter("PGN", "*.pgn");
      if ((await picker.show()) === picker.returnCancel) return null;
      let path = picker.file;
      if (!/\.pgn$/i.test(path)) path += ".pgn";
      await IOUtils.writeUTF8(path, text);
      return { count, skipped, path };
    } catch (error) {
      Zotero.logError(error);
      Services.prompt.alert(parentWindow || Zotero.getMainWindow(), "Zhessty", String(error.message || error));
      return null;
    }
  },

  async openInvestigationPage(entry) {
    if (entry.free) {
      if (entry.attachmentID && await Zotero.Items.getAsync(entry.attachmentID)) {
        const key = entry.data.locationAnnotationKey;
        const annotation = key ? await Zotero.Items.getByLibraryAndKeyAsync(entry.libraryID, key) : null;
        await Zotero.Reader.open(entry.attachmentID, annotation ? { annotationID: annotation.key } : undefined);
        return !!annotation;
      }
      if (entry.parentID) {
        Zotero.getMainWindow().ZoteroPane.selectItem(entry.parentID);
        return true;
      }
      throw new Error("The item this study belongs to is no longer available.");
    }
    if (!entry.attachmentID) throw new Error("The linked PDF is no longer available.");
    const attachment = await Zotero.Items.getAsync(entry.attachmentID);
    if (!attachment || attachment.libraryID !== entry.libraryID
      || (entry.data.attachmentKey && attachment.key !== entry.data.attachmentKey)) {
      throw new Error("The linked PDF has changed.");
    }
    const annotation = await Zotero.Items.getByLibraryAndKeyAsync(entry.libraryID, entry.annotationKey);
    const raw = annotation?.annotationPosition;
    let position = raw;
    if (typeof raw === "string") {
      try { position = JSON.parse(raw); }
      catch { position = null; }
    }
    const pageIndex = position?.pageIndex;
    if (Number.isInteger(pageIndex) && pageIndex >= 0) {
      await Zotero.Reader.open(attachment.id, { pageIndex });
      return true;
    } else {
      await Zotero.Reader.open(attachment.id);
      return false;
    }
  },

  /** Reopen the study a location annotation (made when saving an EPUB study) belongs to. */
  async openLocationStudy(reader, annotation, attachment) {
    const entry = (await this.listInvestigations()).find(e =>
      e.free && e.data.locationAnnotationKey === annotation.key && e.libraryID === attachment.libraryID);
    if (!entry) throw new Error("No Zhessty study is linked to this annotation.");
    const parent = attachment.parentItemID ? Zotero.Items.get(attachment.parentItemID) : null;
    this.showPanel(reader, {
      free: true, key: entry.annotationKey, page: entry.data.sourceLabel || "EPUB diagram",
      sourceLabel: entry.data.sourceLabel || "EPUB diagram", dataURI: "",
      parentItemID: parent?.id || null, attachmentID: attachment.id, attachmentKey: attachment.key,
      libraryID: attachment.libraryID, annotationComment: "", locationAnnotationKey: annotation.key,
      investigation: entry.data,
    });
  },

  async openAnnotation(reader, key) {
    try {
      const attachment = Zotero.Items.get(reader.itemID);
      const annotation = await Zotero.Items.getByLibraryAndKeyAsync(attachment.libraryID, key);
      if (annotation && annotation.annotationType !== "image" && annotation.annotationComment?.startsWith("♞ Zhessty study")) {
        await this.openLocationStudy(reader, annotation, attachment);
        return;
      }
      if (!annotation || annotation.annotationType !== "image" || annotation.parentID !== attachment.id) {
        throw new Error("Select a Zotero image annotation around a chess diagram.");
      }
      // Zotero keeps a PNG for every rendered image annotation. Regenerate it when missing.
      const path = Zotero.Annotations.getCacheImagePath(annotation);
      if (!(await IOUtils.exists(path))) {
        if (typeof reader.getAnnotationImage === "function") await reader.getAnnotationImage(key);
      }
      if (!(await IOUtils.exists(path))) {
        throw new Error("Zotero could not render this image annotation yet. Try again after a moment.");
      }
      const dataURI = await Zotero.File.generateDataURI(path, "image/png");
      let investigation = null;
      try {
        investigation = (await this.findInvestigation(attachment, annotation))?.data || null;
      } catch (error) {
        Zotero.logError(error);
        throw new Error("Could not check for a saved investigation. No panel opened to protect existing work.");
      }
      this.showPanel(reader, {
        dataURI,
        key,
        page: annotation.annotationPageLabel || "?",
        annotationID: annotation.id,
        attachmentID: attachment.id,
        attachmentKey: attachment.key,
        libraryID: attachment.libraryID,
        annotationComment: annotation.annotationComment || "",
        investigation,
      });
    } catch (error) {
      Zotero.logError(error);
      Services.prompt.alert(Zotero.getMainWindow(), "Zhessty", String(error.message || error));
    }
  },

  escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  buildInvestigationNoteHtml(data) {
    const esc = value => this.escapeHtml(value);
    const side = data.startFen.split(/\s+/)[1] === "b" ? "Black" : "White";
    const where = data.free ? esc(data.sourceLabel || "image") : `PDF page ${esc(data.page)}`;
    return `<p><strong>Zhessty investigation</strong> — ${where}</p>`
      + `<p>zhessty-investigation-v1 ${esc(data.annotationKey)}</p>`
      + `<p>Starting position (${side} to move): <code>${esc(data.startFen)}</code></p>`
      + (data.annotationComment ? `<p>Annotation comment (snapshot): ${esc(data.annotationComment)}</p>` : "")
      + `<p>PGN (variations and move comments):</p><pre>${esc(data.pgn)}</pre>`
      + `<p>Saved: ${esc(data.savedAt)}</p>`
      + `<pre data-zhessty-investigation="1">${esc(JSON.stringify(data))}</pre>`;
  },

  isInvestigation(data) {
    return (data?.zhessty === 1 || data?.zhess === 1) && !!data.annotationKey;
  },

  parseInvestigation(html, annotationKey, attachmentKey) {
    if (!html || !["zhessty", "zhess"].some(name =>
      html.includes(`${name}-investigation-v1 ${annotationKey}`))) return null;
    const doc = Zotero.getMainWindow()?.document;
    if (!doc) return null;
    const host = doc.createElement("div");
    host.innerHTML = html;
    const pres = [...host.querySelectorAll("pre")];
    const pre = pres.find(p => p.getAttribute("data-zhessty-investigation")
      || p.getAttribute("data-zhess-investigation"));
    if (!pre) throw new Error("Saved Zhessty note is missing its investigation data.");
    let data;
    try {
      data = JSON.parse(pre.textContent.trim());
    } catch (error) {
      throw new Error(`Saved Zhessty note is invalid: ${error.message}`);
    }
    if (!this.isInvestigation(data) || data.annotationKey !== annotationKey
      || (attachmentKey !== undefined && data.attachmentKey && data.attachmentKey !== attachmentKey)) {
      throw new Error("Saved Zhessty note does not match this annotation and PDF.");
    }
    return data;
  },

  async findInvestigation(attachment, annotation) {
    const annotationKey = annotation.key;
    let parent = null;
    const parentID = attachment.parentID || attachment.parentItemID;
    if (parentID) parent = await Zotero.Items.getAsync(parentID);
    if (!parent?.isRegularItem?.()) {
      const viaParentItem = attachment.parentItem;
      parent = viaParentItem?.isRegularItem?.() ? viaParentItem : null;
    }
    if (parent) {
      for (const id of parent.getNotes()) {
        const note = await Zotero.Items.getAsync(id);
        const data = note ? this.parseInvestigation(note.getNote(), annotationKey, attachment.key) : null;
        if (data) return { parent, note, data };
      }
      return { parent, note: null, data: null };
    }
    try {
      const search = new Zotero.Search();
      search.libraryID = attachment.libraryID;
      search.addCondition("note", "contains", annotationKey);
      for (const id of await search.search()) {
        const note = await Zotero.Items.getAsync(id);
        if (!note?.isNote?.()) continue;
        const data = this.parseInvestigation(note.getNote(), annotationKey, attachment.key);
        if (data) return { parent: null, note, data };
      }
    } catch (error) {
      throw error;
    }
    return { parent: null, note: null, data: null };
  },

  async findFreeInvestigation(libraryID, parent, annotationKey) {
    if (parent) {
      for (const id of parent.getNotes()) {
        const note = await Zotero.Items.getAsync(id);
        const data = note ? this.parseInvestigation(note.getNote(), annotationKey, undefined) : null;
        if (data) return { parent, note, data };
      }
      return { parent, note: null, data: null };
    }
    const search = new Zotero.Search();
    search.libraryID = libraryID;
    search.addCondition("note", "contains", annotationKey);
    for (const id of await search.search()) {
      const note = await Zotero.Items.getAsync(id);
      if (!note?.isNote?.()) continue;
      const data = this.parseInvestigation(note.getNote(), annotationKey, undefined);
      if (data) return { parent: null, note, data };
    }
    return { parent: null, note: null, data: null };
  },

  saveInvestigation(panel, frame, payload) {
    const respond = (action, body) => frame.contentWindow.postMessage(
      { source: "zhessty-plugin", token: panel._zhesstyToken, action, payload: body }, "*"
    );
    (async () => {
      try {
        const base = panel._zhesstyPayload;
        if (!base?.key || payload?.annotationKey !== base.key) {
          throw new Error("Save request does not match the open diagram.");
        }
        const free = !!base.free;
        let attachment = null;
        let annotation = null;
        let libraryID;
        if (free) {
          libraryID = base.libraryID;
          if (base.attachmentID) attachment = Zotero.Items.get(base.attachmentID) || null;
        } else {
          attachment = Zotero.Items.get(base.attachmentID);
          if (!attachment) throw new Error("The PDF attachment is no longer available.");
          annotation = await Zotero.Items.getByLibraryAndKeyAsync(attachment.libraryID, base.key);
          if (!annotation || annotation.annotationType !== "image" || annotation.parentID !== attachment.id) {
            throw new Error("The diagram annotation is no longer available.");
          }
          libraryID = attachment.libraryID;
        }
        if (!Zotero.Libraries.get(libraryID)?.editable) {
          throw new Error("This Zotero library is read-only.");
        }
        const startFen = String(payload.startFen || "").trim();
        if (startFen.split(/\s+/).length !== 6) throw new Error("The starting position is incomplete.");
        const tree = payload.tree;
        if (!tree || tree.id !== "root" || tree.san !== null) throw new Error("The move tree is invalid.");
        const seen = new Set();
        const stack = [tree];
        while (stack.length) {
          const node = stack.pop();
          if (!node || typeof node.id !== "string" || seen.has(node.id)
            || typeof node.comment !== "string" || !Array.isArray(node.children)
            || (node !== tree && (typeof node.san !== "string" || !/^[A-Za-z0-9x#+\-=O]+$/.test(node.san)))) {
            throw new Error("The move tree contains an invalid node.");
          }
          seen.add(node.id);
          if (seen.size > 10000) throw new Error("The move tree is too large.");
          stack.push(...node.children);
        }
        if (!seen.has(payload.currentNodeId)) throw new Error("The selected move does not exist.");
        if (typeof payload.pgn !== "string" || !payload.pgn.includes(`[FEN "${startFen}"]`)
          || payload.pgn.length > 200000) throw new Error("The investigation PGN is invalid.");
        let found;
        if (free) {
          const owner = base.parentItemID ? Zotero.Items.get(base.parentItemID) : null;
          if (base.parentItemID && !owner?.isRegularItem?.()) throw new Error("The item this study belongs to is no longer available.");
          found = await this.findFreeInvestigation(libraryID, owner, base.key);
        } else {
          found = await this.findInvestigation(attachment, annotation);
        }
        const parent = found.parent?.isRegularItem?.() ? found.parent : null;
        let note = found.note;
        let locationKey = free ? (found.data?.locationAnnotationKey || base.locationAnnotationKey || null) : null;
        if (free && !locationKey && base.locator && attachment) {
          locationKey = (await this.createLocationAnnotation(attachment, base.locator, base.key)).key;
        }
        if (free && locationKey) base.locationAnnotationKey = locationKey;
        const savedAt = new Date().toISOString();
        const data = {
          zhessty: 1,
          version: 2,
          annotationKey: free ? base.key : annotation.key,
          annotationID: annotation ? annotation.id : null,
          attachmentKey: attachment ? attachment.key : null,
          attachmentID: attachment ? attachment.id : null,
          ...(free ? { free: true, sourceLabel: base.sourceLabel || base.page } : {}),
          ...(locationKey ? { locationAnnotationKey: locationKey } : {}),
          page: free ? (base.page || "image") : (annotation.annotationPageLabel || base.page || "?"),
          startFen,
          tree,
          currentNodeId: payload.currentNodeId,
          annotationComment: annotation ? annotation.annotationComment || "" : "",
          pgn: payload.pgn,
          savedAt,
        };
        // the main line's opening (from the panel's opening list), shown in the workspace
        const opening = payload.opening;
        if (opening && typeof opening.eco === "string" && typeof opening.name === "string") {
          data.opening = { eco: opening.eco.slice(0, 3), name: opening.name.slice(0, 120) };
        }
        if (!note) {
          note = new Zotero.Item("note");
          note.libraryID = libraryID;
          if (parent) note.parentID = parent.id;
        }
        note.setNote(this.buildInvestigationNoteHtml(data));
        await note.saveTx();
        respond("saved", {
          annotationKey: data.annotationKey, noteKey: note.key, savedAt,
        });
      } catch (error) {
        Zotero.logError(error);
        respond("save-error", { message: String(error.message || error) });
      }
    })();
  },

  showPanel(reader, payload) {
    const doc = reader._iframeWindow?.document;
    if (!doc?.body) throw new Error("The Zotero PDF reader is not ready.");
    let panel = this.panels.get(reader);
    if (!panel?.isConnected) {
      panel = doc.createElement("div");
      panel.id = "zhessty-panel";
      panel.style.cssText = "position:fixed;right:0;top:0;bottom:0;width:min(400px,42vw);min-width:300px;z-index:10000;background:#f8f8f8;border-left:1px solid #ddd;box-shadow:-4px 0 12px rgba(0,0,0,.08)";
      const frame = doc.createElement("iframe");
      const token = Services.uuid.generateUUID().toString();
      frame.src = `resource://zhessty/panel.html#${encodeURIComponent(token)}`;
      frame.title = "Zhessty chess board";
      frame.style.cssText = "width:100%;height:100%;border:0";
      panel._zhesstyToken = token;
      panel.append(frame);
      this.panels.set(reader, panel);
    }
    const frame = panel.querySelector("iframe");
    panel._zhesstyPayload = payload;
    const deliver = () => {
      frame.contentWindow.postMessage({
        source: "zhessty-plugin", token: panel._zhesstyToken, action: "open", payload: panel._zhesstyPayload,
      }, "*");
    };
    if (panel._zhesstyReady) deliver();
    if (!panel._zhesstyClose) {
      const onMessage = event => {
        if (event.data?.source !== "zhessty-panel" || event.data.token !== panel._zhesstyToken) return;
        if (event.data.action === "ready") {
          panel._zhesstyReady = true;
          deliver();
        } else if (event.data.action === "save") {
          this.saveInvestigation(panel, frame, event.data.payload);
        } else if (event.data.action === "workspace") {
          this.openWorkspace();
        } else if (event.data.action === "close") {
          panel._zhesstyClose();
        }
      };
      panel._zhesstyClose = () => {
        reader._iframeWindow.removeEventListener("message", onMessage);
        panel.remove();
        this.panels.delete(reader);
      };
      reader._iframeWindow.addEventListener("message", onMessage);
    }
    if (!panel.isConnected) doc.body.append(panel);
  },

  shutdown() {
    for (const [type, handler] of this.hooks) Zotero.Reader.unregisterEventListener(type, handler);
    this.hooks = [];
    for (const panel of this.panels.values()) panel.remove();
    this.panels.clear();
    for (const item of this.menuItems) item.remove();
    this.menuItems = [];
    if (this.workspaceWindow && !this.workspaceWindow.closed) this.workspaceWindow.close();
    this.workspaceWindow = null;
    this.chromeHandle?.destruct();
    this.chromeHandle = null;
    this.resourceHandler?.setSubstitution("zhessty", null);
    this.resourceHandler = null;
  },
};

function install() {}
function uninstall() {}
async function startup(data) { try { await Zhessty.startup(data); } catch (error) { Zotero.logError(error); } }
function shutdown() { try { Zhessty.shutdown(); } catch (error) { Zotero.logError(error); } }
function onMainWindowLoad({ window }) { try { Zhessty.onMainWindowLoad(window); } catch (error) { Zotero.logError(error); } }
