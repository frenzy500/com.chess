/* Premove Chess Rules Engine: 1-Ply-Behind Visibility, Speculative Premoves & Resolution */
'use strict';

function isPremoveChessState(state) {
  return Boolean(state && getVariantDef(state).premoveChess);
}

// Returns the historyFrame ply index visible to viewerColor during play.
// While playing, the side whose turn it is sees the board right after their OWN
// last move (totalPlies - 1, blind to opponent's immediately preceding reply).
// The side who just moved immediately sees their own resolved outcome (totalPlies).
// When the game ends (status !== 'playing'), both sides see the full final board.
function getPremoveVisiblePly(state, viewerColor) {
  const totalPlies = Array.isArray(state?.moveHistory) ? state.moveHistory.length : 0;
  if (!isPremoveChessState(state) || state.status !== 'playing' || totalPlies === 0) {
    return totalPlies;
  }
  return viewerColor === state.turn ? Math.max(0, totalPlies - 1) : totalPlies;
}

function getPremoveFrameAtPly(state, targetPly) {
  const frames = state?.historyFrames;
  if (!Array.isArray(frames) || frames.length === 0) {
    return null;
  }
  const totalPlies = Array.isArray(state?.moveHistory) ? state.moveHistory.length : 0;
  const minPly = Math.max(0, totalPlies + 1 - frames.length);
  const idx = Math.max(0, Math.min(frames.length - 1, targetPly - minPly));
  return frames[idx] || null;
}

// Returns the visible board/castling snapshot from which viewerColor plans moves.
function getPremoveVisibleState(state, viewerColor = state?.turn) {
  const color = viewerColor === 'b' ? 'b' : 'w';
  if (state?.premoveMasked && color === state.turn) {
    return {
      board: state.board,
      castling: state.castling,
      captured: state.captured,
      lastMove: state.lastMove,
      turn: color
    };
  }
  const visPly = getPremoveVisiblePly(state, color);
  const frame = getPremoveFrameAtPly(state, visPly);
  if (!frame) {
    return {
      board: state.board,
      castling: state.castling,
      captured: state.captured,
      lastMove: state.lastMove,
      turn: color
    };
  }
  return {
    board: frame.board,
    castling: frame.castling || state.castling,
    captured: frame.captured || state.captured,
    lastMove: frame.lastMove,
    turn: color
  };
}

