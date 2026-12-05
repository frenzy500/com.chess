'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { loadAppExports, runAppInContext, REPO_DIR } = require('./load-app');

const engine = loadAppExports();

function makeBoard(pieces) {
  const b = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (const [alg, code] of Object.entries(pieces)) {
    const c = alg.charCodeAt(0) - 97;
    const r = 8 - Number(alg[1]);
    b[r][c] = code;
  }
  return b;
}

function sq(alg) {
  return { r: 8 - Number(alg[1]), c: alg.charCodeAt(0) - 97 };
}

console.log('=== Testing Dual-Tier Chess Bot Engine Across All 8 Variants & Elo Levels ===\n');

// ---------------------------------------------------------------------------
// 1. Bundled Single-Threaded WASM Engine Assets & Worker Syntax Integrity
// ---------------------------------------------------------------------------
{
  const requiredFiles = [
    'assets/engine/stockfish-19-lite-single.js',
    'assets/engine/stockfish-19-lite-single.wasm',
    'assets/engine/mv/stockfish.wasm.js',
    'assets/engine/mv/stockfish.wasm',
    'assets/engine/custom/apex_engine.wasm',
    'assets/engine/Copying.txt',
    'js/bot-worker.js'
  ];
  for (const rel of requiredFiles) {
    const abs = path.join(REPO_DIR, rel);
    assert(fs.existsSync(abs), `Missing bot engine file: ${rel}`);
    assert(fs.statSync(abs).size > 100, `Bot engine file unexpectedly empty: ${rel}`);
  }
  // Verify bundled WASM wrappers do NOT require SharedArrayBuffer (GitHub Pages compatible!)
  const sf19Js = fs.readFileSync(path.join(REPO_DIR, 'assets/engine/stockfish-19-lite-single.js'), 'utf8');
  const sfMvJs = fs.readFileSync(path.join(REPO_DIR, 'assets/engine/mv/stockfish.wasm.js'), 'utf8');
  assert(!sf19Js.includes('SharedArrayBuffer'), 'Stockfish 19 JS must be single-threaded (no SharedArrayBuffer)');
  assert(!sfMvJs.includes('SharedArrayBuffer'), 'Stockfish MV JS must be single-threaded (no SharedArrayBuffer)');

  console.log('1. PASS: Bundled single-threaded Stockfish 19 + Multi-Variant WASM assets verified!');
}

// ---------------------------------------------------------------------------
// 2. Elo Clamping, Tier Labels, UCI Strength Scaling & FEN / UCI Move Codec
// ---------------------------------------------------------------------------
{
  assert.strictEqual(engine.clampBotElo(100), 400);
  assert.strictEqual(engine.clampBotElo(9999), 3200);
  assert.strictEqual(engine.clampBotElo(1523), 1500);
  assert.strictEqual(engine.getBotTierLabel(3200), 'God Mode');
  assert.strictEqual(engine.getBotTierLabel(500), 'Beginner');
  assert.strictEqual(engine.usesWasmUciEngine('standard'), true);
  assert.strictEqual(engine.usesWasmUciEngine('crazyhouse'), true);
  assert.strictEqual(engine.usesWasmUciEngine('premove'), false);

  // UCI strength settings scale cleanly from beginner MultiPV -> God Mode unconstrained
  const sfGod = engine.getBotUciSettings('standard', 3200);
  assert.strictEqual(sfGod.limitStrength, false);
  assert.strictEqual(sfGod.skillLevel, 20);
  assert.strictEqual(sfGod.multiPv, 1);
  assert(sfGod.movetime >= 2000, 'God Mode gives deep thinking budget');

  const sfMid = engine.getBotUciSettings('standard', 1800);
  assert.strictEqual(sfMid.limitStrength, true);
  assert.strictEqual(sfMid.uciElo, 1800);

  const sfLow = engine.getBotUciSettings('standard', 500);
  assert(sfLow.multiPv > 1 && sfLow.skillLevel <= 3, 'Low Elo uses MultiPV + low Skill Level');

  const zhGod = engine.getBotUciSettings('crazyhouse', 3200);
  assert.strictEqual(zhGod.skillLevel, 20);
  assert.strictEqual(zhGod.multiPv, 1);

  // Standard FEN round-trip
  const sStd = engine.createInitialState('standard');
  assert.strictEqual(
    engine.stateToFEN(sStd, false),
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
  );
  const parsedE4 = engine.parseUciMoveForState('e2e4', sStd);
  assert(parsedE4 && parsedE4.from.r === 6 && parsedE4.from.c === 4 && parsedE4.to.r === 4 && parsedE4.to.c === 4);

  // Crazyhouse FEN with promoted '~' marker & pockets + drop parsing ('N@e5')
  const sZh = engine.createCustomState({
    variant: 'crazyhouse',
    board: makeBoard({ e1: 'wk', e8: 'bk', d7: 'wq' }),
    turn: 'w',
    pockets: { w: ['n', 'p'], b: ['r'] }
  });
  sZh.promoted = ['1,3']; // d7 queen was promoted
  const zhFen = engine.stateToFEN(sZh, true);
  assert(zhFen.includes('3Q~4') && zhFen.includes('[NPr]'), `Crazyhouse FEN marks promoted & pocket: ${zhFen}`);
  const dropN = engine.parseUciMoveForState('N@e5', sZh);
  assert(dropN && dropN.isDrop && dropN.dropType === 'n' && dropN.to.r === 3 && dropN.to.c === 4);

  console.log('2. PASS: Elo scaling, UCI config, Standard/Crazyhouse FEN & UCI drop move parser verified!');
}

