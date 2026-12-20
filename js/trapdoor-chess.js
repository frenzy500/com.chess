/* Trapdoor Chess Variant Rules (MrBeast Beast Games Edition):
 * Move-12 Outer-Ring Collapse (28 perimeter squares drop after Black's 12th move),
 * Instant King-Drop Resolution, 6x6 Inner-Board Transition & 6x6 Pawn Promotion */
'use strict';

const TRAPDOOR_DROP_PLY = 24; // After Black's 12th move (24 half-moves)

function isTrapdoorChessState(state) {
  return Boolean(state && getVariantDef(state).trapdoorChess);
}

function isOuterRingSquare(r, c) {
  return r === 0 || r === BOARD_SIZE - 1 || c === 0 || c === BOARD_SIZE - 1;
}

function isTrapdoorCollapsed(state) {
  return Boolean(isTrapdoorChessState(state) && state.trapdoor && state.trapdoor.collapsed);
}

function isSquareInActiveBoard(state, r, c) {
  if (!inBounds(r, c)) return false;
  if (isTrapdoorCollapsed(state)) {
    return !isOuterRingSquare(r, c);
  }
  return true;
}

function getTrapdoorPromoRow(state, color) {
  if (isTrapdoorCollapsed(state)) {
    return color === 'w' ? 1 : 6;
  }
  return color === 'w' ? 0 : 7;
}

function createInitialTrapdoorMeta(pliesLeft = TRAPDOOR_DROP_PLY) {
  const cleanPlies = Math.max(0, Math.min(TRAPDOOR_DROP_PLY, Math.floor(Number(pliesLeft))));
  return {
    pliesLeft: cleanPlies,
    collapsed: cleanPlies <= 0,
    justCollapsed: false,
    droppedPieces: [],
    autoPromoted: [],
    kingFellW: false,
    kingFellB: false
  };
}

function cloneTrapdoorMeta(td) {
  if (!td || typeof td !== 'object') return null;
  const pliesLeft = Math.max(
    0,
    Math.min(TRAPDOOR_DROP_PLY, Math.floor(Number(td.pliesLeft ?? TRAPDOOR_DROP_PLY)))
  );
  const collapsed = Boolean(td.collapsed || pliesLeft <= 0);
  return {
    pliesLeft: collapsed ? 0 : pliesLeft,
    collapsed,
    justCollapsed: Boolean(td.justCollapsed),
    droppedPieces: Array.isArray(td.droppedPieces)
      ? td.droppedPieces
          .slice(0, 28)
          .filter(
            (d) =>
              d &&
              Number.isInteger(d.r) &&
              Number.isInteger(d.c) &&
              inBounds(d.r, d.c) &&
              typeof d.code === 'string' &&
              d.code.length >= 2
          )
          .map((d) => ({ r: d.r, c: d.c, code: d.code }))
      : [],
    autoPromoted: Array.isArray(td.autoPromoted)
      ? td.autoPromoted
          .slice(0, 12)
          .filter((a) => a && Number.isInteger(a.r) && Number.isInteger(a.c) && inBounds(a.r, a.c))
          .map((a) => ({ r: a.r, c: a.c, color: a.color === 'b' ? 'b' : 'w' }))
      : [],
    kingFellW: Boolean(td.kingFellW),
    kingFellB: Boolean(td.kingFellB)
  };
}

function getTrapdoorTurnsRemaining(state) {
  if (!isTrapdoorChessState(state) || !state.trapdoor) {
    return { pliesLeft: 0, whiteTurnsLeft: 0, blackTurnsLeft: 0, collapsed: false };
  }
  const td = state.trapdoor;
  if (td.collapsed || td.pliesLeft <= 0) {
    return { pliesLeft: 0, whiteTurnsLeft: 0, blackTurnsLeft: 0, collapsed: true };
  }
  const plies = td.pliesLeft;
  const isWhiteTurn = state.turn === 'w';
  const whiteTurnsLeft = Math.floor((plies + (isWhiteTurn ? 1 : 0)) / 2);
  const blackTurnsLeft = Math.floor((plies + (isWhiteTurn ? 0 : 1)) / 2);
  return { pliesLeft: plies, whiteTurnsLeft, blackTurnsLeft, collapsed: false };
}

function countOuterRingPiecesForSide(state, color) {
  const board = state?.board;
  if (!Array.isArray(board)) return { total: 0, kingOnRim: false, pieces: [] };
  let total = 0;
  let kingOnRim = false;
  const pieces = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (!isOuterRingSquare(r, c)) continue;
      const code = board[r]?.[c];
      if (!code || getPieceColor(code) !== color) continue;
      const pt = getPieceType(code);
      total++;
      if (pt === 'k') kingOnRim = true;
      pieces.push({ r, c, type: pt, code });
    }
  }
  return { total, kingOnRim, pieces };
}

// Executes the Move-12 Trapdoor Drop on `state` in place (called right when pliesLeft reaches 0).
function executeTrapdoorDrop(state) {
  if (!state || !isTrapdoorChessState(state)) return state;
  if (!state.trapdoor) state.trapdoor = createInitialTrapdoorMeta(0);

  const droppedPieces = [];
  let kingFellW = false;
  let kingFellB = false;

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (!isOuterRingSquare(r, c)) continue;
      const code = state.board[r]?.[c];
      if (!code) continue;
      droppedPieces.push({ r, c, code });
      if (code === 'wk') kingFellW = true;
      else if (code === 'bk') kingFellB = true;
      state.board[r][c] = null;
    }
  }

  // Clear castling rights permanently (ranks 1 & 8 no longer exist!)
  state.castling = { wK: false, wQ: false, bK: false, bQ: false };

  // Clear en passant if target square or victim square was on the outer ring
  if (state.enPassant && isOuterRingSquare(state.enPassant.r, state.enPassant.c)) {
    state.enPassant = null;
  }

  // Auto-promote any surviving pawn already sitting on the new furthest 6x6 rank (r=1 for White, r=6 for Black)
  const autoPromoted = [];
  for (let c = 1; c <= 6; c++) {
    if (state.board[1]?.[c] === 'wp') {
      state.board[1][c] = 'wq';
      autoPromoted.push({ r: 1, c, color: 'w' });
    }
    if (state.board[6]?.[c] === 'bp') {
      state.board[6][c] = 'bq';
      autoPromoted.push({ r: 6, c, color: 'b' });
    }
  }

  if (droppedPieces.length > 0) {
    state.halfMoveClock = 0;
  }

  state.trapdoor = {
    pliesLeft: 0,
    collapsed: true,
    justCollapsed: true,
    droppedPieces,
    autoPromoted,
    kingFellW,
    kingFellB
  };

  if (kingFellW && kingFellB) {
    state.status = 'trapdoor_draw';
    state.winner = null;
    state.inCheck = false;
  } else if (kingFellW) {
    state.status = 'trapdoor_king';
    state.winner = 'b';
    state.inCheck = false;
  } else if (kingFellB) {
    state.status = 'trapdoor_king';
    state.winner = 'w';
    state.inCheck = false;
  }

  return state;
}

function computeTrapdoorPositionKeyPart(state) {
  if (!state || !state.trapdoor) return '24';
  return state.trapdoor.collapsed ? 'C' : String(state.trapdoor.pliesLeft);
}
