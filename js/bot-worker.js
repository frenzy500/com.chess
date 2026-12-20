/* Dedicated Web Worker for Apex Compiled WASM Variant Engine (All 6 Custom Variants + Analysis) */
'use strict';

const querySuffix =
  typeof self !== 'undefined' && self.location && self.location.search
    ? self.location.search
    : '';

importScripts(
  'variants.js' + querySuffix,
  'schrodinger.js' + querySuffix,
  'premove-chess.js' + querySuffix,
  'teleport-chess.js' + querySuffix,
  'rewind-chess.js' + querySuffix,
  'trapdoor-chess.js' + querySuffix,
  'engine.js' + querySuffix,
  'bot-search.js' + querySuffix
);

const APEX_VARIANT_IDS = Object.freeze({
  standard: 0,
  cannibal: 1,
  secret: 2,
  dice: 3,
  fog: 4,
  premove: 5,
  schrodinger: 6,
  trapdoor: 7
});

const SCH_PIECE_CHAR = Object.freeze({
  p: 'p',
  n: 'n',
  b: 'b',
  r: 'r',
  q: 'q',
  k: 'k',
  qm: 'm',
  rq: 't',
  bl: 'l',
  bd: 'd'
});

let apexPromise = null;
let apexInstance = null;
let apexFailed = false;
const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const textDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;

async function ensureApexWasm() {
  if (apexInstance) return apexInstance;
  if (apexFailed || typeof WebAssembly === 'undefined' || !textEncoder || !textDecoder) {
    return null;
  }
  if (apexPromise) return apexPromise;

  apexPromise = (async () => {
    try {
      const wasmUrl = '../assets/engine/custom/apex_engine.wasm' + querySuffix;
      const resp = await fetch(wasmUrl);
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const buf = await resp.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(buf, {
        env: {
          js_now_ms: () =>
            typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()
        }
      });
      instance.exports.init_engine(32);
      apexInstance = instance;
      return instance;
    } catch (_) {
      apexFailed = true;
      return null;
    }
  })();

  return apexPromise;
}

function stateToSchrodingerFen(state) {
  const rows = [];
  for (let r = 0; r < 8; r++) {
    let rowStr = '';
    let empty = 0;
    for (let c = 0; c < 8; c++) {
      const code = state.board[r][c];
      if (!code) {
        empty++;
      } else {
        if (empty > 0) {
          rowStr += String(empty);
          empty = 0;
        }
        const ch = SCH_PIECE_CHAR[code.slice(1)] || 'm';
        rowStr += code[0] === 'w' ? ch.toUpperCase() : ch;
      }
    }
    if (empty > 0) rowStr += String(empty);
    rows.push(rowStr);
  }
  const turn = state.turn === 'b' ? 'b' : 'w';
  let cr = '';
  if (state.castling?.wK) cr += 'K';
  if (state.castling?.wQ) cr += 'Q';
  if (state.castling?.bK) cr += 'k';
  if (state.castling?.bQ) cr += 'q';
  if (!cr) cr = '-';
  const ep =
    state.enPassant && inBounds(state.enPassant.r, state.enPassant.c)
      ? coordToAlgebraic(state.enPassant.r, state.enPassant.c)
      : '-';
  const hmc = Math.max(0, Math.floor(Number(state.halfMoveClock) || 0));
  const fmn = Math.max(1, Math.floor(Number(state.fullMoveNumber) || 1));

  const encodeSide = (col) => {
    const enemy = col === 'w' ? 'b' : 'w';
    const meta = (state.schrodinger && state.schrodinger[col]) || {};
    const caps = (state.captured && state.captured[enemy]) || [];
    const cnt = { q: 0, r: 0, n: 0, rq: 0, bl: 0, bd: 0, qm: 0 };
    let capB = 0;
    for (const t of caps) {
      if (t === 'b') capB++;
      else if (cnt[t] !== undefined) cnt[t]++;
    }
    const cL = Math.max(0, Math.min(capB, Number(meta.capL) || 0));
    const cD = Math.max(0, Math.min(capB - cL, Number(meta.capD) || 0));
    return [
      Number(meta.promoL) || 0,
      Number(meta.promoD) || 0,
      cnt.q,
      cnt.r,
      cL,
      cD,
      cnt.n,
      cnt.rq,
      cnt.bl,
      cnt.bd,
      cnt.qm
    ].join(',');
  };

  return `${rows.join('/')} ${turn} ${cr} ${ep} ${hmc} ${fmn}|w:${encodeSide('w')}|b:${encodeSide('b')}`;
}

