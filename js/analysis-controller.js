/* Unified Auto-Variant Game Analysis, Continuous Infinite Deepening, Interactive Line Explorer,
 * Full Chess.com 11-Tier Game Review & Secret "lol" Live Arrows */
'use strict';

const ANALYSIS_ASSET_QUERY = '?v=20261215c';

const REVIEW_TIER_STYLES = Object.freeze({
  book: { label: 'Book', symbol: 'B', bg: '#a88865', ring: '#7b6246', color: '#ffffff' },
  forced: { label: 'Forced', symbol: '->', bg: '#96bc4b', ring: '#719134', color: '#ffffff' },
  brilliant: { label: 'Brilliant', symbol: '!!', bg: '#1baca6', ring: '#12817d', color: '#ffffff' },
  great: { label: 'Great', symbol: '!', bg: '#5c8bb0', ring: '#426a8a', color: '#ffffff' },
  best: { label: 'Best', symbol: '*', bg: '#96bc4b', ring: '#719134', color: '#ffffff' },
  excellent: { label: 'Excellent', symbol: '+', bg: '#96bc4b', ring: '#719134', color: '#ffffff' },
  good: { label: 'Good', symbol: 'ok', bg: '#81b64c', ring: '#608c34', color: '#ffffff' },
  inaccuracy: { label: 'Inaccuracy', symbol: '?!', bg: '#f0c15c', ring: '#c39738', color: '#1b1915' },
  mistake: { label: 'Mistake', symbol: '?', bg: '#e58f2a', ring: '#b86e1a', color: '#ffffff' },
  miss: { label: 'Miss', symbol: 'x', bg: '#ee6b55', ring: '#c14935', color: '#ffffff' },
  blunder: { label: 'Blunder', symbol: '??', bg: '#ca3431', ring: '#99221f', color: '#ffffff' }
});

const analysisState = {
  enabled: false,          // Explicit Analysis Mode (Eval Bar + Top 3 Lines + Best Arrows + Game Review)
  importOpen: false,       // Paste PGN / FEN Studio panel open
  showArrows: true,        // Show best-move arrows in Analysis Mode
  reqId: 0,
  analyzing: false,
  engineLabel: 'Stockfish 19',
  depth: 0,
  evalCp: 0,               // Always normalized to WHITE POV centipawns (+ = White better, - = Black better)
  mateIn: null,            // Signed mate in N moves from WHITE POV (e.g. +3 = White mates in 3)
  lines: [],               // Top MultiPV lines [{ uci, pvUcis, pvSans, pvText, evalCp, mateIn, move }]
  bestArrow: null,         // Primary best move arrow/drop { from, to, isDrop, dropType, color }
  secondArrow: null,       // Secondary line arrow (in Analysis Mode)
  secretArrow: null,       // Silent best-move arrow for secret "lol" mode
  secretReqId: 0,
  secretLastKey: '',
  lastAnalyzedKey: '',
  // Smooth Eval Bar continuity across played engine best moves (prevents +0.5 -> 0.0 shallow flicker!)
  expectedContinuation: null, // { nextKey, evalCp, mateIn, depth }
  minEvalUpdateDepth: 0,
  // Dice & Teleport setup helpers in Analysis Mode
  diceAwaitingRoll: false,
  teleportRecommendations: [], // Top 10 ranked Exit Squares during teleport_pick
  teleportPickColor: null,
  // Non-destructive Interactive Line Explorer (branch from any historical ply or PV chip!)
  branchOrigin: null,      // { savedState, savedViewPly, savedMode, branchStartPly, savedReview }
  review: {
    running: false,
    progress: 0,
    total: 0,
    done: false,
    whiteAccuracy: null,
    blackAccuracy: null,
    evals: [],             // evalCp (White POV) at each ply 0..N
    mateIns: [],           // mateIn (White POV) at each ply 0..N
    bestMoves: [],         // resolved best move at each ply 0..N
    moves: []              // per-ply classification (index 1..N)
  },
  // Isolated dedicated workers so Analysis / Secret mode NEVER collides with Bot matches
  sf19Worker: null,
  sf19Ready: false,
  sfMvWorker: null,
  sfMvReady: false,
  apexWorker: null,
  debounceTimer: null,
  secretTimer: null
};

// Strictly serialized UCI runtimes for Stockfish 19 & Crazyhouse Multi-Variant:
// Guarantees 0 cross-ply contamination, 0 flipped-POV leaks after 'stop', and clean readyok handshakes!
const analysisUciRuntimes = {
  sf19: { worker: null, ready: false, initPromise: null, activeQuery: null, querySeq: 0 },
  sfmv: { worker: null, ready: false, initPromise: null, activeQuery: null, querySeq: 0 }
};

function hasBothKingsOnBoard(board) {
  if (!Array.isArray(board)) return false;
  let hasW = false;
  let hasB = false;
  for (let r = 0; r < BOARD_SIZE; r++) {
    const row = board[r];
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (row[c] === 'wk') hasW = true;
      else if (row[c] === 'bk') hasB = true;
      if (hasW && hasB) return true;
    }
  }
  return hasW && hasB;
}

function getMissingKingEval(board) {
  let hasW = false;
  let hasB = false;
  if (Array.isArray(board)) {
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (board[r]?.[c] === 'wk') hasW = true;
        else if (board[r]?.[c] === 'bk') hasB = true;
      }
    }
  }
  if (hasW && !hasB) return { evalCp: 29000, mateIn: 0 };
  if (hasB && !hasW) return { evalCp: -29000, mateIn: 0 };
  return { evalCp: 0, mateIn: null };
}

function isSecretAssistName(name) {
  return String(name || '').trim().toLowerCase() === 'lol';
}

function isSecretEvalVisible() {
  if (analysisState.enabled) return false;
  if (!isSecretAssistName(net.myName)) return false;
  if (net.mode !== 'online' && net.mode !== 'local') return false;
  if (!gameState) return false;
  return true;
}

function isSecretAssistActive() {
  if (!isSecretEvalVisible()) return false;
  if (gameState.status !== 'playing') return false;
  if (!isViewingLive()) return false;
  if (typeof isLaserResolvingNow === 'function' && isLaserResolvingNow()) return false;
  if (net.mode === 'online' && gameState.turn !== net.myColor) return false;
  const vDef = getVariantDef(gameState);
  if (vDef.diceChess && (!gameState.dice || gameState.dice.rolled === false || gameState.dice.noLegalMoves)) {
    return false;
  }
  return true;
}

function getAnalysisEngineKind(variant) {
  const v = variant || 'standard';
  if (v === 'standard' || v === 'laser') return 'sf19';
  if (v === 'crazyhouse') return 'sfmv';
  return 'apex';
}

function getAnalysisEngineDisplayName(variant) {
  const v = variant || 'standard';
  if (v === 'standard' || v === 'laser') return 'Stockfish 19';
  if (v === 'crazyhouse') return 'Stockfish ZH';
  if (v === 'cannibal') return 'Apex Cannibal';
  if (v === 'schrodinger') return 'Apex Quantum';
  if (v === 'secret') return 'Apex Secret';
  if (v === 'dice') return 'Apex Dice';
  if (v === 'fog') return 'Apex Fog';
  if (v === 'premove') return 'Apex Premove';
  if (v === 'teleport') return 'Apex Teleport';
  if (v === 'rewind') return 'Apex Rewind';
  if (v === 'trapdoor') return 'Apex Trapdoor';
  return 'Apex Engine';
}

function ensureAnalysisWorker(kind) {
  if (typeof Worker !== 'function') return null;
  if (kind === 'sf19' || kind === 'sfmv') {
    const rt = analysisUciRuntimes[kind];
    if (!rt.worker) {
      const src =
        kind === 'sf19'
          ? 'assets/engine/stockfish-19-lite-single.js' + ANALYSIS_ASSET_QUERY
          : 'assets/engine/mv/stockfish.wasm.js' + ANALYSIS_ASSET_QUERY;
      try {
        rt.worker = new Worker(src);
        rt.ready = false;
        rt.initPromise = null;
        if (kind === 'sf19') {
          analysisState.sf19Worker = rt.worker;
          analysisState.sf19Ready = false;
        } else {
          analysisState.sfMvWorker = rt.worker;
          analysisState.sfMvReady = false;
        }
      } catch (_) {
        return null;
      }
    }
    return rt.worker;
  }
  if (!analysisState.apexWorker) {
    try {
      analysisState.apexWorker = new Worker('js/bot-worker.js' + ANALYSIS_ASSET_QUERY);
    } catch (_) {
      return null;
    }
  }
  return analysisState.apexWorker;
}

function ensureAnalysisUciReady(kind) {
  const rt = analysisUciRuntimes[kind];
  if (!rt) return Promise.resolve(null);
  const worker = ensureAnalysisWorker(kind);
  if (!worker) return Promise.resolve(null);
  if (rt.ready) return Promise.resolve(worker);
  if (rt.initPromise) return rt.initPromise;

  const isZh = kind === 'sfmv';
  rt.initPromise = new Promise((resolve) => {
    let resolved = false;
    const doneInit = (resWorker) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timeout);
      if (worker && typeof worker.removeEventListener === 'function') {
        worker.removeEventListener('message', onInitMsg);
      }
      rt.initPromise = null;
      resolve(resWorker);
    };

    const timeout = setTimeout(() => {
      rt.ready = true;
      if (isZh) analysisState.sfMvReady = true;
      else analysisState.sf19Ready = true;
      doneInit(worker);
    }, 6000);

    const onInitMsg = (ev) => {
      const text = typeof ev.data === 'string' ? ev.data : String(ev.data || '');
      for (const line of text.split(/\r?\n/)) {
        if (line.includes('uciok')) {
          try {
            if (isZh) {
              worker.postMessage('setoption name UCI_Variant value crazyhouse');
            } else {
              worker.postMessage('setoption name UCI_LimitStrength value false');
            }
            worker.postMessage('setoption name Skill Level value 20');
            worker.postMessage('isready');
          } catch (_) {
            doneInit(null);
          }
        } else if (line.includes('readyok')) {
          rt.ready = true;
          if (isZh) analysisState.sfMvReady = true;
          else analysisState.sf19Ready = true;
          doneInit(worker);
        }
      }
    };

    worker.addEventListener('message', onInitMsg);
    worker.onerror = () => {
      rt.worker = null;
      rt.ready = false;
      rt.activeQuery = null;
      if (isZh) {
        analysisState.sfMvWorker = null;
        analysisState.sfMvReady = false;
      } else {
        analysisState.sf19Worker = null;
        analysisState.sf19Ready = false;
      }
      doneInit(null);
    };

    try {
      worker.postMessage('uci');
    } catch (_) {
      doneInit(null);
    }
  });

  return rt.initPromise;
}

function stopAnalysisWorkers() {
  for (const kind of ['sf19', 'sfmv']) {
    const rt = analysisUciRuntimes[kind];
    rt.querySeq += 1;
    if (rt.activeQuery && typeof rt.activeQuery.abort === 'function') {
      rt.activeQuery.abort();
    } else if (rt.worker) {
      try {
        rt.worker.postMessage('stop');
      } catch (_) {}
    }
  }
}

