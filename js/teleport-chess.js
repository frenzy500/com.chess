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

// Dynamic 64-square Teleport Exit Square evaluator:
// Scores every square on the board for tactical First-Teleport threats, enemy King pressure,
// Knight-fork geometry, safe outposts, back-rank infiltration & blocking dynamics.
function evaluateAllTeleportExitSquares(state, color) {
  const board = state?.board;
  if (!Array.isArray(board)) return [];
  const enemy = color === 'w' ? 'b' : 'w';
  const isWhite = color === 'w';

  let enemyKing = null;
  let ownKing = null;

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const code = board[r]?.[c];
      if (!code) continue;
      const col = getPieceColor(code);
      const pt = getPieceType(code);
      if (col === enemy && pt === 'k') enemyKing = { r, c };
      else if (col === color && pt === 'k') ownKing = { r, c };
    }
  }

  const isEnemyPawnAttacking = (tr, tc) => {
    const srcR = enemy === 'w' ? tr + 1 : tr - 1;
    if (!inBounds(srcR, tc)) return false;
    return (
      (tc > 0 && board[srcR][tc - 1] === enemy + 'p') ||
      (tc < 7 && board[srcR][tc + 1] === enemy + 'p')
    );
  };

  const isOwnPawnDefending = (tr, tc) => {
    const srcR = color === 'w' ? tr + 1 : tr - 1;
    if (!inBounds(srcR, tc)) return false;
    return (
      (tc > 0 && board[srcR][tc - 1] === color + 'p') ||
      (tc < 7 && board[srcR][tc + 1] === color + 'p')
    );
  };

  const results = [];
  const knightOffsets = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1]
  ];

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const occ = board[r]?.[c] || null;
      const occCol = occ ? getPieceColor(occ) : null;
      const occType = occ ? getPieceType(occ) : null;

      // Advancement from owner's side (0 = own back rank, 7 = enemy back rank)
      const adv = isWhite ? 7 - r : r;
      const centerFileDist = Math.abs(c - 3.5);
      let score = 0;
      let tag = 'Central Warp';

      // 1. Strategic Rank Value (ranks 5 & 6 for White / ranks 4 & 3 for Black are prime warp outposts)
      const rankScores = [-42, -26, 8, 34, 62, 74, 68, 48];
      score += rankScores[adv] || 0;

      // 2. File Geometry (central + f/c attacking files shine; rim files weaker unless kingside attack)
      if (c === 3 || c === 4) score += 26;
      else if (c === 2 || c === 5) score += 24;
      else if (c === 1 || c === 6) score += 12;
      else score -= 12;

      // 3. Enemy King Proximity, Knight-Fork & Check-Line Alignment
      let kingPressure = 0;
      if (enemyKing) {
        const dr = Math.abs(r - enemyKing.r);
        const dc = Math.abs(c - enemyKing.c);
        const cheb = Math.max(dr, dc);
        const isKnightJumpToK = (dr === 2 && dc === 1) || (dr === 1 && dc === 2);
        const isDirectCheckLine = dr === 0 || dc === 0 || dr === dc;

        if (cheb === 1) {
          kingPressure += 48;
          tag = 'King Assault';
        } else if (isKnightJumpToK) {
          kingPressure += 44;
          tag = 'Knight Fork';
        } else if (cheb === 2) {
          kingPressure += 30;
          tag = 'King Pressure';
        } else if (cheb === 3) {
          kingPressure += 14;
        }
        if (isDirectCheckLine && cheb >= 2 && cheb <= 4) {
          kingPressure += 14;
        }
      }
      score += kingPressure;

      // 4. Knight-Fork Potential against Enemy King / Queen / Rooks
      let forkHits = 0;
      for (const [kdr, kdc] of knightOffsets) {
        const nr = r + kdr;
        const nc = c + kdc;
        if (!inBounds(nr, nc)) continue;
        const t = board[nr][nc];
        if (!t || getPieceColor(t) !== enemy) continue;
        const tType = getPieceType(t);
        if (tType === 'k') forkHits += 2;
        else if (tType === 'q') forkHits += 2;
        else if (tType === 'r') forkHits += 1;
      }
      if (forkHits >= 2) {
        score += Math.min(34, forkHits * 11);
        if (tag === 'Central Warp') tag = 'Fork Threat';
      }

      // 5. Pawn Safety & Outpost Quality
      const enemyPawnAtt = isEnemyPawnAttacking(r, c);
      const ownPawnDef = isOwnPawnDefending(r, c);
      if (!occ) {
        score += 24; // Immediately usable on Move 1!
        if (!enemyPawnAtt) {
          score += 22; // Safe landing square!
          if (adv >= 4 && centerFileDist <= 2) {
            tag = kingPressure >= 30 ? tag : 'Safe Outpost';
          }
        } else {
          score -= 8; // Controlled by enemy pawn now, still lethal tactical ambush once pawn advances
          if (adv === 5) tag = kingPressure >= 30 ? tag : 'Deep Ambush';
        }
        if (ownPawnDef) score += 16;
      } else if (occCol === enemy) {
        if (occType === 'k') {
          score -= 85;
        } else if (occType === 'p') {
          const likelyToMove = c >= 2 && c <= 5;
          score -= likelyToMove ? 18 : 34;
          if (adv === 6 && likelyToMove) tag = '7th-Rank Trap';
        } else if (occType === 'n' || occType === 'b') {
          score -= 30;
          if (adv === 7) tag = 'Back-Rank Trap';
        } else {
          score -= 42;
          if (adv === 7) tag = 'Back-Rank Trap';
        }
      } else {
        if (occType === 'p') {
          score -= 52;
        } else if (occType === 'k') {
          score -= 65;
        } else {
          score -= 34;
          if (ownKing && Math.max(Math.abs(r - ownKing.r), Math.abs(c - ownKing.c)) <= 2) {
            tag = 'Escape Swap';
          }
        }
      }

      // 6. Subtle Kingside / Castling-Zone Bonus
      if (c >= 5 && adv >= 4 && adv <= 6) {
        score += 10;
      }

      results.push({
        sq: { r, c },
        alg: coordToAlgebraic(r, c),
        score: Math.round(score),
        tag
      });
    }
  }

  results.sort((a, b) => b.score - a.score || a.alg.localeCompare(b.alg));
  return results;
}

