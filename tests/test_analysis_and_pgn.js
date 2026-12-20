'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { loadAppExports, runAppInContext, REPO_DIR } = require('./load-app');

const engine = loadAppExports();

console.log('=== Testing Multi-Variant Analysis Engine, PGN/FEN Import, Schrödinger WASM & Secret "lol" Mode ===\n');

// ---------------------------------------------------------------------------
// 1. PGN & FEN Importer Across Standard, Cannibal, Crazyhouse & Schrödinger
// ---------------------------------------------------------------------------
{
  // 1A. User's exact 58-move Cannibal Chess PGN (with self-captures Nbxd7, Kxe7, Kxh7!)
  const cannibalPgn = `[Variant "Cannibal Chess"]
[White "Guest"]
[Black "Cannibal AI"]
[TimeControl "-"]
[Result "1-0"]

1. e4 Nf6 2. e5 Nd5 3. d4 Nc6 4. c4 Nb6 5. d5 Nxe5 6. c5 Nbxd7 7. f4 Ng6 8. f5 Nge5 9. Qd4 c6 10. Bf4 Qc7 11. Nf3 f6 12. Be2 cxd5 13. Nc3 Qxc5 14. Bxe5 fxe5 15. Qxc5 Nxc5 16. Nxd5 Rb8 17. Nxe5 Bxf5 18. Bb5+ Bd7 19. Nxd7 Nxd7 20. Nc7+ Kd8 21. Ne6+ Kxe7 22. O-O-O Ne5 23. Nf4 g5 24. Nd5+ Kf7 25. Rhf1+ Kg8 26. Rf5 a6 27. Rxe5 axb5 28. Rxg5+ Bg7 29. Rf1 Rc8+ 30. Kb1 Rf8 31. Ne7+ Kxh7 32. Rh5+ Bh6 33. Rxf8 Rxf8 34. g4 Rf1+ 35. Kc2 Rf2+ 36. Kd3 Rd2+ 37. Kc3 b4+ 38. Kb3 Rd3+ 39. Kc4 Rd7 40. Nf5 Rc7+ 41. Kb3 Rc6 42. Rxh6+ Rxh6 43. Nxh6 Kxh6 44. Kxb4 Kg5 45. Kc5 Kxg4 46. Kb6 Kh3 47. Kxb7 Kxh2 48. a4 Kh3 49. a5 Kh4 50. Kc6 Kg5 51. a6 Kh6 52. Kd5 Kg7 53. Ke5 Kf8 54. a7 Ke7 55. a8=Q Kd7 56. Qb7+ Ke8 57. Ke6 Kd8 58. Qd7# 1-0`;

  const parsedCan = engine.parseFenOrPgnInput(cannibalPgn);
  assert.strictEqual(parsedCan.ok, true, `Cannibal PGN must parse cleanly: ${parsedCan.error || ''}`);
  assert.strictEqual(parsedCan.kind, 'pgn');
  assert.strictEqual(parsedCan.variant, 'cannibal');
  assert.strictEqual(parsedCan.plies, 115, '58 moves (115 plies) replayed completely');
  assert.strictEqual(parsedCan.state.status, 'checkmate');
  assert.strictEqual(parsedCan.state.winner, 'w');

  // 1B. Cannibal PGN WITHOUT [Variant] header auto-detects Cannibal on self-capture Nbxd7!
  const headerlessCan = '1. e4 Nf6 2. e5 Nd5 3. d4 Nc6 4. c4 Nb6 5. d5 Nxe5 6. c5 Nbxd7';
  const parsedAuto = engine.parseFenOrPgnInput(headerlessCan);
  assert.strictEqual(parsedAuto.ok, true, `Headerless Cannibal PGN auto-detects: ${parsedAuto.error || ''}`);
  assert.strictEqual(parsedAuto.variant, 'cannibal');
  assert.strictEqual(parsedAuto.plies, 12);

  // 1C. Standard PGN with comments, nested variations & NAGs
  const annotatedPgn = '1. e4 {King pawn} e5 (1... c5 {Sicilian (sharp)} 2. Nf3) 2. Nf3 $1 Nc6 3. Bb5 a6 *';
  const parsedStd = engine.parseFenOrPgnInput(annotatedPgn);
  assert.strictEqual(parsedStd.ok, true, `Annotated Standard PGN parses cleanly: ${parsedStd.error || ''}`);
  assert.strictEqual(parsedStd.variant, 'standard');
  assert.strictEqual(parsedStd.plies, 6);

  // 1D. Crazyhouse PGN with drop token auto-detection
  const zhPgn = '1. e4 d5 2. exd5 Qxd5 3. P@c4 Qd8';
  const parsedZh = engine.parseFenOrPgnInput(zhPgn);
  assert.strictEqual(parsedZh.ok, true, `Crazyhouse PGN with drop parses cleanly: ${parsedZh.error || ''}`);
  assert.strictEqual(parsedZh.variant, 'crazyhouse');
  assert.strictEqual(parsedZh.plies, 6);

  // 1E. Standard & Crazyhouse FEN import
  const fenRes = engine.parseFenOrPgnInput('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2');
  assert.strictEqual(fenRes.ok, true);
  assert.strictEqual(fenRes.kind, 'fen');
  assert.strictEqual(fenRes.state.turn, 'b');

  const zhFenRes = engine.parseFenOrPgnInput('4k3/Q~7/8/8/8/8/8/4K3[NPr] w - - 0 1');
  assert.strictEqual(zhFenRes.ok, true, `Crazyhouse FEN parses cleanly: ${zhFenRes.error || ''}`);
  assert.strictEqual(zhFenRes.variant, 'crazyhouse');
  assert.deepStrictEqual(zhFenRes.state.pockets.w, ['n', 'p']);
  assert.deepStrictEqual(zhFenRes.state.pockets.b, ['r']);
  assert(zhFenRes.state.promoted.includes('1,0'), 'Promoted ~ piece tracked');

  console.log('1. PASS: Universal PGN & FEN importer verified (58-move Cannibal PGN, auto-detect, comments/variations, Crazyhouse drops & FEN)!');
}

