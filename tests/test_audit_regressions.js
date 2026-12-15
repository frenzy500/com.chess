'use strict';

const assert = require('assert');
const { getAppSources, runAppInContext } = require('./load-app');

const { html, css, js } = getAppSources();

const htmlIds = new Set();
const idRe = /\bid="([^"]+)"/g;
let m;
while ((m = idRe.exec(html)) !== null) htmlIds.add(m[1]);

function makeFakeElement(tag = 'div', id = '') {
  const classes = new Set();
  const listeners = {};
  const attrs = {};
  const el = {
    tagName: tag.toUpperCase(),
    id,
    value: '',
    textContent: '',
    disabled: false,
    draggable: false,
    src: '',
    alt: '',
    title: '',
    dataset: {},
    style: {
      setProperty(k, v) {
        this[k] = v;
      },
      removeProperty(k) {
        delete this[k];
      }
    },
    scrollTop: 0,
    scrollHeight: 100,
    children: [],
    setAttribute(k, v) {
      attrs[k] = v;
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    closest() {
      return null;
    },
    get className() {
      return [...classes].join(' ');
    },
    set className(v) {
      classes.clear();
      String(v)
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        const should = force === undefined ? !classes.has(c) : Boolean(force);
        if (should) classes.add(c);
        else classes.delete(c);
      },
      contains: (c) => classes.has(c)
    },
    appendChild(child) {
      if (child && child.isFrag) this.children.push(...child.children);
      else if (child) this.children.push(child);
      return child;
    },
    append(...nodes) {
      nodes.forEach((n) => this.appendChild(n));
    },
    replaceChildren(...nodes) {
      this.children = [];
      nodes.forEach((n) => this.appendChild(n));
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 640, bottom: 640, width: 640, height: 640 };
    },
    addEventListener(ev, fn) {
      (listeners[ev] ||= []).push(fn);
    },
    click() {
      for (const fn of listeners.click || []) fn({ stopPropagation() {}, preventDefault() {}, target: el });
    },
    trigger(ev, payload = {}) {
      for (const fn of listeners[ev] || []) {
        fn({ stopPropagation() {}, preventDefault() {}, target: el, ...payload });
      }
    }
  };
  return el;
}