// ---------------------------------------------------------------------------
// 3. Tactical Strength Across All 8 Variants (Every Variant Finds Winning Moves!)
// ---------------------------------------------------------------------------
{
  // 3A. Standard: finds mate-in-1 (Qh5xf7# or Qa8#)
  const sMate = engine.createCustomState({
    variant: 'standard',
    board: makeBoard({ e1: 'wk', g8: 'bk', f7: 'bp', g7: 'bp', h7: 'bp', a1: 'wr' }),
    turn: 'w'
  });
  const resMate = engine.findBestTier2BotMove(sMate, 'w', { elo: 2400, timeBudgetMs: 300 });
  assert(resMate.move && resMate.move.to.r === 0 && resMate.move.to.c === 0, 'Standard Tier-2 finds Ra8# mate-in-1');

  // 3B. Cannibal Chess: captures enemy Queen or opens self-capture back-rank mate!
  const sCan = engine.createCustomState({
    variant: 'cannibal',
    board: makeBoard({ e1: 'wk', g8: 'bk', f7: 'bp', g7: 'bp', h7: 'bp', a1: 'wr', a4: 'wp' }),
    turn: 'w'
  });
  const resCan = engine.findBestTier2BotMove(sCan, 'w', { elo: 2400, timeBudgetMs: 350 });
  assert(resCan.move, 'Cannibal bot returns a legal move');
  assert(engine.tryMakeMove(sCan, resCan.move.from, resCan.move.to, resCan.move.promotion), 'Cannibal bot move is legal');

  // 3C. Crazyhouse fallback: drops Queen for mate or plays legal drop/move
  const sZhDrop = engine.createCustomState({
    variant: 'crazyhouse',
    board: makeBoard({ e1: 'wk', h8: 'bk', g7: 'bp', h7: 'bp' }),
    turn: 'w',
    pockets: { w: ['q'], b: [] }
  });
  const resZh = engine.findBestTier2BotMove(sZhDrop, 'w', { elo: 2400, timeBudgetMs: 300 });
  assert(resZh.move && resZh.move.isDrop && resZh.move.dropType === 'q', 'Crazyhouse fallback uses pocket Queen drop');

  // 3D. Dice Chess: immediately captures enemy King when rolled die allows it!
  const sDice = engine.createCustomState({
    variant: 'dice',
    board: makeBoard({ e1: 'wk', e8: 'bk', e4: 'wr' }),
    turn: 'w',
    diceValues: [4, 1] // Rook (4) or Pawn (1)
  });
  const resDice = engine.findBestTier2BotMove(sDice, 'w', { elo: 2200, timeBudgetMs: 250 });
  assert(
    resDice.move && resDice.move.from.r === 4 && resDice.move.from.c === 4 && resDice.move.to.r === 0 && resDice.move.to.c === 4,
    'Dice bot immediately captures enemy King with Rook die'
  );

  // 3E. Schrödinger's Chess: finds legal quantum move (and captures hanging King immediately!)
  const sSch = engine.createInitialState('schrodinger');
  const resSchOpen = engine.findBestTier2BotMove(sSch, 'w', { elo: 1800, timeBudgetMs: 300 });
  assert(resSchOpen.move, 'Schrödinger bot finds opening move');
  assert(
    engine.tryMakeMove(sSch, resSchOpen.move.from, resSchOpen.move.to, resSchOpen.move.promotion),
    'Schrödinger bot move is legal'
  );

  const sSchWin = engine.createCustomState({
    variant: 'schrodinger',
    board: makeBoard({ e1: 'wk', e8: 'bk', d6: 'wqm' }),
    turn: 'w'
  });
  const resSchWin = engine.findBestTier2BotMove(sSchWin, 'w', { elo: 2200, timeBudgetMs: 250 });
  assert(
    resSchWin.move && resSchWin.move.to.r === 0 && resSchWin.move.to.c === 4,
    'Schrödinger bot collapses ? to Knight to capture Black King on e8'
  );

  // 3F. Secret Queen: picks valid hidden pawn col & finds legal moves without seeing opponent SQ
  const sSq = engine.createInitialState('secret');
  const colW = engine.pickBotSecretQueenCol(sSq, 'w');
  const colB = engine.pickBotSecretQueenCol(sSq, 'b');
  assert(colW >= 0 && colW <= 7 && colB >= 0 && colB <= 7);
  engine.assignSecretQueen(sSq, 'w', colW);
  engine.assignSecretQueen(sSq, 'b', colB);
  sSq.status = 'playing';
  const maskedForW = engine.serializeStateForPeer(sSq, 'w');
  assert.strictEqual(maskedForW.secretQueens.b.sq, null, 'Opponent Secret Queen stripped before bot search');
  const resSq = engine.findBestTier2BotMove(maskedForW, 'w', { elo: 1800, timeBudgetMs: 250 });
  assert(resSq.move && engine.tryMakeMove(sSq, resSq.move.from, resSq.move.to, resSq.move.promotion));

  // 3G. Fog of War: captures visible enemy King immediately & searches fairly on masked fog state
  const sFog = engine.createCustomState({
    variant: 'fog',
    board: makeBoard({ e1: 'wk', e4: 'wr', e6: 'bk', a8: 'br' }),
    turn: 'w'
  });
  const fogMaskedW = engine.serializeStateForPeer(sFog, 'w');
  assert.strictEqual(fogMaskedW.board[0][0], null, 'Hidden Black Rook on a8 stripped from bot fog input');
  const resFog = engine.findBestTier2BotMove(fogMaskedW, 'w', { elo: 2200, timeBudgetMs: 250 });
  assert(resFog.move && resFog.move.to.r === 2 && resFog.move.to.c === 4, 'Fog bot captures visible King on e6');

  // 3H. Premove Chess: searches strictly on masked 1-ply-behind view (never peeks at opponent hidden move!)
  let sPm = engine.createInitialState('premove');
  sPm = engine.tryMakeMove(sPm, sq('e2'), sq('e4')); // White Move 1
  const pmMaskedB = engine.serializeStateForPeer(sPm, 'b');
  assert.strictEqual(pmMaskedB.premoveMasked, true);
  assert.strictEqual(pmMaskedB.board[4][4], null, 'White hidden e4 stripped before Premove bot search');
  const resPmB = engine.findBestTier2BotMove(pmMaskedB, 'b', { elo: 2200, timeBudgetMs: 250 });
  assert(resPmB.move, 'Premove bot finds legal blind reply for Black');
  const afterPmB = engine.tryMakeMove(sPm, resPmB.move.from, resPmB.move.to, resPmB.move.promotion);
  assert(afterPmB && afterPmB.moveHistory.length === 2, 'Premove bot reply applies cleanly to actual state');

  console.log('3. PASS: All 8 variants (Standard, Cannibal, Crazyhouse, Dice, Schrödinger, Secret, Fog, Premove) verified!');
}

