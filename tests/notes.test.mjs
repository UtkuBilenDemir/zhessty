import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../plugin/bootstrap.js", import.meta.url), "utf8");
const decode = html => html.replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");

function pluginForTest(zoteroOverrides = {}) {
  const document = {
    createElement() {
      return {
        innerHTML: "",
        querySelectorAll() {
          return [...this.innerHTML.matchAll(/<pre (data-(?:zhessty|zhess)-investigation)="1">([\s\S]*?)<\/pre>/g)]
            .map(match => ({
              getAttribute(name) { return name === match[1] ? "1" : null; },
              textContent: decode(match[2]),
            }));
        },
        querySelector() { return this.querySelectorAll()[0] || null; },
      };
    },
  };
  const context = { Zotero: { getMainWindow: () => ({ document }), ...zoteroOverrides } };
  runInNewContext(source, context);
  return context.Zhessty;
}

test("the renamed plugin reads an existing Zhess investigation without rewriting it", () => {
  const plugin = pluginForTest();
  const legacy = {
    zhess: 1, annotationKey: "ABCDEFGH", attachmentKey: "12345678",
    startFen: "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1",
    line: ["e4"], cursorPly: 1,
  };
  const html = `<p>zhess-investigation-v1 ABCDEFGH</p>`
    + `<pre data-zhess-investigation="1">${plugin.escapeHtml(JSON.stringify(legacy))}</pre>`;
  assert.equal(plugin.parseInvestigation(html, "ABCDEFGH", "12345678").line[0], "e4");
  assert.equal(plugin.parseInvestigation(html, "OTHERKEY", "12345678"), null);
});

test("the workspace lists legacy and renamed notes without altering either", async () => {
  const legacy = { zhess: 1, annotationKey: "ABCDEFGH", attachmentKey: "12345678", page: "89" };
  const renamed = { zhessty: 1, annotationKey: "HGFEDCBA", attachmentKey: "12345678", page: "90" };
  const data = [legacy, renamed];
  const notes = data.map((record, index) => ({
    id: index + 10, key: `NOTE${index}`, libraryID: 1, isNote: () => true,
    getNote: () => `<p>${index ? "zhessty" : "zhess"}-investigation-v1 ${record.annotationKey}</p>`
      + `<pre data-${index ? "zhessty" : "zhess"}-investigation="1">`
      + `${JSON.stringify(record).replace(/"/g, "&quot;")}</pre>`,
  }));
  const attachment = { id: 33, key: "12345678", parentID: 55 };
  const parent = { getField: () => "Chess Book" };
  const plugin = pluginForTest({
    DB: { columnQueryAsync: async () => [10, 11] },
    Items: {
      getAsync: async id => notes.find(note => note.id === id) || (id === 55 ? parent : null),
      getByLibraryAndKeyAsync: async () => attachment,
    },
  });
  const entries = await plugin.listInvestigations();
  assert.equal(entries.length, 2);
  assert.deepEqual(Array.from(entries, entry => entry.page).sort(), ["89", "90"]);
  assert.ok(entries.every(entry => entry.title === "Chess Book" && entry.attachmentID === 33));
});

test("new saves use Zhessty throughout while retaining readable legacy data", () => {
  const plugin = pluginForTest();
  const data = {
    zhessty: 1, annotationKey: "ABCDEFGH", attachmentKey: "12345678",
    page: "89", startFen: "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1",
    tree: { id: "root", san: null, comment: "", children: [] }, pgn: "1. e4 *",
  };
  const html = plugin.buildInvestigationNoteHtml(data);
  assert.match(html, /Zhessty investigation/);
  assert.match(html, /zhessty-investigation-v1 ABCDEFGH/);
  assert.equal(plugin.parseInvestigation(html, "ABCDEFGH", "12345678").zhessty, 1);
});

test("a study made from a clipboard image is listed under its book, without a PDF", async () => {
  const record = { zhessty: 1, free: true, sourceLabel: "image from clipboard", annotationKey: "ZHABCDEFGH", attachmentKey: null, page: "image from clipboard" };
  const note = {
    id: 20, key: "NOTEFREE", libraryID: 1, parentID: 77, isNote: () => true,
    getNote: () => `<p>zhessty-investigation-v1 ZHABCDEFGH</p><pre data-zhessty-investigation="1">${JSON.stringify(record).replace(/"/g, "&quot;")}</pre>`,
  };
  const book = { getField: () => "An EPUB Book" };
  const plugin = pluginForTest({
    DB: { columnQueryAsync: async () => [20] },
    Items: { getAsync: async id => (id === 20 ? note : id === 77 ? book : null), getByLibraryAndKeyAsync: async () => null },
  });
  const [entry] = await plugin.listInvestigations();
  assert.equal(entry.title, "An EPUB Book");
  assert.equal(entry.free, true);
  assert.equal(entry.parentID, 77);
  assert.equal(entry.label, "image from clipboard");
  assert.equal(entry.attachmentID, null);
});

test("a free study's saved note says where it came from, not a PDF page", () => {
  const plugin = pluginForTest();
  const html = plugin.buildInvestigationNoteHtml({
    free: true, sourceLabel: "image from clipboard", page: "image from clipboard", annotationKey: "ZHABCDEFGH",
    startFen: "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", pgn: "1. e4 *", savedAt: "2026-12-18T00:00:00.000Z",
  });
  assert.match(html, /Zhessty investigation<\/strong> — image from clipboard/);
  assert.doesNotMatch(html, /PDF page/);
  assert.match(html, /zhessty-investigation-v1 ZHABCDEFGH/);
});

test("PGN export joins every study, naming the book and source in the Event tag", () => {
  const plugin = pluginForTest();
  const pgn = n => `[Event "Zhessty investigation"]\n[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]\n\n1. e4 {note ${n}} *\n`;
  const { text, count, skipped } = plugin.buildPgnExport([
    { title: 'Book "One"', label: "PDF page 90", data: { pgn: pgn(1) } },
    { title: "Another book", label: "image from clipboard", data: { pgn: pgn(2) } },
    { title: "Old note", label: "PDF page 3", data: {} },
  ]);
  assert.equal(count, 2);
  assert.equal(skipped, 1);
  assert.match(text, /\[Event "Book One — PDF page 90"\]/);
  assert.match(text, /\[Event "Another book — image from clipboard"\]/);
  assert.equal(text.split("[FEN").length - 1, 2);
  assert.match(text, /\*\n\n\[Event/);
  assert.equal(plugin.buildPgnExport([]).text, "");
});

test("the diagram picked from an EPUB page is the largest one actually on screen", () => {
  const plugin = pluginForTest();
  const view = { width: 800, height: 600 };
  const pick = list => plugin.chooseVisibleImage(list, view);
  assert.equal(pick([]), -1);
  assert.equal(pick([{ index: 0, left: 10, top: 10, width: 30, height: 30 }]), -1);                // icon-sized
  assert.equal(pick([{ index: 0, left: 0, top: 700, width: 300, height: 300 }]), -1);              // below the fold
  assert.equal(pick([
    { index: 0, left: 10, top: 10, width: 120, height: 120 },
    { index: 1, left: 200, top: 50, width: 360, height: 360 },
    { index: 2, left: 0, top: 580, width: 400, height: 400 },                                      // mostly off screen
  ]), 1);
});
