/* Rewind Chess Variant Rules: Piece History, One-Time Rewind Jumps, Minefield Attacks & Serialization */
'use strict';

function isRewindChessState(state) {
  return Boolean(state && getVariantDef(state).rewindChess);
}

function rewindSqToIdx(r, c) {
  return r * BOARD_SIZE + c;
}

function rewindIdxToSq(idx) {
  return { r: (idx / BOARD_SIZE) | 0, c: idx % BOARD_SIZE };
}

function cloneRewindCell(cell) {
  if (!cell || typeof cell !== 'object') return null;
  return {
    used: Boolean(cell.used),
    hist: Array.isArray(cell.hist) ? cell.hist.slice() : []
  };
}

function createInitialRewindGrid(board) {
  const grid = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    const row = [];
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board && board[r] && board[r][c]) {
        row.push({ used: false, hist: [rewindSqToIdx(r, c)] });
      } else {
        row.push(null);
      }
    }
    grid.push(row);
  }
  return grid;
}

function cloneRewindGrid(grid) {
  if (!Array.isArray(grid) || grid.length !== BOARD_SIZE) return null;
  const out = new Array(BOARD_SIZE);
  for (let r = 0; r < BOARD_SIZE; r++) {
    const srcRow = grid[r];
    const row = new Array(BOARD_SIZE);
    for (let c = 0; c < BOARD_SIZE; c++) {
      const cell = srcRow ? srcRow[c] : null;
      row[c] = cell ? { used: Boolean(cell.used), hist: cell.hist.slice() } : null;
    }
    out[r] = row;
  }
  return out;
}

function addRewindHistorySq(cell, sqIdx) {
  if (!cell || !Array.isArray(cell.hist)) return;
  if (!Number.isInteger(sqIdx) || sqIdx < 0 || sqIdx >= BOARD_SIZE * BOARD_SIZE) return;
  const h = cell.hist;
  // Keep history strictly sorted ascending & unique for canonical repetition keys
  let lo = 0;
  let hi = h.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (h[mid] === sqIdx) return;
    if (h[mid] < sqIdx) lo = mid + 1;
    else hi = mid;
  }
  h.splice(lo, 0, sqIdx);
}

