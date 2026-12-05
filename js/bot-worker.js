/* Dedicated Web Worker for Apex Compiled WASM Variant Engine (+ JS Fallback) */
'use strict';

const querySuffix =
  typeof self !== 'undefined' && self.location && self.location.search
    ? self.location.search
    : '';

importScripts(
  'variants.js' + querySuffix,
  'schrodinger.js' + querySuffix,
  'premove-chess.js' + querySuffix,
  'engine.js' + querySuffix,
  'bot-search.js' + querySuffix
);

const APEX_VARIANT_IDS = Object.freeze({
  standard: 0,
  cannibal: 1,
  secret: 2,
  dice: 3,
  fog: 4,
  premove: 5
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

function boardFrameToFen(frame) {
  if (!frame || !Array.isArray(frame.board)) return '';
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
  return `${rows.join('/')} ${turn} ${cr} - 0 1`;
}

function buildApexPayload(state) {
  const curFen = stateToFEN(state, false);
  const frames = Array.isArray(state.historyFrames) ? state.historyFrames : [];
  if (frames.length <= 1) return curFen;
  const start = Math.max(0, frames.length - 45);
  const lines = [curFen];
  for (let i = start; i < frames.length - 1; i++) {
    const hf = boardFrameToFen(frames[i]);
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
      timeMs: customBudgetMs || 3200,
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
  // Calibrated human-like strength for 400..2150 using real WASM MultiPV!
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

function searchApexDirectVariant(instance, state, botColor, elo, customBudgetMs) {
  const variant = state.variant || 'standard';
  const variantId = APEX_VARIANT_IDS[variant];
  if (variantId === undefined) return null;

  const params = getApexSearchParams(variant, elo, customBudgetMs);
  const payload = buildApexPayload(state);

  let wSq = 64;
  let bSq = 64;
  if (variant === 'secret' && state.secretQueens) {
    if (state.secretQueens.w?.sq && !state.secretQueens.w.revealed) {
      wSq = (7 - state.secretQueens.w.sq.r) * 8 + state.secretQueens.w.sq.c;
    }
    if (state.secretQueens.b?.sq && !state.secretQueens.b.revealed) {
      bSq = (7 - state.secretQueens.b.sq.r) * 8 + state.secretQueens.b.sq.c;
    }
  }

  let diceMask = 0x3f;
  let diceCastle = 1;
  if (variant === 'dice' && state.dice) {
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

  const raw = runApexRawSearch(
    instance,
    variantId,
    payload,
    params.maxDepth,
    params.timeMs,
    params.multiPv,
    wSq,
    bSq,
    diceMask,
    diceCastle
  );

  let chosenUci = raw.best;
  let chosenScore = raw.eval || 0;
  if (params.multiPv > 1 && Array.isArray(raw.cands) && raw.cands.length > 1) {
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
  if (!resolved) return null;

  return {
    move: resolved,
    evalCp: chosenScore,
    depth: raw.depth || 0,
    nodes: raw.nodes || 0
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
    // Slight preference for moves that appear strong across MORE sampled worlds + scouting dark squares
    avg += (entry.count - 1) * 35;
    if (resolved.to && !visSet.has(`${resolved.to.r},${resolved.to.c}`)) avg += 16;
    scored.push({ move: resolved, score: avg });
  }

  if (scored.length === 0) return null;
  const chosen = selectBotMoveByElo(scored, e);
  return {
    move: chosen ? chosen.move : scored[0].move,
    evalCp: chosen ? Math.round(chosen.score) : 0,
    depth: maxDepth,
    nodes: totalNodes
  };
}

self.onmessage = async function (e) {
  const data = e && e.data ? e.data : {};
  if (data.type !== 'search') return;
  try {
    const state = data.state;
    const variant = state?.variant || 'standard';
    let result = null;

    // Route Cannibal, Secret Queen, Dice, Fog, and Standard fallback to our compiled Apex WASM Engine!
    if (
      variant === 'cannibal' ||
      variant === 'secret' ||
      variant === 'dice' ||
      variant === 'fog' ||
      variant === 'standard'
    ) {
      const inst = await ensureApexWasm();
      if (inst) {
        if (variant === 'fog') {
          result = searchApexFogOfWar(inst, state, data.botColor, data.elo, data.timeBudgetMs);
        } else {
          result = searchApexDirectVariant(inst, state, data.botColor, data.elo, data.timeBudgetMs);
        }
      }
    }

    // Fallback (or Schrödinger / Premove specialized brains)
    if (!result || !result.move) {
      result = findBestTier2BotMove(state, data.botColor, {
        elo: data.elo,
        timeBudgetMs: data.timeBudgetMs
      });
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
