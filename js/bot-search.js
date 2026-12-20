/* Chess Bot Engine: Tier-1 FEN/UCI Helpers & Tier-2 High-Speed Variant Search Core */
'use strict';

const BOT_ELO_MIN = 400;
const BOT_ELO_MAX = 3200;
const BOT_ELO_DEFAULT = 1500;

const BOT_ELO_PRESETS = Object.freeze([
  { elo: 500, label: 'Beginner' },
  { elo: 1000, label: 'Casual' },
  { elo: 1500, label: 'Club' },
  { elo: 2200, label: 'Master' },
  { elo: 3200, label: 'God Mode' }
]);

function clampBotElo(raw) {
  const n = Math.round(Number(raw) || BOT_ELO_DEFAULT);
  const clamped = Math.max(BOT_ELO_MIN, Math.min(BOT_ELO_MAX, n));
  return Math.round(clamped / 50) * 50;
}

function getBotTierLabel(elo) {
  const e = clampBotElo(elo);
  if (e >= 3100) return 'God Mode';
  if (e >= 2700) return 'Super GM';
  if (e >= 2300) return 'Grandmaster';
  if (e >= 1900) return 'Master';
  if (e >= 1500) return 'Advanced';
  if (e >= 1100) return 'Club';
  if (e >= 750) return 'Casual';
  return 'Beginner';
}

function getBotEngineName(variant, elo) {
  const v = variant || 'standard';
  const e = clampBotElo(elo);
  if (v === 'standard' || v === 'laser') return e >= 3100 ? 'Stockfish 19' : 'Stockfish 19';
  if (v === 'crazyhouse') return 'Stockfish ZH';
  if (v === 'premove') return 'Apex Premove';
  if (v === 'schrodinger') return 'Apex Quantum';
  if (v === 'dice') return 'Apex Dice';
  if (v === 'secret') return 'Apex Secret';
  if (v === 'fog') return 'Apex Fog';
  if (v === 'cannibal') return 'Apex Cannibal';
  if (v === 'teleport') return 'Apex Teleport';
  if (v === 'rewind') return 'Apex Rewind';
  if (v === 'trapdoor') return 'Apex Trapdoor';
  return 'Apex Engine';
}

function usesWasmUciEngine(variant) {
  return variant === 'standard' || variant === 'crazyhouse' || variant === 'laser';
}

// Converts gameState to exact Standard or Crazyhouse FEN (including '~' promoted markers & '[pocket]').
function stateToFEN(state, isCrazyhouse = false) {
  const promoSet = new Set(state.promoted || []);
  const rows = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    let rowStr = '';
    let empty = 0;
    for (let c = 0; c < BOARD_SIZE; c++) {
      const code = state.board[r][c];
      if (!code) {
        empty++;
      } else {
        if (empty > 0) {
          rowStr += String(empty);
          empty = 0;
        }
        const color = getPieceColor(code);
        const type = getPieceType(code);
        let ch = type.length === 1 ? type : 'q';
        ch = color === 'w' ? ch.toUpperCase() : ch.toLowerCase();
        if (isCrazyhouse && promoSet.has(`${r},${c}`) && type !== 'p' && type !== 'k') {
          ch += '~';
        }
        rowStr += ch;
      }
    }
    if (empty > 0) rowStr += String(empty);
    rows.push(rowStr);
  }

  let placement = rows.join('/');
  if (isCrazyhouse) {
    const wPocket = (state.pockets?.w || [])
      .map((t) => String(t || '').toUpperCase())
      .join('');
    const bPocket = (state.pockets?.b || [])
      .map((t) => String(t || '').toLowerCase())
      .join('');
    placement += `[${wPocket}${bPocket}]`;
  }

  const turn = state.turn === 'b' ? 'b' : 'w';
  let cr = '';
  const hasK = (r, c, col) => state.board[r]?.[c] === col + 'k';
  const hasR = (r, c, col) => state.board[r]?.[c] === col + 'r';
  if (state.castling?.wK && hasK(7, 4, 'w') && hasR(7, 7, 'w')) cr += 'K';
  if (state.castling?.wQ && hasK(7, 4, 'w') && hasR(7, 0, 'w')) cr += 'Q';
  if (state.castling?.bK && hasK(0, 4, 'b') && hasR(0, 7, 'b')) cr += 'k';
  if (state.castling?.bQ && hasK(0, 4, 'b') && hasR(0, 0, 'b')) cr += 'q';
  if (!cr) cr = '-';

  let ep = '-';
  if (state.enPassant && inBounds(state.enPassant.r, state.enPassant.c)) {
    ep = coordToAlgebraic(state.enPassant.r, state.enPassant.c);
  }

  const hmc = Math.max(0, Math.floor(Number(state.halfMoveClock) || 0));
  const fmn = Math.max(1, Math.floor(Number(state.fullMoveNumber) || 1));
  return `${placement} ${turn} ${cr} ${ep} ${hmc} ${fmn}`;
}

// Parses UCI move ('e2e4', 'e7e8q', 'P@f6') and resolves it against legal moves in state.
function parseUciMoveForState(uciStr, state) {
  if (typeof uciStr !== 'string') return null;
  const s = uciStr.trim();
  if (!s || s === '(none)' || s === '0000') return null;

  // Crazyhouse drop: e.g. "P@f6" or "N@e5"
  const dropMatch = s.match(/^([PNBRQpnbrq])@([a-h])([1-8])$/);
  if (dropMatch) {
    const dropType = dropMatch[1].toLowerCase();
    const to = { r: 8 - Number(dropMatch[3]), c: dropMatch[2].charCodeAt(0) - 97 };
    const legalDrops = getLegalDropMoves(state, dropType, state.turn);
    return legalDrops.find((m) => m.to.r === to.r && m.to.c === to.c) || null;
  }

  const moveMatch = s.match(/^([a-h])([1-8])([a-h])([1-8])([qrbn])?(t|w)?$/i);
  if (!moveMatch) return null;
  const from = { r: 8 - Number(moveMatch[2]), c: moveMatch[1].charCodeAt(0) - 97 };
  const to = { r: 8 - Number(moveMatch[4]), c: moveMatch[3].charCodeAt(0) - 97 };
  const promo = moveMatch[5] ? moveMatch[5].toLowerCase() : null;
  const suffix = moveMatch[6] ? moveMatch[6].toLowerCase() : '';
  const wantTeleport = suffix === 't';
  const wantRewind = suffix === 'w';

  const legal = getLegalMovesForSquare(state, from.r, from.c);
  const matching = legal.filter((m) => m.to.r === to.r && m.to.c === to.c);
  if (matching.length === 0) return null;
  if (wantRewind) {
    const rwExact = matching.find((m) => Boolean(m.isRewind));
    if (rwExact) return rwExact;
  }
  if (matching.length > 1) {
    const tpExact = matching.find((m) => Boolean(m.isTeleport) === wantTeleport);
    if (tpExact) return tpExact;
  }
  if (matching[0].promotion !== null) {
    const wanted = promo || 'q';
    return matching.find((m) => m.promotion === wanted) || matching[0];
  }
  return matching[0];
}