function boardFrameToFen(frame, isSchrodinger = false, isTrapdoor = false) {
  if (!frame || !Array.isArray(frame.board)) return '';
  if (isSchrodinger) {
    return stateToSchrodingerFen(frame);
  }
  const rows = [];
  for (let r = 0; r < 8; r++) {
    let rowStr = '';
    let empty = 0;
    for (let c = 0; c < 8; c++) {
      const code = frame.board[r][c];
      if (!code) {
        empty++;
      } else {
        if (empty > 0) {
          rowStr += String(empty);
          empty = 0;
        }
        const ch = code.slice(1).charAt(0) || 'p';
        rowStr += code[0] === 'w' ? ch.toUpperCase() : ch.toLowerCase();
      }
    }
    if (empty > 0) rowStr += String(empty);
    rows.push(rowStr);
  }
  const turn = frame.turn === 'b' ? 'b' : 'w';
  let cr = '';
  if (frame.castling?.wK) cr += 'K';
  if (frame.castling?.wQ) cr += 'Q';
  if (frame.castling?.bK) cr += 'k';
  if (frame.castling?.bQ) cr += 'q';
  if (!cr) cr = '-';
  let fen = `${rows.join('/')} ${turn} ${cr} - 0 1`;
  if (isTrapdoor) {
    const tdPlies = frame.trapdoor
      ? frame.trapdoor.collapsed
        ? 0
        : Math.max(0, Math.min(24, Number(frame.trapdoor.pliesLeft ?? 24)))
      : 24;
    fen += `|td:${tdPlies}`;
  }
  return fen;
}

function buildApexPayload(state) {
  const variant = state.variant || 'standard';
  const isSch = variant === 'schrodinger';
  const isTd = variant === 'trapdoor';
  let curFen = isSch ? stateToSchrodingerFen(state) : stateToFEN(state, false);
  if (isTd) {
    const tdPlies = state.trapdoor
      ? state.trapdoor.collapsed
        ? 0
        : Math.max(0, Math.min(24, Number(state.trapdoor.pliesLeft ?? 24)))
      : 24;
    curFen += `|td:${tdPlies}`;
  }
  const frames = Array.isArray(state.historyFrames) ? state.historyFrames : [];
  if (frames.length <= 1) return curFen;
  const start = Math.max(0, frames.length - 45);
  const lines = [curFen];
  for (let i = start; i < frames.length - 1; i++) {
    const hf = boardFrameToFen(frames[i], isSch, isTd);
    if (hf) lines.push(hf);
  }
  return lines.join('\n');
}

function getApexSearchParams(variant, elo, customBudgetMs) {
  const e = clampBotElo(elo);
  const isGod = e >= 3150;
  if (isGod) {
    return {
      maxDepth: 64,
      timeMs: customBudgetMs || (variant === 'schrodinger' ? 2800 : 3200),
      multiPv: 1
    };
  }
  if (e >= 2200) {
    const t = (e - 2200) / (3150 - 2200);
    return {
      maxDepth: 64,
      timeMs: customBudgetMs || Math.round(550 + t * t * 2100),
      multiPv: 1
    };
  }
  const t = Math.max(0, (e - 400) / 1750);
  return {
    maxDepth: Math.max(2, Math.round(2 + t * 10)),
    timeMs: customBudgetMs || Math.round(140 + t * t * 500),
    multiPv: 6
  };
}