const lastBotTeleportPickByColor = { w: '', b: '' };

// Smart Exit Square picker for Bot matches: dynamically ranks all 64 squares and varies
// smoothly across the top 10 highest-scoring squares (avoiding repeating the exact last pick!).
function pickBotTeleportExitSq(state, botColor, rng = Math.random) {
  const ranked = evaluateAllTeleportExitSquares(state, botColor);
  if (ranked.length === 0) {
    return botColor === 'w' ? { r: 2, c: 5 } : { r: 5, c: 5 };
  }

  const top10 = ranked.slice(0, Math.min(10, ranked.length));
  const lastKey = lastBotTeleportPickByColor[botColor] || '';
  const pool = top10.length > 1 ? top10.filter((item) => item.alg !== lastKey) : top10;
  const candidates = pool.length > 0 ? pool : top10;

  const bestScore = candidates[0].score;
  const temperature = 28;
  const weights = candidates.map((item) => Math.exp((item.score - bestScore) / temperature));
  let totalW = 0;
  for (const w of weights) totalW += w;

  let roll = rng() * totalW;
  let chosen = candidates[0];
  for (let i = 0; i < candidates.length; i++) {
    roll -= weights[i];
    if (roll <= 0) {
      chosen = candidates[i];
      break;
    }
  }

  lastBotTeleportPickByColor[botColor] = chosen.alg;
  return { r: chosen.sq.r, c: chosen.sq.c };
}