// Computes exact UCI strength options & movetime for Tier-1 Stockfish WASM engines.
function getBotUciSettings(variant, elo) {
  const e = clampBotElo(elo);
  const isGod = e >= 3150;

  if (variant === 'standard') {
    if (isGod) {
      return {
        limitStrength: false,
        uciElo: 3190,
        skillLevel: 20,
        multiPv: 1,
        movetime: 2600,
        maxDepth: 0
      };
    }
    if (e >= 1320) {
      const t = (e - 1320) / (3150 - 1320);
      return {
        limitStrength: true,
        uciElo: Math.min(3190, Math.max(1320, e)),
        skillLevel: 20,
        multiPv: 1,
        movetime: Math.round(380 + t * 1800),
        maxDepth: 0
      };
    }
    const lowT = Math.max(0, (e - 400) / 920);
    return {
      limitStrength: true,
      uciElo: 1320,
      skillLevel: Math.round(lowT * 5),
      multiPv: 5,
      movetime: Math.round(220 + lowT * 180),
      maxDepth: Math.max(4, Math.round(4 + lowT * 5))
    };
  }

  // Crazyhouse (Multi-Variant Stockfish 10)
  if (isGod) {
    return {
      limitStrength: false,
      uciElo: 3200,
      skillLevel: 20,
      multiPv: 1,
      movetime: 2600,
      maxDepth: 0
    };
  }
  if (e >= 1600) {
    const t = (e - 1600) / (3150 - 1600);
    return {
      limitStrength: false,
      uciElo: e,
      skillLevel: Math.round(7 + t * 13),
      multiPv: 1,
      movetime: Math.round(420 + t * 1800),
      maxDepth: 0
    };
  }
  const lowT = Math.max(0, (e - 400) / 1200);
  return {
    limitStrength: false,
    uciElo: e,
    skillLevel: Math.round(lowT * 6),
    multiPv: 5,
    movetime: Math.round(220 + lowT * 200),
    maxDepth: Math.max(3, Math.round(3 + lowT * 5))
  };
}

// Human-like Elo-calibrated candidate picker over MultiPV / root-scored moves.
function selectBotMoveByElo(scoredMoves, elo, rng = Math.random) {
  if (!Array.isArray(scoredMoves) || scoredMoves.length === 0) return null;
  const sorted = scoredMoves.slice().sort((a, b) => b.score - a.score);
  const e = clampBotElo(elo);
  if (sorted.length === 1 || e >= 2200) {
    return sorted[0];
  }

  const bestScore = sorted[0].score;
  // Never throw away an immediate forced King capture / Mate-in-1 above 700 Elo
  if (bestScore >= 18000 && e >= 700) {
    return sorted[0];
  }

  // Map Elo 400..2150 -> temperature (cp spread) & blunder cap
  const t = Math.max(0, Math.min(1, (e - 400) / 1750));
  const maxDrop = Math.round(480 * Math.pow(1 - t, 1.75) + 18);
  const temp = Math.max(12, Math.round(240 * Math.pow(1 - t, 1.85)));

  const pool = [];
  for (let i = 0; i < Math.min(sorted.length, 6); i++) {
    const drop = bestScore - sorted[i].score;
    if (i === 0 || drop <= maxDrop) {
      pool.push({ item: sorted[i], weight: Math.exp(-drop / temp) });
    }
  }
  const totalW = pool.reduce((acc, p) => acc + p.weight, 0);
  let pick = rng() * totalW;
  for (const p of pool) {
    pick -= p.weight;
    if (pick <= 0) return p.item;
  }
  return pool[0].item;
}

// ============================================================================
// TIER 2: HIGH-SPEED VARIANT SEARCH ENGINE (Runs in Web Worker or Node Tests)
// ============================================================================

const BOT_PIECE_VAL = Object.freeze({
  p: 100,
  n: 320,
  b: 335,
  r: 510,
  q: 940,
  k: 20000,
  qm: 460,
  rq: 660,
  bl: 520,
  bd: 520
});

// Classic middlegame Piece-Square Tables (from White's perspective, row 0 = rank 8)
const BOT_PST = Object.freeze({
  p: [
     0,  0,  0,  0,  0,  0,  0,  0,
    50, 50, 50, 55, 55, 50, 50, 50,
    12, 14, 22, 32, 32, 22, 14, 12,
     6,  8, 14, 28, 28, 14,  8,  6,
     0,  2,  6, 24, 24,  6,  2,  0,
     5, -4, -6,  4,  4, -6, -4,  5,
     5, 10, 10,-18,-18, 10, 10,  5,
     0,  0,  0,  0,  0,  0,  0,  0
  ],
  n: [
   -45,-35,-25,-25,-25,-25,-35,-45,
   -35,-15,  0,  4,  4,  0,-15,-35,
   -25,  4, 14, 18, 18, 14,  4,-25,
   -25,  6, 18, 24, 24, 18,  6,-25,
   -25,  4, 18, 24, 24, 18,  4,-25,
   -25,  6, 14, 18, 18, 14,  6,-25,
   -35,-15,  2,  6,  6,  2,-15,-35,
   -45,-35,-25,-25,-25,-25,-35,-45
  ],
  b: [
   -18,-10,-10,-10,-10,-10,-10,-18,
   -10,  2,  0,  0,  0,  0,  2,-10,
   -10,  4,  8, 12, 12,  8,  4,-10,
   -10,  6, 10, 14, 14, 10,  6,-10,
   -10,  4, 12, 14, 14, 12,  4,-10,
   -10, 10, 10, 10, 10, 10, 10,-10,
   -10,  8,  0,  0,  0,  0,  8,-10,
   -18,-10,-10,-10,-10,-10,-10,-18
  ],
  r: [
     4,  6,  8, 10, 10,  8,  6,  4,
    12, 16, 16, 18, 18, 16, 16, 12,
    -4,  0,  0,  2,  2,  0,  0, -4,
    -4,  0,  0,  2,  2,  0,  0, -4,
    -4,  0,  0,  2,  2,  0,  0, -4,
    -4,  0,  0,  2,  2,  0,  0, -4,
    -4,  0,  0,  4,  4,  0,  0, -4,
     0,  2,  6, 10, 10,  6,  2,  0
  ],
  q: [
   -16, -8, -8, -4, -4, -8, -8,-16,
    -8,  0,  2,  2,  2,  2,  0, -8,
    -8,  2,  8,  8,  8,  8,  2, -8,
    -4,  2,  8, 10, 10,  8,  2, -4,
     0,  2,  8, 10, 10,  8,  2, -4,
    -8,  4,  8,  8,  8,  8,  2, -8,
    -8,  0,  4,  2,  2,  0,  0, -8,
   -16, -8, -8, -4, -4, -8, -8,-16
  ],
  k: [
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -28,-38,-38,-48,-48,-38,-38,-28,
   -20,-30,-30,-40,-40,-30,-30,-20,
   -10,-20,-20,-24,-24,-20,-20,-10,
    16, 18,  0, -4, -4,  0, 18, 16,
    20, 28, 12,  0,  0, 12, 28, 20
  ]
});

function getNowMs() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

// Fast state snapshot (omits historyFrames, moveHistory & positionCounts -> ~25x faster!)
function makeFastSearchState(state) {
  return {
    variant: state.variant || 'standard',
    board: cloneBoard(state.board),
    turn: state.turn,
    castling: {
      wK: Boolean(state.castling?.wK),
      wQ: Boolean(state.castling?.wQ),
      bK: Boolean(state.castling?.bK),
      bQ: Boolean(state.castling?.bQ)
    },
    enPassant: state.enPassant ? { r: state.enPassant.r, c: state.enPassant.c } : null,
    status: state.status || 'playing',
    winner: state.winner || null,
    inCheck: Boolean(state.inCheck),
    captured: {
      w: (state.captured?.w || []).slice(),
      b: (state.captured?.b || []).slice()
    },
    pockets: {
      w: (state.pockets?.w || []).slice(),
      b: (state.pockets?.b || []).slice()
    },
    promoted: (state.promoted || []).slice(),
    secretQueens: state.secretQueens
      ? {
          w: state.secretQueens.w
            ? {
                sq: state.secretQueens.w.sq ? { r: state.secretQueens.w.sq.r, c: state.secretQueens.w.sq.c } : null,
                revealed: Boolean(state.secretQueens.w.revealed),
                picked: Boolean(state.secretQueens.w.picked)
              }
            : null,
          b: state.secretQueens.b
            ? {
                sq: state.secretQueens.b.sq ? { r: state.secretQueens.b.sq.r, c: state.secretQueens.b.sq.c } : null,
                revealed: Boolean(state.secretQueens.b.revealed),
                picked: Boolean(state.secretQueens.b.picked)
              }
            : null
        }
      : null,
    dice: cloneDiceState(state.dice),
    schrodinger: cloneSchrodingerMeta(state.schrodinger),
    teleporters:
      typeof cloneTeleportersMeta === 'function' && state.teleporters
        ? cloneTeleportersMeta(state.teleporters)
        : null,
    rewind:
      typeof cloneRewindGrid === 'function' && state.rewind
        ? cloneRewindGrid(state.rewind)
        : null,
    trapdoor:
      typeof cloneTrapdoorMeta === 'function' && state.trapdoor
        ? cloneTrapdoorMeta(state.trapdoor)
        : null,
    fogMasked: false,
    fogVisible: null,
    fogLegalMoves: null,
    premoveMasked: false
  };
}