// Generates all legal premoves from (r, c) on the active player's visible board:
// - Standard chess geometry ignoring check rules and removing en passant
// - Speculative pawn captures onto empty diagonal forward squares
// - Speculative recaptures onto friendly non-King pieces (fizzles if not taken)
// - Upfront promotion choice (Q/R/B/N) when targeting the final rank
function getPremoveChessLegalMovesForSquare(state, r, c, colorOverride = null) {
  if (!state || state.status !== 'playing') return [];
  const color = colorOverride || state.turn;
  const vis = getPremoveVisibleState(state, color);
  const code = vis.board[r]?.[c];
  if (!code || getPieceColor(code) !== color) return [];

  const type = getPieceType(code);
  const def = PIECE_DEFS[type];
  if (!def) return [];

  const moves = [];
  const isFriendlyKing = (occ) =>
    Boolean(occ && getPieceColor(occ) === color && PIECE_DEFS[getPieceType(occ)]?.isRoyal);

  if (type === 'p') {
    const dir = color === 'w' ? -1 : 1;
    const startRow = color === 'w' ? 6 : 1;
    const promoRow = color === 'w' ? 0 : 7;
    const promoTypes = getPromotionTypes(state);

    const pushPawnMove = (tr, tc, extra = {}) => {
      if (tr === promoRow) {
        for (const pType of promoTypes) {
          moves.push({
            from: { r, c },
            to: { r: tr, c: tc },
            promotion: pType,
            ...extra
          });
        }
      } else {
        moves.push({
          from: { r, c },
          to: { r: tr, c: tc },
          promotion: null,
          ...extra
        });
      }
    };

    const oneAhead = r + dir;
    if (inBounds(oneAhead, c) && vis.board[oneAhead][c] === null) {
      pushPawnMove(oneAhead, c, { captureSq: null, isSpeculative: false, isSpeculativeRecapture: false });

      const twoAhead = r + dir * 2;
      if (r === startRow && inBounds(twoAhead, c) && vis.board[twoAhead][c] === null) {
        moves.push({
          from: { r, c },
          to: { r: twoAhead, c },
          promotion: null,
          captureSq: null,
          isSpeculative: false,
          isSpeculativeRecapture: false
        });
      }
    }

    for (const dc of [-1, 1]) {
      const tr = r + dir;
      const tc = c + dc;
      if (!inBounds(tr, tc)) continue;
      const occ = vis.board[tr][tc];
      if (isFriendlyKing(occ)) continue;

      const isFriendly = Boolean(occ && getPieceColor(occ) === color);
      const isEnemy = Boolean(occ && getPieceColor(occ) !== color);
      pushPawnMove(tr, tc, {
        captureSq: isEnemy || isFriendly ? { r: tr, c: tc } : null,
        isPawnDiag: true,
        isSpeculative: !isEnemy,
        isSpeculativeRecapture: isFriendly
      });
    }

    return moves;
  }

  for (const [dr, dc] of def.leapOffsets) {
    const tr = r + dr;
    const tc = c + dc;
    if (!inBounds(tr, tc)) continue;
    const occ = vis.board[tr][tc];
    if (isFriendlyKing(occ)) continue;

    const isFriendly = Boolean(occ && getPieceColor(occ) === color);
    moves.push({
      from: { r, c },
      to: { r: tr, c: tc },
      promotion: null,
      captureSq: occ ? { r: tr, c: tc } : null,
      isSpeculative: isFriendly,
      isSpeculativeRecapture: isFriendly
    });
  }

  for (const [dr, dc] of def.slideDirs) {
    let tr = r + dr;
    let tc = c + dc;
    while (inBounds(tr, tc)) {
      const occ = vis.board[tr][tc];
      if (occ === null) {
        moves.push({
          from: { r, c },
          to: { r: tr, c: tc },
          promotion: null,
          captureSq: null,
          isSpeculative: false,
          isSpeculativeRecapture: false
        });
      } else {
        if (!isFriendlyKing(occ)) {
          const isFriendly = getPieceColor(occ) === color;
          moves.push({
            from: { r, c },
            to: { r: tr, c: tc },
            promotion: null,
            captureSq: { r: tr, c: tc },
            isSpeculative: isFriendly,
            isSpeculativeRecapture: isFriendly
          });
        }
        break;
      }
      tr += dr;
      tc += dc;
    }
  }

  if (type === 'k') {
    const homeRow = color === 'w' ? 7 : 0;
    if (r === homeRow && c === 4) {
      if (
        vis.castling[color + 'K'] &&
        vis.board[homeRow][7] === color + 'r' &&
        vis.board[homeRow][5] === null &&
        vis.board[homeRow][6] === null
      ) {
        moves.push({
          from: { r: homeRow, c: 4 },
          to: { r: homeRow, c: 6 },
          promotion: null,
          captureSq: null,
          castleSide: 'K',
          rookMove: { from: { r: homeRow, c: 7 }, to: { r: homeRow, c: 5 } },
          isSpeculative: false,
          isSpeculativeRecapture: false
        });
      }
      if (
        vis.castling[color + 'Q'] &&
        vis.board[homeRow][0] === color + 'r' &&
        vis.board[homeRow][1] === null &&
        vis.board[homeRow][2] === null &&
        vis.board[homeRow][3] === null
      ) {
        moves.push({
          from: { r: homeRow, c: 4 },
          to: { r: homeRow, c: 2 },
          promotion: null,
          captureSq: null,
          castleSide: 'Q',
          rookMove: { from: { r: homeRow, c: 0 }, to: { r: homeRow, c: 3 } },
          isSpeculative: false,
          isSpeculativeRecapture: false
        });
      }
    }
  }

  return moves;
}

