import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createDepthEngine, createLiveEngine, formatEngineLines, parseEngineInfo, scoreToCp } from "../src/engine.mjs";

const fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
const fen2 = "4k3/8/8/8/4P3/8/8/4K3 b - - 0 1";

function fakeWorker() {
  return { commands:[], terminated:false, postMessage(s) { this.commands.push(s); }, terminate() { this.terminated = true; } };
}

test("evaluation is White-relative with SAN and UCI lines and a multipv index", () => {
  const result = parseEngineInfo("info depth 14 multipv 2 score cp 45 nodes 500 pv e2e4 e8e7", fen);
  assert.deepEqual(result, { depth:14, multipv:2, evalCp:45, mate:null, line:["e4", "Ke7"], uci:["e2e4", "e8e7"] });
  const blackFen = "4k3/8/8/8/8/8/4P3/4K3 b - - 0 1";
  assert.equal(parseEngineInfo("info depth 12 score cp 80 pv e8e7", blackFen).evalCp, -80);
  assert.equal(parseEngineInfo("info depth 14 score mate 3 pv e8e7", blackFen).mate, -3);
  assert.equal(parseEngineInfo("info depth 14 nodes 42", fen), null);
  assert.equal(parseEngineInfo("info depth 9 score cp 10 lowerbound pv e2e4", fen), null);
});

test("mate scores map to the sentinel", () => {
  assert.equal(scoreToCp({ mate: 3, evalCp: null }), 100000);
  assert.equal(scoreToCp({ mate: -2, evalCp: null }), -100000);
  assert.equal(scoreToCp({ mate: null, evalCp: 37 }), 37);
});

test("output lists lines by rank with White-relative scores", () => {
  const lines = new Map([
    [2, { evalCp:-10, mate:null, line:["d4"] }],
    [1, { evalCp:32, mate:null, line:["e4", "e5"] }],
  ]);
  assert.equal(formatEngineLines(lines, 18), "White-relative · depth 18\n+0.32  e4 e5\n-0.10  d4");
});

test("one worker searches continuously and restarts when the position changes", () => {
  let worker; let made = 0;
  const updates = [];
  const engine = createLiveEngine({
    workerFactory: url => {
      made++;
      assert.match(url, /stockfish-19-lite-single\.js#.*wasm$/);
      worker = fakeWorker();
      return worker;
    },
    onUpdate: (f, lines, depth) => updates.push([f, lines.get(1).evalCp, depth]),
  });
  engine.start(fen);
  assert.deepEqual(worker.commands, ["uci"]);
  worker.onmessage({ data:"uciok" });
  worker.onmessage({ data:"readyok" });
  assert.ok(worker.commands.includes(`position fen ${fen}`));
  assert.equal(worker.commands.at(-1), "go infinite");
  worker.onmessage({ data:"info depth 10 score cp 20 pv e2e4" });
  worker.onmessage({ data:"info depth 11 score cp 25 pv e2e4" });
  engine.start(fen2);
  assert.equal(worker.commands.at(-1), "stop");
  worker.onmessage({ data:"info depth 12 score cp 99 pv e2e4" });
  worker.onmessage({ data:"bestmove e2e4" });
  assert.equal(worker.commands.at(-2), `position fen ${fen2}`);
  assert.equal(worker.commands.at(-1), "go infinite");
  worker.onmessage({ data:"info depth 8 score cp -30 pv e8e7" });
  assert.deepEqual(updates.map(u => u[0]), [fen, fen, fen2]);
  assert.equal(updates.at(-1)[1], 30);
  assert.equal(made, 1);
  engine.dispose();
  assert.equal(worker.terminated, true);
});

test("two quick position changes never kill the search for the latest position", () => {
  let worker;
  const updates = [];
  const engine = createLiveEngine({ workerFactory: () => (worker = fakeWorker()), onUpdate: (f, l, d) => updates.push(f) });
  const fen3 = "4k3/8/8/8/4P3/8/8/3K4 b - - 0 1";
  engine.start(fen);
  worker.onmessage({ data:"uciok" });
  worker.onmessage({ data:"readyok" });
  engine.start(fen2);
  engine.start(fen3);                                   // second change before the first stop returned
  assert.equal(worker.commands.filter(c => c === "stop").length, 1);
  worker.onmessage({ data:"bestmove e2e4" });
  assert.equal(worker.commands.at(-2), `position fen ${fen3}`);
  assert.equal(worker.commands.at(-1), "go infinite");
  assert.equal(worker.commands.filter(c => c === "stop").length, 1);   // the new search is left running
  worker.onmessage({ data:"info depth 9 score cp -12 pv e8e7" });
  assert.deepEqual(updates, [fen3]);
});

test("going back to the position being searched while a stop is pending restarts it", () => {
  let worker;
  const engine = createLiveEngine({ workerFactory: () => (worker = fakeWorker()) });
  engine.start(fen);
  worker.onmessage({ data:"uciok" });
  worker.onmessage({ data:"readyok" });
  engine.start(fen2);
  engine.start(fen);                                    // user stepped back
  worker.onmessage({ data:"bestmove e2e4" });
  assert.equal(worker.commands.at(-2), `position fen ${fen}`);
  assert.equal(worker.commands.at(-1), "go infinite");
});

test("depth engine evaluates queued positions one at a time and reports best move", async () => {
  let worker;
  const engine = createDepthEngine({ workerFactory: () => (worker = fakeWorker()) });
  const first = engine.evaluate(fen, 12);
  const second = engine.evaluate(fen2, 12);
  worker.onmessage({ data:"uciok" });
  worker.onmessage({ data:"readyok" });
  assert.equal(worker.commands.filter(c => c.startsWith("go depth")).length, 1);
  worker.onmessage({ data:"info depth 12 score cp 40 pv e2e4" });
  worker.onmessage({ data:"bestmove e2e4" });
  const a = await first;
  assert.deepEqual({ cp:a.cp, bestUci:a.bestUci, bestSan:a.bestSan, depth:a.depth, searched:a.searched },
    { cp:40, bestUci:"e2e4", bestSan:"e4", depth:12, searched:12 });
  assert.ok(worker.commands.includes(`position fen ${fen2}`));
  worker.onmessage({ data:"info depth 12 score cp 55 pv e8e7" });
  worker.onmessage({ data:"bestmove e8e7" });
  assert.equal((await second).cp, -55);
  engine.dispose();
});

test("cancelling a depth search rejects it and ignores its late bestmove", async () => {
  let worker;
  const engine = createDepthEngine({ workerFactory: () => (worker = fakeWorker()) });
  const job = engine.evaluate(fen, 20);
  worker.onmessage({ data:"uciok" });
  worker.onmessage({ data:"readyok" });
  engine.cancel();
  await assert.rejects(job, /cancelled/);
  assert.equal(worker.commands.at(-1), "stop");
  const next = engine.evaluate(fen2, 10);
  worker.onmessage({ data:"bestmove e2e4" });          // belongs to the cancelled search
  assert.equal(worker.commands.filter(c => c === `position fen ${fen2}`).length, 1);
  worker.onmessage({ data:"info depth 10 score cp 5 pv e8e7" });
  worker.onmessage({ data:"bestmove e8e7" });
  assert.equal((await next).cp, -5);
  engine.dispose();
});