// Lightweight move transition for alpha-beta tree nodes (no SAN formatting or history cloning!)
function applyFastSearchMove(state, move) {
  const next = makeFastSearchState(state);
  const vDef = getVariantDef(next);
  const turnColor = state.turn;
  const enemyColor = turnColor === 'w' ? 'b' : 'w';
  let capturedType = null;

  if (move.isTeleport && vDef.teleportChess) {
    const movingCode = state.board[move.from.r]?.[move.from.c];
    if (!movingCode) return null;
    const pieceColor = getPieceColor(movingCode);
    const moverType = getPieceType(movingCode);
    const swappedCode = state.board[move.to.r]?.[move.to.c] || null;
    const swappedType = swappedCode ? getPieceType(swappedCode) : null;
    const swapLandingSq = move.teleportEntranceSq || move.from;

    next.board = executeTeleportOnBoard(state, move);
    if (!next.teleporters) next.teleporters = createInitialTeleportersMeta();
    const tpSide = next.teleporters[pieceColor];
    if (tpSide && !tpSide.activated) {
      tpSide.activated = true;
      tpSide.entranceSq = { r: move.from.r, c: move.from.c };
    }

    if (pieceColor === 'w' && (moverType === 'k' || swappedType === 'k')) {
      next.castling.wK = false;
      next.castling.wQ = false;
    }
    if (pieceColor === 'b' && (moverType === 'k' || swappedType === 'k')) {
      next.castling.bK = false;
      next.castling.bQ = false;
    }
    const tpTouches = (r, c) =>
      (move.from.r === r && move.from.c === c) ||
      (move.to.r === r && move.to.c === c) ||
      Boolean(swappedCode && swapLandingSq.r === r && swapLandingSq.c === c);
    if (tpTouches(7, 7)) next.castling.wK = false;
    if (tpTouches(7, 0)) next.castling.wQ = false;
    if (tpTouches(0, 7)) next.castling.bK = false;
    if (tpTouches(0, 0)) next.castling.bQ = false;
    next.enPassant = null;
  } else if (move.isDrop) {
    const dropColor = move.color || turnColor;
    const pIdx = next.pockets[dropColor].indexOf(move.dropType);
    if (pIdx >= 0) next.pockets[dropColor].splice(pIdx, 1);
    next.board[move.to.r][move.to.c] = dropColor + move.dropType;
    next.enPassant = null;
  } else {
    const movingCode = state.board[move.from.r][move.from.c];
    if (!movingCode) return null;
    const pieceColor = getPieceColor(movingCode);
    const moverType = getPieceType(movingCode);

    const isSQMove = Boolean(
      vDef.secretQueen &&
        next.secretQueens?.[pieceColor]?.sq &&
        next.secretQueens[pieceColor].sq.r === move.from.r &&
        next.secretQueens[pieceColor].sq.c === move.from.c
    );

    const promoSet = vDef.allowDrops ? new Set(next.promoted) : null;
    const fromKey = `${move.from.r},${move.from.c}`;
    const toKey = `${move.to.r},${move.to.c}`;
    const moverWasPromoted = promoSet ? promoSet.has(fromKey) || Boolean(move.promotion) : false;

    if (move.captureSq) {
      const capKey = `${move.captureSq.r},${move.captureSq.c}`;
      const wasPromotedCap = promoSet ? promoSet.has(capKey) : false;
      if (promoSet) promoSet.delete(capKey);

      const capCode = next.board[move.captureSq.r][move.captureSq.c];
      if (capCode) {
        const capColor = getPieceColor(capCode);
        capturedType = getPieceType(capCode);
        if (
          vDef.secretQueen &&
          next.secretQueens?.[capColor]?.sq &&
          next.secretQueens[capColor].sq.r === move.captureSq.r &&
          next.secretQueens[capColor].sq.c === move.captureSq.c
        ) {
          next.secretQueens[capColor].sq = null;
          next.secretQueens[capColor].revealed = true;
          capturedType = 'q';
        }
        const trayOwner = capColor === 'w' ? 'b' : 'w';
        next.captured[trayOwner].push(capturedType);
        if (vDef.schrodinger && next.schrodinger && capturedType === 'b') {
          if (!next.schrodinger[capColor]) next.schrodinger[capColor] = createInitialSchrodingerSideMeta();
          if (getSchrodingerSquareColor(move.captureSq.r, move.captureSq.c) === 'L') {
            next.schrodinger[capColor].capL += 1;
          } else {
            next.schrodinger[capColor].capD += 1;
          }
        }
        if (vDef.allowDrops && capColor !== pieceColor && !PIECE_DEFS[capturedType]?.isRoyal) {
          next.pockets[pieceColor].push(wasPromotedCap ? 'p' : capturedType);
        }
      }
      next.board[move.captureSq.r][move.captureSq.c] = null;
    }

    if (promoSet) promoSet.delete(fromKey);
    next.board[move.from.r][move.from.c] = null;

    if (move.rookMove) {
      const rookCode = next.board[move.rookMove.from.r][move.rookMove.from.c];
      next.board[move.rookMove.from.r][move.rookMove.from.c] = null;
      next.board[move.rookMove.to.r][move.rookMove.to.c] = rookCode;
    }

    let finalType = move.promotion || moverType;
    if (isSQMove) {
      if (!next.secretQueens[pieceColor].revealed) {
        const isStd = isStandardPawnMove(state, move.from, move.to, move.captureSq);
        const reachedEnd = move.to.r === (pieceColor === 'w' ? 0 : 7);
        if (!isStd || reachedEnd) {
          next.secretQueens[pieceColor].revealed = true;
          finalType = 'q';
        } else {
          finalType = 'p';
        }
      } else {
        finalType = 'q';
      }
      next.secretQueens[pieceColor].sq = { r: move.to.r, c: move.to.c };
    }

    next.board[move.to.r][move.to.c] = pieceColor + finalType;
    if (promoSet) {
      if (moverWasPromoted) promoSet.add(toKey);
      else promoSet.delete(toKey);
      next.promoted = Array.from(promoSet);
    }

    if (vDef.rewindChess && typeof applyMoveToRewindGrid === 'function') {
      next.rewind = applyMoveToRewindGrid(state.rewind, state.board, move);
    }

    if (vDef.schrodinger) {
      if (!next.schrodinger) next.schrodinger = createInitialSchrodingerMeta();
      if (!next.schrodinger[pieceColor]) next.schrodinger[pieceColor] = createInitialSchrodingerSideMeta();
      if (move.rookMove) {
        const dr = next.board[move.rookMove.to.r]?.[move.rookMove.to.c];
        if (dr === pieceColor + 'qm') next.board[move.rookMove.to.r][move.rookMove.to.c] = pieceColor + 'r';
      }
      if (move.promotion) {
        if (getSchrodingerSquareColor(move.to.r, move.to.c) === 'L') next.schrodinger[pieceColor].promoL += 1;
        else next.schrodinger[pieceColor].promoD += 1;
      } else if (isQuantumType(moverType)) {
        next.board[move.to.r][move.to.c] = applySchrodingerMoveTransition(next, pieceColor, movingCode, move);
      }
      resolveSchrodingerState(next);
    }

    if (pieceColor === 'w' && moverType === 'k') {
      next.castling.wK = false;
      next.castling.wQ = false;
    } else if (pieceColor === 'b' && moverType === 'k') {
      next.castling.bK = false;
      next.castling.bQ = false;
    }
    const touches = (r, c) =>
      (move.from.r === r && move.from.c === c) ||
      (move.to.r === r && move.to.c === c) ||
      Boolean(move.captureSq && move.captureSq.r === r && move.captureSq.c === c);
    if (touches(7, 7)) next.castling.wK = false;
    if (touches(7, 0)) next.castling.wQ = false;
    if (touches(0, 7)) next.castling.bK = false;
    if (touches(0, 0)) next.castling.bQ = false;

    next.enPassant =
      !move.isRewind && pieceColor === turnColor && move.enPassantTarget
        ? { ...move.enPassantTarget }
        : null;
  }

  next.turn = enemyColor;

  if ((vDef.royalCaptureWins || vDef.trapdoorChess) && capturedType && PIECE_DEFS[capturedType]?.isRoyal) {
    next.status = 'king_captured';
    next.winner = turnColor;
    next.inCheck = false;
  } else if (vDef.trapdoorChess && typeof executeTrapdoorDrop === 'function') {
    if (!next.trapdoor) next.trapdoor = createInitialTrapdoorMeta();
    next.trapdoor.justCollapsed = false;
    if (!next.trapdoor.collapsed && next.trapdoor.pliesLeft > 0) {
      if (next.trapdoor.pliesLeft === 1) {
        const preInCheck = isInCheck(next, enemyColor);
        const preMoves = preInCheck ? getAllLegalMoves(next, enemyColor) : null;
        if (preInCheck && preMoves && preMoves.length === 0) {
          next.status = 'checkmate';
          next.winner = turnColor;
          next.inCheck = true;
        } else {
          next.trapdoor.pliesLeft = 0;
          executeTrapdoorDrop(next);
        }
      } else {
        next.trapdoor.pliesLeft -= 1;
      }
    }
  } else if (vDef.diceChess) {
    // In deeper plies of Dice search, model unconstrained opponent reply (weighted in eval)
    next.dice = { values: [6, 6], rolled: true, isDoubles: true, noLegalMoves: false };
    next.inCheck = false;
  }

  return next;
}