// Resolves a premove (validated against the visible board) onto the actual board.
function resolvePremoveMoveOnActualBoard(actualState, move, moverColor) {
  if (!move || move.isAutoPass || !move.from || !move.to) {
    return { fizzled: true, reason: 'no_moves' };
  }

  const from = move.from;
  const to = move.to;
  const actualCode = actualState.board[from.r]?.[from.c];
  if (!actualCode || getPieceColor(actualCode) !== moverColor) {
    return { fizzled: true, reason: 'captured' };
  }

  const pieceType = getPieceType(actualCode);

  if (move.castleSide) {
    const homeRow = moverColor === 'w' ? 7 : 0;
    const isK = move.castleSide === 'K';
    const rookCol = isK ? 7 : 0;
    const betweenCols = isK ? [5, 6] : [1, 2, 3];
    const hasRook = actualState.board[homeRow]?.[rookCol] === moverColor + 'r';
    const hasRight = Boolean(actualState.castling?.[moverColor + move.castleSide]);
    const pathClear = betweenCols.every((col) => actualState.board[homeRow]?.[col] === null);

    if (pieceType !== 'k' || from.r !== homeRow || from.c !== 4 || !hasRight || !hasRook) {
      return { fizzled: true, reason: 'rook_captured' };
    }
    if (!pathClear) {
      return { fizzled: true, reason: 'castle_blocked' };
    }

    return {
      fizzled: false,
      intercepted: false,
      from: { r: from.r, c: from.c },
      to: { r: to.r, c: to.c },
      captureSq: null,
      capturedCode: null,
      promotion: null,
      castleSide: move.castleSide,
      rookMove: {
        from: { r: homeRow, c: rookCol },
        to: { r: homeRow, c: isK ? 5 : 3 }
      },
      movingCode: actualCode
    };
  }

  // Sliding pieces: Stop & Capture on first enemy piece encountered along the ray
  if (pieceType === 'q' || pieceType === 'r' || pieceType === 'b') {
    const dr = Math.sign(to.r - from.r);
    const dc = Math.sign(to.c - from.c);
    let cr = from.r + dr;
    let cc = from.c + dc;
    while (inBounds(cr, cc)) {
      const occ = actualState.board[cr][cc];
      if (occ !== null) {
        if (getPieceColor(occ) !== moverColor) {
          return {
            fizzled: false,
            intercepted: cr !== to.r || cc !== to.c,
            from: { r: from.r, c: from.c },
            to: { r: cr, c: cc },
            captureSq: { r: cr, c: cc },
            capturedCode: occ,
            promotion: null,
            castleSide: null,
            rookMove: null,
            movingCode: actualCode
          };
        }
        return { fizzled: true, reason: 'friendly_occupied' };
      }
      if (cr === to.r && cc === to.c) break;
      cr += dr;
      cc += dc;
    }

    return {
      fizzled: false,
      intercepted: false,
      from: { r: from.r, c: from.c },
      to: { r: to.r, c: to.c },
      captureSq: null,
      capturedCode: null,
      promotion: null,
      castleSide: null,
      rookMove: null,
      movingCode: actualCode
    };
  }

  // Knight & non-castling King: land directly on target square
  if (pieceType === 'n' || pieceType === 'k') {
    const occ = actualState.board[to.r][to.c];
    if (occ !== null && getPieceColor(occ) === moverColor) {
      return { fizzled: true, reason: 'friendly_occupied' };
    }
    return {
      fizzled: false,
      intercepted: false,
      from: { r: from.r, c: from.c },
      to: { r: to.r, c: to.c },
      captureSq: occ ? { r: to.r, c: to.c } : null,
      capturedCode: occ || null,
      promotion: null,
      castleSide: null,
      rookMove: null,
      movingCode: actualCode
    };
  }

  // Pawn: forward 1/2 requires clear path & empty target; diagonal requires enemy piece
  if (pieceType === 'p') {
    const promoRow = moverColor === 'w' ? 0 : 7;
    const appliedPromo = to.r === promoRow ? move.promotion || 'q' : null;

    if (from.c === to.c) {
      const dir = moverColor === 'w' ? -1 : 1;
      for (let cr = from.r + dir; ; cr += dir) {
        if (actualState.board[cr][from.c] !== null) {
          return { fizzled: true, reason: 'pawn_blocked' };
        }
        if (cr === to.r) break;
      }
      return {
        fizzled: false,
        intercepted: false,
        from: { r: from.r, c: from.c },
        to: { r: to.r, c: to.c },
        captureSq: null,
        capturedCode: null,
        promotion: appliedPromo,
        castleSide: null,
        rookMove: null,
        movingCode: actualCode
      };
    }

    const occ = actualState.board[to.r][to.c];
    if (occ !== null && getPieceColor(occ) !== moverColor) {
      return {
        fizzled: false,
        intercepted: false,
        from: { r: from.r, c: from.c },
        to: { r: to.r, c: to.c },
        captureSq: { r: to.r, c: to.c },
        capturedCode: occ,
        promotion: appliedPromo,
        castleSide: null,
        rookMove: null,
        movingCode: actualCode
      };
    }
    return {
      fizzled: true,
      reason: occ !== null ? 'friendly_occupied' : 'pawn_miss'
    };
  }

  return { fizzled: true, reason: 'blocked' };
}