// ---------------------------------------------------------------------------
// 2. Auto-Variant Engine Routing & Move Quality Classification
// ---------------------------------------------------------------------------
{
  assert.strictEqual(engine.getAnalysisEngineKind('standard'), 'sf19');
  assert.strictEqual(engine.getAnalysisEngineKind('crazyhouse'), 'sfmv');
  for (const v of ['cannibal', 'secret', 'dice', 'fog', 'premove', 'schrodinger']) {
    assert.strictEqual(engine.getAnalysisEngineKind(v), 'apex', `${v} routes to custom Apex WASM`);
  }
  assert.strictEqual(engine.getAnalysisEngineDisplayName('cannibal'), 'Apex Cannibal');
  assert.strictEqual(engine.getAnalysisEngineDisplayName('schrodinger'), 'Apex Quantum');
  assert.strictEqual(engine.getAnalysisEngineDisplayName('premove'), 'Apex Premove');
  assert.strictEqual(engine.getAnalysisEngineDisplayName('standard'), 'Stockfish 19');
  assert.strictEqual(engine.getAnalysisEngineDisplayName('crazyhouse'), 'Stockfish ZH');

  assert.strictEqual(engine.formatEvalText(145, null), '+1.4');
  assert.strictEqual(engine.formatEvalText(-230, null), '-2.3');
  assert.strictEqual(engine.formatEvalText(29000, 3), '+M3');
  assert.strictEqual(engine.formatEvalText(-29000, -2), '-M2');
  assert.strictEqual(engine.formatEvalText(29000, 0), '1-0', 'White checkmate formats as 1-0, NEVER -M0');
  assert.strictEqual(engine.formatEvalText(-29000, 0), '0-1', 'Black checkmate formats as 0-1');

  assert.strictEqual(engine.classifyMoveQuality(0.1, true).tag, 'best');
  assert.strictEqual(engine.classifyMoveQuality(8.0, false).tag, 'inaccuracy');
  assert.strictEqual(engine.classifyMoveQuality(16.0, false).tag, 'mistake');
  assert.strictEqual(engine.classifyMoveQuality(30.0, false).tag, 'blunder');

  console.log('2. PASS: Auto-variant engine router, eval formatting & move classification verified!');
}

// ---------------------------------------------------------------------------
// 3. Schrödinger's Chess Compiled Apex WASM Verification (Parity + Search)
// ---------------------------------------------------------------------------
{
  const wasmBytes = fs.readFileSync(path.join(REPO_DIR, 'assets/engine/custom/apex_engine.wasm'));
  const inst = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {
    env: { js_now_ms: () => performance.now() }
  });
  const ex = inst.exports;
  ex.init_engine(16);

  const writeStr = (s) => {
    const enc = new TextEncoder().encode(s);
    const ptr = ex.get_io_ptr();
    new Uint8Array(ex.memory.buffer, ptr, enc.length).set(enc);
    return enc.length;
  };
  const readStr = (len) => new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ex.get_io_ptr(), len));

  const startSch = 'mmmmkmmm/pppppppp/8/8/8/8/PPPPPPPP/MMMMKMMM w KQkq - 0 1|w:0,0,0,0,0,0,0,0,0,0,0|b:0,0,0,0,0,0,0,0,0,0,0';
  const wasmMoves = readStr(ex.dump_legal_moves(6, writeStr(startSch), 64, 64, 0x3f, 1)).trim().split(' ');
  const jsSchState = engine.createInitialState('schrodinger');
  const jsMoves = engine
    .getAllLegalMoves(jsSchState, 'w')
    .map((m) => 'abcdefgh'[m.from.c] + (8 - m.from.r) + 'abcdefgh'[m.to.c] + (8 - m.to.r) + (m.promotion ? 'q' : ''))
    .sort();
  assert.deepStrictEqual(wasmMoves, jsMoves, 'Schrödinger starting legal moves match JS 100%');

  const schRes = JSON.parse(readStr(ex.search_position(6, writeStr(startSch), 10, 350, 3, 64, 64, 0x3f, 1)));
  assert(schRes.best && schRes.best.length >= 4 && schRes.depth >= 5, `Schrödinger WASM searches deeply (d${schRes.depth})`);
  assert(Array.isArray(schRes.cands) && schRes.cands.length >= 2, 'Schrödinger WASM returns MultiPV analysis lines');

  // Secret Queen Multi-World Belief Search: smooth non-jumping eval when opponent Secret Queen is hidden!
  const sqStart = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const sqAfterNf3 = 'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1';
  const sqW = JSON.parse(readStr(ex.search_secret_belief(writeStr(sqStart), 12, 350, 3, 12, 64, 0, 1)));
  const sqB = JSON.parse(readStr(ex.search_secret_belief(writeStr(sqAfterNf3), 12, 350, 1, 12, 64, 0, 1)));
  assert(sqW.best && sqW.depth >= 5, `Secret Queen belief search runs deeply (d${sqW.depth})`);
  assert(Math.abs(sqW.eval) < 180, `Secret Queen startpos hidden-opponent eval must be balanced, got ${sqW.eval}cp`);
  const sqBWhitePov = -sqB.eval;
  assert(Math.abs(sqBWhitePov - sqW.eval) < 150, `Secret Queen eval stays smooth across turns (${sqW.eval}cp -> ${sqBWhitePov}cp)`);

  console.log(`3. PASS: Schrödinger (d${schRes.depth}) & Secret Queen Belief (d${sqW.depth}, eval ${sqW.eval}cp -> ${sqBWhitePov}cp) WASM verified!`);
}