// Fast board hash string for Transposition Table
function computeFastHash(state) {
  let h = state.turn;
  const cr =
    (state.castling.wK ? 1 : 0) |
    (state.castling.wQ ? 2 : 0) |
    (state.castling.bK ? 4 : 0) |
    (state.castling.bQ ? 8 : 0);
  h += cr.toString(16);
  const b = state.board;
  for (let r = 0; r < 8; r++) {
    const row = b[r];
    for (let c = 0; c < 8; c++) {
      h += row[c] || '.';
    }
  }
  if (state.variant === 'crazyhouse') {
    h += '|' + (state.pockets.w.join('')) + '/' + (state.pockets.b.join(''));
  }
  if (state.variant === 'teleport' && state.teleporters) {
    const enc = (s) =>
      s
        ? `${s.activated ? 'A' : 'H'}${s.entranceSq ? `${s.entranceSq.r}${s.entranceSq.c}` : '-'}${s.exitSq ? `${s.exitSq.r}${s.exitSq.c}` : '-'}`
        : '-';
    h += '|T:' + enc(state.teleporters.w) + ':' + enc(state.teleporters.b);
  }
  if (state.variant === 'rewind' && state.rewind && typeof computeRewindPositionKeyPart === 'function') {
    h += '|R:' + computeRewindPositionKeyPart(state);
  }
  if (state.variant === 'trapdoor' && state.trapdoor && typeof computeTrapdoorPositionKeyPart === 'function') {
    h += '|TD:' + computeTrapdoorPositionKeyPart(state);
  }
  return h;
}

function getMoveIdKey(m) {
  if (!m) return '';
  if (m.isDrop) return `@${m.dropType}${m.to.r}${m.to.c}`;
  return `${m.from.r}${m.from.c}${m.to.r}${m.to.c}${m.promotion || ''}${m.isTeleport ? 't' : m.isRewind ? 'w' : ''}`;
}

function moveToBotUci(m) {
  if (!m) return '';
  if (m.isDrop && m.to) {
    return `${String(m.dropType || 'p').toUpperCase()}@${FILES[m.to.c]}${8 - m.to.r}`;
  }
  if (m.from && m.to) {
    return (
      FILES[m.from.c] +
      (8 - m.from.r) +
      FILES[m.to.c] +
      (8 - m.to.r) +
      (m.promotion || '') +
      (m.isTeleport ? 't' : m.isRewind ? 'w' : '')
    );
  }
  return '';
}