function canPieceReachSquareOnBoard(board, r, c, type, targetR, targetC) {
  const def = PIECE_DEFS[type];
  if (!def) return false;
  for (const [dr, dc] of def.leapOffsets) {
    if (r + dr === targetR && c + dc === targetC) return true;
  }
  for (const [dr, dc] of def.slideDirs) {
    let cr = r + dr;
    let cc = c + dc;
    while (inBounds(cr, cc)) {
      if (cr === targetR && cc === targetC) return true;
      if (board[cr][cc] !== null) break;
      cr += dr;
      cc += dc;
    }
  }
  return false;
}

function formatPremoveResolvedSAN(prevActualState, resolved) {
  if (resolved.fizzled) return 'Fizzled';
  if (resolved.castleSide === 'K') return 'O-O';
  if (resolved.castleSide === 'Q') return 'O-O-O';

  const type = getPieceType(resolved.movingCode);
  const moverColor = getPieceColor(resolved.movingCode);
  const def = PIECE_DEFS[type];
  const isCapture = Boolean(resolved.captureSq);
  const dest = coordToAlgebraic(resolved.to.r, resolved.to.c);

  if (type === 'p') {
    let san = '';
    if (isCapture) san += FILES[resolved.from.c] + 'x';
    san += dest;
    if (resolved.promotion) {
      san += '=' + (PIECE_DEFS[resolved.promotion]?.symbol || resolved.promotion.toUpperCase());
    }
    return san;
  }

  let san = def?.symbol || type.toUpperCase();
  const peers = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (
        (r !== resolved.from.r || c !== resolved.from.c) &&
        prevActualState.board[r][c] === moverColor + type &&
        canPieceReachSquareOnBoard(prevActualState.board, r, c, type, resolved.to.r, resolved.to.c)
      ) {
        peers.push({ r, c });
      }
    }
  }
  if (peers.length > 0) {
    const sameFile = peers.some((p) => p.c === resolved.from.c);
    const sameRank = peers.some((p) => p.r === resolved.from.r);
    if (!sameFile) san += FILES[resolved.from.c];
    else if (!sameRank) san += String(BOARD_SIZE - resolved.from.r);
    else san += coordToAlgebraic(resolved.from.r, resolved.from.c);
  }
  if (isCapture) san += 'x';
  san += dest;
  return san;
}