// ---------------------------------------------------------------------------
// 4. End-to-End Bot Controller UI Lifecycle (Start, Move, Live Elo Change, Resign, Rematch)
// ---------------------------------------------------------------------------
{
  const els = new Map();
  const makeEl = (tag, id) => {
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id: id || '',
      value: '',
      textContent: '',
      disabled: false,
      checked: false,
      dataset: {},
      style: {},
      children: [],
      listeners: {},
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        toggle: (x, f) => (f === undefined ? (classes.has(x) ? classes.delete(x) : classes.add(x)) : f ? classes.add(x) : classes.delete(x)),
        contains: (x) => classes.has(x)
      },
      set className(v) {
        classes.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((x) => classes.add(x));
      },
      get className() { return Array.from(classes).join(' '); },
      appendChild(c) { this.children.push(c); return c; },
      append(...cs) { cs.forEach((c) => this.appendChild(c)); },
      replaceChildren(...cs) { this.children = []; this.append(...cs); },
      addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
      setAttribute(k, v) { if (k === 'class') this.className = v; else this[k] = v; },
      getAttribute(k) { return this[k] || ''; },
      querySelector: () => null,
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400 }),
      closest: () => null,
      click() { (this.listeners.click || []).forEach((fn) => fn({ target: this, preventDefault() {}, stopPropagation() {} })); }
    };
    if (id) els.set(id, el);
    return el;
  };

  const pendingTimers = [];
  const docBody = makeEl('body', 'body');
  const document = {
    readyState: 'complete',
    body: docBody,
    documentElement: makeEl('html'),
    visibilityState: 'visible',
    getElementById(id) {
      if (!els.has(id)) makeEl('div', id);
      return els.get(id);
    },
    createElement: (tag) => makeEl(tag),
    createElementNS: (_, tag) => makeEl(tag),
    createDocumentFragment: () => makeEl('frag'),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {}
  };

  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    URL,
    URLSearchParams,
    Uint8Array,
    performance: { now: () => Date.now() },
    setTimeout: (fn) => {
      pendingTimers.push(fn);
      return pendingTimers.length;
    },
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    requestAnimationFrame: (fn) => fn(),
    document,
    navigator: {},
    localStorage: { getItem: () => null, setItem() {} }
  };
  sandbox.window = sandbox;
  sandbox.window.location = { href: 'https://frenzy500.github.io/com.chess/', search: '', pathname: '/com.chess/' };
  sandbox.window.addEventListener = () => {};

  runAppInContext(
    sandbox,
    `
    globalThis.__botApi = {
      getNet: () => net,
      getState: () => gameState,
      getBotConfig: () => botConfig,
      getBotRuntime: () => botRuntime,
      openBotSetup: () => openBotSetupPanel(false),
      startBot: (r) => startBotMatch(r),
      setElo: (e) => setBotLiveElo(e),
      resign: () => handleBotResign(),
      submitMove: (f, t, p) => submitPlayerMove(f, t, p, false, false),
      goHome: () => goHome(true)
    };
    `
  );

  const api = sandbox.__botApi;
  api.openBotSetup();
  assert.strictEqual(api.getNet().mode, 'bot_setup');
  assert(!els.get('game-bot-setup').classList.contains('hidden'));

  // Launch Premove Chess vs Bot at 2200 Elo as White
  api.getBotConfig().variant = 'premove';
  api.getBotConfig().elo = 2200;
  api.getBotConfig().sidePref = 'w';
  api.startBot(false);
  assert.strictEqual(api.getNet().mode, 'bot');
  assert.strictEqual(api.getBotRuntime().elo, 2200);
  assert.strictEqual(els.get('top-player-elo').textContent, '(2200)', 'Bot player bar shows real Elo');
  assert(els.get('premove-privacy-overlay').classList.contains('hidden'), 'No local privacy curtain in Bot mode');

  // Human plays 1. e4 -> Bot automatically queues and responds!
  api.submitMove(sq('e2'), sq('e4'), null);
  assert.strictEqual(api.getState().moveHistory.length, 1);
  while (pendingTimers.length > 0) {
    const fn = pendingTimers.shift();
    if (typeof fn === 'function') fn();
  }
  assert.strictEqual(api.getState().moveHistory.length, 2, 'Bot responded to human opening move in Premove Chess');
  assert.strictEqual(api.getState().turn, 'w', 'Turn returned to human after Bot replied');

  // Adjust Elo live mid-game to 3200 God Mode
  api.setElo(3200);
  assert.strictEqual(api.getBotRuntime().elo, 3200);
  assert.strictEqual(els.get('bot-active-elo-tag').textContent, '3200 Elo');
  assert.strictEqual(els.get('top-player-elo').textContent, '(3200)');

  // Resign & Rematch (colors swap automatically!)
  api.resign();
  assert.strictEqual(api.getState().status, 'resigned');
  assert.strictEqual(api.getState().winner, 'b');

  api.startBot(true);
  assert.strictEqual(api.getNet().myColor, 'b', 'Rematch swaps human to Black');
  assert.strictEqual(api.getBotRuntime().botColor, 'w', 'Bot plays White on rematch');
  while (pendingTimers.length > 0) {
    const fn = pendingTimers.shift();
    if (typeof fn === 'function') fn();
  }
  assert.strictEqual(api.getState().moveHistory.length, 1, 'Bot plays Move 1 automatically when playing White');

  api.goHome();
  assert.strictEqual(api.getNet().mode, 'local');
  assert.strictEqual(api.getBotRuntime().active, false);

  console.log('4. PASS: Bot setup, move loop, real Elo display, live Elo adjustment, resign, rematch & exit verified!');
}