function runApexRawSearch(instance, variantId, payload, maxDepth, timeMs, multiPv, wSq, bSq, diceMask, diceCastle) {
  const ex = instance.exports;
  const enc = textEncoder.encode(payload);
  const ptr = ex.get_io_ptr();
  new Uint8Array(ex.memory.buffer, ptr, enc.length).set(enc);
  const outLen = ex.search_position(
    variantId,
    enc.length,
    maxDepth,
    timeMs,
    multiPv,
    wSq,
    bSq,
    diceMask,
    diceCastle
  );
  const outStr = textDecoder.decode(new Uint8Array(ex.memory.buffer, ptr, outLen));
  return JSON.parse(outStr);
}

function runApexSecretBeliefSearch(instance, payload, maxDepth, timeMs, multiPv, wSq, bSq, wHidden, bHidden) {
  const ex = instance.exports;
  const enc = textEncoder.encode(payload);
  const ptr = ex.get_io_ptr();
  new Uint8Array(ex.memory.buffer, ptr, enc.length).set(enc);
  const outLen = ex.search_secret_belief(
    enc.length,
    maxDepth,
    timeMs,
    multiPv,
    wSq,
    bSq,
    wHidden ? 1 : 0,
    bHidden ? 1 : 0
  );
  const outStr = textDecoder.decode(new Uint8Array(ex.memory.buffer, ptr, outLen));
  return JSON.parse(outStr);
}

function extractVariantExtraArgs(state) {
  const variant = state.variant || 'standard';
  let wSq = 64;
  let bSq = 64;
  let wHidden = false;
  let bHidden = false;
  if (variant === 'secret' && state.secretQueens) {
    if (state.secretQueens.w && !state.secretQueens.w.revealed) {
      if (state.secretQueens.w.sq) {
        wSq = (7 - state.secretQueens.w.sq.r) * 8 + state.secretQueens.w.sq.c;
      } else if (state.secretQueens.w.picked) {
        wHidden = true;
      }
    }
    if (state.secretQueens.b && !state.secretQueens.b.revealed) {
      if (state.secretQueens.b.sq) {
        bSq = (7 - state.secretQueens.b.sq.r) * 8 + state.secretQueens.b.sq.c;
      } else if (state.secretQueens.b.picked) {
        bHidden = true;
      }
    }
  }

  let diceMask = 0x3f;
  let diceCastle = 1;
  if (variant === 'dice' && state.dice && state.dice.rolled !== false) {
    if (state.dice.isDoubles) {
      diceMask = 0x7f;
      diceCastle = 1;
    } else if (Array.isArray(state.dice.values)) {
      diceMask = 0;
      for (const d of state.dice.values) {
        if (d >= 1 && d <= 6) diceMask |= 1 << (d - 1);
      }
      diceCastle = canCastleWithDice(state.dice) ? 1 : 0;
    }
  }
  return { wSq, bSq, wHidden, bHidden, diceMask, diceCastle };
}