// ---------------------------------------------------------------------------
// 4. Secret "lol" Mode Rules & Analysis Studio UI Integration
// ---------------------------------------------------------------------------
{
  function makeEl(id = '') {
    const classes = new Set();
    const attrs = new Map();
    const listeners = {};
    return {
      id,
      value: '',
      textContent: '',
      innerHTML: '',
      checked: true,
      disabled: false,
      style: {
        setProperty(k, v) { this[k] = v; }
      },
      dataset: {},
      children: [],
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        toggle(c, force) {
          if (force === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (force) classes.add(c);
          else classes.delete(c);
        },
        contains(c) { return classes.has(c); }
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k); },
      addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      appendChild(ch) { this.children.push(ch); return ch; },
      append(...chs) { this.children.push(...chs); },
      replaceChildren(...chs) { this.children = [...chs]; },
      focus() {},
      getBoundingClientRect() { return { left: 0, top: 0, width: 260, height: 54 }; }
    };
  }

  const els = new Map();
  const getEl = (id) => {
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id);
  };
  getEl('eval-bar-wrap').classList.add('hidden');
  getEl('analysis-panel').classList.add('hidden');
  getEl('pgn-import-backdrop').classList.add('hidden');

  const sandbox = runAppInContext(
    {
      document: {
        readyState: 'complete',
        body: makeEl('body'),
        getElementById: getEl,
        createElement: (tag) => makeEl(tag),
        createElementNS: (_ns, tag) => makeEl(tag),
        createDocumentFragment: () => makeEl('frag'),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {}
      },
      window: {
        location: { search: '', pathname: '/', hash: '', origin: 'https://example.test' },
        history: { replaceState: () => {} },
        addEventListener: () => {},
        innerWidth: 1280,
        innerHeight: 800
      },
      localStorage: { getItem: () => null, setItem: () => {} },
      URLSearchParams,
      performance,
      navigator: { clipboard: { writeText: async () => {} } },
      setTimeout: () => 0,
      clearTimeout: () => {},
      setInterval: () => 0,
      clearInterval: () => {}
    },
    `
    globalThis.__anApi = {
      setNet: (patch) => Object.assign(net, patch),
      setState: (st) => { gameState = st; viewPly = st.moveHistory.length; },
      isSecret: () => isSecretAssistActive(),
      isSecretEval: () => isSecretEvalVisible(),
      renderEval: () => renderEvalBar(),
      loadImport: (txt, v) => loadImportedPgnOrFen(txt, v),
      setAnalysis: (on) => setAnalysisModeEnabled(on),
      getAnalysis: () => analysisState,
      getState: () => gameState,
      renderArrows: () => renderArrowsOverlay()
    };
    `
  );

  const api = sandbox.__anApi;

  // Normal name: secret assist & eval bar are OFF
  api.setNet({ mode: 'online', myColor: 'w', myName: 'Alice' });
  api.setState(engine.createInitialState('cannibal'));
  api.renderEval();
  assert.strictEqual(api.isSecret(), false, 'Normal name never triggers secret assist');
  assert.strictEqual(api.isSecretEval(), false, 'Normal name never shows secret Eval Bar');
  assert(els.get('eval-bar-wrap').classList.contains('hidden'), 'Eval Bar hidden for normal name');

  // Name "lol" in online game on MY turn: secret arrows + live Eval Bar ON, Analysis Panel stays HIDDEN!
  api.setNet({ mode: 'online', myColor: 'w', myName: 'lol' });
  api.renderEval();
  assert.strictEqual(api.isSecret(), true, 'Name "lol" activates silent best-move arrows on own turn in online match');
  assert.strictEqual(api.isSecretEval(), true, 'Name "lol" activates live Eval Bar in online match');
  assert(!els.get('eval-bar-wrap').classList.contains('hidden'), 'Secret "lol" mode shows Eval Bar');
  assert(els.get('analysis-panel').classList.contains('hidden'), 'Secret "lol" mode keeps Analysis Panel hidden');

  // Name "lol" when it is OPPONENT's turn in online game: arrows pause, Eval Bar stays visible!
  api.setNet({ mode: 'online', myColor: 'b', myName: 'lol' });
  api.renderEval();
  assert.strictEqual(api.isSecret(), false, 'Secret "lol" arrows pause when waiting for opponent turn in online game');
  assert.strictEqual(api.isSecretEval(), true, 'Secret "lol" keeps live Eval Bar visible while waiting for opponent');
  assert(!els.get('eval-bar-wrap').classList.contains('hidden'), 'Eval Bar stays visible on opponent turn for "lol"');

  // Name "lol" in Bot mode: OFF (only for games against other people!)
  api.setNet({ mode: 'bot', myColor: 'w', myName: 'lol' });
  api.renderEval();
  assert.strictEqual(api.isSecret(), false, 'Secret "lol" does not fire in Bot matches');
  assert.strictEqual(api.isSecretEval(), false, 'Secret "lol" Eval Bar stays hidden in Bot matches');
  assert(els.get('eval-bar-wrap').classList.contains('hidden'), 'Eval Bar hidden in Bot mode');

  // Name "lol" in local game: active!
  api.setNet({ mode: 'local', myColor: 'w', myName: 'LOL' });
  api.renderEval();
  assert.strictEqual(api.isSecret(), true, 'Case-insensitive "LOL" activates in local games too');
  assert(!els.get('eval-bar-wrap').classList.contains('hidden'), 'Case-insensitive "LOL" shows Eval Bar in local games');

  // Reset name to Guest so Analysis Mode hide test below verifies closing Analysis hides Eval Bar cleanly
  api.setNet({ myName: 'Guest' });
  api.renderEval();
  assert(els.get('eval-bar-wrap').classList.contains('hidden'), 'Renaming away from "lol" hides Eval Bar immediately');

  // Secret arrow renders cleanly into #board-arrows SVG overlay
  api.setNet({ myName: 'LOL' });
  api.getAnalysis().secretArrow = { isDrop: false, from: { r: 6, c: 4 }, to: { r: 4, c: 4 } };
  api.renderArrows();
  assert.strictEqual(els.get('board-arrows').children.length, 1, 'Secret "lol" arrow rendered into board SVG overlay');
  api.setNet({ myName: 'Guest' });

  // Importing Cannibal PGN opens Analysis Mode, reveals Eval Bar & Analysis Panel, and auto-selects Apex Cannibal!
  const ok = api.loadImport('[Variant "Cannibal Chess"]\n1. e4 Nf6 2. e5 Nd5 3. d4 Nc6 4. c4 Nb6 5. d5 Nxe5 6. c5 Nbxd7', 'auto');
  assert.strictEqual(ok, true);
  assert.strictEqual(api.getState().variant, 'cannibal');
  assert.strictEqual(api.getAnalysis().enabled, true);
  assert(!els.get('eval-bar-wrap').classList.contains('hidden'), 'Eval Bar visible in Analysis Mode');
  assert(!els.get('analysis-panel').classList.contains('hidden'), 'Analysis Panel visible in Analysis Mode');
  assert.strictEqual(els.get('analysis-engine-badge').textContent, 'Apex Cannibal', 'Auto-selected Apex Cannibal engine');

  api.setAnalysis(false);
  assert(els.get('eval-bar-wrap').classList.contains('hidden'), 'Closing Analysis Mode hides Eval Bar');

  console.log('4. PASS: Secret "lol" stealth rules, SVG arrow rendering & Analysis Studio PGN/FEN flow verified!');
}