function createAppSandbox() {
  const elements = new Map();
  for (const id of htmlIds) {
    elements.set(id, makeFakeElement('div', id));
  }
  const body = makeFakeElement('body', 'body');
  const documentListeners = {};
  const audioEvents = [];

  class FakeAudioContext {
    constructor() {
      this.currentTime = 1.0;
      this.sampleRate = 44100;
      this.state = 'running';
      this.destination = {};
    }
    resume() {
      return Promise.resolve();
    }
    createBuffer(ch, len) {
      return { getChannelData: () => new Float32Array(len) };
    }
    createBufferSource() {
      return {
        buffer: null,
        connect() {},
        start(t) {
          audioEvents.push({ type: 'noise', t });
        }
      };
    }
    createBiquadFilter() {
      return {
        type: 'bandpass',
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        Q: { setValueAtTime() {} },
        connect() {}
      };
    }
    createOscillator() {
      const node = {
        type: 'sine',
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
        start(t) {
          audioEvents.push({ type: 'osc', wave: node.type, t });
        },
        stop() {}
      };
      return node;
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {}
        },
        connect() {}
      };
    }
  }

  let fakePerfMs = 10000;
  let clipboardCopied = null;
  const storage = new Map();

  const documentObj = {
    body,
    title: 'Chess',
    visibilityState: 'visible',
    getElementById(id) {
      return elements.get(id) || null;
    },
    createElement(tag) {
      return makeFakeElement(tag);
    },
    createElementNS(_ns, tag) {
      return makeFakeElement(tag);
    },
    createDocumentFragment() {
      return {
        isFrag: true,
        children: [],
        appendChild(ch) {
          this.children.push(ch);
          return ch;
        }
      };
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener(ev, fn) {
      (documentListeners[ev] ||= []).push(fn);
    }
  };

  class DummyPeer {
    constructor(id) {
      this.id = id;
      this.destroyed = false;
      this.disconnected = false;
    }
    on() {}
    destroy() {
      this.destroyed = true;
    }
  }

  const windowObj = {
    location: { href: 'http://127.0.0.1:8766/', pathname: '/', search: '', hash: '' },
    history: { replaceState() {} },
    innerWidth: 1366,
    innerHeight: 850,
    AudioContext: FakeAudioContext,
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' })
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
    Promise,
    Error,
    TypeError,
    RegExp,
    Float32Array,
    Uint8Array,
    URL,
    URLSearchParams,
    performance: { now: () => fakePerfMs },
    navigator: {
      clipboard: {
        writeText(txt) {
          clipboardCopied = txt;
          return Promise.resolve();
        }
      }
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    document: documentObj,
    window: windowObj,
    Peer: DummyPeer,
    setTimeout: (fn, ms) => {
      const id = setTimeout(fn, ms);
      if (id && typeof id.unref === 'function') id.unref();
      return id;
    },
    clearTimeout,
    setInterval: (fn, ms) => {
      const id = setInterval(fn, ms);
      if (id && typeof id.unref === 'function') id.unref();
      return id;
    },
    clearInterval,
    requestAnimationFrame: (fn) => fn()
  };

  runAppInContext(
    sandbox,
    `
    globalThis.__api = {
      getGameState: () => gameState,
      setGameState: (s) => { gameState = s; viewPly = s.moveHistory.length; },
      getNet: () => net,
      getClock: () => clockState,
      getBotRuntime: () => botRuntime,
      getAnalysisState: () => analysisState,
      getDom: () => dom,
      getPremoveQueue: () => premoveQueue,
      setPremoveQueue: (q) => { premoveQueue = q; },
      getSecretPickSq: () => secretPickSq,
      getSecretPickCol: () => secretPickCol,
      setSecretPickSq: (sq) => { secretPickSq = sq; secretPickCol = sq ? sq.c : null; },
      createInitialState,
      createCustomState,
      assignSecretQueen,
      tryMakeMove,
      serializeStateForPeer,
      validateAndHydrateState,
      scheduleBotActionIfNeeded,
      handleHostIncomingData,
      handleGuestIncomingData,
      handleResignClick,
      handleOfferDrawClick,
      handleAcceptDraw,
      handleRematchClick,
      pauseClockPreserveElapsed,
      setAnalysisModeEnabled,
      createGameRoom,
      goHome,
      renderAll,
      sanitizePremoveQueue,
      getProjectedPremoveState,
      playSound,
      submitPlayerMove,
      setMobileTab,
      handleBoardPointerDown: typeof handleBoardPointerDown === 'function' ? handleBoardPointerDown : null
    };
  `
  );

  // Boot DOM bindings
  for (const fn of documentListeners.DOMContentLoaded || []) fn();

  return {
    api: sandbox.__api,
    elements,
    audioEvents,
    advancePerf: (ms) => {
      fakePerfMs += ms;
    },
    getClipboard: () => clipboardCopied
  };
}

function makeEmptyBoard() {
  return Array.from({ length: 8 }, () => Array(8).fill(null));
}

function plain(val) {
  return JSON.parse(JSON.stringify(val));
}

// ---------------------------------------------------------------------------
// 1. Static Hygiene & Regression Checks
// ---------------------------------------------------------------------------
assert(!/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/.test(js), 'Zero unsafe HTML sinks allowed');
assert(!/backdrop-filter\s*:/.test(css), 'Zero backdrop-filter allowed');
assert(!/\bcommitBotMove\s*\(/.test(js), 'Deprecated commitBotMove() must not exist');
assert(!/\bcopyText\s*\(/.test(js), 'Nonexistent copyText() must not exist');
assert(!/clockState\.lastTick\b/.test(js), 'Dead clockState.lastTick must be removed');
assert(!/dom\.mobAnalysisBtn\b/.test(js), 'Dead dom.mobAnalysisBtn must be removed');
assert(!/premoveAutoPassTimer\b/.test(js), 'Dead premoveAutoPassTimer must be removed');
assert(!/function\s+computeBoardMaterialForColor\b/.test(js), 'Dead computeBoardMaterialForColor must be removed');
assert(!/function\s+sameCoordSq\b/.test(js), 'Dead sameCoordSq must be removed');
assert(!/function\s+cloneRewindCell\b/.test(js), 'Dead cloneRewindCell must be removed');

// ---------------------------------------------------------------------------
// 2. Laser Chess Bot Mandatory King Capture (no ReferenceError: commitBotMove)
// ---------------------------------------------------------------------------
{
  const { api } = createAppSandbox();
  const board = makeEmptyBoard();
  board[7][4] = 'wk'; // e1
  board[0][4] = 'bk'; // e8
  board[4][4] = 'br'; // e4 — attacks exposed White King on e1!
  const st = api.createCustomState({ variant: 'laser', board, turn: 'b' });
  api.setGameState(st);

  const net = api.getNet();
  net.mode = 'bot';
  net.myColor = 'w';
  const br = api.getBotRuntime();
  br.active = true;
  br.botColor = 'b';
  br.thinking = false;

  // Must not throw ReferenceError: commitBotMove is not defined
  api.scheduleBotActionIfNeeded();
  const after = api.getGameState();
  assert.strictEqual(after.status, 'king_captured', 'Bot must capture exposed King immediately');
  assert.strictEqual(after.winner, 'b', 'Black bot must win by capturing exposed White King');
}

// ---------------------------------------------------------------------------
// 3. Copy Current FEN button uses copyTextWithFeedback without ReferenceError
// ---------------------------------------------------------------------------
{
  const { elements, getClipboard } = createAppSandbox();
  const btn = elements.get('pgn-copy-fen-btn');
  assert(btn, '#pgn-copy-fen-btn must exist');
  btn.click();
  assert(
    typeof getClipboard() === 'string' && getClipboard().startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR'),
    'Clicking #pgn-copy-fen-btn must copy current FEN without throwing'
  );
}

// ---------------------------------------------------------------------------
// 4. Secret Queen History Frame Anti-Cheat Masking & Hydration Preservation
// ---------------------------------------------------------------------------
{
  const { api } = createAppSandbox();
  let st = api.createInitialState('secret');
  api.assignSecretQueen(st, 'w', 4); // White e2 (6,4)
  api.assignSecretQueen(st, 'b', 3); // Black d7 (1,3)
  st.status = 'playing';
  st = api.tryMakeMove(st, { r: 6, c: 0 }, { r: 5, c: 0 }); // a3
  st = api.tryMakeMove(st, { r: 1, c: 0 }, { r: 2, c: 0 }); // a6
  assert(st && st.historyFrames.length >= 3, 'Should have 3 history frames');

  const peerPayloadForBlack = api.serializeStateForPeer(st, 'b');
  assert.strictEqual(
    peerPayloadForBlack.secretQueens.w.sq,
    null,
    'Top-level opponent unrevealed Secret Queen must be masked'
  );
  assert.deepStrictEqual(
    plain(peerPayloadForBlack.secretQueens.b.sq),
    { r: 1, c: 3 },
    'Own Secret Queen must remain visible'
  );
  for (const frame of peerPayloadForBlack.historyFrames) {
    if (frame.secretQueens) {
      assert.strictEqual(
        frame.secretQueens.w.sq,
        null,
        'Every history frame must mask opponent unrevealed Secret Queen over the wire'
      );
      assert.deepStrictEqual(
        plain(frame.secretQueens.b.sq),
        { r: 1, c: 3 },
        'Every history frame must preserve peer own Secret Queen'
      );
    }
  }

  const hydrated = api.validateAndHydrateState(peerPayloadForBlack);
  assert(hydrated && hydrated.historyFrames.length > 0, 'Hydrated state must include historyFrames');
  const latestFrame = hydrated.historyFrames[hydrated.historyFrames.length - 1];
  assert(latestFrame.secretQueens, 'Hydrated history frame must retain secretQueens');
  assert.strictEqual(latestFrame.secretQueens.w.sq, null, 'Hydrated frame must keep opponent masked');
  assert.deepStrictEqual(
    plain(latestFrame.secretQueens.b.sq),
    { r: 1, c: 3 },
    'Hydrated frame must preserve Guest own Secret Queen badge across replay scrubbing'
  );
}

// ---------------------------------------------------------------------------
// 5. Clock Bank Preservation (no backwards jump on resign / draw / Laser freeze)
// ---------------------------------------------------------------------------
{
  const { api, advancePerf } = createAppSandbox();
  const net = api.getNet();
  const clock = api.getClock();
  net.mode = 'online';
  net.role = 'host';
  net.myColor = 'w';
  net.conn = { open: true, send() {} };

  const st = api.createInitialState('standard');
  api.setGameState(st);
  clock.timed = true;
  clock.whiteMs = 300000;
  clock.blackMs = 300000;
  clock.running = true;
  clock.lastSyncPerf = 10000;

  advancePerf(4500);
  // Guest sends resign while White's clock has been ticking for 4.5s
  api.handleHostIncomingData({ type: 'resign' });
  assert.strictEqual(clock.running, false, 'Clock must pause on resign');
  assert.strictEqual(clock.whiteMs, 295500, 'Elapsed active turn time must be deducted rather than jumping back');
  assert.strictEqual(api.getGameState().status, 'resigned');

  // Mutual draw agreement also preserves elapsed time
  const st2 = api.createInitialState('standard');
  api.setGameState(st2);
  net.drawOfferedBy = 'w';
  clock.whiteMs = 200000;
  clock.blackMs = 200000;
  clock.running = true;
  clock.lastSyncPerf = 14500;
  advancePerf(3200);
  api.handleHostIncomingData({ type: 'draw_accept' });
  assert.strictEqual(clock.running, false);
  assert.strictEqual(clock.whiteMs, 196800, 'Draw accept must deduct elapsed active time before pausing');

  // Guest optimistic Laser Chess move also preserves elapsed time
  const laserSt = api.createInitialState('laser');
  api.setGameState(laserSt);
  net.role = 'guest';
  net.myColor = 'w';
  clock.whiteMs = 120000;
  clock.blackMs = 120000;
  clock.running = true;
  clock.lastSyncPerf = 17700;
  advancePerf(2300);
  api.submitPlayerMove({ r: 6, c: 4 }, { r: 4, c: 4 }, null, false, false);
  assert.strictEqual(clock.running, false, 'Laser Chess optimistic move pauses clock');
  assert.strictEqual(clock.whiteMs, 117700, 'Guest optimistic Laser freeze must deduct elapsed thinking time');
}

// ---------------------------------------------------------------------------
// 6. Analysis Mode & Stale Premove Isolation on Online Join (sync_state first)
// ---------------------------------------------------------------------------
{
  const { api } = createAppSandbox();
  api.setAnalysisModeEnabled(true);
  assert.strictEqual(api.getAnalysisState().enabled, true);
  api.setPremoveQueue([{ from: { r: 6, c: 4 }, to: { r: 4, c: 4 }, promotion: null }]);

  const net = api.getNet();
  net.mode = 'joining';
  net.role = 'guest';
  net.conn = { open: true, send() {} };

  const hostState = api.createInitialState('teleport');
  const wire = api.serializeStateForPeer(hostState, 'b');
  api.handleGuestIncomingData({
    type: 'sync_state',
    matchId: 'm_test_join',
    stateSeq: 1,
    yourColor: 'b',
    hostName: 'Host',
    state: wire,
    clock: { timed: false, minutes: 10, incrementSec: 0, whiteMs: 600000, blackMs: 600000, running: false }
  });

  assert.strictEqual(net.mode, 'online', 'Guest transitions joining -> online on sync_state');
  assert.strictEqual(
    api.getAnalysisState().enabled,
    false,
    'Analysis Mode must be disabled when Guest enters online match via sync_state'
  );
  assert.strictEqual(
    api.getPremoveQueue().length,
    0,
    'Stale premoveQueue must be cleared when Guest enters online match via sync_state'
  );

  // Creating an online room must also disable local Analysis Mode
  api.goHome(true);
  api.setAnalysisModeEnabled(true);
  assert.strictEqual(api.getAnalysisState().enabled, true);
  api.createGameRoom();
  assert.strictEqual(api.getAnalysisState().enabled, false, 'createGameRoom must disable local Analysis Mode');
}

// ---------------------------------------------------------------------------
// 7. Pick-Phase Rematch Blocking & Guest Leave-Resign Handling
// ---------------------------------------------------------------------------
{
  const { api, elements } = createAppSandbox();
  const net = api.getNet();
  net.mode = 'online';
  net.role = 'host';
  net.myColor = 'w';
  net.conn = { open: true, send() {} };

  const tpState = api.createInitialState('teleport');
  assert.strictEqual(tpState.status, 'teleport_pick');
  api.setGameState(tpState);
  api.renderAll();

  assert.strictEqual(elements.get('rematch-btn').disabled, true, 'Rematch must be disabled during teleport_pick');
  api.handleRematchClick();
  assert.strictEqual(net.myRematchWanted, false, 'handleRematchClick must ignore clicks during teleport_pick');
  api.handleHostIncomingData({ type: 'rematch_request' });
  assert.strictEqual(net.peerRematchWanted, false, 'Incoming rematch_request must be ignored during teleport_pick');

  // Guest leaves/resigns during teleport_pick -> Host wins immediately instead of hanging
  api.handleHostIncomingData({ type: 'resign' });
  assert.strictEqual(api.getGameState().status, 'resigned', 'Guest resign during teleport_pick must end game');
  assert.strictEqual(api.getGameState().winner, 'w', 'Host must receive victory when Guest resigns during pick phase');
}

// ---------------------------------------------------------------------------
// 8. Rewind & Secret Queen Premoves Survive Sanitization & Projection
// ---------------------------------------------------------------------------
{
  const { api } = createAppSandbox();
  const net = api.getNet();
  net.mode = 'bot';
  net.myColor = 'w';

  // 8A: Rewind Chess premove (White plays e2->e4, then on Black's turn queues pure Rewind e4->e2)
  let rw = api.createInitialState('rewind');
  rw = api.tryMakeMove(rw, { r: 6, c: 4 }, { r: 4, c: 4 }); // e4
  assert.strictEqual(rw.turn, 'b');
  api.setGameState(rw);
  api.setPremoveQueue([{ from: { r: 4, c: 4 }, to: { r: 6, c: 4 }, promotion: null }]);
  api.sanitizePremoveQueue();
  assert.strictEqual(
    api.getPremoveQueue().length,
    1,
    'Queued pure Rewind premove (e4->e2) must survive sanitizePremoveQueue()'
  );
  const rwProj = api.getProjectedPremoveState();
  assert.strictEqual(rwProj.board[6][4], 'wp', 'Projected Rewind premove must place pawn back on e2');
  assert.strictEqual(rwProj.rewind[6][4].used, true, 'Projected Rewind premove must mark piece Rewind as spent');

  // 8B: Secret Queen premove (unrevealed White Secret Queen on e2 blocked by piece on e3, queues Queen move e2 -> e5)
  const sqBoard = makeEmptyBoard();
  sqBoard[7][4] = 'wk';
  sqBoard[0][4] = 'bk';
  sqBoard[6][4] = 'wp'; // e2 = White Secret Queen
  sqBoard[5][4] = 'wn'; // e3 = blocking friendly piece (requires soloState secretQueens!)
  sqBoard[1][0] = 'bp';
  const sqSt = api.createCustomState({ variant: 'secret', board: sqBoard, turn: 'b' });
  api.assignSecretQueen(sqSt, 'w', 4, 6);
  api.assignSecretQueen(sqSt, 'b', 0, 1);
  sqSt.status = 'playing';
  api.setGameState(sqSt);

  api.setPremoveQueue([{ from: { r: 6, c: 4 }, to: { r: 3, c: 4 }, promotion: null }]); // e2 -> e5
  api.sanitizePremoveQueue();
  assert.strictEqual(
    api.getPremoveQueue().length,
    1,
    'Queued Secret Queen non-pawn premove must survive sanitizePremoveQueue() even along a blocked ray'
  );
  const sqProj = api.getProjectedPremoveState();
  assert.deepStrictEqual(
    plain(sqProj.secretQueens.w.sq),
    { r: 3, c: 4 },
    'Projected Secret Queen metadata must follow queued premove'
  );
}

// ---------------------------------------------------------------------------
// 9. Secret Queen Custom Non-Backrank Pawn Picking & Zero-Pawn Edge Case
// ---------------------------------------------------------------------------
{
  const { api, elements } = createAppSandbox();
  const net = api.getNet();
  net.mode = 'local';

  // 9A: Custom position where pawns are ONLY on ranks 4 & 5 (e4 and d5, NOT ranks 2 & 7!)
  const board = makeEmptyBoard();
  board[7][4] = 'wk';
  board[0][4] = 'bk';
  board[4][4] = 'wp'; // e4
  board[3][3] = 'bp'; // d5
  const customSq = api.createCustomState({ variant: 'secret', board, turn: 'w' });
  assert.strictEqual(customSq.status, 'secret_pick');
  api.setGameState(customSq);
  api.renderAll();

  // Random pick must pick the actual e4 pawn (4, 4), never an empty column
  elements.get('secret-random-btn').click();
  assert.deepStrictEqual(plain(api.getSecretPickSq()), { r: 4, c: 4 }, 'Random button must select actual non-backrank pawn');
  assert.strictEqual(elements.get('secret-confirm-btn').disabled, false, 'Confirm button must unlock');
  elements.get('secret-confirm-btn').click();

  assert.strictEqual(api.getGameState().secretQueens.w.picked, true);
  assert.deepStrictEqual(plain(api.getGameState().secretQueens.w.sq), { r: 4, c: 4 });

  // Black's turn to pick d5 (3, 3)
  elements.get('secret-random-btn').click();
  assert.deepStrictEqual(plain(api.getSecretPickSq()), { r: 3, c: 3 });
  elements.get('secret-confirm-btn').click();

  assert.strictEqual(api.getGameState().status, 'playing', 'Both custom non-backrank picks start match cleanly');
  assert.deepStrictEqual(plain(api.getGameState().secretQueens.b.sq), { r: 3, c: 3 });

  // 9B: Custom Secret Queen board with ONLY White pawn (0 Black pawns) -> must NOT softlock!
  const oneSideBoard = makeEmptyBoard();
  oneSideBoard[7][4] = 'wk';
  oneSideBoard[0][4] = 'bk';
  oneSideBoard[4][4] = 'wp';
  const oneSideSq = api.createCustomState({ variant: 'secret', board: oneSideBoard, turn: 'w' });
  assert.strictEqual(oneSideSq.status, 'secret_pick');
  assert.strictEqual(oneSideSq.secretQueens.b.picked, true, 'Side with 0 pawns auto-completes Secret Queen pick');
  api.setGameState(oneSideSq);
  api.renderAll();
  elements.get('secret-random-btn').click();
  elements.get('secret-confirm-btn').click();
  assert.strictEqual(api.getGameState().status, 'playing', 'Confirming White pawn starts match immediately when Black has 0 pawns');

  // 9C: Pick bar must stay hidden while in editor or waiting mode
  const editorSq = api.createCustomState({ variant: 'secret', board, turn: 'w' });
  api.setGameState(editorSq);
  net.mode = 'editor';
  api.renderAll();
  assert.strictEqual(
    elements.get('secret-pick-bar').classList.contains('hidden'),
    true,
    '#secret-pick-bar must stay hidden while in editor mode'
  );
}

// ---------------------------------------------------------------------------
// 10. Illegal Sound Cue & goHome Sidebar Scroll Reset
// ---------------------------------------------------------------------------
{
  const { api, elements, audioEvents } = createAppSandbox();
  const before = audioEvents.length;
  api.playSound('illegal');
  assert(audioEvents.length > before, 'playSound("illegal") must synthesize an audible cue');

  const sidebar = elements.get('sidebar');
  sidebar.scrollTop = 310;
  api.goHome(true);
  assert.strictEqual(sidebar.scrollTop, 0, 'goHome() must reset #sidebar.scrollTop to 0');
}

// ---------------------------------------------------------------------------
// 11. Mobile Touch Scrolling (no sidebar scroll trap or blanket board lock)
// ---------------------------------------------------------------------------
{
  assert(
    /\.board\s*\{[^}]*touch-action:\s*pan-y\s*;/s.test(css),
    '.board must allow vertical page scrolling (touch-action: pan-y) on non-draggable squares'
  );
  assert(
    /\.square\.movable\s*\{[^}]*touch-action:\s*none\s*;/s.test(css),
    '.square.movable must keep touch-action: none for smooth piece dragging'
  );
  assert(
    /\.square\.editor-square\s*\{[^}]*touch-action:\s*none\s*;/s.test(css),
    '.square.editor-square must keep touch-action: none in board editor'
  );
  assert(
    /@media\s*\(max-width:\s*900px\)[\s\S]*\.sidebar\s*\{[^}]*overflow:\s*visible\s*;[^}]*overscroll-behavior:\s*auto\s*;/s.test(
      css
    ),
    'Mobile .sidebar must clear overflow-y:auto and overscroll-behavior:contain so touch scrolling chains to page'
  );

  const { api } = createAppSandbox();
  api.setMobileTab('variants');
  assert.strictEqual(
    api.getDom().sidebar.dataset.mobileTab,
    'variants',
    'setMobileTab("variants") must activate variants tab'
  );
  api.setMobileTab('play');
  assert.strictEqual(
    api.getDom().sidebar.dataset.mobileTab,
    'play',
    'setMobileTab("play") must switch back to play tab'
  );
}

console.log('test_audit_regressions: all 11 regression groups passed!');