function searchApexDirectVariant(
  instance,
  state,
  botColor,
  elo,
  customBudgetMs,
  forceMultiPv = 0,
  customMaxDepth = 0
) {
  const variant = state.variant || 'standard';
  const variantId = APEX_VARIANT_IDS[variant];
  if (variantId === undefined) return null;

  const params = getApexSearchParams(variant, elo, customBudgetMs);
  const maxDepth = customMaxDepth > 0 ? Math.min(64, Math.max(1, customMaxDepth)) : params.maxDepth;
  const multiPv = forceMultiPv > 0 ? forceMultiPv : params.multiPv;
  const payload = buildApexPayload(state);
  const { wSq, bSq, wHidden, bHidden, diceMask, diceCastle } = extractVariantExtraArgs(state);

  const raw =
    variant === 'secret' && (wHidden || bHidden) && typeof instance.exports.search_secret_belief === 'function'
      ? runApexSecretBeliefSearch(
          instance,
          payload,
          maxDepth,
          params.timeMs,
          multiPv,
          wSq,
          bSq,
          wHidden,
          bHidden
        )
      : runApexRawSearch(
          instance,
          variantId,
          payload,
          maxDepth,
          params.timeMs,
          multiPv,
          wSq,
          bSq,
          diceMask,
          diceCastle
        );

  let chosenUci = raw.best;
  let chosenScore = raw.eval || 0;
  if (forceMultiPv === 0 && multiPv > 1 && Array.isArray(raw.cands) && raw.cands.length > 1) {
    const picked = selectBotMoveByElo(raw.cands, elo);
    if (picked && picked.uci) {
      chosenUci = picked.uci;
      chosenScore = picked.score;
    }
  }

  let resolved = parseUciMoveForState(chosenUci, state);
  if (!resolved && chosenUci !== raw.best) {
    resolved = parseUciMoveForState(raw.best, state);
  }
  if (!resolved && forceMultiPv === 0) return null;

  return {
    move: resolved,
    evalCp: chosenScore,
    depth: raw.depth || 0,
    seldepth: raw.seldepth || 0,
    nodes: raw.nodes || 0,
    nps: raw.nps || 0,
    pv: raw.pv || '',
    cands: Array.isArray(raw.cands) ? raw.cands : []
  };
}