function buildStateAtPly(plyIndex) {
  const maxPly = gameState.moveHistory.length;
  const clamped = Math.max(0, Math.min(maxPly, plyIndex));
  if (clamped === maxPly) {
    return cloneState(gameState);
  }
  const frame =
    typeof getFrameForPly === 'function' ? getFrameForPly(clamped) : gameState.historyFrames[clamped];
  if (!frame) return cloneState(gameState);

  let epSq = null;
  if (frame.lastMove?.from && frame.lastMove?.to && !frame.lastMove.isRewind) {
    const lm = frame.lastMove;
    const movedCode = frame.board[lm.to.r]?.[lm.to.c];
    if (movedCode && getPieceType(movedCode) === 'p' && Math.abs(lm.to.r - lm.from.r) === 2 && lm.to.c === lm.from.c) {
      epSq = { r: (lm.from.r + lm.to.r) / 2, c: lm.from.c };
    }
  }

  const st = {
    variant: gameState.variant || 'standard',
    board: cloneBoard(frame.board),
    turn: frame.turn || 'w',
    castling: frame.castling
      ? {
          wK: Boolean(frame.castling.wK),
          wQ: Boolean(frame.castling.wQ),
          bK: Boolean(frame.castling.bK),
          bQ: Boolean(frame.castling.bQ)
        }
      : { wK: false, wQ: false, bK: false, bQ: false },
    enPassant: epSq,
    halfMoveClock: 0,
    fullMoveNumber: Math.floor(clamped / 2) + 1,
    status: 'playing',
    winner: null,
    inCheck: Boolean(frame.inCheck),
    lastMove: cloneLastMove(frame.lastMove),
    moveHistory: gameState.moveHistory.slice(0, clamped),
    captured: {
      w: (frame.captured?.w || []).slice(),
      b: (frame.captured?.b || []).slice()
    },
    pockets: {
      w: (frame.pockets?.w || []).slice(),
      b: (frame.pockets?.b || []).slice()
    },
    promoted: [],
    positionCounts: {},
    historyFrames: gameState.historyFrames.slice(0, clamped + 1),
    fogMasked: false,
    fogVisible: null,
    fogLegalMoves: null,
    premoveMasked: false,
    secretQueens: frame.secretQueens
      ? {
          w: frame.secretQueens.w
            ? {
                sq: frame.secretQueens.w.sq ? { ...frame.secretQueens.w.sq } : null,
                revealed: Boolean(frame.secretQueens.w.revealed),
                picked: Boolean(frame.secretQueens.w.picked)
              }
            : null,
          b: frame.secretQueens.b
            ? {
                sq: frame.secretQueens.b.sq ? { ...frame.secretQueens.b.sq } : null,
                revealed: Boolean(frame.secretQueens.b.revealed),
                picked: Boolean(frame.secretQueens.b.picked)
              }
            : null
        }
      : null,
    dice: cloneDiceState(frame.dice),
    schrodinger: cloneSchrodingerMeta(frame.schrodinger),
    laser:
      typeof cloneLaserMeta === 'function' && frame.laser ? cloneLaserMeta(frame.laser) : null,
    teleporters:
      typeof cloneTeleportersMeta === 'function' && frame.teleporters
        ? cloneTeleportersMeta(frame.teleporters)
        : null,
    rewind:
      typeof cloneRewindGrid === 'function' && frame.rewind
        ? cloneRewindGrid(frame.rewind)
        : null,
    trapdoor:
      typeof cloneTrapdoorMeta === 'function' && frame.trapdoor
        ? cloneTrapdoorMeta(frame.trapdoor)
        : gameState.variant === 'trapdoor' && typeof createInitialTrapdoorMeta === 'function'
          ? createInitialTrapdoorMeta(Math.max(0, TRAPDOOR_DROP_PLY - clamped))
          : null
  };

  // For historical Dice plies that lacked rolled dice (e.g. imported PGN), fall back to wild;
  // for real recorded games, frame.dice preserves the EXACT rolled dice for that turn!
  if (st.variant === 'dice' && clamped < maxPly && (!st.dice || st.dice.rolled === false)) {
    st.dice = { values: [6, 6], rolled: true, isDoubles: true, noLegalMoves: false };
  }
  return st;
}

function computeAnalysisPositionKey(state, plyIndex) {
  const diceKey =
    state.variant === 'dice'
      ? state.dice
        ? `|D:${state.dice.rolled ? '1' : '0'}:${Array.isArray(state.dice.values) ? state.dice.values.join(',') : '-'}:${state.dice.noLegalMoves ? 'N' : 'Y'}`
        : '|D:none'
      : '';
  const tpPickKey =
    state.variant === 'teleport' && state.status === 'teleport_pick'
      ? `|TP:${state.teleporters?.w?.picked ? '1' : '0'}${state.teleporters?.b?.picked ? '1' : '0'}`
      : '';
  return `${state.variant}|${plyIndex}|${state.status}|${computePositionKey(state)}${diceKey}${tpPickKey}`;
}

function computeBoardTurnSig(state) {
  if (!state || !Array.isArray(state.board)) return '';
  let s = `${state.variant || 'standard'}|${state.turn}|`;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      s += state.board[r][c] || '.';
    }
  }
  if (state.trapdoor) {
    s += `|td:${state.trapdoor.collapsed ? 'C' : state.trapdoor.pliesLeft}`;
  }
  return s;
}

// ============================================================================
// INTERACTIVE REAL-TIME LINE EXPLORER (Branch from ANY Ply or PV Chip!)
// ============================================================================

function isAnalysisExploreBoardActive() {
  if (!analysisState.enabled || analysisState.review.running) return false;
  if (net.mode === 'editor' || net.mode === 'setup' || net.mode === 'bot_setup' || net.mode === 'waiting' || net.mode === 'joining') {
    return false;
  }
  if (net.mode === 'online' && gameState.status === 'playing') return false;
  if (net.mode === 'bot' && gameState.status === 'playing') return false;
  // Active whenever viewing a historical ply OR exploring after a finished game
  return !isViewingLive() || net.mode !== 'local';
}

function getInteractiveExploreState() {
  if (isAnalysisExploreBoardActive()) {
    return buildStateAtPly(viewPly);
  }
  return gameState;
}

function enterAnalysisVariationAtPly(startPly, forceSnapshot = false) {
  const clamped = Math.max(0, Math.min(gameState.moveHistory.length, startPly));
  const needsBranchSnapshot =
    !analysisState.branchOrigin &&
    (forceSnapshot || clamped < gameState.moveHistory.length || net.mode !== 'local');
  if (needsBranchSnapshot) {
    analysisState.branchOrigin = {
      savedState: cloneState(gameState),
      savedViewPly: viewPly,
      savedMode: net.mode,
      branchStartPly: clamped,
      savedReview: {
        ...analysisState.review,
        evals: analysisState.review.evals.slice(),
        mateIns: analysisState.review.mateIns.slice(),
        bestMoves: analysisState.review.bestMoves.slice(),
        moves: analysisState.review.moves.slice()
      }
    };
  }

  const branchState = buildStateAtPly(clamped);
  // Seed positionCounts accurately for the truncated branch
  branchState.positionCounts = {};
  branchState.positionCounts[computePositionKey(branchState)] = 1;

  net.mode = 'local';
  gameState = branchState;
  viewPly = gameState.moveHistory.length;
  analysisState.review.done = false;
  analysisState.review.running = false;
  analysisState.lastAnalyzedKey = '';
  clearSelection();
  clearAnnotations();
  return branchState;
}

function promoteAnalysisVariationToMainLine() {
  if (!analysisState.branchOrigin) return false;
  analysisState.branchOrigin = null;
  net.mode = 'local';
  // Clear stale review metrics from the discarded main line while keeping live analysis running
  analysisState.review.running = false;
  analysisState.review.progress = 0;
  analysisState.review.total = 0;
  analysisState.review.done = false;
  analysisState.review.whiteAccuracy = null;
  analysisState.review.blackAccuracy = null;
  analysisState.review.evals = [];
  analysisState.review.mateIns = [];
  analysisState.review.bestMoves = [];
  analysisState.review.moves = [];
  if (typeof setGameFeedback === 'function') {
    setGameFeedback('Variation set as main line.');
  }
  renderAll();
  return true;
}

function exitAnalysisVariation() {
  if (!analysisState.branchOrigin) return false;
  const orig = analysisState.branchOrigin;
  analysisState.branchOrigin = null;
  stopAnalysisWorkers();
  analysisState.reqId += 1;
  analysisState.analyzing = false;
  analysisState.lastAnalyzedKey = '';
  analysisState.expectedContinuation = null;
  net.mode = orig.savedMode || 'local';
  gameState = orig.savedState;
  viewPly = Math.max(0, Math.min(gameState.moveHistory.length, orig.savedViewPly));
  if (orig.savedReview) {
    analysisState.review = {
      ...orig.savedReview,
      running: false
    };
  }
  clearSelection();
  clearAnnotations();
  renderAll();
  return true;
}

function playAnalysisPvPrefix(lineObj, stepIndex = 0) {
  if (!lineObj || !analysisState.enabled) return false;
  if (net.mode === 'online' && gameState.status === 'playing') return false;
  if (net.mode === 'bot' && gameState.status === 'playing') return false;

  const ucis = Array.isArray(lineObj.pvUcis) && lineObj.pvUcis.length > 0
    ? lineObj.pvUcis
    : lineObj.uci
      ? [lineObj.uci]
      : [];
  const count = Math.max(1, Math.min(ucis.length || 1, stepIndex + 1));

  // If viewing historical ply, finished non-local match, or jumping multiple plies deep to preview a line,
  // enter a non-destructive variation branch first (with "Set as Main Line" + "Back"!)
  if (!isViewingLive() || net.mode !== 'local' || stepIndex >= 1) {
    enterAnalysisVariationAtPly(viewPly, stepIndex >= 1);
  } else if (gameState.status !== 'playing') {
    return false;
  }

  // Carry forward eval smoothly when following line #1
  const origEvalCp = lineObj.evalCp;
  const origMateIn = lineObj.mateIn;
  let moved = false;

  for (let i = 0; i < count; i++) {
    if (gameState.status !== 'playing') break;
    const mv = i === 0 && lineObj.move && ucis.length === 0
      ? lineObj.move
      : parseUciMoveForState(ucis[i], gameState);
    if (!mv) break;
    const next = applyMove(gameState, mv);
    if (!next) break;
    gameState = next;
    viewPly = gameState.moveHistory.length;
    moved = true;
  }

  if (moved) {
    analysisState.expectedContinuation = {
      nextKey: computeBoardTurnSig(gameState),
      evalCp: origEvalCp,
      mateIn: origMateIn,
      depth: Math.max(8, analysisState.depth || 10)
    };
    clearSelection();
    clearAnnotations();
    playSound('moveSelf');
    renderAll();
  }
  return moved;
}