function evaluateFastState(state, povColor) {
  const vDef = getVariantDef(state);
  if (
    state.status === 'king_captured' ||
    state.status === 'checkmate' ||
    state.status === 'no_moves' ||
    state.status === 'trapdoor_king'
  ) {
    if (state.winner === povColor) return 29000;
    if (state.winner) return -29000;
    return 0;
  }
  if (state.status !== 'playing') return 0;

  let score = 0; // positive = good for White
  let wKing = null;
  let bKing = null;
  let wBishops = 0;
  let bBishops = 0;
  let wNonKingMat = 0;
  let bNonKingMat = 0;

  const board = state.board;
  for (let r = 0; r < 8; r++) {
    const row = board[r];
    for (let c = 0; c < 8; c++) {
      const code = row[c];
      if (!code) continue;
      const color = getPieceColor(code);
      let type = getPieceType(code);

      // Secret Queen: value own hidden Queen at full strength (+ slight stealth bonus early)
      if (
        vDef.secretQueen &&
        state.secretQueens?.[color]?.sq &&
        !state.secretQueens[color].revealed &&
        state.secretQueens[color].sq.r === r &&
        state.secretQueens[color].sq.c === c
      ) {
        type = 'q';
        score += color === 'w' ? 30 : -30;
      }

      const val = BOT_PIECE_VAL[type] || 300;
      const pstKey = type === 'qm' ? 'n' : type === 'rq' ? 'r' : type === 'bl' || type === 'bd' ? 'b' : type;
      const pstTable = BOT_PST[pstKey];
      const idx = color === 'w' ? r * 8 + c : (7 - r) * 8 + c;
      const pst = pstTable ? pstTable[idx] : 0;

      if (color === 'w') {
        score += val + pst;
        if (type === 'k') wKing = { r, c };
        else wNonKingMat += val;
        if (type === 'b') wBishops++;
      } else {
        score -= val + pst;
        if (type === 'k') bKing = { r, c };
        else bNonKingMat += val;
        if (type === 'b') bBishops++;
      }
    }
  }

  if (!wKing && !bKing) return 0;
  if (!wKing) return povColor === 'w' ? -29000 : 29000;
  if (!bKing) return povColor === 'b' ? -29000 : 29000;

  // Trapdoor Chess JS fallback evaluation (mirrors Rust WASM rim-survival & 6x6 strategy!)
  if (vDef.trapdoorChess && state.trapdoor && typeof isOuterRingSquare === 'function') {
    if (!state.trapdoor.collapsed && state.trapdoor.pliesLeft > 0) {
      const plies = state.trapdoor.pliesLeft;
      const wTurns = Math.floor((plies + (state.turn === 'w' ? 1 : 0)) / 2);
      const bTurns = Math.floor((plies + (state.turn === 'b' ? 1 : 0)) / 2);
      const wRimK = isOuterRingSquare(wKing.r, wKing.c);
      const bRimK = isOuterRingSquare(bKing.r, bKing.c);
      if (wRimK) score -= wTurns === 0 ? 18000 : wTurns <= 2 ? 420 : wTurns <= 5 ? 140 : 40;
      else score += 45;
      if (bRimK) score += bTurns === 0 ? 18000 : bTurns <= 2 ? 420 : bTurns <= 5 ? 140 : 40;
      else score -= 45;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          if (!isOuterRingSquare(r, c)) continue;
          const code = board[r][c];
          if (!code || getPieceType(code) === 'k') continue;
          const v = BOT_PIECE_VAL[getPieceType(code)] || 100;
          const pct = plies <= 4 ? 0.55 : plies <= 10 ? 0.28 : 0.1;
          score += getPieceColor(code) === 'w' ? -Math.round(v * pct) : Math.round(v * pct);
        }
      }
    } else if (state.trapdoor.collapsed) {
      for (let r = 1; r <= 6; r++) {
        for (let c = 1; c <= 6; c++) {
          const code = board[r][c];
          if (!code) continue;
          const col = getPieceColor(code);
          const pt = getPieceType(code);
          const sgn = col === 'w' ? 1 : -1;
          if (pt === 'n') score += sgn * 48;
          else if (pt === 'p') {
            if ((col === 'w' && r === 2) || (col === 'b' && r === 5)) score += sgn * 140;
          }
        }
      }
    }
  }

  if (wBishops >= 2) score += 32;
  if (bBishops >= 2) score -= 32;

  // Crazyhouse pocket pieces are worth extra due to drop flexibility
  if (vDef.allowDrops) {
    for (const t of state.pockets?.w || []) score += Math.round((BOT_PIECE_VAL[t] || 100) * 1.12);
    for (const t of state.pockets?.b || []) score -= Math.round((BOT_PIECE_VAL[t] || 100) * 1.12);
  }

  // Schrödinger's Chess: keeping the Queen slot open & forcing enemy collapse is huge!
  if (vDef.schrodinger) {
    const wa = computeSchrodingerSideAnalysis(state, 'w');
    const ba = computeSchrodingerSideAnalysis(state, 'b');
    const wHasOpenQ = wa?.canBoardQmTake?.q ? 1 : 0;
    const bHasOpenQ = ba?.canBoardQmTake?.q ? 1 : 0;
    score += wHasOpenQ * 220 - bHasOpenQ * 220;
    if (wa?.canBoardQmTake?.r) score += 45;
    if (ba?.canBoardQmTake?.r) score -= 45;
  }

  // Teleport Chess: reward usable deep portals, hidden-portal tactical flexibility & blocking enemy portals!
  if (vDef.teleportChess && state.teleporters) {
    for (const col of ['w', 'b']) {
      const sign = col === 'w' ? 1 : -1;
      const side = state.teleporters[col];
      if (!side || !side.picked || !side.exitSq) continue;
      const enemyKing = col === 'w' ? bKing : wKing;
      const exitOcc = board[side.exitSq.r]?.[side.exitSq.c] || null;
      const exitBlockedByEnemy = Boolean(exitOcc && getPieceColor(exitOcc) !== col);
      const exitBlockedByPawn = Boolean(exitOcc && getPieceColor(exitOcc) === col && getPieceType(exitOcc) === 'p');
      const advance = col === 'w' ? 7 - side.exitSq.r : side.exitSq.r;
      const nearEnemyKing = enemyKing
        ? Math.max(0, 5 - (Math.abs(side.exitSq.r - enemyKing.r) + Math.abs(side.exitSq.c - enemyKing.c)))
        : 0;

      if (!side.activated) {
        if (!exitBlockedByEnemy && !exitBlockedByPawn) {
          score += sign * (24 + advance * 4 + nearEnemyKing * 7);
        }
      } else if (side.entranceSq) {
        const entOcc = board[side.entranceSq.r]?.[side.entranceSq.c] || null;
        const entBlockedByEnemy = Boolean(entOcc && getPieceColor(entOcc) !== col);
        const entBlockedByPawn = Boolean(entOcc && getPieceColor(entOcc) === col && getPieceType(entOcc) === 'p');
        if (entBlockedByEnemy || exitBlockedByEnemy) {
          // Opponent successfully parked a piece on our portal!
          score -= sign * 48;
        } else if (!entBlockedByPawn && !exitBlockedByPawn) {
          score += sign * (18 + advance * 5 + nearEnemyKing * 9);
          if (entOcc && getPieceColor(entOcc) === col && getPieceType(entOcc) !== 'p') {
            score += sign * 16;
          }
        }
      }
    }
  }

  // Rewind Chess: reward active Rewind charges, central/King-zone minefield squares & ambush threats!
  if (vDef.rewindChess && state.rewind) {
    const rwReserve = { p: 6, n: 14, b: 14, r: 20, q: 28, k: 16 };
    for (let r = 0; r < 8; r++) {
      const bRow = board[r];
      const gRow = state.rewind[r];
      if (!bRow || !gRow) continue;
      for (let c = 0; c < 8; c++) {
        const code = bRow[c];
        if (!code) continue;
        const cell = gRow[c];
        if (!cell || cell.used) continue;
        const col = code[0];
        const type = code.slice(1);
        const sign = col === 'w' ? 1 : -1;
        const enemyKing = col === 'w' ? bKing : wKing;
        const curIdx = r * 8 + c;
        let bonus = cell.hist.length >= 2 ? rwReserve[type] || 10 : 4;
        let mineCount = 0;
        for (let i = 0; i < cell.hist.length; i++) {
          const sqIdx = cell.hist[i];
          if (sqIdx === curIdx) continue;
          const hr = (sqIdx / 8) | 0;
          const hc = sqIdx % 8;
          if (mineCount < 4) {
            bonus += 5;
            if (hr >= 2 && hr <= 5 && hc >= 2 && hc <= 5) bonus += 5;
          }
          mineCount++;
          if (enemyKing && Math.abs(hr - enemyKing.r) + Math.abs(hc - enemyKing.c) <= 2) {
            bonus += 14;
          }
          const occ = board[hr][hc];
          if (occ && occ[0] !== col) {
            const occVal = BOT_PIECE_VAL[occ.slice(1)] || 100;
            bonus += Math.min(36, Math.round(occVal * 0.05));
          }
        }
        score += sign * bonus;
      }
    }
  }

  // Capture-the-King variants: directly attacking enemy King on your upcoming turn is lethal!
  if (vDef.royalCaptureWins) {
    const wKingAttacked = isSquareAttacked(state, wKing.r, wKing.c, 'b');
    const bKingAttacked = isSquareAttacked(state, bKing.r, bKing.c, 'w');
    if (state.turn === 'b' && wKingAttacked) score -= 4500;
    else if (wKingAttacked) score -= 220;
    if (state.turn === 'w' && bKingAttacked) score += 4500;
    else if (bKingAttacked) score += 220;
  }

  // Endgame King mop-up: push lone losing King toward edge & bring winning King closer
  if (bNonKingMat <= 350 && wNonKingMat >= 500) {
    const edgeDist = Math.abs(3.5 - bKing.r) + Math.abs(3.5 - bKing.c);
    const kingDist = Math.abs(wKing.r - bKing.r) + Math.abs(wKing.c - bKing.c);
    score += Math.round(edgeDist * 14 + (14 - kingDist) * 7);
  } else if (wNonKingMat <= 350 && bNonKingMat >= 500) {
    const edgeDist = Math.abs(3.5 - wKing.r) + Math.abs(3.5 - wKing.c);
    const kingDist = Math.abs(wKing.r - bKing.r) + Math.abs(wKing.c - bKing.c);
    score -= Math.round(edgeDist * 14 + (14 - kingDist) * 7);
  }

  return povColor === 'w' ? score : -score;
}