// Upgraded Premove Chess Brain powered by Apex WASM (Zero-Cheating Blind Multi-Ply Search!)
function searchApexPremove(instance, maskedState, botColor, elo, customBudgetMs) {
  const e = clampBotElo(elo);
  const vis = getPremoveVisibleState(maskedState, botColor);
  const botMoves = getAllLegalMoves(maskedState, botColor);
  if (botMoves.length === 0) return { move: null, evalCp: 0, depth: 0, nodes: 0 };
  if (botMoves.length === 1) return { move: botMoves[0], evalCp: 0, depth: 1, nodes: 1 };

  const oppColor = botColor === 'w' ? 'b' : 'w';
  const totalPlies = Array.isArray(maskedState.moveHistory) ? maskedState.moveHistory.length : 0;
  const totalBudget = customBudgetMs || (e >= 3150 ? 2400 : e >= 2200 ? 1500 : 700);

  // Move 1W: zero hidden opponent move yet -> pure Apex WASM search on starting board!
  if (totalPlies === 0) {
    const visState = {
      variant: 'premove',
      board: cloneBoard(vis.board),
      turn: botColor,
      castling: { ...vis.castling },
      enPassant: null,
      status: 'playing',
      winner: null,
      captured: { w: [], b: [] },
      pockets: { w: [], b: [] },
      promoted: []
    };
    const fen = stateToFEN(visState, false);
    const mpv = e < 2200 ? 5 : 1;
    const raw = runApexRawSearch(instance, APEX_VARIANT_IDS.premove, fen, 16, Math.min(totalBudget, 1200), mpv, 64, 64, 0x3f, 1);
    let pickUci = raw.best;
    if (mpv > 1 && Array.isArray(raw.cands) && raw.cands.length > 1) {
      const p = selectBotMoveByElo(raw.cands, e);
      if (p && p.uci) pickUci = p.uci;
    }
    const resolved = parseUciMoveForState(pickUci, maskedState) || parseUciMoveForState(raw.best, maskedState);
    if (resolved) {
      return {
        move: resolved,
        evalCp: raw.eval || 0,
        depth: raw.depth || 1,
        nodes: raw.nodes || 0,
        pv: raw.pv || '',
        cands: raw.cands || []
      };
    }
  }

  // Step 1: Use Apex WASM MultiPV to find Opponent's top plausible hidden moves strictly from vis.board!
  const oppProbeState = {
    variant: 'premove',
    board: cloneBoard(vis.board),
    turn: oppColor,
    castling: { ...vis.castling },
    enPassant: null,
    status: 'playing',
    winner: null,
    captured: { w: [], b: [] },
    pockets: { w: [], b: [] },
    promoted: [],
    moveHistory: [],
    historyFrames: [{ board: cloneBoard(vis.board), turn: oppColor, castling: { ...vis.castling } }]
  };

  const oppFen = stateToFEN(oppProbeState, false);
  const worldCap = e >= 2400 ? 6 : e >= 1500 ? 4 : 3;
  const oppSearchMs = Math.max(90, Math.floor(totalBudget * 0.25));
  instance.exports.clear_hash();
  const oppRaw = runApexRawSearch(
    instance,
    APEX_VARIANT_IDS.premove,
    oppFen,
    e >= 2400 ? 10 : 7,
    oppSearchMs,
    Math.min(8, worldCap + 2),
    64,
    64,
    0x3f,
    1
  );

  let totalNodes = oppRaw.nodes || 0;
  let maxDepth = oppRaw.depth || 2;
  const oppWorlds = [];

  const oppCands =
    Array.isArray(oppRaw.cands) && oppRaw.cands.length > 0
      ? oppRaw.cands
      : oppRaw.best
        ? [{ uci: oppRaw.best, score: oppRaw.eval || 0 }]
        : [];

  for (const oc of oppCands) {
    if (oppWorlds.length >= worldCap) break;
    const om = parseUciMoveForState(oc.uci, oppProbeState);
    if (!om || om.isSpeculative) continue;
    const res = resolvePremoveMoveOnActualBoard(oppProbeState, om, oppColor);
    if (res.fizzled) continue;
    if (res.capturedCode && PIECE_DEFS[getPieceType(res.capturedCode)]?.isRoyal) continue;

    const wb = cloneBoard(vis.board);
    wb[res.from.r][res.from.c] = null;
    if (res.rookMove) {
      const rk = wb[res.rookMove.from.r][res.rookMove.from.c];
      wb[res.rookMove.from.r][res.rookMove.from.c] = null;
      wb[res.rookMove.to.r][res.rookMove.to.c] = rk;
    }
    wb[res.to.r][res.to.c] = oppColor + (res.promotion || getPieceType(res.movingCode));
    oppWorlds.push({
      state: {
        variant: 'premove',
        board: wb,
        turn: botColor,
        castling: { ...vis.castling },
        enPassant: null,
        status: 'playing',
        winner: null,
        captured: { w: [], b: [] },
        pockets: { w: [], b: [] },
        promoted: []
      },
      plausibility: oc.score || 0
    });
  }

  // Always include unchanged / fizzled opponent world with modest prior weight
  oppWorlds.push({
    state: {
      variant: 'premove',
      board: cloneBoard(vis.board),
      turn: botColor,
      castling: { ...vis.castling },
      enPassant: null,
      status: 'playing',
      winner: null,
      captured: { w: [], b: [] },
      pockets: { w: [], b: [] },
      promoted: []
    },
    plausibility: (oppWorlds[0]?.plausibility || 0) - 240
  });

  const bestP = oppWorlds[0].plausibility;
  let totalW = 0;
  for (const w of oppWorlds) {
    w.weight = Math.exp(-Math.max(0, bestP - w.plausibility) / 180);
    totalW += w.weight;
  }

  // Step 2: Fast static pre-screen of all legal bot premoves across weighted worlds to pick top candidates
  const quickScored = [];
  for (const bm of botMoves) {
    let expS = 0;
    let worstS = Infinity;
    for (const w of oppWorlds) {
      const res = resolvePremoveMoveOnActualBoard(w.state, bm, botColor);
      let s;
      if (res.fizzled) {
        s = evaluateFastState({ ...w.state, turn: oppColor }, botColor) - 95;
      } else if (res.capturedCode && PIECE_DEFS[getPieceType(res.capturedCode)]?.isRoyal) {
        s = 29000;
      } else {
        const nb = cloneBoard(w.state.board);
        nb[res.from.r][res.from.c] = null;
        if (res.rookMove) {
          const rk = nb[res.rookMove.from.r][res.rookMove.from.c];
          nb[res.rookMove.from.r][res.rookMove.from.c] = null;
          nb[res.rookMove.to.r][res.rookMove.to.c] = rk;
        }
        nb[res.to.r][res.to.c] = botColor + (res.promotion || getPieceType(res.movingCode));
        s = evaluateFastState({ ...w.state, board: nb, turn: oppColor }, botColor);
      }
      expS += (w.weight / totalW) * s;
      if (s < worstS) worstS = s;
    }
    quickScored.push({ move: bm, quick: expS * 0.82 + worstS * 0.18 });
  }
  quickScored.sort((a, b) => b.quick - a.quick);

  // Step 3: Deep multi-ply Apex WASM verification of top candidate premoves across top hidden worlds!
  const topCandCount = Math.min(quickScored.length, e >= 2400 ? 7 : e >= 1500 ? 5 : 4);
  const deepWorlds = oppWorlds.slice(0, Math.min(oppWorlds.length, e >= 2400 ? 4 : 3));
  const deepTotalW = deepWorlds.reduce((a, w) => a + w.weight, 0);
  const remainingMs = Math.max(180, totalBudget - oppSearchMs);
  const perEvalMs = Math.max(20, Math.floor(remainingMs / Math.max(1, topCandCount * deepWorlds.length)));
  const deepDepth = e >= 2600 ? 8 : e >= 1600 ? 6 : 4;

  const finalScored = [];
  for (let ci = 0; ci < topCandCount; ci++) {
    const bm = quickScored[ci].move;
    let expS = 0;
    let worstS = Infinity;

    for (const w of deepWorlds) {
      const res = resolvePremoveMoveOnActualBoard(w.state, bm, botColor);
      let s;
      if (res.capturedCode && PIECE_DEFS[getPieceType(res.capturedCode)]?.isRoyal) {
        s = 29000;
      } else {
        const afterState = {
          variant: 'premove',
          board: cloneBoard(w.state.board),
          turn: oppColor,
          castling: { ...w.state.castling },
          enPassant: null,
          status: 'playing',
          winner: null,
          captured: { w: [], b: [] },
          pockets: { w: [], b: [] },
          promoted: []
        };
        if (!res.fizzled) {
          afterState.board[res.from.r][res.from.c] = null;
          if (res.rookMove) {
            const rk = afterState.board[res.rookMove.from.r][res.rookMove.from.c];
            afterState.board[res.rookMove.from.r][res.rookMove.from.c] = null;
            afterState.board[res.rookMove.to.r][res.rookMove.to.c] = rk;
          }
          afterState.board[res.to.r][res.to.c] = botColor + (res.promotion || getPieceType(res.movingCode));
        }
        const fen = stateToFEN(afterState, false);
        const r = runApexRawSearch(instance, APEX_VARIANT_IDS.premove, fen, deepDepth, perEvalMs, 1, 64, 64, 0x3f, 1);
        totalNodes += r.nodes || 0;
        if ((r.depth || 0) + 1 > maxDepth) maxDepth = (r.depth || 0) + 1;
        s = -(r.eval || 0) - (res.fizzled ? 50 : 0);
      }
      expS += (w.weight / deepTotalW) * s;
      if (s < worstS) worstS = s;
    }

    const safetyWeight = e >= 1600 ? 0.2 : 0.1;
    finalScored.push({
      move: bm,
      score: Math.round(expS * (1 - safetyWeight) + worstS * safetyWeight)
    });
  }

  finalScored.sort((a, b) => b.score - a.score);
  const chosen = selectBotMoveByElo(finalScored, e);
  const toUci = (m) =>
    m && m.from && m.to
      ? FILES[m.from.c] + (8 - m.from.r) + FILES[m.to.c] + (8 - m.to.r) + (m.promotion || '')
      : '';
  return {
    move: chosen ? chosen.move : finalScored[0].move,
    evalCp: chosen ? chosen.score : finalScored[0].score,
    depth: maxDepth,
    nodes: totalNodes,
    cands: finalScored.slice(0, 3).map((x) => ({ uci: toUci(x.move), score: x.score }))
  };
}

