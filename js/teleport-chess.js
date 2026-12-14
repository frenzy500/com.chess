/* Teleport Chess Rules Engine (Secret Exit Setup, 1-Way Portals, Friendly Swaps & King Safety) */
'use strict';

function isTeleportChessState(state) {
  return Boolean(state && getVariantDef(state).teleportChess);
}

function createInitialTeleporterSideMeta() {
  return {
    exitSq: null,      // { r, c } secret destination square chosen during setup (permanent)
    entranceSq: null,  // { r, c } locked on first teleport (permanent)
    activated: false,  // false until owner teleports for the first time
    picked: false      // true once owner confirms their secret exit square
  };
}

function createInitialTeleportersMeta() {
  return {
    w: createInitialTeleporterSideMeta(),
    b: createInitialTeleporterSideMeta()
  };
}

function cloneTeleporterSideMeta(side) {
  if (!side || typeof side !== 'object') return createInitialTeleporterSideMeta();
  return {
    exitSq:
      side.exitSq && Number.isInteger(side.exitSq.r) && Number.isInteger(side.exitSq.c)
        ? { r: side.exitSq.r, c: side.exitSq.c }
        : null,
    entranceSq:
      side.entranceSq && Number.isInteger(side.entranceSq.r) && Number.isInteger(side.entranceSq.c)
        ? { r: side.entranceSq.r, c: side.entranceSq.c }
        : null,
    activated: Boolean(side.activated),
    picked: Boolean(side.picked)
  };
}

function cloneTeleportersMeta(tp) {
  if (!tp || typeof tp !== 'object') return createInitialTeleportersMeta();
  return {
    w: cloneTeleporterSideMeta(tp.w),
    b: cloneTeleporterSideMeta(tp.b)
  };
}

function assignTeleportExitSquare(state, color, sq) {
  if (!state || !isTeleportChessState(state)) return false;
  if (color !== 'w' && color !== 'b') return false;
  if (!sq || !Number.isInteger(sq.r) || !Number.isInteger(sq.c) || !inBounds(sq.r, sq.c)) {
    return false;
  }
  if (!state.teleporters) state.teleporters = createInitialTeleportersMeta();
  state.teleporters[color] = {
    exitSq: { r: sq.r, c: sq.c },
    entranceSq: null,
    activated: false,
    picked: true
  };
  return true;
}

function sameCoordSq(a, b) {
  return Boolean(a && b && a.r === b.r && a.c === b.c);
}

// Checks whether a teleport's Exit Square is open to land on or swap with a friendly non-pawn.
// Rule 4: Enemy pieces block exit; friendly pawns cannot be swapped and block exit.
function getTeleportExitAvailability(state, color) {
  const side = state?.teleporters?.[color];
  if (!side || !side.exitSq || !inBounds(side.exitSq.r, side.exitSq.c)) {
    return { allowed: false, swapCode: null, reason: 'unpicked' };
  }
  const occ = state.board[side.exitSq.r]?.[side.exitSq.c] || null;
  if (!occ) {
    return { allowed: true, swapCode: null, reason: 'empty' };
  }
  if (getPieceColor(occ) !== color) {
    return { allowed: false, swapCode: null, reason: 'enemy_exit' };
  }
  if (getPieceType(occ) === 'p') {
    return { allowed: false, swapCode: null, reason: 'pawn_exit' };
  }
  return { allowed: true, swapCode: occ, reason: 'swap' };
}

// Returns current portal usability status for UI HUD display ('hidden' | 'ready' | 'blocked_exit' | 'blocked_entrance' | 'blocked_pawn')
function getTeleporterStatusForSide(state, color) {
  const side = state?.teleporters?.[color];
  if (!side || !side.picked || !side.exitSq) {
    return { status: 'unpicked', blockedReason: null };
  }
  const exitCheck = getTeleportExitAvailability(state, color);
  if (!side.activated) {
    if (!exitCheck.allowed) {
      return {
        status: 'hidden',
        blockedReason: exitCheck.reason === 'enemy_exit' ? 'Exit blocked by enemy' : 'Exit blocked by pawn'
      };
    }
    return { status: 'hidden', blockedReason: null };
  }
  const ent = side.entranceSq;
  const entOcc = ent ? state.board[ent.r]?.[ent.c] || null : null;
  if (entOcc && getPieceColor(entOcc) !== color) {
    return { status: 'blocked', blockedReason: 'Entrance blocked by enemy' };
  }
  if (entOcc && getPieceColor(entOcc) === color && getPieceType(entOcc) === 'p') {
    return { status: 'blocked', blockedReason: 'Entrance occupied by pawn' };
  }
  if (!exitCheck.allowed) {
    return {
      status: 'blocked',
      blockedReason: exitCheck.reason === 'enemy_exit' ? 'Exit blocked by enemy' : 'Exit blocked by pawn'
    };
  }
  return { status: 'ready', blockedReason: null };
}