function applyPremoveChessMove(state, move) {
  const next = cloneState(state);
  const turnColor = state.turn;
  const enemyColor = turnColor === 'w' ? 'b' : 'w';

  const resolved = resolvePremoveMoveOnActualBoard(state, move, turnColor);
  let capturedType = null;
  let moverType = null;

  if (resolved.fizzled) {
    next.enPassant = null;
    next.halfMoveClock += 1;
    if (turnColor === 'b') {
      next.fullMoveNumber += 1;
    }
    next.lastMove = null;
  } else {
    moverType = getPieceType(resolved.movingCode);
    if (resolved.captureSq && resolved.capturedCode) {
      const capColor = getPieceColor(resolved.capturedCode);
      capturedType = getPieceType(resolved.capturedCode);
      const trayOwner = capColor === 'w' ? 'b' : 'w';
      next.captured[trayOwner].push(capturedType);
      next.board[resolved.captureSq.r][resolved.captureSq.c] = null;
    }

    next.board[resolved.from.r][resolved.from.c] = null;

    if (resolved.rookMove) {
      const rookCode = next.board[resolved.rookMove.from.r][resolved.rookMove.from.c];
      next.board[resolved.rookMove.from.r][resolved.rookMove.from.c] = null;
      next.board[resolved.rookMove.to.r][resolved.rookMove.to.c] = rookCode;
    }

    const finalType = resolved.promotion || moverType;
    next.board[resolved.to.r][resolved.to.c] = turnColor + finalType;

    if (turnColor === 'w' && moverType === 'k') {
      next.castling.wK = false;
      next.castling.wQ = false;
    }
    if (turnColor === 'b' && moverType === 'k') {
      next.castling.bK = false;
      next.castling.bQ = false;
    }
    const touches = (r, c) =>
      (resolved.from.r === r && resolved.from.c === c) ||
      (resolved.to.r === r && resolved.to.c === c) ||
      Boolean(resolved.captureSq && resolved.captureSq.r === r && resolved.captureSq.c === c);

    if (touches(7, 7)) next.castling.wK = false;
    if (touches(7, 0)) next.castling.wQ = false;
    if (touches(0, 7)) next.castling.bK = false;
    if (touches(0, 0)) next.castling.bQ = false;

    next.enPassant = null;
    if (moverType === 'p' || capturedType !== null) {
      next.halfMoveClock = 0;
    } else {
      next.halfMoveClock += 1;
    }
    if (turnColor === 'b') {
      next.fullMoveNumber += 1;
    }

    next.lastMove = {
      from: { ...resolved.from },
      to: { ...resolved.to },
      isDrop: false,
      dropType: null
    };
  }

  next.turn = enemyColor;
  next.inCheck = false;

  if (!resolved.fizzled && capturedType && PIECE_DEFS[capturedType]?.isRoyal) {
    next.status = 'king_captured';
    next.winner = turnColor;
  } else {
    const posKey = computePositionKey(next);
    next.positionCounts[posKey] = (next.positionCounts[posKey] || 0) + 1;

    if (next.positionCounts[posKey] >= 3) {
      next.status = 'draw_repetition';
      next.winner = null;
    } else if (next.halfMoveClock >= 100) {
      next.status = 'draw_50';
      next.winner = null;
    } else if (hasInsufficientMaterial(next)) {
      next.status = 'draw_material';
      next.winner = null;
    }
  }

  const san = formatPremoveResolvedSAN(state, resolved);
  next.moveHistory.push(san);

  next.historyFrames.push(
    makeHistoryFrame(next, {
      moverColor: turnColor,
      isCapture: Boolean(!resolved.fizzled && capturedType !== null),
      isDrop: false,
      dropType: null,
      castleSide: resolved.fizzled ? null : resolved.castleSide || null,
      rookMove:
        !resolved.fizzled && resolved.rookMove
          ? { from: { ...resolved.rookMove.from }, to: { ...resolved.rookMove.to } }
          : null,
      promotion: resolved.fizzled ? null : resolved.promotion || null,
      isPass: Boolean(move?.isAutoPass),
      fizzled: Boolean(resolved.fizzled),
      fizzleReason: resolved.fizzled ? resolved.reason : null,
      intercepted: Boolean(!resolved.fizzled && resolved.intercepted),
      plannedFrom: move?.from ? { r: move.from.r, c: move.from.c } : null,
      plannedTo: move?.to ? { r: move.to.r, c: move.to.c } : null
    })
  );

  return next;
}

function applyPremovePassTurn(state) {
  if (!isPremoveChessState(state) || state.status !== 'playing') return null;
  return applyPremoveChessMove(state, { isAutoPass: true, from: null, to: null });
}

function describePremoveOutcomeForMover(frame) {
  const meta = frame?.meta;
  if (!meta) return '';
  if (meta.fizzled) {
    switch (meta.fizzleReason) {
      case 'captured':
        return 'Move fizzled — your piece was already captured.';
      case 'friendly_occupied':
        return 'Move fizzled — your piece was not taken.';
      case 'pawn_miss':
        return 'Move fizzled — target square was empty.';
      case 'pawn_blocked':
        return 'Move fizzled — pawn path was blocked.';
      case 'rook_captured':
        return 'Castling fizzled — your Rook was captured.';
      case 'castle_blocked':
        return 'Castling fizzled — castling path was blocked.';
      case 'no_moves':
        return 'No legal premoves — turn passed.';
      default:
        return 'Move fizzled.';
    }
  }
  if (meta.intercepted && frame.lastMove?.to) {
    return `Intercepted! Stopped & captured on ${coordToAlgebraic(frame.lastMove.to.r, frame.lastMove.to.c)}.`;
  }
  return '';
}
