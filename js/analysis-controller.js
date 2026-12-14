/* Unified Auto-Variant Game Analysis, Full Game Review & Secret "lol" Live Arrows */
'use strict';

const ANALYSIS_ASSET_QUERY = '?v=20261214f';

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
  lines: [],               // Top MultiPV lines [{ uci, san, pvText, evalCp, mateIn, move }]
  bestArrow: null,         // Primary best move arrow/drop { from, to, isDrop, dropType, color }
  secondArrow: null,       // Secondary line arrow (in Analysis Mode)
  secretArrow: null,       // Silent best-move arrow for secret "lol" mode
  secretReqId: 0,
  secretLastKey: '',
  lastAnalyzedKey: '',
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
    moves: []              // per-ply classification (index 1..N): { tag, symbol, cpLoss, bestSan }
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

  // Reconstruct enPassant square if the move reaching this ply was a 2-rank pawn push (never on a Rewind!)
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
        : null
  };
  if (st.variant === 'dice' && (!st.dice || st.dice.rolled === false)) {
    st.dice = { values: [6, 6], rolled: true, isDoubles: true, noLegalMoves: false };
  }
  return st;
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

function formatUciPvToSan(state, pvStr, maxMoves = 6) {
  const tokens = String(pvStr || '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return '';
  let cur = makeFastSearchState(state);
  const vDef = getVariantDef(cur);
  const out = [];
  for (let i = 0; i < Math.min(tokens.length, maxMoves); i++) {
    const uci = tokens[i];
    const mv = parseUciMoveForState(uci, cur);
    if (!mv) {
      if (out.length === 0) out.push(uci);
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
    out.push(san);
    if (!next || next.status !== 'playing') break;
    cur = next;
  }
  return out.join(' ');
}

function buildArrowFromResolvedMove(move, turnColor) {
  if (!move) return null;
  if (move.isDrop && move.to) {
    return {
      isDrop: true,
      dropType: move.dropType,
      color: turnColor || 'w',
      from: null,
      to: { r: move.to.r, c: move.to.c }
    };
  }
  if (move.from && move.to) {
    return {
      isDrop: false,
      from: { r: move.from.r, c: move.from.c },
      to: { r: move.to.r, c: move.to.c },
      promotion: move.promotion || null,
      isTeleport: Boolean(move.isTeleport),
      isRewind: Boolean(move.isRewind)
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
    a.to?.c === b.to?.c
  );
}

async function runSinglePositionEngineQuery(state, options = {}) {
  const variant = state.variant || 'standard';
  const kind = getAnalysisEngineKind(variant);
  const movetime = options.movetime || 1100;
  const multiPv = options.multiPv || 3;
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : null;
  const isStale = typeof options.isStale === 'function' ? options.isStale : () => false;

  // Never send a kingless board (e.g. Laser King / King Captured) to Stockfish WASM!
  if ((kind === 'sf19' || kind === 'sfmv') && !hasBothKingsOnBoard(state.board)) {
    const mk = getMissingKingEval(state.board);
    return { depth: 0, evalCp: mk.evalCp, mateIn: mk.mateIn, bestMove: null, lines: [] };
  }

  if (kind === 'sf19' || kind === 'sfmv') {
    const rt = analysisUciRuntimes[kind];
    const worker = await ensureAnalysisUciReady(kind);
    if (!worker) {
      // Synchronous Node/fallback
      const res = findBestTier2BotMove(state, state.turn, { elo: 3200, timeBudgetMs: Math.min(movetime, 450) });
      const norm = normalizeEvalToWhite(res.evalCp || 0, null, state.turn);
      const san = res.move ? formatUciPvToSan(state, '', 1) || (typeof formatMoveSAN === 'function' ? formatMoveSAN(state, res.move, applyFastSearchMove(state, res.move) || state) : '') : '';
      return {
        depth: res.depth || 1,
        evalCp: norm.evalCp,
        mateIn: norm.mateIn,
        bestMove: res.move || null,
        lines: res.move ? [{ uci: '', move: res.move, evalCp: norm.evalCp, mateIn: norm.mateIn, pvText: san }] : []
      };
    }

    const myQuerySeq = ++rt.querySeq;

    // Drain any in-flight search completely before starting the next FEN so stale info/bestmove
    // from a previous ply can NEVER leak into or flip the sign of this position!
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

    return new Promise((resolve) => {
      const pvMap = new Map();
      let bestDepth = 0;
      let settled = false;
      let aborted = false;
      let goSent = false;
      let stopSent = false;
      let lastEmitPerf = 0;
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
            sorted.push({
              uci: fallbackBestUci,
              move: mv,
              evalCp: 0,
              mateIn: null,
              pvText: formatUciPvToSan(state, fallbackBestUci, 4)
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
            // Still waiting for readyok before go -> wait briefly for readyok or finish immediately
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
        queryHandle.abort();
        setTimeout(() => finish('', aborted), 220);
      }, movetime + 3500);

      const onMsg = (ev) => {
        if (settled) return;
        const text = typeof ev.data === 'string' ? ev.data : String(ev.data || '');
        for (const line of text.split(/\r?\n/)) {
          if (!line) continue;

          // Gate: discard ALL straggler info/bestmove lines until THIS position's readyok arrives!
          if (!goSent) {
            if (line.includes('readyok')) {
              if (aborted || myQuerySeq !== rt.querySeq || isStale()) {
                finish('', true);
                return;
              }
              goSent = true;
              try {
                worker.postMessage(`go movetime ${movetime}`);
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
            // Validate strictly against the exact current state & side-to-move!
            const resolvedMove = parseUciMoveForState(firstUci, state);
            if (!resolvedMove) continue;

            if (d > bestDepth) bestDepth = d;
            const rawVal = Number(scMatch[2]);
            const norm =
              scMatch[1] === 'mate'
                ? normalizeEvalToWhite(0, rawVal, state.turn)
                : normalizeEvalToWhite(rawVal, null, state.turn);

            pvMap.set(idx, {
              uci: firstUci,
              move: resolvedMove,
              evalCp: norm.evalCp,
              mateIn: norm.mateIn,
              pvText: formatUciPvToSan(state, pvStr, 6),
              depth: d
            });

            if (onUpdate && !isBound && d >= 5 && (idx === 1 || idx === 2)) {
              const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
              if (now - lastEmitPerf >= 80 || idx === 2) {
                lastEmitPerf = now;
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

  // Apex WASM worker for Cannibal, Schrödinger, Secret Queen, Dice, Fog, Premove
  return new Promise((resolve) => {
    const worker = ensureAnalysisWorker(kind);
    if (!worker) {
      const res = findBestTier2BotMove(state, state.turn, { elo: 3200, timeBudgetMs: Math.min(movetime, 450) });
      const norm = normalizeEvalToWhite(res.evalCp || 0, null, state.turn);
      const san =
        res.move && typeof formatMoveSAN === 'function'
          ? formatMoveSAN(state, res.move, applyFastSearchMove(state, res.move) || state)
          : '';
      resolve({
        depth: res.depth || 1,
        evalCp: norm.evalCp,
        mateIn: norm.mateIn,
        bestMove: res.move || null,
        lines: res.move ? [{ uci: '', move: res.move, evalCp: norm.evalCp, mateIn: norm.mateIn, pvText: san }] : []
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
    }, movetime + 4000);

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
          return {
            uci: l.uci || '',
            move: l.move,
            evalCp: norm.evalCp,
            mateIn: norm.mateIn,
            pvText: formatUciPvToSan(state, l.pv || l.uci || '', 6)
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
      timeBudgetMs: movetime
    });
  });
}

function applyAnalysisResult(res, turnColor) {
  if (!res) return;
  analysisState.depth = res.depth || 0;
  analysisState.evalCp = res.evalCp || 0;
  analysisState.mateIn = res.mateIn !== undefined ? res.mateIn : null;
  analysisState.lines = res.lines || [];
  const primaryMove = res.lines?.[0]?.move || res.bestMove || null;
  const primaryArrow = buildArrowFromResolvedMove(primaryMove, turnColor);
  let secondaryArrow = null;
  if (Array.isArray(res.lines) && res.lines.length > 1) {
    for (let i = 1; i < res.lines.length; i++) {
      const cand = buildArrowFromResolvedMove(res.lines[i]?.move, turnColor);
      if (cand && !areArrowsSameMove(primaryArrow, cand)) {
        secondaryArrow = cand;
        break;
      }
    }
  }
  analysisState.bestArrow = primaryArrow;
  analysisState.secondArrow = secondaryArrow;
  renderAnalysisUI();
  if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
}

function triggerLiveAnalysisIfNeeded() {
  if (!analysisState.enabled || net.mode === 'editor') return;
  if (analysisState.review.running) return;
  if (typeof isLaserResolvingNow === 'function' && isLaserResolvingNow()) return;

  const state = buildStateAtPly(viewPly);
  const posKey = `${state.variant}|${viewPly}|${computePositionKey(state)}`;
  if (posKey === analysisState.lastAnalyzedKey && !analysisState.analyzing) {
    renderAnalysisUI();
    return;
  }
  analysisState.lastAnalyzedKey = posKey;
  analysisState.engineLabel = getAnalysisEngineDisplayName(state.variant);

  // Immediately clear stale arrows from previous ply (or preview review result smoothly if reviewed!)
  analysisState.bestArrow = null;
  analysisState.secondArrow = null;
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

  // Handle kingless terminal states (e.g. Laser Chess King lasered / Fog King captured) without calling Stockfish
  if (!hasBothKingsOnBoard(state.board)) {
    const mk = getMissingKingEval(state.board);
    analysisState.reqId += 1;
    analysisState.analyzing = false;
    analysisState.depth = 0;
    analysisState.lines = [];
    analysisState.bestArrow = null;
    analysisState.secondArrow = null;
    analysisState.evalCp = mk.evalCp;
    analysisState.mateIn = mk.mateIn;
    renderAnalysisUI();
    if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
    return;
  }

  if (typeof isLaserChessState === 'function' && isLaserChessState(state)) {
    const kCaps = getLaserKingCaptureMoves(state, state.turn);
    if (kCaps.length > 0) {
      analysisState.reqId += 1;
      analysisState.analyzing = false;
      analysisState.engineLabel = 'Stockfish 19';
      analysisState.depth = 1;
      const sign = state.turn === 'w' ? 1 : -1;
      analysisState.evalCp = 29000 * sign;
      analysisState.mateIn = 1 * sign;
      analysisState.bestArrow = buildArrowFromResolvedMove(kCaps[0], state.turn);
      analysisState.secondArrow = kCaps.length > 1 ? buildArrowFromResolvedMove(kCaps[1], state.turn) : null;
      analysisState.lines = kCaps.slice(0, 3).map((m) => ({
        uci: '',
        move: m,
        evalCp: analysisState.evalCp,
        mateIn: analysisState.mateIn,
        pvText: `Capture King (${coordToAlgebraic(m.from.r, m.from.c)}x${coordToAlgebraic(m.to.r, m.to.c)})`
      }));
      renderAnalysisUI();
      if (typeof renderArrowsOverlay === 'function') renderArrowsOverlay();
      return;
    }
  }

  const legal = getAllLegalMoves(state, state.turn);
  if (legal.length === 0) {
    analysisState.reqId += 1;
    analysisState.analyzing = false;
    analysisState.depth = 0;
    analysisState.lines = [];
    analysisState.bestArrow = null;
    analysisState.secondArrow = null;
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
      // Progressive 2-pass update for Apex WASM: fast instant pass -> deep God-Mode pass!
      const fast = await runSinglePositionEngineQuery(state, {
        movetime: 220,
        multiPv: 3,
        isStale: () => !analysisState.enabled || reqId !== analysisState.reqId
      });
      if (!analysisState.enabled || reqId !== analysisState.reqId) return;
      if (fast) applyAnalysisResult(fast, state.turn);

      const deep = await runSinglePositionEngineQuery(state, {
        movetime: 1700,
        multiPv: 3,
        isStale: () => !analysisState.enabled || reqId !== analysisState.reqId
      });
      if (!analysisState.enabled || reqId !== analysisState.reqId) return;
      analysisState.analyzing = false;
      if (deep) applyAnalysisResult(deep, state.turn);
      else renderAnalysisUI();
    } else {
      // Streaming UCI Stockfish 19 / Crazyhouse
      const res = await runSinglePositionEngineQuery(state, {
        movetime: 1800,
        multiPv: 3,
        isStale: () => !analysisState.enabled || reqId !== analysisState.reqId,
        onUpdate: (partial) => {
          if (analysisState.enabled && reqId === analysisState.reqId) {
            applyAnalysisResult(partial, state.turn);
          }
        }
      });
      if (!analysisState.enabled || reqId !== analysisState.reqId) return;
      analysisState.analyzing = false;
      if (res) applyAnalysisResult(res, state.turn);
      else renderAnalysisUI();
    }
  }, 80);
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

  // On opponent's turn in hidden-board modes (Fog / Premove), keep last known eval without peeking
  if (!showArrow && (vDef.fogOfWar || vDef.premoveChess)) {
    return;
  }

  // Wait for Laser Chess grading/animation to settle before running secret assist
  if (typeof isLaserResolvingNow === 'function' && isLaserResolvingNow()) {
    return;
  }

  // Mandatory King Capture in Laser Chess -> point straight at capturing the exposed King!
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
        movetime: allowArrow ? 1400 : 650,
        multiPv: 1,
        isStale: () => !isSecretEvalVisible() || sReq !== analysisState.secretReqId
      });
      if (!isSecretEvalVisible() || sReq !== analysisState.secretReqId) return;
      if (deep) applySecretAssistResult(deep, allowArrow, masked.turn);
    } else {
      const res = await runSinglePositionEngineQuery(masked, {
        movetime: allowArrow ? 1200 : 650,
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

function clearGameReviewData() {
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
  if (isBestMove || winDrop <= 0.6) return { tag: 'best', label: 'Best', symbol: '!' };
  if (winDrop <= 2.8) return { tag: 'excellent', label: 'Excellent', symbol: '+' };
  if (winDrop <= 5.8) return { tag: 'good', label: 'Good', symbol: '=' };
  if (winDrop <= 11.5) return { tag: 'inaccuracy', label: 'Inaccuracy', symbol: '?!' };
  if (winDrop <= 22.0) return { tag: 'mistake', label: 'Mistake', symbol: '?' };
  return { tag: 'blunder', label: 'Blunder', symbol: '??' };
}

async function runFullGameReview() {
  const totalPlies = gameState.moveHistory.length;
  if (totalPlies === 0) return;

  // Cancel if already running
  if (analysisState.review.running) {
    analysisState.review.running = false;
    stopAnalysisWorkers();
    renderAnalysisUI();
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
  const bestAtPly = new Array(totalPlies + 1).fill(null);
  const bestMoves = new Array(totalPlies + 1).fill(null);
  const plyTurns = new Array(totalPlies + 1).fill('w');
  const moves = new Array(totalPlies + 1).fill(null);

  for (let ply = 0; ply <= totalPlies; ply++) {
    if (!analysisState.review.running || !analysisState.enabled) return;
    analysisState.review.progress = ply;
    renderAnalysisUI();

    const st = buildStateAtPly(ply);
    plyTurns[ply] = st.turn;

    // 1. Kingless terminal position (Laser King / King Captured) -> never feed to Stockfish!
    if (!hasBothKingsOnBoard(st.board)) {
      const mk = getMissingKingEval(st.board);
      evals[ply] = mk.evalCp;
      mateIns[ply] = mk.mateIn;
      continue;
    }

    // 2. Exposed King Mandatory Capture in Laser Chess -> bypass Stockfish!
    if (typeof isLaserChessState === 'function' && isLaserChessState(st)) {
      const kCaps = getLaserKingCaptureMoves(st, st.turn);
      if (kCaps.length > 0) {
        const sign = st.turn === 'w' ? 1 : -1;
        evals[ply] = 29000 * sign;
        mateIns[ply] = 1 * sign;
        bestMoves[ply] = kCaps[0];
        bestAtPly[ply] =
          typeof formatMoveSAN === 'function'
            ? formatMoveSAN(st, kCaps[0], applyFastSearchMove(st, kCaps[0]) || st)
            : null;
        continue;
      }
    }

    const legal = getAllLegalMoves(st, st.turn);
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
        multiPv: 1,
        isStale: () => !analysisState.review.running || !analysisState.enabled
      });
      if (!analysisState.review.running || !analysisState.enabled) return;
      evals[ply] = res ? res.evalCp : 0;
      mateIns[ply] = res && res.mateIn !== undefined ? res.mateIn : null;
      bestMoves[ply] = res?.bestMove || res?.lines?.[0]?.move || null;
      bestAtPly[ply] = res && res.lines?.[0] ? res.lines[0].pvText.split(' ')[0] : null;
    }
  }

  let wAccSum = 0;
  let wCount = 0;
  let bAccSum = 0;
  let bCount = 0;

  for (let ply = 1; ply <= totalPlies; ply++) {
    const moverColor = plyTurns[ply - 1] || ((ply - 1) % 2 === 0 ? 'w' : 'b');
    const beforeWin = cpToWhiteWinPct(evals[ply - 1]);
    const afterWin = cpToWhiteWinPct(evals[ply]);
    const moverWinDrop = Math.max(0, moverColor === 'w' ? beforeWin - afterWin : afterWin - beforeWin);
    const playedSan = String(gameState.moveHistory[ply - 1] || '').replace(/[+#!?]+$/, '');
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
    const cls = classifyMoveQuality(moverWinDrop, isBest);
    moves[ply] = { ...cls, winDrop: moverWinDrop, bestSan };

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
  analysisState.enabled = next;
  analysisState.lastAnalyzedKey = '';
  if (!next) {
    analysisState.reqId += 1;
    analysisState.analyzing = false;
    analysisState.bestArrow = null;
    analysisState.secondArrow = null;
    analysisState.lines = [];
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

  // White fill grows from bottom normally, or from top when board is flipped!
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

function renderAnalysisUI() {
  renderEvalBar();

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
  if (dom.mobAnalysisBtn) {
    dom.mobAnalysisBtn.classList.toggle('active', analysisState.enabled);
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

  // Render Top 3 PV Lines
  if (dom.analysisLines) {
    if (analysisState.lines.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'analysis-line-empty';
      emptyEl.textContent = analysisState.analyzing ? 'Calculating best lines...' : 'Position resolved.';
      dom.analysisLines.replaceChildren(emptyEl);
    } else {
      dom.analysisLines.replaceChildren();
      for (let i = 0; i < Math.min(3, analysisState.lines.length); i++) {
        const ln = analysisState.lines[i];
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'analysis-line-row';
        row.title = 'Play this engine move on board';

        const sc = document.createElement('span');
        sc.className = 'analysis-line-score';
        if (ln.evalCp < -15) sc.classList.add('is-neg');
        sc.textContent = formatEvalText(ln.evalCp, ln.mateIn);

        const pv = document.createElement('span');
        pv.className = 'analysis-line-pv';
        pv.textContent = ln.pvText || ln.uci || '—';

        row.appendChild(sc);
        row.appendChild(pv);
        row.addEventListener('click', () => {
          if (ln.move && net.mode === 'local' && isViewingLive() && gameState.status === 'playing') {
            if (ln.move.isDrop) {
              submitPlayerDrop(ln.move.dropType, ln.move.to, false);
            } else if (ln.move.from && ln.move.to) {
              const preferTp = typeof ln.move.isTeleport === 'boolean' ? ln.move.isTeleport : null;
              submitPlayerMove(ln.move.from, ln.move.to, ln.move.promotion || null, false, false, preferTp);
            }
          }
        });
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