// Pure board execution of a teleport or friendly-swap move.
// Moving piece moves from `move.from` -> `move.to` (Exit Square).
// If Exit Square held a friendly non-pawn piece, that piece swaps onto `move.teleportEntranceSq`
// (which is `move.from` on First Teleport or sitting-on-Entrance, and `side.entranceSq` on pass-through!).
function executeTeleportOnBoard(state, move) {
  const board = cloneBoard(state.board);
  const moverCode = board[move.from.r]?.[move.from.c];
  if (!moverCode) return board;
  const exitOcc = board[move.to.r]?.[move.to.c] || null;
  const swapLandingSq = move.teleportEntranceSq || move.from;

  board[move.from.r][move.from.c] = null;
  board[move.to.r][move.to.c] = moverCode;
  if (exitOcc) {
    board[swapLandingSq.r][swapLandingSq.c] = exitOcc;
  }
  return board;
}

// Generates all legal teleport moves (Rules 2, 3, 4, 5) for the friendly piece at (r, c).
// `normalLegalMoves` is the list of standard legal moves already computed for (r, c),
// used strictly to avoid emitting a redundant duplicate when an ALREADY-ACTIVATED portal
// moves to an empty exit square that is also normally reachable with the identical resulting state.
function generateTeleportLegalMovesForSquare(state, r, c, normalLegalMoves = null) {
  if (!isTeleportChessState(state)) return [];
  const code = state.board[r]?.[c];
  if (!code) return [];
  const color = getPieceColor(code);
  const type = getPieceType(code);

  // Rule 4: Pawns can NEVER teleport and can NEVER be swapped
  if (type === 'p') return [];

  const side = state.teleporters?.[color];
  if (!side || !side.picked || !side.exitSq) return [];

  const exitSq = side.exitSq;
  // Cannot teleport a piece that is already standing on its own Exit Square
  if (r === exitSq.r && c === exitSq.c) return [];

  // Rule 4: Enemy piece or friendly pawn on Exit Square blocks ALL teleports
  const exitAvail = getTeleportExitAvailability(state, color);
  if (!exitAvail.allowed) return [];

  const enemy = color === 'w' ? 'b' : 'w';
  const fromSq = { r, c };
  let candidate = null;

  if (!side.activated) {
    // Rule 2: First Teleport — ANY friendly non-pawn on ANY square != exitSq can teleport to exitSq!
    candidate = {
      from: fromSq,
      to: { r: exitSq.r, c: exitSq.c },
      promotion: null,
      captureSq: null,
      castleSide: null,
      rookMove: null,
      enPassantTarget: null,
      isEnPassant: false,
      isTeleport: true,
      isTeleportFirst: true,
      isTeleportSwap: Boolean(exitAvail.swapCode),
      teleportEntranceSq: { r, c },
      teleportVia: null
    };
  } else {
    // Rule 3: Active 1-Way Teleporter (Entrance -> Exit only)
    const entSq = side.entranceSq;
    if (!entSq || !inBounds(entSq.r, entSq.c)) return [];
    const entOcc = state.board[entSq.r]?.[entSq.c] || null;

    if (r === entSq.r && c === entSq.c) {
      // Rule 3.1: Already standing on the Entrance Square -> teleport straight to Exit Square
      // (King standing on Entrance Square CAN teleport out of check if Exit Square is safe!)
      candidate = {
        from: fromSq,
        to: { r: exitSq.r, c: exitSq.c },
        promotion: null,
        captureSq: null,
        castleSide: null,
        rookMove: null,
        enPassantTarget: null,
        isEnPassant: false,
        isTeleport: true,
        isTeleportFirst: false,
        isTeleportSwap: Boolean(exitAvail.swapCode),
        teleportEntranceSq: { r: entSq.r, c: entSq.c },
        teleportVia: null
      };
    } else if (entOcc === null) {
      // Rule 3.2: Moving through an EMPTY Entrance Square in one turn
      // (If an enemy or friendly piece occupies Entrance Square, pass-through is NOT allowed!)
      const pseudoToEnt = generatePseudoMoves(state, r, c, false).some(
        (m) => !m.castleSide && !m.captureSq && m.to.r === entSq.r && m.to.c === entSq.c
      );
      if (!pseudoToEnt) return [];

      // Rule 5: King passing through empty Entrance Square CANNOT do so if enemy attacks Entrance Square!
      // Test on a scratch board with King stepped onto Entrance (so sliding check rays through `from` are caught!).
      if (type === 'k') {
        const midBoard = cloneBoard(state.board);
        midBoard[r][c] = null;
        midBoard[entSq.r][entSq.c] = code;
        const midState = { ...state, board: midBoard };
        if (isSquareAttacked(midState, entSq.r, entSq.c, enemy)) {
          return [];
        }
      }

      candidate = {
        from: fromSq,
        to: { r: exitSq.r, c: exitSq.c },
        promotion: null,
        captureSq: null,
        castleSide: null,
        rookMove: null,
        enPassantTarget: null,
        isEnPassant: false,
        isTeleport: true,
        isTeleportFirst: false,
        isTeleportSwap: Boolean(exitAvail.swapCode),
        teleportEntranceSq: { r: entSq.r, c: entSq.c },
        teleportVia: { r: entSq.r, c: entSq.c }
      };
    }
  }

  if (!candidate) return [];

  // After activation, if Exit Square is EMPTY and a normal legal move already moves `from -> exitSq`
  // with the 100% identical resulting state, skip emitting a redundant duplicate move!
  // (Before activation, we ALWAYS emit BOTH so the player can choose Normal Move vs Activate Teleporter!)
  if (
    side.activated &&
    !candidate.isTeleportSwap &&
    Array.isArray(normalLegalMoves) &&
    normalLegalMoves.some((m) => m.to.r === exitSq.r && m.to.c === exitSq.c && !m.isTeleport)
  ) {
    return [];
  }

  // Rule 5: Final-position King safety — cannot teleport King into check or leave own King in check!
  const afterBoard = executeTeleportOnBoard(state, candidate);
  const afterState = { ...state, board: afterBoard };
  if (isInCheck(afterState, color)) {
    return [];
  }

  return [candidate];
}