function rewindHistContains(hist, sqIdx) {
  if (!Array.isArray(hist)) return false;
  let lo = 0;
  let hi = hist.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = hist[mid];
    if (v === sqIdx) return true;
    if (v < sqIdx) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

function applyMoveToRewindGrid(grid, board, move) {
  const baseGrid =
    Array.isArray(grid) && grid.length === BOARD_SIZE
      ? cloneRewindGrid(grid)
      : createInitialRewindGrid(board);
  if (!move || move.isDrop || !move.from || !move.to) return baseGrid;

  const fromR = move.from.r;
  const fromC = move.from.c;
  const toR = move.to.r;
  const toC = move.to.c;
  const fromIdx = rewindSqToIdx(fromR, fromC);
  const toIdx = rewindSqToIdx(toR, toC);

  const rawMover = baseGrid[fromR]?.[fromC];
  const moverMeta = rawMover
    ? { used: Boolean(rawMover.used), hist: rawMover.hist.slice() }
    : { used: false, hist: [fromIdx] };

  let rookMeta = null;
  if (move.rookMove && move.rookMove.from && move.rookMove.to) {
    const rfR = move.rookMove.from.r;
    const rfC = move.rookMove.from.c;
    const rawRook = baseGrid[rfR]?.[rfC];
    rookMeta = rawRook
      ? { used: Boolean(rawRook.used), hist: rawRook.hist.slice() }
      : { used: false, hist: [rewindSqToIdx(rfR, rfC)] };
  }

  // Clear vacated and captured cells first (handles en passant, normal captures, and castling cleanly)
  baseGrid[fromR][fromC] = null;
  if (move.captureSq && inBounds(move.captureSq.r, move.captureSq.c)) {
    baseGrid[move.captureSq.r][move.captureSq.c] = null;
  }
  if (move.rookMove && move.rookMove.from) {
    baseGrid[move.rookMove.from.r][move.rookMove.from.c] = null;
  }

  // Place moving piece's meta at destination (promotions keep the exact same piece's history & used flag!)
  addRewindHistorySq(moverMeta, toIdx);
  if (move.isRewind) {
    moverMeta.used = true;
  }
  baseGrid[toR][toC] = moverMeta;

  // Castling: Rook records its castled square while keeping its starting square
  if (move.rookMove && move.rookMove.to && rookMeta) {
    addRewindHistorySq(rookMeta, rewindSqToIdx(move.rookMove.to.r, move.rookMove.to.c));
    baseGrid[move.rookMove.to.r][move.rookMove.to.c] = rookMeta;
  }

  return baseGrid;
}

// Rule 5: Every square in an enemy piece's history (other than its current square)
// counts as an attacked square for as long as that enemy piece is on the board and has not used its Rewind.
function isSquareAttackedByRewind(state, targetR, targetC, byColor) {
  if (!state || !state.rewind) return false;
  const targetIdx = rewindSqToIdx(targetR, targetC);
  const grid = state.rewind;
  const board = state.board;

  for (let r = 0; r < BOARD_SIZE; r++) {
    const bRow = board[r];
    const gRow = grid[r];
    if (!bRow || !gRow) continue;
    for (let c = 0; c < BOARD_SIZE; c++) {
      const code = bRow[c];
      if (!code || code[0] !== byColor) continue;
      const cell = gRow[c];
      if (!cell || cell.used || cell.hist.length < 2) continue;
      const curIdx = r * BOARD_SIZE + c;
      if (curIdx === targetIdx) continue;
      if (rewindHistContains(cell.hist, targetIdx)) {
        return true;
      }
    }
  }
  return false;
}

// Returns Map<sqIdx, Array<{ from: {r, c}, code }>> of all squares currently threatened by byColor's unused Rewinds.
function computeRewindMinefieldMap(state, byColor) {
  const map = new Map();
  if (!state || !state.rewind || !state.board) return map;
  const grid = state.rewind;
  const board = state.board;

  for (let r = 0; r < BOARD_SIZE; r++) {
    const bRow = board[r];
    const gRow = grid[r];
    if (!bRow || !gRow) continue;
    for (let c = 0; c < BOARD_SIZE; c++) {
      const code = bRow[c];
      if (!code || code[0] !== byColor) continue;
      const cell = gRow[c];
      if (!cell || cell.used || cell.hist.length < 2) continue;
      const curIdx = r * BOARD_SIZE + c;
      for (let i = 0; i < cell.hist.length; i++) {
        const sqIdx = cell.hist[i];
        if (sqIdx === curIdx) continue;
        let list = map.get(sqIdx);
        if (!list) {
          list = [];
          map.set(sqIdx, list);
        }
        list.push({ from: { r, c }, code });
      }
    }
  }
  return map;
}

function getRewindMetaAt(state, r, c) {
  if (!state || !state.rewind || !inBounds(r, c)) return null;
  return state.rewind[r]?.[c] || null;
}

function countRemainingRewinds(state, color) {
  if (!state || !state.board || !state.rewind) return { unused: 0, armed: 0, total: 0 };
  let unused = 0;
  let armed = 0;
  let total = 0;
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const code = state.board[r]?.[c];
      if (!code || code[0] !== color) continue;
      total += 1;
      const cell = state.rewind[r]?.[c];
      if (cell && !cell.used) {
        unused += 1;
        if (cell.hist.length >= 2) armed += 1;
      }
    }
  }
  return { unused, armed, total };
}

function generateRewindLegalMovesForSquare(state, r, c, normalLegalMoves = []) {
  if (!isRewindChessState(state) || state.status !== 'playing') return [];
  const code = state.board[r]?.[c];
  if (!code) return [];
  const color = getPieceColor(code);
  if (color !== state.turn) return [];
  const cell = state.rewind?.[r]?.[c];
  if (!cell || cell.used || !Array.isArray(cell.hist) || cell.hist.length < 2) return [];

  const curIdx = rewindSqToIdx(r, c);
  // Deduplicate destinations already reachable by a legal normal move so ordinary retreats never burn Rewind.
  const normalToMask = new Set();
  for (let i = 0; i < normalLegalMoves.length; i++) {
    const nm = normalLegalMoves[i];
    if (nm && nm.to && !nm.isRewind) {
      normalToMask.add(rewindSqToIdx(nm.to.r, nm.to.c));
    }
  }

  const legalRewinds = [];
  for (let i = 0; i < cell.hist.length; i++) {
    const targetIdx = cell.hist[i];
    if (targetIdx === curIdx) continue;
    if (normalToMask.has(targetIdx)) continue;

    const tr = (targetIdx / BOARD_SIZE) | 0;
    const tc = targetIdx % BOARD_SIZE;
    const occupant = state.board[tr][tc];
    // Rule 2: Cannot rewind onto one of your own pieces
    if (occupant && getPieceColor(occupant) === color) continue;

    const move = {
      from: { r, c },
      to: { r: tr, c: tc },
      captureSq: occupant ? { r: tr, c: tc } : null,
      promotion: null,
      castleSide: null,
      rookMove: null,
      enPassantTarget: null,
      isEnPassant: false,
      isRewind: true
    };

    const nextBoard = executeMoveOnBoard(state, move);
    const probeState = createProbeState(state, nextBoard, move);
    if (!isInCheck(probeState, color)) {
      legalRewinds.push(move);
    }
  }

  return legalRewinds;
}