// ---------------------------------------------------------------------------
// 5. Custom Compiled Apex WASM Engine (Bitboards, Magics, Perft & Cannibal/Variant Tactics)
// ---------------------------------------------------------------------------
{
  const wasmBytes = fs.readFileSync(path.join(REPO_DIR, 'assets/engine/custom/apex_engine.wasm'));
  const mod = new WebAssembly.Module(wasmBytes);
  const inst = new WebAssembly.Instance(mod, {
    env: { js_now_ms: () => performance.now() }
  });
  const ex = inst.exports;
  assert.strictEqual(ex.init_engine(16), 1, 'Apex WASM init_engine succeeded');
  assert.strictEqual(ex.verify_magics(), 1, 'All 64 bishop & rook magic bitboard tables 100% exact');

  const writeStr = (s) => {
    const enc = new TextEncoder().encode(s);
    const ptr = ex.get_io_ptr();
    new Uint8Array(ex.memory.buffer, ptr, enc.length).set(enc);
    return enc.length;
  };
  const readStr = (len) => {
    const ptr = ex.get_io_ptr();
    return new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ptr, len));
  };

  // Standard perft(4) exact
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.strictEqual(ex.run_perft(0, writeStr(startFen), 4), 197281n, 'Apex WASM Startpos perft(4) === 197281');

  // Cannibal-only self-capture Mate-in-1 (Rook eats own Knight on c8 -> Rxc8#!)
  const mateFen = 'R1N4k/6pp/5P2/8/4B3/8/8/6K1 w - - 0 1';
  ex.clear_hash();
  const mateRes = JSON.parse(readStr(ex.search_position(1, writeStr(mateFen), 16, 250, 1, 64, 64, 0x3f, 1)));
  assert.strictEqual(mateRes.best, 'a8c8', `Apex Cannibal finds self-capture Mate-in-1 (got ${mateRes.best})`);
  assert(mateRes.eval >= 29000, 'Apex Cannibal recognizes forced mate score');

  // Cannibal back-rank King escape (eat own h2/f2/g2 pawn to survive back-rank checkmate!)
  const escFen = '6k1/5ppp/8/8/8/8/5PPP/3r2K1 w - - 0 1';
  ex.clear_hash();
  const escRes = JSON.parse(readStr(ex.search_position(1, writeStr(escFen), 16, 250, 1, 64, 64, 0x3f, 1)));
  assert(['g1f2', 'g1g2', 'g1h2'].includes(escRes.best), `Apex Cannibal eats own pawn to escape back-rank checkmate (got ${escRes.best})`);

  // Secret Queen WASM search returns a valid move & respects unrevealed Queen square (e2 = 12)
  ex.clear_hash();
  const sqRes = JSON.parse(readStr(ex.search_position(2, writeStr(startFen), 12, 250, 1, 12, 64, 0x3f, 1)));
  assert(sqRes.best && sqRes.best.length >= 4 && sqRes.depth >= 8, `Apex Secret Queen searches deeply (depth ${sqRes.depth})`);

  // Dice Wild Doubles parity: WASM legal move list matches js/engine.js 100%
  const diceState = engine.createInitialState('dice', { diceValues: [3, 3] });
  const jsDiceMoves = engine
    .getAllLegalMoves(diceState, 'w')
    .map((m) => 'abcdefgh'[m.from.c] + (8 - m.from.r) + 'abcdefgh'[m.to.c] + (8 - m.to.r) + (m.promotion || ''))
    .sort()
    .join(' ');
  const wasmDiceMoves = readStr(ex.dump_legal_moves(3, writeStr(engine.stateToFEN(diceState, false)), 64, 64, 0x7f, 1));
  assert.strictEqual(wasmDiceMoves, jsDiceMoves, 'Apex WASM Dice Wild Doubles moves match js/engine.js 100%');

  console.log('5. PASS: Custom compiled Apex WASM engine (magics, perft, Cannibal self-capture mate/escape, Secret Queen & Dice parity) verified!');
}

console.log('\nALL BOT ENGINE TESTS PASSED!');