// Upgraded Fog of War belief-sampling powered by Apex WASM (6-10 ply deep per sampled world, zero cheating!)
function searchApexFogOfWar(instance, maskedState, botColor, elo, customBudgetMs) {
  const legalMoves = getAllLegalMoves(maskedState, botColor);
  if (legalMoves.length === 0) return { move: null, evalCp: 0, depth: 0, nodes: 0 };
  if (legalMoves.length === 1) return { move: legalMoves[0], evalCp: 0, depth: 1, nodes: 1 };

  const oppColor = botColor === 'w' ? 'b' : 'w';
  for (const m of legalMoves) {
    if (m.captureSq) {
      const cap = maskedState.board[m.captureSq.r]?.[m.captureSq.c];
      if (cap === oppColor + 'k') {
        return { move: m, evalCp: 29000, depth: 1, nodes: 1 };
      }
    }
  }

  const visSet = new Set(
    Array.isArray(maskedState.fogVisible)
      ? maskedState.fogVisible
      : Array.from(computeVisibleSquares(maskedState, botColor))
  );

  const darkSquares = [];
  let enemyKingVisible = false;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (maskedState.board[r][c] === oppColor + 'k') enemyKingVisible = true;
      if (!visSet.has(`${r},${c}`) && !maskedState.board[r][c]) {
        darkSquares.push({ r, c });
      }
    }
  }

  const e = clampBotElo(elo);
  const sampleCount = e >= 2400 ? 6 : e >= 1500 ? 4 : 3;
  const totalBudget = customBudgetMs || (e >= 3150 ? 2200 : e >= 2000 ? 1300 : 600);
  const perWorldMs = Math.max(80, Math.floor(totalBudget / sampleCount));
  const worldDepth = e >= 2600 ? 10 : e >= 1600 ? 7 : 4;

  const uciScores = new Map();
  let totalNodes = 0;
  let maxDepth = 1;

  for (let sIdx = 0; sIdx < sampleCount; sIdx++) {
    const sample = makeFastSearchState(maskedState);
    sample.variant = 'fog';
    const pool = darkSquares.slice();
    let seed = (sIdx + 1) * 2654435761 + legalMoves.length * 31;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    if (!enemyKingVisible && pool.length > 0) {
      const homeRow = oppColor === 'w' ? 7 : 0;
      pool.sort((a, b) => Math.abs(a.r - homeRow) - Math.abs(b.r - homeRow));
      const kSq = pool.shift();
      sample.board[kSq.r][kSq.c] = oppColor + 'k';
    }
    const hiddenTypes = ['q', 'r', 'n', 'b', 'p', 'p'];
    for (let k = 0; k < Math.min(hiddenTypes.length, pool.length); k++) {
      const sqObj = pool[k];
      if (hiddenTypes[k] === 'p' && (sqObj.r === 0 || sqObj.r === 7)) continue;
      sample.board[sqObj.r][sqObj.c] = oppColor + hiddenTypes[k];
    }

    const fen = stateToFEN(sample, false);
    instance.exports.clear_hash();
    const raw = runApexRawSearch(instance, APEX_VARIANT_IDS.fog, fen, worldDepth, perWorldMs, 6, 64, 64, 0x3f, 1);
    totalNodes += raw.nodes || 0;
    if ((raw.depth || 0) > maxDepth) maxDepth = raw.depth;

    const cands = Array.isArray(raw.cands) && raw.cands.length > 0 ? raw.cands : [{ uci: raw.best, score: raw.eval || 0 }];
    for (const c of cands) {
      if (!c.uci) continue;
      const prev = uciScores.get(c.uci) || { total: 0, count: 0 };
      prev.total += c.score;
      prev.count += 1;
      uciScores.set(c.uci, prev);
    }
  }

  const scored = [];
  for (const [uci, entry] of uciScores.entries()) {
    const resolved = parseUciMoveForState(uci, maskedState);
    if (!resolved) continue;
    let avg = entry.total / entry.count;
    avg += (entry.count - 1) * 35;
    if (resolved.to && !visSet.has(`${resolved.to.r},${resolved.to.c}`)) avg += 16;
    scored.push({ move: resolved, uci, score: Math.round(avg) });
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  const chosen = selectBotMoveByElo(scored, e);
  return {
    move: chosen ? chosen.move : scored[0].move,
    evalCp: chosen ? chosen.score : scored[0].score,
    depth: maxDepth,
    nodes: totalNodes,
    cands: scored.slice(0, 3).map((x) => ({ uci: x.uci, score: x.score }))
  };
}