// Canonical string encoding remaining Rewind charges and visited square histories for Rule 6 threefold repetition.
function computeRewindPositionKeyPart(state) {
  if (!state || !state.rewind) return '';
  const parts = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (!state.board[r]?.[c]) continue;
      const cell = state.rewind[r]?.[c];
      if (!cell) continue;
      const sqIdx = r * BOARD_SIZE + c;
      parts.push(`${sqIdx}:${cell.used ? 1 : 0}:${cell.hist.join(',')}`);
    }
  }
  return parts.join(';');
}

// Compact P2P wire format: [[sqIdx, usedBit, ...hist], ...] for non-empty cells only.
function serializeRewindGridCompact(grid) {
  if (!Array.isArray(grid) || grid.length !== BOARD_SIZE) return null;
  const entries = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    const row = grid[r];
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < BOARD_SIZE; c++) {
      const cell = row[c];
      if (!cell || typeof cell !== 'object') continue;
      const sqIdx = r * BOARD_SIZE + c;
      const entry = [sqIdx, cell.used ? 1 : 0];
      if (Array.isArray(cell.hist)) {
        for (let i = 0; i < cell.hist.length; i++) {
          entry.push(cell.hist[i]);
        }
      }
      entries.push(entry);
    }
  }
  return entries;
}

function hydrateRewindGrid(raw, board) {
  const clean = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(null));
  if (Array.isArray(raw)) {
    const is8x8 = raw.length === BOARD_SIZE && Array.isArray(raw[0]) && raw[0].length === BOARD_SIZE && (raw[0][0] === null || (typeof raw[0][0] === 'object' && !Array.isArray(raw[0][0])));
    if (is8x8) {
      for (let r = 0; r < BOARD_SIZE; r++) {
        for (let c = 0; c < BOARD_SIZE; c++) {
          if (!board?.[r]?.[c]) continue;
          const src = raw[r]?.[c];
          const curIdx = r * BOARD_SIZE + c;
          const cell = { used: Boolean(src?.used), hist: [] };
          if (Array.isArray(src?.hist)) {
            for (let i = 0; i < src.hist.length && i < 64; i++) {
              const idx = src.hist[i];
              if (Number.isInteger(idx) && idx >= 0 && idx < 64) {
                addRewindHistorySq(cell, idx);
              }
            }
          }
          addRewindHistorySq(cell, curIdx);
          clean[r][c] = cell;
        }
      }
      return clean;
    }

    // Compact entry array [[sqIdx, usedBit, ...hist], ...]
    for (let e = 0; e < raw.length && e < 64; e++) {
      const entry = raw[e];
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const sqIdx = entry[0];
      if (!Number.isInteger(sqIdx) || sqIdx < 0 || sqIdx >= 64) continue;
      const r = (sqIdx / BOARD_SIZE) | 0;
      const c = sqIdx % BOARD_SIZE;
      if (!board?.[r]?.[c]) continue;
      const cell = { used: Boolean(entry[1]), hist: [] };
      for (let i = 2; i < entry.length && i < 66; i++) {
        const hIdx = entry[i];
        if (Number.isInteger(hIdx) && hIdx >= 0 && hIdx < 64) {
          addRewindHistorySq(cell, hIdx);
        }
      }
      addRewindHistorySq(cell, sqIdx);
      clean[r][c] = cell;
    }
  }

  // Ensure every piece currently on board has a valid Rewind cell
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board?.[r]?.[c] && !clean[r][c]) {
        clean[r][c] = { used: false, hist: [r * BOARD_SIZE + c] };
      }
    }
  }
  return clean;
}