function scoreMoveForOrdering(state, move, ttMoveKey, killerKey) {
  const mk = getMoveIdKey(move);
  if (mk && mk === ttMoveKey) return 1000000;
  let s = 0;
  if (move.captureSq) {
    const capCode = state.board[move.captureSq.r]?.[move.captureSq.c];
    const fromCode = move.from ? state.board[move.from.r]?.[move.from.c] : null;
    const vicType = capCode ? getPieceType(capCode) : 'p';
    const attType = fromCode ? getPieceType(fromCode) : 'p';
    if (PIECE_DEFS[vicType]?.isRoyal) return 950000;
    const isSelfCap = capCode && fromCode && getPieceColor(capCode) === getPieceColor(fromCode);
    const vicVal = BOT_PIECE_VAL[vicType] || 100;
    const attVal = BOT_PIECE_VAL[attType] || 100;
    s += isSelfCap ? 12000 - vicVal : 120000 + vicVal * 10 - attVal;
  }
  if (move.promotion) s += 85000 + (BOT_PIECE_VAL[move.promotion] || 400);
  if (move.castleSide) s += 28000;
  if (move.isTeleport) s += move.isTeleportSwap ? 24000 : 21000;
  if (move.isRewind && !move.captureSq) s += 16000;
  if (move.isDrop) s += 24000 + (BOT_PIECE_VAL[move.dropType] || 100);
  if (mk && mk === killerKey) s += 45000;
  // Center preference for quiet moves
  if (move.to) {
    const center = 7 - (Math.abs(3.5 - move.to.r) + Math.abs(3.5 - move.to.c));
    s += Math.round(center * 15);
  }
  return s;
}