function cpToWhiteWinPct(cp) {
  const clamped = Math.max(-1200, Math.min(1200, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

function formatEvalText(evalCp, mateIn) {
  if (mateIn !== null && mateIn !== undefined) {
    if (mateIn === 0) {
      if (evalCp > 0) return '1-0';
      if (evalCp < 0) return '0-1';
      return '0.0';
    }
    return mateIn > 0 ? `+M${mateIn}` : `-M${Math.abs(mateIn)}`;
  }
  const pawns = evalCp / 100;
  if (Math.abs(pawns) < 0.05) return '0.0';
  return (pawns > 0 ? '+' : '') + pawns.toFixed(1);
}

function parseUciPvToSteps(state, pvStr, maxMoves = 8) {
  const tokens = String(pvStr || '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { ucis: [], sans: [], text: '' };
  let cur = makeFastSearchState(state);
  const vDef = getVariantDef(cur);
  const ucis = [];
  const sans = [];
  for (let i = 0; i < Math.min(tokens.length, maxMoves); i++) {
    const uci = tokens[i];
    const mv = parseUciMoveForState(uci, cur);
    if (!mv) {
      if (sans.length === 0) {
        ucis.push(uci);
        sans.push(uci);
      }
      break;
    }
    const next = applyFastSearchMove(cur, mv);
    if (next && !vDef.royalCaptureWins && next.status === 'playing') {
      next.inCheck = isInCheck(next, next.turn);
      if (next.inCheck && getAllLegalMoves(next, next.turn).length === 0) {
        next.status = 'checkmate';
        next.winner = cur.turn;
      }
    }
    let san = uci;
    try {
      if (typeof formatMoveSAN === 'function') {
        san = formatMoveSAN(cur, mv, next || cur);
      }
    } catch (_) {}
    ucis.push(uci);
    sans.push(san);
    if (!next || next.status !== 'playing') break;
    cur = next;
  }
  return { ucis, sans, text: sans.join(' ') };
}

function formatUciPvToSan(state, pvStr, maxMoves = 6) {
  return parseUciPvToSteps(state, pvStr, maxMoves).text;
}

// Visual quality tier for MultiPV arrows & lines so #1 Best Move is unmistakably primary (bold Green)
// and alternatives clearly show whether they are nearly equal, solid, dubious, or losing (never misleading blue for a blunder!).
const ANALYSIS_ARROW_STYLES = {
  best: { tier: 'best', rgb: '62, 207, 118', opacity: 0.90, scale: 1.0, outline: true, accentHex: '#3ecf76' },
  strong: { tier: 'strong', rgb: '94, 212, 186', opacity: 0.66, scale: 0.78, outline: false, accentHex: '#5ed4ba' },
  good: { tier: 'good', rgb: '96, 168, 240', opacity: 0.60, scale: 0.76, outline: false, accentHex: '#60a8f0' },
  dubious: { tier: 'dubious', rgb: '242, 181, 68', opacity: 0.64, scale: 0.73, outline: false, accentHex: '#f2b544' },
  bad: { tier: 'bad', rgb: '235, 87, 87', opacity: 0.62, scale: 0.70, outline: false, accentHex: '#eb5757' }
};

function getAnalysisLineQuality(bestLine, candLine, turnColor, rankIndex = 1) {
  if (rankIndex === 0 || !bestLine || !candLine) {
    return ANALYSIS_ARROW_STYLES.best;
  }
  const moverSign = turnColor === 'b' ? -1 : 1;
  const bestCp = Number(bestLine.evalCp || 0);
  const candCp = Number(candLine.evalCp || 0);
  const bestMoverCp = bestCp * moverSign;
  const candMoverCp = candCp * moverSign;

  const bestWhiteWin = cpToWhiteWinPct(bestCp);
  const candWhiteWin = cpToWhiteWinPct(candCp);
  const bestWin = turnColor === 'b' ? 100 - bestWhiteWin : bestWhiteWin;
  const candWin = turnColor === 'b' ? 100 - candWhiteWin : candWhiteWin;
  const winDrop = Math.max(0, bestWin - candWin);

  const bestMate = bestLine.mateIn !== null && bestLine.mateIn !== undefined ? bestLine.mateIn : null;
  const candMate = candLine.mateIn !== null && candLine.mateIn !== undefined ? candLine.mateIn : null;
  const bestIsWinningMate = bestMate !== null && bestMate * moverSign > 0;
  const candIsWinningMate = candMate !== null && candMate * moverSign > 0;
  const bestIsLosingMate = bestMate !== null && bestMate * moverSign < 0;
  const candIsLosingMate = candMate !== null && candMate * moverSign < 0;

  if (
    (candIsLosingMate && !bestIsLosingMate) ||
    winDrop >= 15.0 ||
    (bestMoverCp >= -60 && candMoverCp <= -260)
  ) {
    return ANALYSIS_ARROW_STYLES.bad;
  }
  if ((bestIsWinningMate && !candIsWinningMate) || winDrop >= 6.5) {
    return ANALYSIS_ARROW_STYLES.dubious;
  }
  if (winDrop >= 2.2) {
    return ANALYSIS_ARROW_STYLES.good;
  }
  return ANALYSIS_ARROW_STYLES.strong;
}

function buildArrowFromResolvedMove(move, turnColor, quality = null) {
  if (!move) return null;
  const q = quality || ANALYSIS_ARROW_STYLES.best;
  if (move.isDrop && move.to) {
    return {
      isDrop: true,
      dropType: move.dropType,
      color: turnColor || 'w',
      from: null,
      to: { r: move.to.r, c: move.to.c },
      quality: q.tier,
      rgb: q.rgb,
      opacity: q.opacity,
      scale: q.scale,
      outline: Boolean(q.outline)
    };
  }
  if (move.from && move.to) {
    return {
      isDrop: false,
      from: { r: move.from.r, c: move.from.c },
      to: { r: move.to.r, c: move.to.c },
      promotion: move.promotion || null,
      isTeleport: Boolean(move.isTeleport),
      isRewind: Boolean(move.isRewind),
      quality: q.tier,
      rgb: q.rgb,
      opacity: q.opacity,
      scale: q.scale,
      outline: Boolean(q.outline)
    };
  }
  return null;
}

function normalizeEvalToWhite(scoreCp, mateIn, turnColor) {
  const sign = turnColor === 'w' ? 1 : -1;
  if (mateIn !== null && mateIn !== undefined) {
    const signedMate = mateIn * sign;
    return {
      evalCp: signedMate > 0 ? 29000 - Math.abs(signedMate) * 10 : -29000 + Math.abs(signedMate) * 10,
      mateIn: signedMate
    };
  }
  if (Math.abs(scoreCp) >= 28000) {
    const plies = Math.max(1, 30000 - Math.abs(scoreCp));
    const moves = Math.max(1, Math.ceil(plies / 2));
    const signedMate = (scoreCp > 0 ? moves : -moves) * sign;
    return { evalCp: scoreCp * sign, mateIn: signedMate };
  }
  return { evalCp: scoreCp * sign, mateIn: null };
}

function areArrowsSameMove(a, b) {
  if (!a || !b) return false;
  if (Boolean(a.isDrop) !== Boolean(b.isDrop)) return false;
  if (a.isDrop) {
    return a.dropType === b.dropType && a.to?.r === b.to?.r && a.to?.c === b.to?.c;
  }
  return (
    a.from?.r === b.from?.r &&
    a.from?.c === b.from?.c &&
    a.to?.r === b.to?.r &&
    a.to?.c === b.to?.c &&
    Boolean(a.isTeleport) === Boolean(b.isTeleport) &&
    Boolean(a.isRewind) === Boolean(b.isRewind)
  );
}

async function runSinglePositionEngineQuery(state, options = {}) {
  const variant = state.variant || 'standard';
  const kind = getAnalysisEngineKind(variant);
  const movetime = options.movetime || 1100;
  const maxDepth = Number.isFinite(options.maxDepth) ? Math.max(1, Math.floor(options.maxDepth)) : 0;
  const infinite = Boolean(options.infinite);
  const multiPv = options.multiPv || 3;
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : null;
  const isStale = typeof options.isStale === 'function' ? options.isStale : () => false;

  if ((kind === 'sf19' || kind === 'sfmv') && !hasBothKingsOnBoard(state.board)) {
    const mk = getMissingKingEval(state.board);
    return { depth: 0, evalCp: mk.evalCp, mateIn: mk.mateIn, bestMove: null, lines: [] };
  }

  if (kind === 'sf19' || kind === 'sfmv') {
    const rt = analysisUciRuntimes[kind];
    const worker = await ensureAnalysisUciReady(kind);
    if (!worker) {
      const res = findBestTier2BotMove(state, state.turn, {
        elo: 3200,
        timeBudgetMs: Math.min(movetime, 450),
        maxDepth: maxDepth || undefined,
        multiPv
      });
      const rawCands = Array.isArray(res.cands) && res.cands.length > 0 ? res.cands : [];
      const lines = rawCands.map((c) => {
        const norm = normalizeEvalToWhite(c.score || 0, null, state.turn);
        const mv = parseUciMoveForState(c.uci, state);
        const steps = parseUciPvToSteps(state, c.pv || c.uci, 7);
        return {
          uci: c.uci,
          move: mv,
          evalCp: norm.evalCp,
          mateIn: norm.mateIn,
          pvUcis: steps.ucis,
          pvSans: steps.sans,
          pvText: steps.text
        };
      }).filter((l) => l.move);
      const normTop = normalizeEvalToWhite(res.evalCp || 0, null, state.turn);
      return {
        depth: res.depth || 1,
        evalCp: lines[0] ? lines[0].evalCp : normTop.evalCp,
        mateIn: lines[0] ? lines[0].mateIn : normTop.mateIn,
        bestMove: res.move || lines[0]?.move || null,
        lines
      };
    }

    const myQuerySeq = ++rt.querySeq;

    while (rt.activeQuery) {
      const prev = rt.activeQuery;
      prev.abort();
      await prev.donePromise;
      if (myQuerySeq !== rt.querySeq || isStale()) return null;
    }
    if (myQuerySeq !== rt.querySeq || isStale()) return null;

    const isZh = kind === 'sfmv';
    const fen = stateToFEN(state, isZh);
    const legalCount = getAllLegalMoves(state, state.turn).length;
    const effectiveMultiPv = Math.max(1, Math.min(multiPv, Math.max(1, legalCount)));
    const targetDepth = infinite ? (maxDepth || 30) : maxDepth;
    const guardMs = infinite ? Math.max(28000, movetime) : movetime + 3500;

    return new Promise((resolve) => {
      const pvMap = new Map();
      let bestDepth = 0;
      let settled = false;
      let aborted = false;
      let goSent = false;
      let stopSent = false;
      let lastEmitPerf = 0;
      let lastEmittedDepth = 0;
      let abortDrainTimer = null;
      let resolveDone = null;
      const donePromise = new Promise((r) => {
        resolveDone = r;
      });

      const buildPayload = (fallbackBestUci = '') => {
        const sorted = Array.from(pvMap.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([, item]) => item)
          .filter((item) => item && item.move);
        if (sorted.length === 0 && fallbackBestUci) {
          const mv = parseUciMoveForState(fallbackBestUci, state);
          if (mv) {
            const steps = parseUciPvToSteps(state, fallbackBestUci, 4);
            sorted.push({
              uci: fallbackBestUci,
              move: mv,
              evalCp: 0,
              mateIn: null,
              pvUcis: steps.ucis,
              pvSans: steps.sans,
              pvText: steps.text
            });
          }
        }
        const top = sorted[0] || null;
        return {
          depth: bestDepth,
          evalCp: top ? top.evalCp : 0,
          mateIn: top ? top.mateIn : null,
          bestMove: top ? top.move : null,
          lines: sorted
        };
      };

      const finish = (bestUci = '', wasAborted = false) => {
        if (settled) return;
        settled = true;
        clearTimeout(guardTimer);
        if (abortDrainTimer) {
          clearTimeout(abortDrainTimer);
          abortDrainTimer = null;
        }
        if (typeof worker.removeEventListener === 'function') {
          worker.removeEventListener('message', onMsg);
        }
        if (rt.activeQuery === queryHandle) {
          rt.activeQuery = null;
        }
        if (resolveDone) resolveDone();

        if (wasAborted || myQuerySeq !== rt.querySeq || isStale()) {
          resolve(null);
          return;
        }
        resolve(buildPayload(bestUci));
      };

      const queryHandle = {
        donePromise,
        abort() {
          aborted = true;
          if (!goSent) {
            if (!abortDrainTimer) {
              abortDrainTimer = setTimeout(() => finish('', true), 180);
            }
            return;
          }
          if (!stopSent) {
            stopSent = true;
            try {
              worker.postMessage('stop');
            } catch (_) {}
            if (!abortDrainTimer) {
              abortDrainTimer = setTimeout(() => finish('', true), 320);
            }
          }
        }
      };
      rt.activeQuery = queryHandle;

      const guardTimer = setTimeout(() => {
        if (infinite) {
          // Graceful idle completion after reaching time cap — return best deep result found so far!
          if (!stopSent) {
            stopSent = true;
            try {
              worker.postMessage('stop');
            } catch (_) {}
          }
          setTimeout(() => finish('', false), 260);
        } else {
          queryHandle.abort();
          setTimeout(() => finish('', aborted), 220);
        }
      }, guardMs);

      const onMsg = (ev) => {
        if (settled) return;
        const text = typeof ev.data === 'string' ? ev.data : String(ev.data || '');
        for (const line of text.split(/\r?\n/)) {
          if (!line) continue;

          if (!goSent) {
            if (line.includes('readyok')) {
              if (aborted || myQuerySeq !== rt.querySeq || isStale()) {
                finish('', true);
                return;
              }
              goSent = true;
              try {
                if (infinite) {
                  worker.postMessage(`go depth ${targetDepth}`);
                } else if (targetDepth > 0) {
                  worker.postMessage(`go depth ${targetDepth} movetime ${movetime}`);
                } else {
                  worker.postMessage(`go movetime ${movetime}`);
                }
              } catch (_) {
                finish('', true);
              }
            }
            continue;
          }

          if (isStale() && !aborted) {
            queryHandle.abort();
          }

          if (line.startsWith('info ')) {
            if (aborted || myQuerySeq !== rt.querySeq) continue;
            const pvMatch = line.match(/\bpv ([a-zA-Z0-9@ ]+)/);
            const scMatch = line.match(/\bscore (cp|mate) (-?\d+)/);
            if (!pvMatch || !scMatch) continue;

            const isBound = line.includes(' upperbound') || line.includes(' lowerbound');
            const dm = line.match(/\bdepth (\d+)/);
            const d = dm ? Number(dm[1]) : 0;
            const idxM = line.match(/\bmultipv (\d+)/);
            const idx = idxM ? Number(idxM[1]) : 1;
            if (isBound && pvMap.has(idx) && pvMap.get(idx).depth >= d - 1) continue;

            const pvStr = pvMatch[1].trim();
            const firstUci = pvStr.split(/\s+/)[0];
            const resolvedMove = parseUciMoveForState(firstUci, state);
            if (!resolvedMove) continue;

            if (d > bestDepth) bestDepth = d;
            const rawVal = Number(scMatch[2]);
            const norm =
              scMatch[1] === 'mate'
                ? normalizeEvalToWhite(0, rawVal, state.turn)
                : normalizeEvalToWhite(rawVal, null, state.turn);
            const steps = parseUciPvToSteps(state, pvStr, 8);

            pvMap.set(idx, {
              uci: firstUci,
              move: resolvedMove,
              evalCp: norm.evalCp,
              mateIn: norm.mateIn,
              pvUcis: steps.ucis,
              pvSans: steps.sans,
              pvText: steps.text,
              depth: d
            });

            // Synchronized MultiPV emission: wait until the full MultiPV batch at depth `d` completes
            // (eliminates partial-depth MultiPV tearing & Eval Bar jumps!)
            if (onUpdate && !isBound && d >= 6 && idx === effectiveMultiPv) {
              let allAtDepth = true;
              for (let k = 1; k <= effectiveMultiPv; k++) {
                const entry = pvMap.get(k);
                if (!entry || entry.depth < d) {
                  allAtDepth = false;
                  break;
                }
              }
              const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
              if (allAtDepth && (d > lastEmittedDepth || now - lastEmitPerf >= 120)) {
                lastEmitPerf = now;
                lastEmittedDepth = d;
                onUpdate(buildPayload());
              }
            }
          } else if (line.startsWith('bestmove ')) {
            const bestUci = line.split(/\s+/)[1] || '';
            finish(bestUci, aborted);
            return;
          }
        }
      };

      worker.addEventListener('message', onMsg);
      try {
        worker.postMessage(`setoption name MultiPV value ${effectiveMultiPv}`);
        worker.postMessage(`position fen ${fen}`);
        worker.postMessage('isready');
      } catch (_) {
        finish('', true);
      }
    });
  }

  // Apex WASM / Tier-2 worker (Cannibal, Trapdoor, Schrödinger, Secret Queen, Dice, Fog, Premove, Teleport, Rewind)
  return new Promise((resolve) => {
    const worker = ensureAnalysisWorker(kind);
    if (!worker) {
      const res = findBestTier2BotMove(state, state.turn, {
        elo: 3200,
        timeBudgetMs: Math.min(movetime, 450),
        maxDepth: maxDepth || undefined,
        multiPv
      });
      const rawCands = Array.isArray(res.cands) && res.cands.length > 0 ? res.cands : [];
      const lines = rawCands.map((c) => {
        const norm = normalizeEvalToWhite(c.score || 0, null, state.turn);
        const mv = parseUciMoveForState(c.uci, state);
        const steps = parseUciPvToSteps(state, c.pv || c.uci, 7);
        return {
          uci: c.uci,
          move: mv,
          evalCp: norm.evalCp,
          mateIn: norm.mateIn,
          pvUcis: steps.ucis,
          pvSans: steps.sans,
          pvText: steps.text
        };
      }).filter((l) => l.move);
      const normTop = normalizeEvalToWhite(res.evalCp || 0, null, state.turn);
      resolve({
        depth: res.depth || 1,
        evalCp: lines[0] ? lines[0].evalCp : normTop.evalCp,
        mateIn: lines[0] ? lines[0].mateIn : normTop.mateIn,
        bestMove: res.move || lines[0]?.move || null,
        lines
      });
      return;
    }

    const reqId = Math.floor(Math.random() * 1e9);
    let done = false;
    const cleanup = () => {
      if (typeof worker.removeEventListener === 'function') {
        worker.removeEventListener('message', onApexMsg);
      }
    };
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        cleanup();
        resolve(null);
      }
    }, movetime + 4500);

    const onApexMsg = (ev) => {
      const data = ev && ev.data ? ev.data : {};
      if (data.reqId !== reqId) return;
      if (done) return;
      done = true;
      clearTimeout(timer);
      cleanup();
      if (isStale() || data.type !== 'analysis') {
        resolve(null);
        return;
      }
      const rawLines = Array.isArray(data.lines) ? data.lines : [];
      const lines = rawLines
        .filter((l) => l && l.move)
        .map((l) => {
          const norm = normalizeEvalToWhite(l.score || 0, null, state.turn);
          const steps = parseUciPvToSteps(state, l.pv || l.uci || '', 8);
          return {
            uci: l.uci || '',
            move: l.move,
            evalCp: norm.evalCp,
            mateIn: norm.mateIn,
            pvUcis: steps.ucis,
            pvSans: steps.sans,
            pvText: steps.text
          };
        });
      const normTop = normalizeEvalToWhite(data.evalCp || 0, null, state.turn);
      resolve({
        depth: data.depth || 0,
        evalCp: lines[0] ? lines[0].evalCp : normTop.evalCp,
        mateIn: lines[0] ? lines[0].mateIn : normTop.mateIn,
        bestMove: data.move || (lines[0] ? lines[0].move : null),
        lines
      });
    };

    worker.addEventListener('message', onApexMsg);
    worker.postMessage({
      type: 'analyze',
      reqId,
      state,
      botColor: state.turn,
      multiPv,
      maxDepth: maxDepth || 0,
      timeBudgetMs: movetime
    });
  });
}

function applyAnalysisResult(res, stateOrTurn, options = {}) {
  if (!res) return;
  const stateObj = typeof stateOrTurn === 'object' && stateOrTurn ? stateOrTurn : null;
  const turnColor = stateObj ? stateObj.turn : stateOrTurn || 'w';
  const evalOnly = Boolean(options.evalOnly);
  const resDepth = res.depth || 0;
  const hasMate = res.mateIn !== null && res.mateIn !== undefined;

  // Keep Eval Bar rock-solid if we have a warm PV continuation from the previous ply
  // and this update is still shallow (< minEvalUpdateDepth) without a forced mate!
  const allowEvalBarUpdate = hasMate || resDepth >= (analysisState.minEvalUpdateDepth || 0);
  if (allowEvalBarUpdate) {
    analysisState.evalCp = res.evalCp || 0;
    analysisState.mateIn = res.mateIn !== undefined ? res.mateIn : null;
    if (resDepth >= (analysisState.minEvalUpdateDepth || 0)) {
      analysisState.minEvalUpdateDepth = 0;
    }
  }

  analysisState.depth = resDepth;

  if (!evalOnly) {
    const rawLines = Array.isArray(res.lines) ? res.lines : [];
    const topLine = rawLines[0] || { evalCp: res.evalCp || 0, mateIn: res.mateIn ?? null };
    analysisState.lines = rawLines.map((ln, idx) => {
      const q = getAnalysisLineQuality(topLine, ln, turnColor, idx);
      return { ...ln, quality: q.tier, qualityAccent: q.accentHex };
    });

    const primaryMove = rawLines[0]?.move || res.bestMove || null;
    const primaryArrow = buildArrowFromResolvedMove(primaryMove, turnColor, ANALYSIS_ARROW_STYLES.best);
    let secondaryArrow = null;
    if (rawLines.length > 1) {
      for (let i = 1; i < rawLines.length; i++) {
        const q = getAnalysisLineQuality(topLine, rawLines[i], turnColor, i);
        const cand = buildArrowFromResolvedMove(rawLines[i]?.move, turnColor, q);
        if (cand && !areArrowsSameMove(primaryArrow, cand)) {
          secondaryArrow = cand;
          break;
        }
      }
    }
    analysisState.bestArrow = primaryArrow;
    analysisState.secondArrow = secondaryArrow;

    // Save warm PV continuation prediction for seamless Eval Bar stability if user plays line #1!
    if (stateObj && primaryMove && (resDepth >= 7 || hasMate)) {
      try {
        const afterBest = applyFastSearchMove(stateObj, primaryMove);
        if (afterBest) {
          analysisState.expectedContinuation = {
            nextKey: computeBoardTurnSig(afterBest),
            evalCp: res.evalCp || 0,
            mateIn: res.mateIn !== undefined ? res.mateIn : null,
            depth: resDepth
          };
        }
      } catch (_) {}
    }
  }

  renderAnalysisUI();
  if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
}

function triggerLiveAnalysisIfNeeded() {
  if (!analysisState.enabled || net.mode === 'editor') return;
  if (analysisState.review.running) return;
  if (typeof isLaserResolvingNow === 'function' && isLaserResolvingNow()) return;

  const state = buildStateAtPly(viewPly);
  const posKey = computeAnalysisPositionKey(state, viewPly);
  // Never interrupt, reset, or wipe an active or completed analysis for the exact same position
  // (e.g., when grabbing/selecting a piece, flipping the board, or refreshing UI while deepening!).
  if (posKey === analysisState.lastAnalyzedKey) {
    return;
  }
  analysisState.lastAnalyzedKey = posKey;
  analysisState.engineLabel = getAnalysisEngineDisplayName(state.variant);
  analysisState.diceAwaitingRoll = false;
  analysisState.teleportRecommendations = [];
  analysisState.teleportPickColor = null;

  // Immediately clear stale arrows from previous ply
  analysisState.bestArrow = null;
  analysisState.secondArrow = null;

  // Check if user played our predicted #1 move (warm continuation -> ZERO shallow eval flicker!)
  const curBoardSig = computeBoardTurnSig(state);
  const exp = analysisState.expectedContinuation;
  if (exp && exp.nextKey === curBoardSig) {
    analysisState.evalCp = exp.evalCp;
    analysisState.mateIn = exp.mateIn;
    analysisState.minEvalUpdateDepth = Math.min(9, Math.max(7, (exp.depth || 10) - 3));
  } else {
    analysisState.minEvalUpdateDepth = 0;
  }

  // Preview completed Game Review eval immediately when stepping through reviewed moves
  if (
    analysisState.review.done &&
    Array.isArray(analysisState.review.evals) &&
    viewPly >= 0 &&
    viewPly < analysisState.review.evals.length
  ) {
    analysisState.evalCp = analysisState.review.evals[viewPly];
    analysisState.mateIn = analysisState.review.mateIns?.[viewPly] ?? null;
    if (analysisState.review.bestMoves?.[viewPly]) {
      analysisState.bestArrow = buildArrowFromResolvedMove(analysisState.review.bestMoves[viewPly], state.turn);
    }
  }

  // 1. Teleport Chess Exit-Square Setup Phase -> Dynamic 64-Square Solver + Top-10 Variety!
  if (state.variant === 'teleport' && state.status === 'teleport_pick') {
    stopAnalysisWorkers();
    analysisState.reqId += 1;
    analysisState.analyzing = false;
    analysisState.depth = 0;
    analysisState.lines = [];
    const pickColor =
      net.mode === 'online' || net.mode === 'bot'
        ? net.myColor
        : !state.teleporters?.w?.picked
          ? 'w'
          : 'b';
    analysisState.teleportPickColor = pickColor;
    analysisState.teleportRecommendations =
      typeof evaluateAllTeleportExitSquares === 'function'
        ? evaluateAllTeleportExitSquares(state, pickColor).slice(0, 10)
        : [];
    analysisState.evalCp = 0;
    analysisState.mateIn = null;
    renderAnalysisUI();
    if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
    return;
  }

  // 2. Kingless terminal states (Laser King / Fog King / Trapdoor King fall) -> instant exact eval!
  if (!hasBothKingsOnBoard(state.board)) {
    stopAnalysisWorkers();
    const mk = getMissingKingEval(state.board);
    analysisState.reqId += 1;
    analysisState.analyzing = false;
    analysisState.depth = 0;
    analysisState.lines = [];
    analysisState.evalCp = mk.evalCp;
    analysisState.mateIn = mk.mateIn;
    renderAnalysisUI();
    if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
    return;
  }

  // 3. Laser Chess Mandatory King Capture -> immediate exact win arrow!
  if (typeof isLaserChessState === 'function' && isLaserChessState(state)) {
    const kCaps = getLaserKingCaptureMoves(state, state.turn);
    if (kCaps.length > 0) {
      stopAnalysisWorkers();
      analysisState.reqId += 1;
      analysisState.analyzing = false;
      analysisState.engineLabel = 'Stockfish 19';
      analysisState.depth = 1;
      const sign = state.turn === 'w' ? 1 : -1;
      analysisState.evalCp = 29000 * sign;
      analysisState.mateIn = 1 * sign;
      analysisState.bestArrow = buildArrowFromResolvedMove(kCaps[0], state.turn);
      analysisState.secondArrow = kCaps.length > 1 ? buildArrowFromResolvedMove(kCaps[1], state.turn) : null;
      analysisState.lines = kCaps.slice(0, 3).map((m) => {
        const txt = `Capture King (${coordToAlgebraic(m.from.r, m.from.c)}x${coordToAlgebraic(m.to.r, m.to.c)})`;
        return {
          uci: '',
          move: m,
          evalCp: analysisState.evalCp,
          mateIn: analysisState.mateIn,
          pvUcis: [],
          pvSans: [txt],
          pvText: txt
        };
      });
      renderAnalysisUI();
      if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
      return;
    }
  }

  // 4. Dice Chess: Unrolled turn -> prompt user to roll dice while still evaluating board for Eval Bar!
  if (state.variant === 'dice' && state.status === 'playing' && (!state.dice || state.dice.rolled === false)) {
    if (analysisState.debounceTimer) clearTimeout(analysisState.debounceTimer);
    stopAnalysisWorkers();
    const reqId = ++analysisState.reqId;
    analysisState.diceAwaitingRoll = true;
    analysisState.analyzing = true;
    analysisState.lines = [];
    renderAnalysisUI();
    if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();

    analysisState.debounceTimer = setTimeout(async () => {
      analysisState.debounceTimer = null;
      if (!analysisState.enabled || reqId !== analysisState.reqId) return;
      const evalProbe = cloneState(state);
      evalProbe.dice = { values: [6, 6], rolled: true, isDoubles: true, noLegalMoves: false };
      const res = await runSinglePositionEngineQuery(evalProbe, {
        movetime: 650,
        multiPv: 1,
        isStale: () => !analysisState.enabled || reqId !== analysisState.reqId
      });
      if (!analysisState.enabled || reqId !== analysisState.reqId) return;
      analysisState.analyzing = false;
      if (res) applyAnalysisResult(res, evalProbe, { evalOnly: true });
      else renderAnalysisUI();
    }, 70);
    return;
  }

  // 5. Dice Chess: Rolled dice have 0 legal moves (Pass Turn)
  if (state.variant === 'dice' && state.status === 'playing' && state.dice?.noLegalMoves) {
    stopAnalysisWorkers();
    analysisState.reqId += 1;
    analysisState.analyzing = false;
    analysisState.depth = 0;
    analysisState.lines = [];
    renderAnalysisUI();
    if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
    return;
  }

  // 6. Terminal / 0 legal moves
  const legal = getAllLegalMoves(state, state.turn);
  if (legal.length === 0) {
    stopAnalysisWorkers();
    analysisState.reqId += 1;
    analysisState.analyzing = false;
    analysisState.depth = 0;
    analysisState.lines = [];
    if (isInCheck(state, state.turn) && !getVariantDef(state).royalCaptureWins) {
      const winSign = state.turn === 'w' ? -1 : 1;
      analysisState.evalCp = 29000 * winSign;
      analysisState.mateIn = 0;
    } else if (gameState.status !== 'playing' && viewPly === gameState.moveHistory.length) {
      if (gameState.winner === 'w') {
        analysisState.evalCp = 29000;
        analysisState.mateIn = 0;
      } else if (gameState.winner === 'b') {
        analysisState.evalCp = -29000;
        analysisState.mateIn = 0;
      } else {
        analysisState.evalCp = 0;
        analysisState.mateIn = null;
      }
    } else {
      analysisState.evalCp = 0;
      analysisState.mateIn = null;
    }
    renderAnalysisUI();
    if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
    return;
  }

  if (analysisState.debounceTimer) clearTimeout(analysisState.debounceTimer);
  stopAnalysisWorkers();
  const reqId = ++analysisState.reqId;
  analysisState.analyzing = true;
  analysisState.lines = [];
  renderAnalysisUI();
  if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();

  analysisState.debounceTimer = setTimeout(async () => {
    analysisState.debounceTimer = null;
    if (!analysisState.enabled || reqId !== analysisState.reqId) return;

    const kind = getAnalysisEngineKind(state.variant);
    if (kind === 'apex') {
      // Continuous progressive deepening while user stays idle on position!
      // Keeps the 32MB WASM TT warm across passes so depth climbs smoothly (d10 -> d14 -> d18 -> d24+)!
      const isJsTier2 = state.variant === 'teleport' || state.variant === 'rewind';
      const budgets = isJsTier2
        ? [260, 750, 1500, 2400, 3600]
        : [200, 850, 1800, 3200, 5000, 7500];
      const maxCapDepth = isJsTier2 ? 10 : 28;
      const startPerf = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
      let curDepth = 0;

      for (let pass = 0; pass < budgets.length; pass++) {
        if (!analysisState.enabled || reqId !== analysisState.reqId) return;
        const elapsed =
          (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - startPerf;
        if (pass >= 2 && elapsed >= 25000) break;

        const targetDepth =
          pass === 0
            ? isJsTier2 ? 3 : 10
            : Math.min(maxCapDepth, Math.max(curDepth + (isJsTier2 ? 1 : 2), pass === 1 ? 12 : curDepth + 2));

        const res = await runSinglePositionEngineQuery(state, {
          movetime: budgets[pass],
          maxDepth: targetDepth,
          multiPv: 3,
          isStale: () => !analysisState.enabled || reqId !== analysisState.reqId
        });
        if (!analysisState.enabled || reqId !== analysisState.reqId) return;

        if (res) {
          applyAnalysisResult(res, state);
          curDepth = Math.max(curDepth, res.depth || 0);
          const hasForcedMate = res.mateIn !== null && res.mateIn !== undefined;
          if (curDepth >= maxCapDepth || (hasForcedMate && curDepth >= 10 && pass >= 1)) {
            break;
          }
          // If worker timed out before reaching targetDepth on a later heavy pass, still allow one more deeper pass up to budget cap
        } else {
          break;
        }
      }

      if (analysisState.enabled && reqId === analysisState.reqId) {
        analysisState.analyzing = false;
        renderAnalysisUI();
      }
    } else {
      // Continuous Infinite Deepening for Stockfish 19 & Stockfish ZH (up to depth 30 / 30s idle cap!)
      const res = await runSinglePositionEngineQuery(state, {
        infinite: true,
        maxDepth: 30,
        movetime: 30000,
        multiPv: 3,
        isStale: () => !analysisState.enabled || reqId !== analysisState.reqId,
        onUpdate: (partial) => {
          if (analysisState.enabled && reqId === analysisState.reqId) {
            applyAnalysisResult(partial, state);
          }
        }
      });
      if (!analysisState.enabled || reqId !== analysisState.reqId) return;
      analysisState.analyzing = false;
      if (res) applyAnalysisResult(res, state);
      else renderAnalysisUI();
    }
  }, 65);
}

function applySecretAssistResult(res, showArrow, turnColor) {
  if (!res) return;
  analysisState.evalCp = res.evalCp || 0;
  analysisState.mateIn = res.mateIn !== undefined ? res.mateIn : null;
  analysisState.secretArrow =
    showArrow && res.bestMove ? buildArrowFromResolvedMove(res.bestMove, turnColor) : null;
  renderEvalBar();
  if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
}

// Secret "lol" Mode: Live Eval Bar + best-move arrow in games against other people!
function triggerSecretAssistIfNeeded() {
  const showEval = isSecretEvalVisible();
  const showArrow = isSecretAssistActive();

  if (!showEval) {
    const hadArrow = Boolean(analysisState.secretArrow);
    analysisState.secretArrow = null;
    analysisState.secretLastKey = '';
    if (analysisState.secretTimer) {
      clearTimeout(analysisState.secretTimer);
      analysisState.secretTimer = null;
    }
    analysisState.secretReqId += 1;
    renderEvalBar();
    if (hadArrow && typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
    return;
  }

  renderEvalBar();

  if (!showArrow && analysisState.secretArrow) {
    analysisState.secretArrow = null;
    if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
  }

  if (!isViewingLive()) return;

  if (gameState.status !== 'playing') {
    analysisState.secretLastKey = `ended|${gameState.moveHistory.length}|${gameState.status}|${gameState.winner || ''}`;
    if (gameState.winner === 'w') {
      analysisState.evalCp = 29000;
      analysisState.mateIn = 0;
    } else if (gameState.winner === 'b') {
      analysisState.evalCp = -29000;
      analysisState.mateIn = 0;
    } else {
      analysisState.evalCp = 0;
      analysisState.mateIn = null;
    }
    renderEvalBar();
    return;
  }

  const vDef = getVariantDef(gameState);
  if (vDef.diceChess && (!gameState.dice || gameState.dice.rolled === false || gameState.dice.noLegalMoves)) {
    return;
  }

  if (!showArrow && (vDef.fogOfWar || vDef.premoveChess)) {
    return;
  }

  if (typeof isLaserResolvingNow === 'function' && isLaserResolvingNow()) {
    return;
  }

  if (typeof isLaserChessState === 'function' && isLaserChessState(gameState)) {
    const kCaps = getLaserKingCaptureMoves(gameState, gameState.turn);
    if (kCaps.length > 0) {
      const sign = gameState.turn === 'w' ? 1 : -1;
      analysisState.evalCp = 29000 * sign;
      analysisState.mateIn = 1 * sign;
      analysisState.secretArrow = showArrow ? buildArrowFromResolvedMove(kCaps[0], gameState.turn) : null;
      renderEvalBar();
      if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
      return;
    }
  }

  const viewerColor = net.mode === 'online' ? net.myColor : gameState.turn;
  const masked = serializeStateForPeer(gameState, viewerColor);
  const key = `${masked.variant}|${gameState.moveHistory.length}|${masked.turn}|${showArrow ? '1' : '0'}|${computePositionKey(masked)}|${JSON.stringify(masked.dice?.values || null)}`;
  if (key === analysisState.secretLastKey) return;

  analysisState.secretLastKey = key;
  analysisState.secretArrow = null;
  if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();

  if (analysisState.secretTimer) clearTimeout(analysisState.secretTimer);
  const sReq = ++analysisState.secretReqId;

  analysisState.secretTimer = setTimeout(async () => {
    analysisState.secretTimer = null;
    if (!isSecretEvalVisible() || sReq !== analysisState.secretReqId) return;
    const allowArrow = isSecretAssistActive();

    const kind = getAnalysisEngineKind(masked.variant);
    if (kind === 'apex') {
      const fast = await runSinglePositionEngineQuery(masked, {
        movetime: 200,
        multiPv: 1,
        isStale: () => !isSecretEvalVisible() || sReq !== analysisState.secretReqId
      });
      if (!isSecretEvalVisible() || sReq !== analysisState.secretReqId) return;
      if (fast) applySecretAssistResult(fast, allowArrow, masked.turn);

      const deep = await runSinglePositionEngineQuery(masked, {
        movetime: allowArrow ? 1500 : 650,
        multiPv: 1,
        isStale: () => !isSecretEvalVisible() || sReq !== analysisState.secretReqId
      });
      if (!isSecretEvalVisible() || sReq !== analysisState.secretReqId) return;
      if (deep) applySecretAssistResult(deep, allowArrow, masked.turn);
    } else {
      const res = await runSinglePositionEngineQuery(masked, {
        movetime: allowArrow ? 1300 : 650,
        multiPv: 1,
        isStale: () => !isSecretEvalVisible() || sReq !== analysisState.secretReqId,
        onUpdate: (partial) => {
          if (isSecretEvalVisible() && sReq === analysisState.secretReqId && partial) {
            applySecretAssistResult(partial, isSecretAssistActive(), masked.turn);
          }
        }
      });
      if (!isSecretEvalVisible() || sReq !== analysisState.secretReqId) return;
      if (res) applySecretAssistResult(res, isSecretAssistActive(), masked.turn);
    }
  }, 60);
}

// ============================================================================
// FULL CHESS.COM 11-TIER GAME REVIEW FOR EVERY VARIANT (ALL 12 VARIANTS!)
// ============================================================================

function clearGameReviewData() {
  analysisState.branchOrigin = null;
  analysisState.review.running = false;
  analysisState.review.progress = 0;
  analysisState.review.total = 0;
  analysisState.review.done = false;
  analysisState.review.whiteAccuracy = null;
  analysisState.review.blackAccuracy = null;
  analysisState.review.evals = [];
  analysisState.review.mateIns = [];
  analysisState.review.bestMoves = [];
  analysisState.review.moves = [];
}

function classifyMoveQuality(winDrop, isBestMove) {
  if (isBestMove || winDrop <= 0.6) return { tag: 'best', label: 'Best', symbol: '*' };
  if (winDrop <= 2.8) return { tag: 'excellent', label: 'Excellent', symbol: '+' };
  if (winDrop <= 5.8) return { tag: 'good', label: 'Good', symbol: 'ok' };
  if (winDrop <= 11.5) return { tag: 'inaccuracy', label: 'Inaccuracy', symbol: '?!' };
  if (winDrop <= 22.0) return { tag: 'mistake', label: 'Mistake', symbol: '?' };
  return { tag: 'blunder', label: 'Blunder', symbol: '??' };
}

function detectReviewSacrifice(prevState, afterState, frame, moverColor) {
  if (!prevState || !afterState || !frame?.lastMove?.to) return false;
  const to = frame.lastMove.to;
  const destCode = afterState.board[to.r]?.[to.c];
  if (!destCode || getPieceColor(destCode) !== moverColor) return false;
  const movedType = getPieceType(destCode);
  if (movedType === 'p' || movedType === 'k') return false;

  const movedVal = PIECE_DEFS[movedType]?.value || 0;
  if (movedVal < 3) return false;

  // Check if piece stepped onto a square attacked by enemy and worth strictly more than any piece captured
  const enemy = moverColor === 'w' ? 'b' : 'w';
  const prevCapCode = prevState.board[to.r]?.[to.c];
  const capturedVal = prevCapCode && getPieceColor(prevCapCode) === enemy
    ? PIECE_DEFS[getPieceType(prevCapCode)]?.value || 0
    : 0;
  if (capturedVal >= movedVal) return false;

  // Is destination attacked by enemy (either undefended or attacked by a lower-value piece)?
  const attackedByEnemy = isSquareAttacked(afterState, to.r, to.c, enemy);
  if (!attackedByEnemy) return false;
  const defendedByOwn = isSquareAttacked(afterState, to.r, to.c, moverColor);
  if (!defendedByOwn) return true;

  // Even if defended, check if attacked by an enemy pawn or lower-value minor piece
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const ec = afterState.board[r]?.[c];
      if (!ec || getPieceColor(ec) !== enemy) continue;
      const ev = PIECE_DEFS[getPieceType(ec)]?.value || 0;
      if (ev > 0 && ev < movedVal) {
        const attacks = generatePseudoMoves(afterState, r, c, true);
        if (attacks.some((m) => m.to.r === to.r && m.to.c === to.c)) {
          return true;
        }
      }
    }
  }
  return false;
}

function classifyReviewMoveRich(ctx) {
  const {
    ply,
    variant,
    legalCount,
    beforeWin,
    afterWin,
    winDrop,
    secondGap,
    isBestMove,
    isCheckmate,
    isSacrifice,
    missedMate,
    blunderedMate,
    isBookOpening
  } = ctx;

  // 1. Forced (only 1 legal move!)
  if (legalCount === 1) {
    return { tag: 'forced', ...REVIEW_TIER_STYLES.forced };
  }

  // 2. Book (opening theory in early plies with strong play!)
  if (isBookOpening && ply <= 8 && winDrop <= 2.4 && !isSacrifice && !isCheckmate) {
    return { tag: 'book', ...REVIEW_TIER_STYLES.book };
  }

  // 3. Brilliant (best/near-best true piece sacrifice that is not already completely winning!)
  if (
    (isBestMove || winDrop <= 1.2) &&
    isSacrifice &&
    afterWin >= 42 &&
    beforeWin <= 84 &&
    (secondGap >= 5.5 || afterWin >= 68)
  ) {
    return { tag: 'brilliant', ...REVIEW_TIER_STYLES.brilliant };
  }

  // 4. Great (best/near-best ONLY move that swings or saves the game by >= 11 win%!)
  if (
    (isBestMove || winDrop <= 1.0) &&
    secondGap >= 11.0 &&
    afterWin >= 35 &&
    beforeWin <= 88
  ) {
    return { tag: 'great', ...REVIEW_TIER_STYLES.great };
  }

  // 5. Best
  if (isBestMove || isCheckmate || winDrop <= 0.8) {
    return { tag: 'best', ...REVIEW_TIER_STYLES.best };
  }

  // 6. Blunder (walking into forced mate or massive win% collapse)
  if (blunderedMate || winDrop > 22.0) {
    return { tag: 'blunder', ...REVIEW_TIER_STYLES.blunder };
  }

  // 7. Miss (missed a forced mate or decisive winning tactical blow while staying non-losing!)
  if ((missedMate && afterWin >= 40) || (beforeWin >= 72 && winDrop >= 13.5 && afterWin >= 42)) {
    return { tag: 'miss', ...REVIEW_TIER_STYLES.miss };
  }

  // 8. Excellent / Good / Inaccuracy / Mistake
  if (winDrop <= 2.8) return { tag: 'excellent', ...REVIEW_TIER_STYLES.excellent };
  if (winDrop <= 5.8) return { tag: 'good', ...REVIEW_TIER_STYLES.good };
  if (winDrop <= 11.5) return { tag: 'inaccuracy', ...REVIEW_TIER_STYLES.inaccuracy };
  return { tag: 'mistake', ...REVIEW_TIER_STYLES.mistake };
}

async function runFullGameReview() {
  const totalPlies = gameState.moveHistory.length;
  if (totalPlies === 0) return;

  if (analysisState.review.running) {
    analysisState.review.running = false;
    analysisState.lastAnalyzedKey = '';
    stopAnalysisWorkers();
    renderAnalysisUI();
    triggerLiveAnalysisIfNeeded();
    return;
  }

  analysisState.reqId += 1;
  analysisState.analyzing = false;
  clearGameReviewData();
  analysisState.review.running = true;
  analysisState.review.total = totalPlies;
  renderAnalysisUI();

  const evals = new Array(totalPlies + 1).fill(0);
  const mateIns = new Array(totalPlies + 1).fill(null);
  const secondEvals = new Array(totalPlies + 1).fill(null);
  const legalCounts = new Array(totalPlies + 1).fill(20);
  const bestAtPly = new Array(totalPlies + 1).fill(null);
  const bestMoves = new Array(totalPlies + 1).fill(null);
  const plyTurns = new Array(totalPlies + 1).fill('w');
  const plyStates = new Array(totalPlies + 1).fill(null);
  const moves = new Array(totalPlies + 1).fill(null);

  for (let ply = 0; ply <= totalPlies; ply++) {
    if (!analysisState.review.running || !analysisState.enabled) return;
    analysisState.review.progress = ply;
    renderAnalysisUI();

    const st = buildStateAtPly(ply);
    plyStates[ply] = st;
    plyTurns[ply] = st.turn;

    if (!hasBothKingsOnBoard(st.board)) {
      const mk = getMissingKingEval(st.board);
      evals[ply] = mk.evalCp;
      mateIns[ply] = mk.mateIn;
      legalCounts[ply] = 0;
      continue;
    }

    if (typeof isLaserChessState === 'function' && isLaserChessState(st)) {
      const kCaps = getLaserKingCaptureMoves(st, st.turn);
      if (kCaps.length > 0) {
        const sign = st.turn === 'w' ? 1 : -1;
        evals[ply] = 29000 * sign;
        mateIns[ply] = 1 * sign;
        legalCounts[ply] = kCaps.length;
        bestMoves[ply] = kCaps[0];
        bestAtPly[ply] =
          typeof formatMoveSAN === 'function'
            ? formatMoveSAN(st, kCaps[0], applyFastSearchMove(st, kCaps[0]) || st)
            : null;
        continue;
      }
    }

    const legal = getAllLegalMoves(st, st.turn);
    legalCounts[ply] = legal.length;
    if (legal.length === 0) {
      if (isInCheck(st, st.turn) && !getVariantDef(st).royalCaptureWins) {
        const winSign = st.turn === 'w' ? -1 : 1;
        evals[ply] = 29000 * winSign;
        mateIns[ply] = 0;
      } else if (ply === totalPlies && gameState.winner === 'w') {
        evals[ply] = 29000;
        mateIns[ply] = 0;
      } else if (ply === totalPlies && gameState.winner === 'b') {
        evals[ply] = -29000;
        mateIns[ply] = 0;
      } else {
        evals[ply] = 0;
        mateIns[ply] = null;
      }
    } else {
      const res = await runSinglePositionEngineQuery(st, {
        movetime: 260,
        multiPv: 2,
        isStale: () => !analysisState.review.running || !analysisState.enabled
      });
      if (!analysisState.review.running || !analysisState.enabled) return;
      evals[ply] = res ? res.evalCp : 0;
      mateIns[ply] = res && res.mateIn !== undefined ? res.mateIn : null;
      secondEvals[ply] = res && res.lines && res.lines.length >= 2 ? res.lines[1].evalCp : null;
      bestMoves[ply] = res?.bestMove || res?.lines?.[0]?.move || null;
      bestAtPly[ply] = res && res.lines?.[0] ? (res.lines[0].pvSans?.[0] || res.lines[0].pvText.split(' ')[0]) : null;
    }
  }

  let wAccSum = 0;
  let wCount = 0;
  let bAccSum = 0;
  let bCount = 0;
  const variant = gameState.variant || 'standard';

  for (let ply = 1; ply <= totalPlies; ply++) {
    const moverColor = plyTurns[ply - 1] || ((ply - 1) % 2 === 0 ? 'w' : 'b');
    const beforeWhiteWin = cpToWhiteWinPct(evals[ply - 1]);
    const afterWhiteWin = cpToWhiteWinPct(evals[ply]);
    const moverBeforeWin = moverColor === 'w' ? beforeWhiteWin : 100 - beforeWhiteWin;
    const moverAfterWin = moverColor === 'w' ? afterWhiteWin : 100 - afterWhiteWin;
    const moverWinDrop = Math.max(0, moverBeforeWin - moverAfterWin);

    let secondGap = 0;
    if (secondEvals[ply - 1] !== null) {
      const secWhiteWin = cpToWhiteWinPct(secondEvals[ply - 1]);
      const moverSecWin = moverColor === 'w' ? secWhiteWin : 100 - secWhiteWin;
      secondGap = Math.max(0, moverBeforeWin - moverSecWin);
    }

    const rawPlayedSan = String(gameState.moveHistory[ply - 1] || '');
    const playedSan = rawPlayedSan.replace(/[+#!?]+$/, '');
    const bestSan = String(bestAtPly[ply - 1] || '').replace(/[+#!?]+$/, '');
    const frame = typeof getFrameForPly === 'function' ? getFrameForPly(ply) : gameState.historyFrames[ply];
    const bm = bestMoves[ply - 1];
    const coordMatch = Boolean(
      bm &&
        frame?.lastMove &&
        (bm.isDrop
          ? frame.lastMove.isDrop &&
            bm.dropType === frame.lastMove.dropType &&
            bm.to?.r === frame.lastMove.to?.r &&
            bm.to?.c === frame.lastMove.to?.c
          : !frame.lastMove.isDrop &&
            bm.from?.r === frame.lastMove.from?.r &&
            bm.from?.c === frame.lastMove.from?.c &&
            bm.to?.r === frame.lastMove.to?.r &&
            bm.to?.c === frame.lastMove.to?.c &&
            Boolean(bm.isTeleport) === Boolean(frame.lastMove.isTeleport) &&
            Boolean(bm.isRewind) === Boolean(frame.lastMove.isRewind))
    );
    const isBest = coordMatch || Boolean(bestSan && playedSan && playedSan === bestSan);
    const isCheckmate = rawPlayedSan.endsWith('#');

    const beforeMate = mateIns[ply - 1];
    const afterMate = mateIns[ply];
    const moverHadMate =
      beforeMate !== null && ((moverColor === 'w' && beforeMate > 0) || (moverColor === 'b' && beforeMate < 0));
    const moverStillHasMate =
      afterMate !== null && ((moverColor === 'w' && afterMate >= 0 && evals[ply] > 20000) || (moverColor === 'b' && afterMate <= 0 && evals[ply] < -20000));
    const oppNowHasMate =
      afterMate !== null && ((moverColor === 'w' && afterMate < 0) || (moverColor === 'b' && afterMate > 0));
    const oppHadMate =
      beforeMate !== null && ((moverColor === 'w' && beforeMate < 0) || (moverColor === 'b' && beforeMate > 0));

    const isSacrifice = detectReviewSacrifice(plyStates[ply - 1], plyStates[ply], frame, moverColor);
    const isBookOpening =
      (variant === 'standard' || variant === 'laser') &&
      typeof isLaserBookPosition === 'function' &&
      isLaserBookPosition(plyStates[ply]);

    const cls = classifyReviewMoveRich({
      ply,
      variant,
      legalCount: legalCounts[ply - 1],
      beforeWin: moverBeforeWin,
      afterWin: moverAfterWin,
      winDrop: moverWinDrop,
      secondGap,
      isBestMove: isBest,
      isCheckmate,
      isSacrifice,
      missedMate: moverHadMate && !moverStillHasMate && !isCheckmate,
      blunderedMate: oppNowHasMate && !oppHadMate,
      isBookOpening
    });

    moves[ply] = {
      ...cls,
      moverColor,
      playedSan: rawPlayedSan,
      winDrop: moverWinDrop,
      bestSan,
      bestMove: bm || null,
      destSq: frame?.lastMove?.to ? { r: frame.lastMove.to.r, c: frame.lastMove.to.c } : null,
      evalBefore: evals[ply - 1],
      evalAfter: evals[ply],
      mateAfter: mateIns[ply]
    };

    const moveAcc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * moverWinDrop) - 3.1669));
    if (moverColor === 'w') {
      wAccSum += moveAcc;
      wCount++;
    } else {
      bAccSum += moveAcc;
      bCount++;
    }
  }

  analysisState.review.running = false;
  analysisState.review.done = true;
  analysisState.review.evals = evals;
  analysisState.review.mateIns = mateIns;
  analysisState.review.bestMoves = bestMoves;
  analysisState.review.moves = moves;
  analysisState.review.whiteAccuracy = wCount > 0 ? Math.round((wAccSum / wCount) * 10) / 10 : null;
  analysisState.review.blackAccuracy = bCount > 0 ? Math.round((bAccSum / bCount) * 10) / 10 : null;

  analysisState.lastAnalyzedKey = '';
  renderAll();
  triggerLiveAnalysisIfNeeded();
}

function setAnalysisModeEnabled(enabled) {
  const next = Boolean(enabled);
  if (next && (net.mode === 'online' || net.mode === 'waiting' || net.mode === 'joining')) {
    if (
      gameState.status === 'playing' ||
      gameState.status === 'secret_pick' ||
      gameState.status === 'teleport_pick'
    ) {
      setGameFeedback('Finish or leave your live online match before opening Analysis Mode.', true);
      return;
    }
  }
  if (!next && analysisState.branchOrigin) {
    exitAnalysisVariation();
  }
  analysisState.enabled = next;
  analysisState.lastAnalyzedKey = '';
  analysisState.expectedContinuation = null;
  analysisState.minEvalUpdateDepth = 0;
  if (!next) {
    analysisState.reqId += 1;
    analysisState.analyzing = false;
    analysisState.bestArrow = null;
    analysisState.secondArrow = null;
    analysisState.lines = [];
    analysisState.diceAwaitingRoll = false;
    analysisState.teleportRecommendations = [];
    analysisState.review.running = false;
    stopAnalysisWorkers();
  } else {
    analysisState.secretArrow = null;
    if (typeof setDesktopTab === 'function') setDesktopTab('moves');
  }
  renderAnalysisUI();
  if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
  if (next) triggerLiveAnalysisIfNeeded();
}

function openPgnImportModal(prefillCurrent = false) {
  if (net.mode === 'online' || net.mode === 'waiting' || net.mode === 'joining') {
    if (
      gameState.status === 'playing' ||
      gameState.status === 'secret_pick' ||
      gameState.status === 'teleport_pick'
    ) {
      setGameFeedback('Leave your active online match before importing a PGN or FEN.', true);
      return;
    }
  }
  analysisState.importOpen = true;
  if (dom.pgnImportBackdrop) dom.pgnImportBackdrop.classList.remove('hidden');
  if (dom.pgnImportError) dom.pgnImportError.classList.add('hidden');
  if (dom.pgnImportVariant) dom.pgnImportVariant.value = 'auto';
  if (dom.pgnImportText) {
    dom.pgnImportText.value = prefillCurrent ? buildPGNString() : '';
    dom.pgnImportText.focus();
  }
}

function closePgnImportModal() {
  analysisState.importOpen = false;
  if (dom.pgnImportBackdrop) dom.pgnImportBackdrop.classList.add('hidden');
}

function loadImportedPgnOrFen(rawText, variantChoice = 'auto') {
  const pref = variantChoice && variantChoice !== 'auto' ? variantChoice : null;
  const parsed = parseFenOrPgnInput(rawText, pref);
  if (!parsed.ok) {
    if (dom.pgnImportError) {
      dom.pgnImportError.textContent = parsed.error || 'Could not parse PGN or FEN.';
      dom.pgnImportError.classList.remove('hidden');
    }
    return false;
  }

  if (net.mode === 'online' || net.mode === 'waiting' || net.mode === 'joining') {
    cleanupNetworkSession();
  }
  if (typeof stopBotMatch === 'function') stopBotMatch();

  analysisState.branchOrigin = null;
  net.mode = 'local';
  net.role = null;
  opponentDisconnected = false;
  clockState.timed = false;
  clockState.running = false;
  premoveQueue = [];
  clearBoardTransientUI();
  clearGameReviewData();

  gameState = parsed.state;
  viewPly = gameState.moveHistory.length;
  closePgnImportModal();
  setAnalysisModeEnabled(true);
  renderAll();
  setGameFeedback(
    parsed.kind === 'pgn'
      ? `Loaded ${getVariantDef(parsed.variant).name} PGN (${parsed.plies} plies) for analysis.`
      : `Loaded ${getVariantDef(parsed.variant).name} FEN for analysis.`,
    false
  );
  return true;
}

function isAnalysisUIVisibleMode() {
  return (
    analysisState.enabled &&
    net.mode !== 'editor' &&
    net.mode !== 'setup' &&
    net.mode !== 'bot_setup'
  );
}

function renderEvalBar() {
  const visible = isAnalysisUIVisibleMode() || isSecretEvalVisible();
  if (typeof document !== 'undefined' && document.body && document.body.classList) {
    document.body.classList.toggle('eval-bar-active', visible);
  }
  if (!dom.evalBarWrap) return;
  dom.evalBarWrap.classList.toggle('hidden', !visible);
  if (!visible) return;

  const pct =
    analysisState.mateIn !== null && analysisState.mateIn !== undefined
      ? analysisState.mateIn > 0
        ? 100
        : analysisState.mateIn < 0
          ? 0
          : analysisState.evalCp > 0 || gameState.winner === 'w'
            ? 100
            : analysisState.evalCp < 0 || gameState.winner === 'b'
              ? 0
              : 50
      : Math.max(4, Math.min(96, cpToWhiteWinPct(analysisState.evalCp)));

  if (dom.evalBarWhite) {
    dom.evalBarWhite.style.setProperty('--eval-pct', `${pct.toFixed(1)}%`);
    dom.evalBarWhite.style.height = `${pct.toFixed(1)}%`;
  }
  dom.evalBarWrap.classList.toggle('flipped', Boolean(boardFlipped));

  const txt = formatEvalText(analysisState.evalCp, analysisState.mateIn);
  const whiteAdv =
    analysisState.mateIn !== null && analysisState.mateIn !== undefined
      ? analysisState.mateIn > 0 ||
        (analysisState.mateIn === 0 && (analysisState.evalCp > 0 || gameState.winner === 'w'))
      : analysisState.evalCp >= 0;

  if (dom.evalBarScoreTop && dom.evalBarScoreBottom) {
    const showOnBottom = boardFlipped ? !whiteAdv : whiteAdv;
    dom.evalBarScoreBottom.textContent = showOnBottom ? txt : '';
    dom.evalBarScoreTop.textContent = !showOnBottom ? txt : '';
  }
}

// Render Chess.com-style circular Move Review badge directly on the moved piece's destination square (all non-Laser variants!)
function renderReviewBoardBadge() {
  if (!dom.reviewBadgeLayer) return;
  dom.reviewBadgeLayer.replaceChildren();
  if (
    !analysisState.enabled ||
    !analysisState.review.done ||
    analysisState.branchOrigin ||
    viewPly <= 0 ||
    getVariantDef(gameState).laserChess
  ) {
    return;
  }
  const rev = analysisState.review.moves[viewPly];
  if (!rev || !rev.destSq) return;

  const visCol = boardFlipped ? 7 - rev.destSq.c : rev.destSq.c;
  const visRow = boardFlipped ? 7 - rev.destSq.r : rev.destSq.r;
  const badge = document.createElement('div');
  badge.className = `review-board-badge tag-${rev.tag}`;
  badge.style.left = `${(visCol + 1) * 12.5}%`;
  badge.style.top = `${visRow * 12.5}%`;
  badge.style.backgroundColor = rev.bg || '#81b64c';
  badge.style.borderColor = rev.ring || '#5f8b34';
  badge.style.color = rev.color || '#ffffff';
  badge.textContent = rev.symbol;
  badge.title = rev.bestSan ? `${rev.label} (Best: ${rev.bestSan})` : rev.label;
  dom.reviewBadgeLayer.appendChild(badge);
}

function renderReviewGraphSvg() {
  if (!dom.analysisGraph) return;
  const evals = analysisState.review.evals;
  if (!analysisState.review.done || !Array.isArray(evals) || evals.length < 2) {
    dom.analysisGraph.classList.add('hidden');
    return;
  }
  dom.analysisGraph.classList.remove('hidden');
  const w = 260;
  const h = 54;
  const pts = [];
  for (let i = 0; i < evals.length; i++) {
    const x = (i / (evals.length - 1)) * w;
    const y = h - (cpToWhiteWinPct(evals[i]) / 100) * h;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const curX = ((Math.min(viewPly, evals.length - 1) / (evals.length - 1)) * w).toFixed(1);
  const areaPts = `0,${h} ${pts.join(' ')} ${w},${h}`;

  const svgNs = 'http://www.w3.org/2000/svg';
  const makeSvgEl = (tag, attrs) => {
    const el = document.createElementNS(svgNs, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  };
  const svg = makeSvgEl('svg', { viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', class: 'eval-graph-svg' });
  svg.appendChild(makeSvgEl('rect', { x: 0, y: 0, width: w, height: h, fill: '#1f1e1b' }));
  svg.appendChild(makeSvgEl('polygon', { points: areaPts, fill: 'rgba(235, 236, 208, 0.78)' }));
  svg.appendChild(
    makeSvgEl('line', {
      x1: 0,
      y1: h / 2,
      x2: w,
      y2: h / 2,
      stroke: 'rgba(255,255,255,0.22)',
      'stroke-dasharray': '3,3'
    })
  );
  svg.appendChild(makeSvgEl('polyline', { points: pts.join(' '), fill: 'none', stroke: '#81b64c', 'stroke-width': '1.6' }));
  svg.appendChild(makeSvgEl('line', { x1: curX, y1: 0, x2: curX, y2: h, stroke: '#f5b342', 'stroke-width': '1.8' }));
  dom.analysisGraph.replaceChildren(svg);
}

function renderAnalysisReviewCard() {
  if (!dom.analysisReviewCard) return;
  if (!analysisState.review.done || analysisState.branchOrigin || viewPly <= 0) {
    dom.analysisReviewCard.classList.add('hidden');
    return;
  }
  const rev = analysisState.review.moves[viewPly];
  if (!rev) {
    dom.analysisReviewCard.classList.add('hidden');
    return;
  }

  dom.analysisReviewCard.classList.remove('hidden');
  const moveNum = Math.floor((viewPly - 1) / 2) + 1;
  const movePrefix = rev.moverColor === 'b' ? `${moveNum}... ` : `${moveNum}. `;

  const left = document.createElement('div');
  left.className = 'review-card-left';

  const pill = document.createElement('span');
  pill.className = `review-card-pill tag-${rev.tag}`;
  pill.style.backgroundColor = rev.bg || '#81b64c';
  pill.style.color = rev.color || '#ffffff';
  pill.textContent = rev.symbol;

  const textWrap = document.createElement('div');
  textWrap.className = 'review-card-text';

  const title = document.createElement('div');
  title.className = 'review-card-title';
  title.textContent = `${movePrefix}${rev.playedSan} — ${rev.label}`;

  const sub = document.createElement('div');
  sub.className = 'review-card-sub';
  const showAlt =
    rev.bestSan &&
    rev.tag !== 'best' &&
    rev.tag !== 'brilliant' &&
    rev.tag !== 'great' &&
    rev.tag !== 'book' &&
    rev.tag !== 'forced';
  sub.textContent = showAlt
    ? `Best move was ${rev.bestSan}`
    : `Eval: ${formatEvalText(rev.evalAfter, rev.mateAfter)}`;

  textWrap.append(title, sub);
  left.append(pill, textWrap);

  dom.analysisReviewCard.replaceChildren(left);

  if (showAlt && rev.bestMove) {
    const tryBtn = document.createElement('button');
    tryBtn.type = 'button';
    tryBtn.className = 'btn btn-secondary btn-xs review-try-best-btn';
    tryBtn.textContent = `Try ${rev.bestSan}`;
    tryBtn.addEventListener('click', () => {
      const targetPly = Math.max(0, viewPly - 1);
      enterAnalysisVariationAtPly(targetPly);
      const bm = rev.bestMove;
      const resolved = bm.isDrop
        ? getLegalDropMoves(gameState, bm.dropType, gameState.turn).find(
            (m) => m.to.r === bm.to.r && m.to.c === bm.to.c
          )
        : bm.from && bm.to
          ? getLegalMovesForSquare(gameState, bm.from.r, bm.from.c).find(
              (m) =>
                m.to.r === bm.to.r &&
                m.to.c === bm.to.c &&
                (!bm.promotion || m.promotion === bm.promotion) &&
                Boolean(m.isTeleport) === Boolean(bm.isTeleport) &&
                Boolean(m.isRewind) === Boolean(bm.isRewind)
            )
          : null;
      if (resolved) {
        const next = applyMove(gameState, resolved);
        if (next) {
          gameState = next;
          viewPly = gameState.moveHistory.length;
          playSound('moveSelf');
          renderAll();
        }
      }
    });
    dom.analysisReviewCard.appendChild(tryBtn);
  }
}

function renderAnalysisUI() {
  renderEvalBar();
  renderReviewBoardBadge();

  const showPanel = isAnalysisUIVisibleMode();
  if (dom.sidebar) {
    dom.sidebar.classList.toggle('mode-analysis', showPanel && net.mode === 'local');
  }
  if (dom.modeBadge && net.mode === 'local') {
    dom.modeBadge.textContent = showPanel ? 'Analysis' : 'Local';
    dom.modeBadge.classList.toggle('analysis', showPanel);
  }

  if (dom.analysisToggleBtn) {
    dom.analysisToggleBtn.classList.toggle('active', analysisState.enabled);
  }
  if (dom.openAnalysisBtn) {
    dom.openAnalysisBtn.classList.toggle('active', analysisState.enabled);
  }
  if (!dom.analysisPanel) return;

  dom.analysisPanel.classList.toggle('hidden', !showPanel);
  if (!showPanel) return;

  if (dom.analysisEngineBadge) {
    dom.analysisEngineBadge.textContent = analysisState.engineLabel || getAnalysisEngineDisplayName(gameState.variant);
  }
  if (dom.analysisDepthBadge) {
    dom.analysisDepthBadge.textContent = analysisState.analyzing
      ? `d${analysisState.depth || 0}...`
      : `d${analysisState.depth || 0}`;
  }
  if (dom.analysisScorePill) {
    const txt = formatEvalText(analysisState.evalCp, analysisState.mateIn);
    dom.analysisScorePill.textContent = txt;
    const isBlackPill =
      analysisState.mateIn !== null && analysisState.mateIn !== undefined
        ? analysisState.mateIn < 0 || (analysisState.mateIn === 0 && analysisState.evalCp < 0)
        : analysisState.evalCp < -15;
    dom.analysisScorePill.classList.toggle('is-black-adv', isBlackPill);
  }

  // Interactive Line Explorer Banner
  if (dom.analysisBranchBar) {
    const inBranch = Boolean(analysisState.branchOrigin);
    dom.analysisBranchBar.classList.toggle('hidden', !inBranch);
    if (inBranch && dom.analysisBranchLabel) {
      const startMove = Math.floor(analysisState.branchOrigin.branchStartPly / 2) + 1;
      dom.analysisBranchLabel.textContent = `Line from move ${startMove}`;
    }
  }

  // Per-Move Review Coach Card
  renderAnalysisReviewCard();

  // Render Top 3 Interactive PV Lines (or Teleport Top-10 Exit Squares / Dice Roll prompt!)
  if (dom.analysisLines) {
    if (analysisState.teleportRecommendations.length > 0 && gameState.status === 'teleport_pick') {
      const wrap = document.createElement('div');
      wrap.className = 'analysis-tp-wrap';

      const head = document.createElement('div');
      head.className = 'analysis-tp-head';
      const title = document.createElement('span');
      const who = analysisState.teleportPickColor === 'b' ? 'Black' : 'White';
      title.textContent = `Top 10 Exit Squares (${who})`;

      const pickTopBtn = document.createElement('button');
      pickTopBtn.type = 'button';
      pickTopBtn.className = 'btn btn-secondary btn-xs';
      pickTopBtn.textContent = 'Pick Random Top-10';
      pickTopBtn.addEventListener('click', () => {
        const sq = pickBotTeleportExitSq(gameState, analysisState.teleportPickColor || 'w');
        teleportPickSq = { r: sq.r, c: sq.c };
        if (dom.teleportConfirmBtn) dom.teleportConfirmBtn.disabled = false;
        renderAll();
      });

      head.append(title, pickTopBtn);
      wrap.appendChild(head);

      const grid = document.createElement('div');
      grid.className = 'analysis-tp-grid';
      for (let i = 0; i < Math.min(10, analysisState.teleportRecommendations.length); i++) {
        const rec = analysisState.teleportRecommendations[i];
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'analysis-tp-chip' + (i < 3 ? ' is-top3' : '');
        if (teleportPickSq && teleportPickSq.r === rec.sq.r && teleportPickSq.c === rec.sq.c) {
          chip.classList.add('is-selected');
        }
        chip.title = `Select ${rec.alg} (${rec.tag})`;

        const sqLabel = document.createElement('strong');
        sqLabel.textContent = `#${i + 1} ${rec.alg}`;
        const tagLabel = document.createElement('span');
        tagLabel.textContent = rec.tag;
        chip.append(sqLabel, tagLabel);

        chip.addEventListener('click', () => {
          teleportPickSq = { r: rec.sq.r, c: rec.sq.c };
          if (dom.teleportConfirmBtn) dom.teleportConfirmBtn.disabled = false;
          renderAll();
        });
        grid.appendChild(chip);
      }
      wrap.appendChild(grid);
      dom.analysisLines.replaceChildren(wrap);
    } else if (analysisState.diceAwaitingRoll) {
      const box = document.createElement('div');
      box.className = 'analysis-dice-prompt';
      const txt = document.createElement('span');
      txt.textContent = 'Roll the dice to see top moves for this turn.';
      box.appendChild(txt);
      if (net.mode === 'local' && typeof executeDiceRollRequest === 'function') {
        const rollBtn = document.createElement('button');
        rollBtn.type = 'button';
        rollBtn.className = 'btn btn-primary btn-xs';
        rollBtn.textContent = 'Roll Dice';
        rollBtn.addEventListener('click', () => executeDiceRollRequest());
        box.appendChild(rollBtn);
      }
      dom.analysisLines.replaceChildren(box);
    } else if (analysisState.lines.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'analysis-line-empty';
      if (gameState.variant === 'dice' && gameState.dice?.noLegalMoves && isViewingLive()) {
        const vals = gameState.dice.values || [1, 1];
        emptyEl.textContent = `No legal moves for roll ${vals[0]}-${vals[1]} — Pass Turn.`;
      } else {
        emptyEl.textContent = analysisState.analyzing ? 'Calculating best lines...' : 'Position resolved.';
      }
      dom.analysisLines.replaceChildren(emptyEl);
    } else {
      dom.analysisLines.replaceChildren();
      const canExploreLine = !(net.mode === 'online' && gameState.status === 'playing') && !(net.mode === 'bot' && gameState.status === 'playing');

      for (let i = 0; i < Math.min(3, analysisState.lines.length); i++) {
        const ln = analysisState.lines[i];
        const row = document.createElement('div');
        const qTier = ln.quality || (i === 0 ? 'best' : 'good');
        row.className = `analysis-line-row quality-${qTier}`;

        const sc = document.createElement('button');
        sc.type = 'button';
        sc.className = 'analysis-line-score';
        if (ln.evalCp < -15) sc.classList.add('is-neg');
        sc.textContent = formatEvalText(ln.evalCp, ln.mateIn);
        sc.title = 'Play first move of this line';
        sc.addEventListener('click', () => {
          if (canExploreLine) playAnalysisPvPrefix(ln, 0);
        });

        const pvWrap = document.createElement('div');
        pvWrap.className = 'analysis-line-pv-chips';

        const sans = Array.isArray(ln.pvSans) && ln.pvSans.length > 0
          ? ln.pvSans
          : String(ln.pvText || ln.uci || '').split(/\s+/).filter(Boolean);

        const maxChips = Math.min(6, sans.length);
        for (let k = 0; k < maxChips; k++) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'analysis-pv-chip' + (k === 0 ? ' is-first' : '');
          chip.textContent = sans[k];
          chip.title = k === 0 ? `Play ${sans[k]}` : `Explore line through ${sans[k]}`;
          chip.addEventListener('click', () => {
            if (canExploreLine) playAnalysisPvPrefix(ln, k);
          });
          pvWrap.appendChild(chip);
        }

        row.append(sc, pvWrap);
        dom.analysisLines.appendChild(row);
      }
    }
  }

  // Game Review Button & Accuracy Summary
  if (dom.analysisReviewBtn) {
    const hasMoves = gameState.moveHistory.length > 0;
    dom.analysisReviewBtn.disabled = !hasMoves;
    if (analysisState.review.running) {
      dom.analysisReviewBtn.textContent = `Reviewing ${analysisState.review.progress}/${analysisState.review.total} (Stop)`;
    } else {
      dom.analysisReviewBtn.textContent = analysisState.review.done ? 'Re-Run Game Review' : 'Run Game Review';
    }
  }

  if (dom.analysisAccuracyRow) {
    const showAcc = analysisState.review.done && analysisState.review.whiteAccuracy !== null;
    dom.analysisAccuracyRow.classList.toggle('hidden', !showAcc);
    if (showAcc) {
      if (dom.analysisWhiteAcc) dom.analysisWhiteAcc.textContent = `${analysisState.review.whiteAccuracy.toFixed(1)}%`;
      if (dom.analysisBlackAcc) dom.analysisBlackAcc.textContent = `${(analysisState.review.blackAccuracy ?? 0).toFixed(1)}%`;
    }
  }

  if (dom.analysisArrowsToggle) {
    dom.analysisArrowsToggle.checked = analysisState.showArrows;
  }

  renderReviewGraphSvg();
}