// ---------------------------------------------------------------------------
// 5. Stockfish UCI readyok Gate, SAN Formatting (+/#), Dual Arrows, Kingless Guard & Mobile Scroll Fix
// ---------------------------------------------------------------------------
async function runAsyncAnalysisRegressionTests() {
  // 5A. Verify mobile move-list scrolling NEVER uses window-jumping scrollIntoView()
  const uiBoardSrc = fs.readFileSync(path.join(REPO_DIR, 'js/ui-board.js'), 'utf8');
  assert(
    !uiBoardSrc.includes('scrollIntoView'),
    'js/ui-board.js must NEVER call scrollIntoView() (yanks mobile viewport down on < / > taps!)'
  );
  assert(
    uiBoardSrc.includes('scrollChildInsideContainer'),
    'js/ui-board.js uses internal container-only move list scrolling'
  );

  // 5B. Verify formatUciPvToSan produces authentic SAN with + / # suffixes (never raw UCI like d1a4!)
  const scholarBefore = engine.parseFenOrPgnInput('1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6');
  assert.strictEqual(scholarBefore.ok, true);
  const mateSan = engine.formatUciPvToSan(scholarBefore.state, 'h5f7', 4);
  assert.strictEqual(mateSan, 'Qxf7#', `Expected Qxf7#, got ${mateSan}`);

  const checkBefore = engine.parseFenOrPgnInput('1. e4 e5 2. Qh5 g6');
  assert.strictEqual(checkBefore.ok, true);
  const checkSan = engine.formatUciPvToSan(checkBefore.state, 'h5e5 f8e7', 4);
  assert.strictEqual(checkSan, 'Qxe5+ Be7', `Expected Qxe5+ Be7, got ${checkSan}`);

  // 5C. Mock Stockfish Worker that leaks stale previous-ply Black-to-move lines ('-M8 c7d6') BEFORE readyok!
  // Reproduces the exact user screenshot bug and verifies readyok discards stale lines, keeps +M8, formats SAN, and draws BOTH arrows!
  const mockListeners = [];
  class MockStockfishWorker {
    constructor() {
      this._initialized = false;
    }
    addEventListener(ev, fn) {
      if (ev === 'message') mockListeners.push(fn);
    }
    removeEventListener(ev, fn) {
      const idx = mockListeners.indexOf(fn);
      if (idx >= 0) mockListeners.splice(idx, 1);
    }
    _emit(line) {
      for (const fn of mockListeners.slice()) {
        fn({ data: line });
      }
    }
    postMessage(cmd) {
      if (cmd === 'uci') {
        setTimeout(() => this._emit('uciok'), 1);
      } else if (cmd === 'isready') {
        if (!this._initialized) {
          this._initialized = true;
          setTimeout(() => this._emit('readyok'), 1);
        } else {
          // Simulate leftover stale previous-ply output from Black's turn leaking BEFORE readyok!
          setTimeout(() => {
            this._emit('info depth 43 multipv 1 score mate -8 pv c7d6');
            this._emit('info depth 43 multipv 2 score mate -7 pv c6e7');
            this._emit('bestmove c7d6');
            this._emit('readyok');
          }, 2);
        }
      } else if (cmd.startsWith('go ')) {
        // Real White-to-move analysis output after readyok (from user's screenshot position!)
        setTimeout(() => {
          this._emit('info depth 16 multipv 1 score mate 8 pv d1a4 c6e7');
          this._emit('info depth 16 multipv 2 score mate 9 pv f3g4 c6e7');
          this._emit('bestmove d1a4');
        }, 4);
      }
    }
  }

  const sandbox = runAppInContext(
    {
      Worker: MockStockfishWorker,
      setTimeout: (fn, ms) => {
        const id = setTimeout(fn, ms);
        if (id.unref) id.unref();
        return id;
      },
      clearTimeout,
      performance: { now: () => Date.now() },
      document: undefined,
      window: undefined
    },
    `
    globalThis.__uciTest = {
      runQuery: (st, opts) => runSinglePositionEngineQuery(st, opts),
      applyRes: (res, turn) => applyAnalysisResult(res, turn),
      getAnalysis: () => analysisState,
      createCustom: (cfg) => createCustomState(cfg)
    };
    `
  );

  // Build exact screenshot-like White-to-move position (White Q d1, B f3, N f5, K g1 vs Black K h7, B c7, N c6)
  const b = Array.from({ length: 8 }, () => Array(8).fill(null));
  b[7][6] = 'wk'; // g1
  b[7][3] = 'wq'; // d1
  b[5][5] = 'wb'; // f3
  b[3][5] = 'wn'; // f5
  b[6][5] = 'wp'; // f2
  b[6][1] = 'wp'; // b2
  b[4][4] = 'wp'; // e4
  b[5][7] = 'wp'; // h3
  b[1][7] = 'bk'; // h7
  b[1][2] = 'bb'; // c7
  b[2][2] = 'bn'; // c6
  b[2][1] = 'bp'; // b6
  b[3][2] = 'bp'; // c5
  b[3][4] = 'bp'; // e5
  b[4][3] = 'bp'; // d4
  const whiteTurnState = sandbox.__uciTest.createCustom({
    variant: 'laser',
    board: b,
    turn: 'w',
    castling: { wK: false, wQ: false, bK: false, bQ: false }
  });

  const res = await sandbox.__uciTest.runQuery(whiteTurnState, { movetime: 300, multiPv: 3 });
  assert(res && res.lines && res.lines.length === 2, 'Stockfish returned both top MultiPV lines after discarding stale lines');
  assert.strictEqual(res.mateIn, 8, `Eval MUST be +M8 for White (NOT flipped -M8 from stale ply!), got ${res.mateIn}`);
  assert(res.evalCp > 20000, 'Eval centipawns strongly positive for White');
  assert.strictEqual(res.lines[0].uci, 'd1a4', 'Primary best move is White Qa4 (not stale Black c7d6)');
  assert.strictEqual(res.lines[0].pvText, 'Qa4 Ne7', `PV #1 formatted as clean SAN, got "${res.lines[0].pvText}"`);
  assert.strictEqual(res.lines[1].pvText, 'Bg4 Ne7', `PV #2 formatted as clean SAN, got "${res.lines[1].pvText}"`);

  sandbox.__uciTest.applyRes(res, 'w');
  const aSt = sandbox.__uciTest.getAnalysis();
  assert(aSt.bestArrow && aSt.bestArrow.from.r === 7 && aSt.bestArrow.from.c === 3 && aSt.bestArrow.to.r === 4 && aSt.bestArrow.to.c === 0, 'Primary best-move arrow (d1 -> a4) populated');
  assert(aSt.secondArrow && aSt.secondArrow.from.r === 5 && aSt.secondArrow.from.c === 5 && aSt.secondArrow.to.r === 4 && aSt.secondArrow.to.c === 6, 'Secondary best-move arrow (f3 -> g4) ALSO populated');

  // 5D. Kingless Laser Chess terminal state (Black King lasered) MUST NOT call Stockfish and resolves immediately as 1-0!
  const bNoBk = b.map((row) => row.slice());
  bNoBk[1][7] = null;
  const kinglessState = sandbox.__uciTest.createCustom({
    variant: 'laser',
    board: bNoBk,
    turn: 'w',
    castling: { wK: false, wQ: false, bK: false, bQ: false }
  });
  const klRes = await sandbox.__uciTest.runQuery(kinglessState, { movetime: 200, multiPv: 3 });
  assert.strictEqual(klRes.evalCp, 29000);
  assert.strictEqual(klRes.mateIn, 0);
  assert.strictEqual(klRes.lines.length, 0);

  console.log('5. PASS: UCI readyok stale-line guard, SAN +/# notation, dual arrows, kingless guard & mobile scroll fix verified!');

  // ---------------------------------------------------------------------------
  // 6. Dice Analysis Key Sync, Trapdoor Analysis Routing, 11-Tier Review & Non-Destructive Line Explorer
  // ---------------------------------------------------------------------------
  // 6A. Trapdoor routes to Apex Trapdoor
  assert.strictEqual(engine.getAnalysisEngineKind('trapdoor'), 'apex');
  assert.strictEqual(engine.getAnalysisEngineDisplayName('trapdoor'), 'Apex Trapdoor');

  // 6B. Dice Chess computeAnalysisPositionKey MUST change when dice are rolled!
  const diceSt = engine.createInitialState('dice');
  const kUnrolled = engine.computeAnalysisPositionKey(diceSt, 0);
  engine.setDiceRoll(diceSt, 2, 5);
  const kRolled1 = engine.computeAnalysisPositionKey(diceSt, 0);
  engine.setDiceRoll(diceSt, 1, 3);
  const kRolled2 = engine.computeAnalysisPositionKey(diceSt, 0);
  assert.notStrictEqual(kUnrolled, kRolled1, 'Rolling dice must invalidate unrolled analysis key');
  assert.notStrictEqual(kRolled1, kRolled2, 'Different dice rolls must produce distinct analysis keys');

  // 6C. 11-Tier Chess.com Move Review classification across all tiers
  assert.strictEqual(engine.classifyReviewMoveRich({ ply: 5, variant: 'trapdoor', legalCount: 1, beforeWin: 50, afterWin: 50, winDrop: 0, secondGap: 0, isBestMove: true }).tag, 'forced');
  assert.strictEqual(engine.classifyReviewMoveRich({ ply: 2, variant: 'standard', legalCount: 20, beforeWin: 52, afterWin: 51, winDrop: 1, secondGap: 1, isBestMove: false, isBookOpening: true }).tag, 'book');
  assert.strictEqual(engine.classifyReviewMoveRich({ ply: 14, variant: 'trapdoor', legalCount: 25, beforeWin: 55, afterWin: 72, winDrop: 0, secondGap: 14, isBestMove: true, isSacrifice: true }).tag, 'brilliant');
  assert.strictEqual(engine.classifyReviewMoveRich({ ply: 18, variant: 'cannibal', legalCount: 20, beforeWin: 60, afterWin: 60, winDrop: 0, secondGap: 15, isBestMove: true, isSacrifice: false }).tag, 'great');
  assert.strictEqual(engine.classifyReviewMoveRich({ ply: 12, variant: 'trapdoor', legalCount: 20, beforeWin: 55, afterWin: 55, winDrop: 0.2, secondGap: 2, isBestMove: true }).tag, 'best');
  assert.strictEqual(engine.classifyReviewMoveRich({ ply: 12, variant: 'trapdoor', legalCount: 20, beforeWin: 55, afterWin: 53, winDrop: 2.0, secondGap: 2, isBestMove: false }).tag, 'excellent');
  assert.strictEqual(engine.classifyReviewMoveRich({ ply: 12, variant: 'trapdoor', legalCount: 20, beforeWin: 55, afterWin: 50, winDrop: 4.5, secondGap: 2, isBestMove: false }).tag, 'good');
  assert.strictEqual(engine.classifyReviewMoveRich({ ply: 12, variant: 'trapdoor', legalCount: 20, beforeWin: 55, afterWin: 46, winDrop: 9.0, secondGap: 2, isBestMove: false }).tag, 'inaccuracy');
  assert.strictEqual(engine.classifyReviewMoveRich({ ply: 12, variant: 'trapdoor', legalCount: 20, beforeWin: 55, afterWin: 40, winDrop: 15.0, secondGap: 2, isBestMove: false }).tag, 'mistake');
  assert.strictEqual(engine.classifyReviewMoveRich({ ply: 12, variant: 'trapdoor', legalCount: 20, beforeWin: 80, afterWin: 60, winDrop: 20.0, secondGap: 2, isBestMove: false, missedMate: true }).tag, 'miss');
  assert.strictEqual(engine.classifyReviewMoveRich({ ply: 12, variant: 'trapdoor', legalCount: 20, beforeWin: 55, afterWin: 20, winDrop: 35.0, secondGap: 2, isBestMove: false }).tag, 'blunder');

  // 6D. Interactive Line Explorer: branch at historical ply, play PV prefix, then Back to Main Line restores exact original game!
  const branchBox = runAppInContext(
    {
      setTimeout: () => 0,
      clearTimeout: () => {},
      setInterval: () => 0,
      clearInterval: () => {},
      performance: { now: () => Date.now() },
      document: undefined,
      window: undefined
    },
    `
    globalThis.__brApi = {
      load: (pgn) => {
        const p = parseFenOrPgnInput(pgn);
        gameState = p.state;
        viewPly = gameState.moveHistory.length;
        net.mode = 'local';
        analysisState.enabled = true;
      },
      step: (ply) => { viewPly = ply; },
      playPv: (ln, idx) => playAnalysisPvPrefix(ln, idx),
      promoteBranch: () => promoteAnalysisVariationToMainLine(),
      exitBranch: () => exitAnalysisVariation(),
      getState: () => gameState,
      getViewPly: () => viewPly,
      hasBranch: () => Boolean(analysisState.branchOrigin)
    };
    `
  );
  const br = branchBox.__brApi;
  br.load('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6');
  assert.strictEqual(br.getState().moveHistory.length, 6);
  br.step(2); // After 1. e4 e5
  const played = br.playPv({ pvUcis: ['f1c4', 'g8f6', 'd2d3'], evalCp: 25, mateIn: null }, 2);
  assert.strictEqual(played, true, 'Playing 3-ply PV prefix from ply 2 succeeds');
  assert.strictEqual(br.hasBranch(), true, 'Variation branch snapshot recorded');
  assert.deepStrictEqual(Array.from(br.getState().moveHistory), ['e4', 'e5', 'Bc4', 'Nf6', 'd3']);
  assert.strictEqual(br.exitBranch(), true, 'Back to Main Line succeeds');
  assert.strictEqual(br.hasBranch(), false, 'Branch cleared after exit');
  assert.deepStrictEqual(Array.from(br.getState().moveHistory), ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'], 'Original 6-ply main line restored completely untouched');
  assert.strictEqual(br.getViewPly(), 2, 'View ply restored to branch origin ply');

  // 6E. "Set as Main Line" commits explored variation permanently as the main game line!
  br.playPv({ pvUcis: ['f1c4', 'g8f6', 'd2d3'], evalCp: 25, mateIn: null }, 2);
  assert.strictEqual(br.hasBranch(), true, 'Entered variation branch again');
  assert.strictEqual(br.promoteBranch(), true, 'Set as Main Line succeeds');
  assert.strictEqual(br.hasBranch(), false, 'Branch bar hides after setting variation as main line');
  assert.deepStrictEqual(Array.from(br.getState().moveHistory), ['e4', 'e5', 'Bc4', 'Nf6', 'd3'], 'Explored variation is now permanently the main line');
  assert.strictEqual(br.exitBranch(), false, 'No prior branch left to revert after promotion');

  // Jumping multi-move PV prefix from the live end of a local game also creates a reversible variation branch!
  assert.strictEqual(br.playPv({ pvUcis: ['f8c5', 'c2c3'], evalCp: 10, mateIn: null }, 1), true);
  assert.strictEqual(br.hasBranch(), true, 'Multi-move PV jump at live end enters branch so user can Back or Set as Main Line');
  assert.strictEqual(br.exitBranch(), true);
  assert.deepStrictEqual(Array.from(br.getState().moveHistory), ['e4', 'e5', 'Bc4', 'Nf6', 'd3']);

  // 6F. Quality-Coded MultiPV Arrows: Green for #1 Best, Teal/Blue/Amber/Red for #2 based on real quality drop!
  const qBest = engine.getAnalysisLineQuality({ evalCp: 40, mateIn: null }, { evalCp: 40, mateIn: null }, 'w', 0);
  assert.strictEqual(qBest.tier, 'best');
  assert.strictEqual(qBest.rgb, '62, 207, 118');
  assert.strictEqual(qBest.scale, 1.0);
  assert.strictEqual(qBest.outline, true);

  const qStrong = engine.getAnalysisLineQuality({ evalCp: 40, mateIn: null }, { evalCp: 30, mateIn: null }, 'w', 1);
  assert.strictEqual(qStrong.tier, 'strong', 'Nearly-tied #2 gets teal strong tier');
  assert(qStrong.scale < 1.0, 'Secondary arrow is slimmer than #1 Best arrow');

  const qGood = engine.getAnalysisLineQuality({ evalCp: 120, mateIn: null }, { evalCp: 60, mateIn: null }, 'w', 1);
  assert.strictEqual(qGood.tier, 'good', 'Slightly weaker #2 gets calm blue tier');

  const qDubious = engine.getAnalysisLineQuality({ evalCp: 180, mateIn: null }, { evalCp: 40, mateIn: null }, 'w', 1);
  assert.strictEqual(qDubious.tier, 'dubious', 'Inaccuracy #2 gets amber tier (not blue)');

  const qMissedMate = engine.getAnalysisLineQuality({ evalCp: 29000, mateIn: 3 }, { evalCp: 150, mateIn: null }, 'w', 1);
  assert.strictEqual(qMissedMate.tier, 'bad', 'Missing forced mate for +1.5 has >=15% winDrop -> red/bad tier');

  const qBad = engine.getAnalysisLineQuality({ evalCp: 50, mateIn: null }, { evalCp: -320, mateIn: null }, 'w', 1);
  assert.strictEqual(qBad.tier, 'bad', 'Losing #2 gets red tier (never misleading blue!)');
  assert.strictEqual(qBad.rgb, '235, 87, 87');

  const qBlunderMate = engine.getAnalysisLineQuality({ evalCp: 0, mateIn: null }, { evalCp: -29000, mateIn: -3 }, 'w', 1);
  assert.strictEqual(qBlunderMate.tier, 'bad', 'Blundering into forced mate gets red tier');

  const qLostResistance = engine.getAnalysisLineQuality({ evalCp: -600, mateIn: null }, { evalCp: -620, mateIn: null }, 'w', 1);
  assert.strictEqual(qLostResistance.tier, 'strong', 'In an already-lost position, an equally good defensive try is not falsely marked bad');

  // 6G. Verify actual rendered SVG arrow fills, outline & layering (#1 bold outlined Green on top of slimmer Red #2!)
  const svgEls = new Map();
  const makeSvgMock = (id = '') => {
    const attrs = new Map();
    const classes = new Set();
    return {
      id,
      attrs,
      children: [],
      textContent: '',
      checked: true,
      disabled: false,
      value: '',
      dataset: {},
      style: { setProperty() {} },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        toggle(c, f) { if (f === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); } else if (f) classes.add(c); else classes.delete(c); },
        contains(c) { return classes.has(c); }
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k); },
      addEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      focus() {},
      getBoundingClientRect() { return { left: 0, top: 0, width: 260, height: 54 }; },
      appendChild(ch) { this.children.push(ch); return ch; },
      append(...chs) { this.children.push(...chs); },
      replaceChildren(...chs) { this.children = [...chs]; }
    };
  };
  const getSvgEl = (id) => {
    if (!svgEls.has(id)) svgEls.set(id, makeSvgMock(id));
    return svgEls.get(id);
  };
  const svgBox = runAppInContext(
    {
      document: {
        readyState: 'complete',
        body: makeSvgMock('body'),
        getElementById: getSvgEl,
        createElement: (t) => makeSvgMock(t),
        createElementNS: (_ns, t) => makeSvgMock(t),
        createDocumentFragment: () => makeSvgMock('frag'),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {}
      },
      window: {
        location: { search: '', pathname: '/', hash: '', origin: 'https://example.test' },
        history: { replaceState: () => {} },
        addEventListener: () => {},
        innerWidth: 1280,
        innerHeight: 800
      },
      localStorage: { getItem: () => null, setItem: () => {} },
      URLSearchParams,
      performance: { now: () => Date.now() },
      setTimeout: () => 0,
      clearTimeout: () => {},
      setInterval: () => 0,
      clearInterval: () => {}
    },
    `
    globalThis.__svgApi = {
      testArrows: () => {
        net.mode = 'local';
        const p = parseFenOrPgnInput('6k1/5ppp/8/8/8/8/r4PPP/4R1K1 w - - 0 1');
        gameState = p.state;
        viewPly = 0;
        analysisState.enabled = true;
        analysisState.showArrows = true;
        const m1 = parseUciMoveForState('e1e8', gameState);
        const m2 = parseUciMoveForState('e1d1', gameState);
        applyAnalysisResult({
          depth: 18,
          evalCp: 29000,
          mateIn: 1,
          bestMove: m1,
          lines: [
            { uci: 'e1e8', move: m1, evalCp: 29000, mateIn: 1, pvUcis: ['e1e8'], pvSans: ['Re8#'], pvText: 'Re8#' },
            { uci: 'e1d1', move: m2, evalCp: -29000, mateIn: -1, pvUcis: ['e1d1'], pvSans: ['Rd1'], pvText: 'Rd1' }
          ]
        }, gameState);
        // Simulate grabbing/selecting a piece while continuous deepening (analyzing=true) is still in flight!
        analysisState.lastAnalyzedKey = computeAnalysisPositionKey(gameState, viewPly);
        analysisState.analyzing = true;
        const reqBeforeGrab = analysisState.reqId;
        selectSquare(7, 4);
        renderAll();
        return {
          arrowGroups: dom.boardArrows.children,
          lineRows: dom.analysisLines.children,
          reqBeforeGrab,
          reqAfterGrab: analysisState.reqId,
          linesAfterGrab: analysisState.lines.length,
          bestArrowAfterGrab: analysisState.bestArrow
        };
      }
    };
    `
  );
  const svgRes = svgBox.__svgApi.testArrows();
  assert.strictEqual(svgRes.reqAfterGrab, svgRes.reqBeforeGrab, 'Grabbing a piece while deepening must NEVER cancel/restart analysis reqId');
  assert.strictEqual(svgRes.linesAfterGrab, 2, 'Grabbing a piece while deepening must NEVER wipe already-calculated PV lines');
  assert(svgRes.bestArrowAfterGrab, 'Grabbing a piece while deepening must NEVER wipe best-move arrow');
  assert.strictEqual(svgRes.arrowGroups.length, 2, 'Renders both #2 and #1 arrows in SVG overlay');
  const secondPoly = svgRes.arrowGroups[0].children[0];
  const bestPoly = svgRes.arrowGroups[1].children[0];
  assert.strictEqual(secondPoly.getAttribute('fill'), 'rgba(235, 87, 87, 0.62)', 'Losing #2 arrow renders in soft Red (never blue!)');
  assert.strictEqual(secondPoly.getAttribute('stroke'), undefined, 'Secondary arrow has no heavy outline');
  assert.strictEqual(bestPoly.getAttribute('fill'), 'rgba(62, 207, 118, 0.9)', '#1 Best arrow renders on top in bold Green');
  assert.strictEqual(bestPoly.getAttribute('stroke'), 'rgba(14, 20, 15, 0.44)', '#1 Best arrow has crisp dark edge halo');
  assert(svgRes.lineRows[0].className.includes('quality-best'), 'Line #1 row tagged quality-best');
  assert(svgRes.lineRows[1].className.includes('quality-bad'), 'Losing Line #2 row tagged quality-bad');

  console.log('6. PASS: Dice sync, Trapdoor routing, 11-tier Review, Quality-Coded SVG Arrows & Set-as-Main-Line verified!');
}

runAsyncAnalysisRegressionTests()
  .then(() => {
    console.log('\nALL ANALYSIS, PGN/FEN & SECRET MODE TESTS PASSED!');
  })
  .catch((err) => {
    console.error('Analysis regression tests FAILED:', err);
    process.exit(1);
  });