function runAlphaBetaSearch(rootState, options = {}) {
  const elo = clampBotElo(options.elo || BOT_ELO_DEFAULT);
  const vDef = getVariantDef(rootState);
  const startMs = getNowMs();

  // Calibrate search budget & depth by Elo and variant branching factor
  const t = (elo - BOT_ELO_MIN) / (BOT_ELO_MAX - BOT_ELO_MIN);
  const defaultBudget = Math.round(140 + t * t * 2400);
  const timeBudgetMs = Math.max(40, Math.min(4500, options.timeBudgetMs || defaultBudget));
  const deadline = startMs + timeBudgetMs;

  let maxDepth = options.maxDepth || Math.round(1 + t * (vDef.schrodinger ? 3 : 5));
  if (elo <= 600) maxDepth = Math.min(maxDepth, 1);
  else if (elo <= 1000) maxDepth = Math.min(maxDepth, 2);
  else if (elo <= 1500) maxDepth = Math.min(maxDepth, 3);
  else if (elo >= 3000) maxDepth = Math.max(maxDepth, vDef.schrodinger ? 4 : 6);

  const rootFast = makeFastSearchState(rootState);
  const rootMoves = getAllLegalMoves(rootFast, rootFast.turn);
  if (rootMoves.length === 0) {
    return { move: null, evalCp: 0, depth: 0, nodes: 0 };
  }
  if (rootMoves.length === 1) {
    return { move: rootMoves[0], evalCp: 0, depth: 1, nodes: 1 };
  }

  const tt = new Map();
  const killers = new Array(24).fill('');
  let nodes = 0;
  let aborted = false;

  function checkTime() {
    if ((nodes & 255) === 0 && getNowMs() >= deadline) {
      aborted = true;
    }
    return aborted;
  }

  function quiescence(st, alpha, beta, qDepth) {
    nodes++;
    if (checkTime()) return 0;

    const standPat = evaluateFastState(st, st.turn);
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;
    if (qDepth <= 0 || st.status !== 'playing') return alpha;

    const allMoves = getAllLegalMoves(st, st.turn);
    const tactical = [];
    for (let i = 0; i < allMoves.length; i++) {
      const m = allMoves[i];
      if (m.captureSq || m.promotion) {
        // In Cannibal, skip friendly self-captures in quiescence to prevent explosion
        if (m.captureSq && m.from) {
          const fc = st.board[m.from.r]?.[m.from.c];
          const tc = st.board[m.captureSq.r]?.[m.captureSq.c];
          if (fc && tc && getPieceColor(fc) === getPieceColor(tc)) continue;
        }
        tactical.push(m);
      }
    }
    if (tactical.length === 0) return alpha;

    tactical.sort((a, b) => scoreMoveForOrdering(st, b, '', '') - scoreMoveForOrdering(st, a, '', ''));
    const limit = vDef.schrodinger ? Math.min(tactical.length, 10) : tactical.length;

    for (let i = 0; i < limit; i++) {
      const child = applyFastSearchMove(st, tactical[i]);
      if (!child) continue;
      if (child.status === 'king_captured' && child.winner === st.turn) {
        return 28500 + qDepth;
      }
      const sc = -quiescence(child, -beta, -alpha, qDepth - 1);
      if (aborted) return 0;
      if (sc >= beta) return beta;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  }

  function negamax(st, depth, alpha, beta, ply) {
    nodes++;
    if (ply > 0 && checkTime()) return 0;

    if (st.status !== 'playing') {
      if (st.winner === st.turn) return 29000 - ply;
      if (st.winner) return -29000 + ply;
      return 0;
    }

    if (depth <= 0) {
      return elo >= 1000 ? quiescence(st, alpha, beta, vDef.schrodinger ? 2 : 4) : evaluateFastState(st, st.turn);
    }

    const alphaOrig = alpha;
    const hash = computeFastHash(st);
    const ttEntry = tt.get(hash);
    if (ttEntry && ttEntry.depth >= depth) {
      if (ttEntry.flag === 0) return ttEntry.score;
      if (ttEntry.flag === 1 && ttEntry.score > alpha) alpha = ttEntry.score;
      else if (ttEntry.flag === 2 && ttEntry.score < beta) beta = ttEntry.score;
      if (alpha >= beta) return ttEntry.score;
    }

    const moves = getAllLegalMoves(st, st.turn);
    if (moves.length === 0) {
      if (vDef.schrodinger) return -29000 + ply;
      if (!vDef.royalCaptureWins && isInCheck(st, st.turn)) return -29000 + ply;
      return 0;
    }

    const ttKey = ttEntry ? ttEntry.bestKey : '';
    const killerKey = killers[ply] || '';
    moves.sort((a, b) => scoreMoveForOrdering(st, b, ttKey, killerKey) - scoreMoveForOrdering(st, a, ttKey, killerKey));

    // In Schrödinger, huge '?' branching factor benefits from capping very quiet low-priority tail moves at inner nodes
    const moveCap = vDef.schrodinger && ply >= 1 && moves.length > 26 ? 26 : moves.length;

    let bestScore = -Infinity;
    let bestKey = getMoveIdKey(moves[0]);

    for (let i = 0; i < moveCap; i++) {
      const m = moves[i];
      const child = applyFastSearchMove(st, m);
      if (!child) continue;

      let sc;
      if (child.status === 'king_captured' && child.winner === st.turn) {
        sc = 29000 - ply;
      } else {
        // Late Move Reduction on quiet tail moves at depth >= 3
        let nextDepth = depth - 1;
        if (depth >= 3 && i >= 6 && !m.captureSq && !m.promotion && !m.isDrop && !m.isRewind) {
          sc = -negamax(child, nextDepth - 1, -alpha - 1, -alpha, ply + 1);
          if (!aborted && sc > alpha) {
            sc = -negamax(child, nextDepth, -beta, -alpha, ply + 1);
          }
        } else {
          sc = -negamax(child, nextDepth, -beta, -alpha, ply + 1);
        }
      }

      if (aborted) return 0;

      if (sc > bestScore) {
        bestScore = sc;
        bestKey = getMoveIdKey(m);
      }
      if (sc > alpha) {
        alpha = sc;
        if (alpha >= beta) {
          if (!m.captureSq && !m.promotion) killers[ply] = bestKey;
          break;
        }
      }
    }

    if (tt.size > 60000) tt.clear();
    const flag = bestScore <= alphaOrig ? 2 : bestScore >= beta ? 1 : 0;
    tt.set(hash, { depth, score: bestScore, flag, bestKey });
    return bestScore;
  }

  let completedDepth = 0;
  let bestRootScored = rootMoves.map((m) => ({ move: m, score: 0 }));

  // Order initial root moves cleanly
  rootMoves.sort((a, b) => scoreMoveForOrdering(rootFast, b, '', '') - scoreMoveForOrdering(rootFast, a, '', ''));

  const multiPvCount = Math.max(1, Math.min(6, Number(options.multiPv) || 1));

  for (let d = 1; d <= maxDepth; d++) {
    aborted = false;
    const iterScored = [];
    let alpha = -35000;
    const beta = 35000;

    for (let i = 0; i < rootMoves.length; i++) {
      const m = rootMoves[i];
      const child = applyFastSearchMove(rootFast, m);
      if (!child) continue;
      let sc;
      if (child.status === 'king_captured' && child.winner === rootFast.turn) {
        sc = 29000;
      } else {
        // Use wide window for top candidates at low Elo or MultiPV analysis so scores stay accurate
        const wideLimit = multiPvCount > 1 ? Math.max(6, multiPvCount + 2) : elo < 2200 ? 6 : 0;
        const searchAlpha = i < wideLimit ? -35000 : alpha;
        sc = -negamax(child, d - 1, -beta, -searchAlpha, 1);
      }
      if (aborted && d > 1) break;
      iterScored.push({ move: m, score: sc });
      if (sc > alpha) alpha = sc;
    }

    if (!aborted || d === 1) {
      iterScored.sort((a, b) => b.score - a.score);
      bestRootScored = iterScored;
      // Re-order rootMoves for next iteration's PV-first pruning!
      for (let i = 0; i < iterScored.length; i++) {
        rootMoves[i] = iterScored[i].move;
      }
      completedDepth = d;
      if (multiPvCount <= 1 && bestRootScored[0]?.score >= 28000) break;
    }
    if (getNowMs() >= deadline) break;
  }

  const extractPvFromTt = (firstMove, maxLen = 7) => {
    const ucis = [moveToBotUci(firstMove)];
    let cur = applyFastSearchMove(rootFast, firstMove);
    const seen = new Set();
    for (let step = 1; step < maxLen && cur && cur.status === 'playing'; step++) {
      const h = computeFastHash(cur);
      if (seen.has(h)) break;
      seen.add(h);
      const entry = tt.get(h);
      if (!entry || !entry.bestKey) break;
      const legal = getAllLegalMoves(cur, cur.turn);
      const nextMv = legal.find((lm) => getMoveIdKey(lm) === entry.bestKey);
      if (!nextMv) break;
      ucis.push(moveToBotUci(nextMv));
      cur = applyFastSearchMove(cur, nextMv);
    }
    return ucis.join(' ');
  };

  const chosen =
    multiPvCount > 1
      ? bestRootScored[0]
      : selectBotMoveByElo(bestRootScored, elo, options.rng || Math.random);
  const topCands = bestRootScored.slice(0, Math.max(3, multiPvCount)).map((x) => ({
    uci: moveToBotUci(x.move),
    score: x.score,
    pv: extractPvFromTt(x.move, 7)
  }));
  return {
    move: chosen ? chosen.move : rootMoves[0],
    evalCp: chosen ? chosen.score : 0,
    depth: completedDepth,
    nodes,
    pv: topCands[0]?.pv || '',
    cands: topCands
  };
}

// ============================================================================
// PREMOVE CHESS SPECIALIZED BRAIN (1-Ply Blind Belief Enumeration — Zero Cheating)
// ============================================================================

function searchPremoveChessBotMove(maskedState, botColor, options = {}) {
  const elo = clampBotElo(options.elo || BOT_ELO_DEFAULT);
  const startMs = getNowMs();
  const t = (elo - BOT_ELO_MIN) / (BOT_ELO_MAX - BOT_ELO_MIN);
  const timeBudgetMs = Math.max(80, Math.min(3600, options.timeBudgetMs || Math.round(180 + t * t * 2400)));
  const deadline = startMs + timeBudgetMs;

  const vis = getPremoveVisibleState(maskedState, botColor);
  const botMoves = getAllLegalMoves(maskedState, botColor);
  if (botMoves.length === 0) {
    return { move: null, evalCp: 0, depth: 0, nodes: 0 };
  }

  const oppColor = botColor === 'w' ? 'b' : 'w';
  const totalPlies = Array.isArray(maskedState.moveHistory) ? maskedState.moveHistory.length : 0;

  // Move 1W (totalPlies === 0): zero hidden opponent moves yet! Just pick strong opening move.
  if (totalPlies === 0) {
    const scored = [];
    for (const m of botMoves) {
      if (m.isSpeculative) continue; // Move 1W speculative capture/recapture always fizzles!
      const probe = {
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
      const res = resolvePremoveMoveOnActualBoard(probe, m, botColor);
      if (res.fizzled) continue;
      probe.board[res.from.r][res.from.c] = null;
      probe.board[res.to.r][res.to.c] = res.movingCode;
      probe.turn = oppColor;
      scored.push({ move: m, score: evaluateFastState(probe, botColor) });
    }
    const chosen = selectBotMoveByElo(scored.length ? scored : botMoves.map((m) => ({ move: m, score: 0 })), elo, options.rng);
    return { move: chosen.move, evalCp: chosen.score, depth: 1, nodes: scored.length };
  }

  // Build opponent's plausible hidden moves purely from vis.board (NO PEEKING at real state!)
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

  const rawOppMoves = getAllLegalMoves(oppProbeState, oppColor).filter((m) => !m.isSpeculative);
  const oppWorlds = [];
  for (const om of rawOppMoves) {
    const res = resolvePremoveMoveOnActualBoard(oppProbeState, om, oppColor);
    if (res.fizzled) continue;
    const wb = cloneBoard(vis.board);
    wb[res.from.r][res.from.c] = null;
    if (res.rookMove) {
      const rk = wb[res.rookMove.from.r][res.rookMove.from.c];
      wb[res.rookMove.from.r][res.rookMove.from.c] = null;
      wb[res.rookMove.to.r][res.rookMove.to.c] = rk;
    }
    wb[res.to.r][res.to.c] = oppColor + (res.promotion || getPieceType(res.movingCode));
    const oppCapKing = Boolean(res.capturedCode && PIECE_DEFS[getPieceType(res.capturedCode)]?.isRoyal);
    if (oppCapKing) continue; // If opponent already took our King, game would already be over!

    const wState = {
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
    };
    // Score how plausible/strong this hidden move is for the opponent
    let plausibility = evaluateFastState(wState, oppColor);
    if (res.capturedCode) plausibility += 160;
    if (res.promotion) plausibility += 250;
    oppWorlds.push({ state: wState, plausibility });
  }

  // Always include a "fizzled / unchanged board" world with small baseline plausibility
  if (oppWorlds.length === 0) {
    oppWorlds.push({
      state: { ...oppProbeState, turn: botColor, board: cloneBoard(vis.board) },
      plausibility: 0
    });
  }

  oppWorlds.sort((a, b) => b.plausibility - a.plausibility);
  const maxWorlds = Math.min(oppWorlds.length, elo >= 2200 ? 22 : elo >= 1400 ? 14 : 8);
  const topWorlds = oppWorlds.slice(0, maxWorlds);
  const bestOppP = topWorlds[0].plausibility;
  let totalWeight = 0;
  for (const w of topWorlds) {
    w.weight = Math.exp(-(bestOppP - w.plausibility) / 220);
    totalWeight += w.weight;
  }

  // Evaluate every candidate bot premove against the weighted plausible hidden worlds!
  let nodes = 0;
  const scoredMoves = [];
  for (const bm of botMoves) {
    let expectedScore = 0;
    let worstScore = Infinity;

    for (let wi = 0; wi < topWorlds.length; wi++) {
      nodes++;
      const w = topWorlds[wi];
      const res = resolvePremoveMoveOnActualBoard(w.state, bm, botColor);
      let s;
      if (res.fizzled) {
        // Fizzling leaves board unchanged and hands opponent a free move
        const afterFizzle = { ...w.state, turn: oppColor };
        s = evaluateFastState(afterFizzle, botColor) - 95;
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
        const afterState = { ...w.state, board: nb, turn: oppColor };
        s = evaluateFastState(afterState, botColor);
      }
      expectedScore += (w.weight / totalWeight) * s;
      if (s < worstScore) worstScore = s;
    }

    // Blend expected value (82%) + minimax safety (18%) so high-Elo bot avoids walking into traps!
    const safetyWeight = elo >= 1600 ? 0.18 : 0.08;
    const finalScore = expectedScore * (1 - safetyWeight) + worstScore * safetyWeight;
    scoredMoves.push({ move: bm, score: finalScore });

    if (getNowMs() >= deadline && scoredMoves.length >= 12) break;
  }

  scoredMoves.sort((a, b) => b.score - a.score);
  const chosen = selectBotMoveByElo(scoredMoves, elo, options.rng || Math.random);
  return {
    move: chosen ? chosen.move : botMoves[0],
    evalCp: chosen ? Math.round(chosen.score) : 0,
    depth: 2,
    nodes
  };
}

// ============================================================================
// FOG OF WAR SPECIALIZED BRAIN (Monte Carlo Belief Sampling — Zero Cheating)
// ============================================================================

function searchFogOfWarBotMove(maskedState, botColor, options = {}) {
  const elo = clampBotElo(options.elo || BOT_ELO_DEFAULT);
  const legalMoves = getAllLegalMoves(maskedState, botColor);
  if (legalMoves.length === 0) return { move: null, evalCp: 0, depth: 0, nodes: 0 };
  if (legalMoves.length === 1) return { move: legalMoves[0], evalCp: 0, depth: 1, nodes: 1 };

  const oppColor = botColor === 'w' ? 'b' : 'w';
  // 1. Instant win if enemy King is visible and capturable!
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

  // Collect dark squares where unseen enemy pieces could plausibly sit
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

  const sampleCount = elo >= 2000 ? 4 : elo >= 1200 ? 3 : 2;
  const perWorldBudget = Math.max(80, Math.round((options.timeBudgetMs || 1000) / sampleCount));
  const moveTotals = new Map();
  let totalNodes = 0;
  let maxD = 1;

  for (let sIdx = 0; sIdx < sampleCount; sIdx++) {
    const sample = makeFastSearchState(maskedState);
    sample.variant = 'fog';
    const pool = darkSquares.slice();
    // Deterministic seeded shuffle per sample so bot explores plausible enemy placements
    let seed = (sIdx + 1) * 2654435761 + legalMoves.length * 17;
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

    // Place unseen enemy King on opponent's back ranks if not currently visible
    if (!enemyKingVisible && pool.length > 0) {
      const homeRow = oppColor === 'w' ? 7 : 0;
      pool.sort((a, b) => Math.abs(a.r - homeRow) - Math.abs(b.r - homeRow));
      const kSq = pool.shift();
      sample.board[kSq.r][kSq.c] = oppColor + 'k';
    }

    // Place a few plausible hidden enemy defenders/attackers in the fog
    const hiddenTypes = ['q', 'r', 'n', 'b', 'p', 'p'];
    for (let k = 0; k < Math.min(hiddenTypes.length, pool.length); k++) {
      const sqObj = pool[k];
      if (hiddenTypes[k] === 'p' && (sqObj.r === 0 || sqObj.r === 7)) continue;
      sample.board[sqObj.r][sqObj.c] = oppColor + hiddenTypes[k];
    }

    // Evaluate each legal move from this sampled world
    const searchDepth = elo >= 2000 ? 3 : elo >= 1200 ? 2 : 1;
    const startSampleMs = getNowMs();
    for (const m of legalMoves) {
      const child = applyFastSearchMove(sample, m);
      if (!child) continue;
      let sc;
      if (child.status === 'king_captured' && child.winner === botColor) {
        sc = 29000;
      } else {
        const replySearch =
          searchDepth > 1 && getNowMs() - startSampleMs < perWorldBudget
            ? runAlphaBetaSearch(child, {
                elo: Math.min(elo, 2000),
                maxDepth: searchDepth - 1,
                timeBudgetMs: Math.max(25, Math.floor(perWorldBudget / Math.max(8, legalMoves.length)))
              })
            : null;
        sc = replySearch ? -replySearch.evalCp : evaluateFastState(child, botColor);
        totalNodes += replySearch ? replySearch.nodes : 1;
        if (replySearch && replySearch.depth + 1 > maxD) maxD = replySearch.depth + 1;
      }
      // Small scouting bonus for exploring dark squares safely
      if (m.to && !visSet.has(`${m.to.r},${m.to.c}`)) sc += 18;
      const key = getMoveIdKey(m);
      const prev = moveTotals.get(key) || { move: m, total: 0, count: 0 };
      prev.total += sc;
      prev.count += 1;
      moveTotals.set(key, prev);
    }
  }

  const scored = Array.from(moveTotals.values()).map((entry) => ({
    move: entry.move,
    score: entry.total / Math.max(1, entry.count)
  }));
  const chosen = selectBotMoveByElo(scored, elo, options.rng || Math.random);
  return {
    move: chosen ? chosen.move : legalMoves[0],
    evalCp: chosen ? Math.round(chosen.score) : 0,
    depth: maxD,
    nodes: totalNodes
  };
}

function pickBotSecretQueenCol(state, botColor, rng = Math.random) {
  const row = botColor === 'w' ? 6 : 1;
  const preferred = [3, 4, 2, 5, 1, 6, 0, 7];
  const valid = preferred.filter((c) => state.board[row]?.[c] === botColor + 'p');
  if (valid.length === 0) {
    // Custom board fallback: find any pawn of botColor
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (state.board[r]?.[c] === botColor + 'p') return c;
      }
    }
    return 3;
  }
  const topPool = valid.slice(0, Math.min(4, valid.length));
  return topPool[Math.floor(rng() * topPool.length)];
}

// Unified Tier-2 entry point (dispatches cleanly to specialized brains!)
function findBestTier2BotMove(state, botColor, options = {}) {
  if (!state || state.status !== 'playing') {
    return { move: null, evalCp: 0, depth: 0, nodes: 0 };
  }
  const vDef = getVariantDef(state);
  if (vDef.premoveChess) {
    return searchPremoveChessBotMove(state, botColor, options);
  }
  if (vDef.fogOfWar) {
    return searchFogOfWarBotMove(state, botColor, options);
  }
  return runAlphaBetaSearch(state, options);
}