// Smart Exit Square picker for Bot matches: picks strong tactical/outpost squares
// with gentle variety so every Teleport Chess game against a bot feels fresh and dangerous!
function pickBotTeleportExitSq(state, botColor) {
  const isWhite = botColor === 'w';
  // High-impact tactical squares: enemy outpost ranks (ranks 5-7 for White, ranks 2-4 for Black),
  // central control squares, and back-rank invasion squares!
  const strongSquares = isWhite
    ? [
        { r: 1, c: 5 }, // f7
        { r: 1, c: 2 }, // c7
        { r: 2, c: 5 }, // f6
        { r: 2, c: 3 }, // d6
        { r: 2, c: 4 }, // e6
        { r: 2, c: 6 }, // g6
        { r: 3, c: 3 }, // d5
        { r: 3, c: 4 }, // e5
        { r: 3, c: 7 }, // h5
        { r: 0, c: 3 }, // d8
        { r: 0, c: 7 }  // h8
      ]
    : [
        { r: 6, c: 5 }, // f2
        { r: 6, c: 2 }, // c2
        { r: 5, c: 5 }, // f3
        { r: 5, c: 3 }, // d3
        { r: 5, c: 4 }, // e3
        { r: 5, c: 6 }, // g3
        { r: 4, c: 3 }, // d4
        { r: 4, c: 4 }, // e4
        { r: 4, c: 7 }, // h4
        { r: 7, c: 3 }, // d1
        { r: 7, c: 7 }  // h1
      ];

  // Prefer squares not currently blocked by own pawn (though even enemy squares become open later!)
  const good = strongSquares.filter((sq) => state.board[sq.r]?.[sq.c] !== botColor + 'p');
  const pool = good.length > 0 ? good : strongSquares;
  return pool[Math.floor(Math.random() * pool.length)];
}