let lastApexVariant = null;

self.onmessage = async function (e) {
  const data = e && e.data ? e.data : {};
  if (data.type !== 'search' && data.type !== 'analyze') return;

  try {
    const state = data.state;
    const variant = state?.variant || 'standard';
    const isAnalyze = data.type === 'analyze';
    const botColor = data.botColor || state?.turn || 'w';
    const elo = isAnalyze ? 3200 : data.elo;
    const budgetMs = data.timeBudgetMs || (isAnalyze ? 1200 : undefined);
    const maxDepth = Number.isFinite(data.maxDepth) ? Math.max(0, Math.floor(data.maxDepth)) : 0;
    const multiPv = isAnalyze ? Math.max(1, Math.min(3, Number(data.multiPv) || 3)) : 0;

    let result = null;
    const inst = await ensureApexWasm();

    if (inst && APEX_VARIANT_IDS[variant] !== undefined) {
      if (variant === 'fog' && state.fogMasked) {
        result = searchApexFogOfWar(inst, state, botColor, elo, budgetMs);
      } else if (variant === 'premove' && state.premoveMasked) {
        result = searchApexPremove(inst, state, botColor, elo, budgetMs);
      } else if (variant === 'premove' && !isAnalyze) {
        result = searchApexPremove(inst, state, botColor, elo, budgetMs);
      } else {
        // Direct compiled WASM search (and Belief Search for hidden Secret Queen!)
        if (lastApexVariant !== variant) {
          inst.exports.clear_hash();
          lastApexVariant = variant;
        }
        result = searchApexDirectVariant(inst, state, botColor, elo, budgetMs, multiPv, maxDepth);
      }
    }

    if (!result || (!result.move && !isAnalyze)) {
      result = findBestTier2BotMove(state, botColor, {
        elo,
        timeBudgetMs: budgetMs,
        maxDepth: maxDepth || undefined,
        multiPv
      });
    }

    if (isAnalyze) {
      const cands =
        Array.isArray(result.cands) && result.cands.length > 0
          ? result.cands
          : result.move && result.move.from && result.move.to
            ? [
                {
                  uci:
                    FILES[result.move.from.c] +
                    (8 - result.move.from.r) +
                    FILES[result.move.to.c] +
                    (8 - result.move.to.r) +
                    (result.move.promotion || '') +
                    (result.move.isTeleport ? 't' : result.move.isRewind ? 'w' : ''),
                  score: result.evalCp || 0,
                  pv: result.pv || ''
                }
              ]
            : [];
      const lines = cands.map((c, idx) => ({
        uci: c.uci,
        score: c.score,
        pv: c.pv || (idx === 0 && result.pv ? result.pv : c.uci),
        move: parseUciMoveForState(c.uci, state)
      }));
      self.postMessage({
        type: 'analysis',
        reqId: data.reqId,
        move: result.move || null,
        evalCp: result.evalCp || 0,
        depth: result.depth || 0,
        seldepth: result.seldepth || 0,
        nodes: result.nodes || 0,
        nps: result.nps || 0,
        pv: result.pv || '',
        lines
      });
      return;
    }

    self.postMessage({
      type: 'result',
      reqId: data.reqId,
      move: result && result.move ? result.move : null,
      evalCp: result ? result.evalCp || 0 : 0,
      depth: result ? result.depth || 0 : 0,
      nodes: result ? result.nodes || 0 : 0
    });
  } catch (err) {
    self.postMessage({
      type: 'error',
      reqId: data.reqId,
      message: err && err.message ? err.message : String(err)
    });
  }
};
