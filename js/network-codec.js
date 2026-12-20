/* Packet Sanitizers, Fog-of-War State Masking, Hydration & Variant Invite URL Helpers */
'use strict';

function getNowPerf() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

function sanitizePlayerName(raw) {
  if (typeof raw !== 'string') return 'Guest';
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 18);
  return cleaned || 'Guest';
}

// Fun Elo rule: everyone shows 0 Elo unless their name contains "67" anywhere -> -67 Elo!
function computeDisplayElo(name) {
  return String(name || '').includes('67') ? -67 : 0;
}

function generateGameCode() {
  const bytes = new Uint8Array(5);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 5; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return code;
}

function extractCleanGameCode(rawInput) {
  if (typeof rawInput !== 'string') return '';
  const trimmed = rawInput.trim();
  const urlMatch = trimmed.match(/[?&](?:game|code)=([A-Za-z0-9]{5})\b/);
  if (urlMatch) {
    return urlMatch[1].toUpperCase();
  }
  return trimmed.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 5);
}

function allowIncomingPacket(data) {
  if (
    data &&
    typeof data === 'object' &&
    (data.type === 'ping' ||
      data.type === 'pong' ||
      data.type === 'hello' ||
      data.type === 'match_start' ||
      data.type === 'sync_state' ||
      data.type === 'sync_request' ||
      data.type === 'state_ack' ||
      data.type === 'room_locked')
  ) {
    return true;
  }
  const now = Date.now();
  net.msgTimestamps = net.msgTimestamps.filter((t) => now - t < 1000);
  if (net.msgTimestamps.length >= 60) return false;
  net.msgTimestamps.push(now);
  return true;
}

function isValidCoordObj(obj) {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    Number.isInteger(obj.r) &&
    Number.isInteger(obj.c) &&
    inBounds(obj.r, obj.c)
  );
}

function isValidCoordKey(str) {
  if (typeof str !== 'string') return false;
  const parts = str.split(',');
  if (parts.length !== 2) return false;
  const r = Number(parts[0]);
  const c = Number(parts[1]);
  return Number.isInteger(r) && Number.isInteger(c) && inBounds(r, c);
}

function sanitizeSAN(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/[^A-Za-z0-9+#=\-O@?>~\/ ]/g, '').slice(0, 14);
}

function sanitizeLastMoveObj(lm) {
  if (!lm || typeof lm !== 'object') return null;
  const from = isValidCoordObj(lm.from) ? { r: lm.from.r, c: lm.from.c } : null;
  const to = isValidCoordObj(lm.to) ? { r: lm.to.r, c: lm.to.c } : null;
  if (!from && !to) return null;
  const dropType =
    typeof lm.dropType === 'string' &&
    Object.prototype.hasOwnProperty.call(PIECE_DEFS, lm.dropType) &&
    !PIECE_DEFS[lm.dropType].isRoyal
      ? lm.dropType
      : null;
  return {
    from,
    to,
    isDrop: Boolean(lm.isDrop),
    dropType,
    isTeleport: Boolean(lm.isTeleport),
    isRewind: Boolean(lm.isRewind)
  };
}

function sanitizeLegalMoveList(arr) {
  if (!Array.isArray(arr)) return null;
  const clean = [];
  for (const m of arr.slice(0, 256)) {
    if (!m || typeof m !== 'object' || !isValidCoordObj(m.to)) continue;
    if (m.isDrop) {
      if (
        typeof m.dropType !== 'string' ||
        !Object.prototype.hasOwnProperty.call(PIECE_DEFS, m.dropType) ||
        PIECE_DEFS[m.dropType].isRoyal
      ) {
        continue;
      }
      clean.push({
        isDrop: true,
        dropType: m.dropType,
        color: m.color === 'b' ? 'b' : 'w',
        from: null,
        to: { r: m.to.r, c: m.to.c },
        captureSq: null,
        promotion: null
      });
    } else {
      if (!isValidCoordObj(m.from)) continue;
      clean.push({
        isDrop: false,
        from: { r: m.from.r, c: m.from.c },
        to: { r: m.to.r, c: m.to.c },
        captureSq: isValidCoordObj(m.captureSq) ? { r: m.captureSq.r, c: m.captureSq.c } : null,
        promotion:
          typeof m.promotion === 'string' && Object.prototype.hasOwnProperty.call(PIECE_DEFS, m.promotion)
            ? m.promotion
            : null,
        castleSide: m.castleSide === 'K' || m.castleSide === 'Q' ? m.castleSide : null,
        rookMove:
          m.rookMove && isValidCoordObj(m.rookMove.from) && isValidCoordObj(m.rookMove.to)
            ? {
                from: { r: m.rookMove.from.r, c: m.rookMove.from.c },
                to: { r: m.rookMove.to.r, c: m.rookMove.to.c }
              }
            : null,
        enPassantTarget: isValidCoordObj(m.enPassantTarget)
          ? { r: m.enPassantTarget.r, c: m.enPassantTarget.c }
          : null,
        isEnPassant: Boolean(m.isEnPassant)
      });
    }
  }
  return clean;
}

function validateCleanBoard(boardArr) {
  if (!Array.isArray(boardArr) || boardArr.length !== BOARD_SIZE) return null;
  const clean = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    const row = boardArr[r];
    if (!Array.isArray(row) || row.length !== BOARD_SIZE) return null;
    const cleanRow = [];
    for (let c = 0; c < BOARD_SIZE; c++) {
      const cell = row[c];
      if (cell === null) {
        cleanRow.push(null);
      } else if (
        typeof cell === 'string' &&
        cell.length >= 2 &&
        cell.length <= 5 &&
        (cell[0] === 'w' || cell[0] === 'b') &&
        Object.prototype.hasOwnProperty.call(PIECE_DEFS, cell.slice(1))
      ) {
        cleanRow.push(cell);
      } else {
        return null;
      }
    }
    clean.push(cleanRow);
  }
  return clean;
}

function serializeClockPayload() {
  return {
    timed: Boolean(clockState.timed),
    minutes: clockState.minutes,
    incrementSec: clockState.incrementSec,
    whiteMs: Math.max(0, Math.round(getLiveClockMs('w'))),
    blackMs: Math.max(0, Math.round(getLiveClockMs('b'))),
    running: Boolean(clockState.running)
  };
}

function applyClockPayload(rawClock) {
  if (!rawClock || typeof rawClock !== 'object') return;
  clockState.timed = Boolean(rawClock.timed);
  clockState.minutes = Number.isInteger(rawClock.minutes)
    ? Math.min(60, Math.max(1, rawClock.minutes))
    : 10;
  clockState.incrementSec = Number.isInteger(rawClock.incrementSec)
    ? Math.min(60, Math.max(0, rawClock.incrementSec))
    : 0;
  clockState.whiteMs =
    typeof rawClock.whiteMs === 'number' && Number.isFinite(rawClock.whiteMs)
      ? Math.max(0, Math.min(36000000, rawClock.whiteMs))
      : clockState.minutes * 60000;
  clockState.blackMs =
    typeof rawClock.blackMs === 'number' && Number.isFinite(rawClock.blackMs)
      ? Math.max(0, Math.min(36000000, rawClock.blackMs))
      : clockState.minutes * 60000;
  clockState.running = Boolean(rawClock.running);
  clockState.lastSyncPerf = getNowPerf();
}

function getLiveClockMs(color) {
  const base = color === 'w' ? clockState.whiteMs : clockState.blackMs;
  if (!clockState.timed || !clockState.running || gameState.status !== 'playing') {
    return base;
  }
  if (gameState.turn !== color) {
    return base;
  }
  const elapsed = Math.max(0, getNowPerf() - clockState.lastSyncPerf);
  return Math.max(0, base - elapsed);
}

function serializeAuthoritativeState(state, tailFrameLimit = 0) {
  const rawFrames = Array.isArray(state.historyFrames) ? state.historyFrames : [];
  const framesToSend =
    tailFrameLimit > 0 && rawFrames.length > tailFrameLimit
      ? rawFrames.slice(-tailFrameLimit)
      : rawFrames;
  const variant = state.variant || 'standard';
  const isZh = variant === 'crazyhouse';
  const isSq = variant === 'secret';
  const isDice = variant === 'dice';
  const isSch = variant === 'schrodinger';
  const isLaser = variant === 'laser';
  const isTeleport = variant === 'teleport';
  const isRewind = variant === 'rewind';
  const isTrapdoor = variant === 'trapdoor';

  return {
    variant,
    board: state.board,
    turn: state.turn,
    castling: state.castling,
    enPassant: state.enPassant,
    halfMoveClock: state.halfMoveClock,
    fullMoveNumber: state.fullMoveNumber,
    status: state.status,
    winner: state.winner,
    inCheck: state.inCheck,
    lastMove: state.lastMove,
    moveHistory: state.moveHistory,
    captured: state.captured,
    pockets: isZh ? state.pockets || { w: [], b: [] } : { w: [], b: [] },
    promoted: isZh ? state.promoted || [] : [],
    secretQueens: isSq && state.secretQueens
      ? {
          w: state.secretQueens.w
            ? {
                sq: state.secretQueens.w.sq ? { ...state.secretQueens.w.sq } : null,
                revealed: Boolean(state.secretQueens.w.revealed),
                picked: Boolean(state.secretQueens.w.picked)
              }
            : null,
          b: state.secretQueens.b
            ? {
                sq: state.secretQueens.b.sq ? { ...state.secretQueens.b.sq } : null,
                revealed: Boolean(state.secretQueens.b.revealed),
                picked: Boolean(state.secretQueens.b.picked)
              }
            : null
        }
      : null,
    dice: isDice ? cloneDiceState(state.dice) : null,
    schrodinger: isSch ? cloneSchrodingerMeta(state.schrodinger) : null,
    laser: isLaser ? cloneLaserMeta(state.laser) : null,
    teleporters: isTeleport && state.teleporters ? cloneTeleportersMeta(state.teleporters) : null,
    rewind: isRewind && state.rewind ? serializeRewindGridCompact(state.rewind) : null,
    trapdoor: isTrapdoor && state.trapdoor && typeof cloneTrapdoorMeta === 'function' ? cloneTrapdoorMeta(state.trapdoor) : null,
    historyFrames: framesToSend.map((f) => {
      const out = {
        board: f.board,
        turn: f.turn,
        castling: f.castling ? { ...f.castling } : null,
        inCheck: Boolean(f.inCheck),
        lastMove: f.lastMove,
        captured: f.captured,
        meta: f.meta || null
      };
      if (isZh) out.pockets = f.pockets;
      if (isSq && f.secretQueens) out.secretQueens = f.secretQueens;
      if (isDice && f.dice) out.dice = cloneDiceState(f.dice);
      if (isSch && f.schrodinger) out.schrodinger = cloneSchrodingerMeta(f.schrodinger);
      if (isLaser && f.laser) out.laser = cloneLaserMeta(f.laser);
      if (isTeleport && f.teleporters) out.teleporters = cloneTeleportersMeta(f.teleporters);
      if (isRewind && f.rewind) out.rewind = serializeRewindGridCompact(f.rewind);
      if (isTrapdoor && f.trapdoor && typeof cloneTrapdoorMeta === 'function') out.trapdoor = cloneTrapdoorMeta(f.trapdoor);
      return out;
    })
  };
}

function maskFrameForFogPeer(state, frame, peerColor, vDef, overrideVisSet = null) {
  let visSet = overrideVisSet;
  if (!visSet) {
    if (Array.isArray(frame?.fogVis?.[peerColor])) {
      visSet = new Set(frame.fogVis[peerColor]);
    } else {
      visSet = computeVisibleSquares(
        {
          ...state,
          board: frame.board,
          turn: frame.turn
        },
        peerColor
      );
    }
  }

  const maskedBoard = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    const row = [];
    for (let c = 0; c < BOARD_SIZE; c++) {
      row.push(visSet.has(`${r},${c}`) ? frame.board[r][c] : null);
    }
    maskedBoard.push(row);
  }

  const rawLm = frame.lastMove;
  const visFrom =
    rawLm?.from && visSet.has(`${rawLm.from.r},${rawLm.from.c}`)
      ? { r: rawLm.from.r, c: rawLm.from.c }
      : null;
  const visTo =
    rawLm?.to && visSet.has(`${rawLm.to.r},${rawLm.to.c}`)
      ? { r: rawLm.to.r, c: rawLm.to.c }
      : null;
  const maskedLastMove =
    visFrom || visTo
      ? {
          from: visFrom,
          to: visTo,
          isDrop: Boolean(rawLm?.isDrop && visTo),
          dropType: visTo ? rawLm?.dropType || null : null
        }
      : null;

  const frameMeta = frame?.meta;
  const moverIsPeer = frameMeta?.moverColor === peerColor;

  return {
    board: maskedBoard,
    turn: frame.turn,
    inCheck: false,
    lastMove: maskedLastMove,
    captured: { w: [], b: [] },
    pockets: vDef.allowDrops
      ? { w: (frame.pockets?.w || state.pockets?.w || []).slice(), b: (frame.pockets?.b || state.pockets?.b || []).slice() }
      : { w: [], b: [] },
    meta: frameMeta
      ? {
          moverColor: frameMeta.moverColor,
          isCapture: Boolean(frameMeta.isCapture && (moverIsPeer || visTo)),
          isDrop: Boolean(frameMeta.isDrop && (moverIsPeer || visTo)),
          dropType: moverIsPeer || visTo ? frameMeta.dropType || null : null,
          castleSide: moverIsPeer ? frameMeta.castleSide || null : null,
          rookMove: moverIsPeer ? frameMeta.rookMove || null : null,
          promotion: moverIsPeer ? frameMeta.promotion || null : null
        }
      : null,
    fogVisible: Array.from(visSet)
  };
}

function sanitizePremoveFrameMetaForPeer(meta, peerColor) {
  if (!meta || typeof meta !== 'object') return null;
  if (meta.fizzled && meta.moverColor !== peerColor) {
    return {
      moverColor: meta.moverColor,
      isCapture: false,
      isDrop: false,
      dropType: null,
      castleSide: null,
      rookMove: null,
      promotion: null,
      isPass: Boolean(meta.isPass),
      fizzled: true,
      fizzleReason: null,
      intercepted: false,
      isHidden: Boolean(meta.isHidden),
      plannedFrom: null,
      plannedTo: null
    };
  }
  return { ...meta };
}

// Network-level Fog of War & Premove Chess anti-cheat serializer:
// Strips hidden opponent moves/pieces over the wire while a game is actively in progress.
// As soon as the game ends (status !== 'playing'), sends the full unmasked state & replay!
function serializeStateForPeer(state, peerColor) {
  const vDef = getVariantDef(state);
  if (vDef.premoveChess) {
    const totalPlies = Array.isArray(state.moveHistory) ? state.moveHistory.length : 0;
    if (state.status === 'playing' && state.turn === peerColor && totalPlies > 0) {
      const visPly = totalPlies - 1;
      const visFrame = getPremoveFrameAtPly(state, visPly) || makeHistoryFrame(state, null);
      const rawFrames =
        Array.isArray(state.historyFrames) && state.historyFrames.length > 0
          ? state.historyFrames
          : [makeHistoryFrame(state, null)];
      const revealedRaw = rawFrames.length > 1 ? rawFrames.slice(0, -1) : rawFrames.slice();
      const tailRevealed = revealedRaw.length > 2 ? revealedRaw.slice(-2) : revealedRaw;
      const maskedFrames = tailRevealed.map((f) => ({
        board: f.board,
        turn: f.turn,
        castling: f.castling ? { ...f.castling } : null,
        inCheck: false,
        lastMove: f.lastMove,
        captured: f.captured,
        pockets: { w: [], b: [] },
        secretQueens: null,
        dice: null,
        schrodinger: null,
        meta: sanitizePremoveFrameMetaForPeer(f.meta, peerColor)
      }));
      const hostColor = peerColor === 'w' ? 'b' : 'w';
      maskedFrames.push({
        board: visFrame.board,
        turn: state.turn,
        castling: visFrame.castling ? { ...visFrame.castling } : null,
        inCheck: false,
        lastMove: visFrame.lastMove,
        captured: visFrame.captured,
        pockets: { w: [], b: [] },
        secretQueens: null,
        dice: null,
        schrodinger: null,
        meta: {
          moverColor: hostColor,
          isCapture: false,
          isDrop: false,
          dropType: null,
          castleSide: null,
          rookMove: null,
          promotion: null,
          isPass: false,
          fizzled: false,
          fizzleReason: null,
          intercepted: false,
          isHidden: true,
          plannedFrom: null,
          plannedTo: null
        }
      });

      const maskedHistory = state.moveHistory.map((san, idx) =>
        idx === totalPlies - 1 ? '?' : san
      );
      const visCastling = visFrame.castling || { wK: false, wQ: false, bK: false, bQ: false };
      return {
        variant: state.variant,
        board: visFrame.board,
        turn: state.turn,
        castling: {
          wK: Boolean(visCastling.wK),
          wQ: Boolean(visCastling.wQ),
          bK: Boolean(visCastling.bK),
          bQ: Boolean(visCastling.bQ)
        },
        enPassant: null,
        halfMoveClock: 0,
        fullMoveNumber: state.fullMoveNumber,
        status: state.status,
        winner: null,
        inCheck: false,
        lastMove: visFrame.lastMove,
        moveHistory: maskedHistory,
        captured: visFrame.captured || { w: [], b: [] },
        pockets: { w: [], b: [] },
        promoted: [],
        historyFrames: maskedFrames,
        premoveMasked: true
      };
    }

    const auth = serializeAuthoritativeState(state, state.status === 'playing' ? 3 : 0);
    auth.historyFrames = (auth.historyFrames || []).map((f) => ({
      ...f,
      meta: sanitizePremoveFrameMetaForPeer(f.meta, peerColor)
    }));
    auth.premoveMasked = false;
    return auth;
  }

  if (!vDef.fogOfWar || state.status !== 'playing') {
    const auth = serializeAuthoritativeState(state, state.status === 'playing' ? 3 : 0);
    if (vDef.secretQueen && auth.secretQueens && (state.status === 'playing' || state.status === 'secret_pick')) {
      const oppColor = peerColor === 'w' ? 'b' : 'w';
      const maskSq = (sqObj) => {
        if (!sqObj || !sqObj[oppColor] || sqObj[oppColor].revealed) return sqObj;
        return {
          ...sqObj,
          [oppColor]: {
            sq: null,
            revealed: false,
            picked: Boolean(sqObj[oppColor].picked)
          }
        };
      };
      auth.secretQueens = maskSq(auth.secretQueens);
      if (Array.isArray(auth.historyFrames)) {
        auth.historyFrames = auth.historyFrames.map((f) =>
          f.secretQueens ? { ...f, secretQueens: maskSq(f.secretQueens) } : f
        );
      }
    }
    // Network-level Teleport Chess anti-cheat: strip opponent's unactivated secret Exit Square over the wire!
    if (vDef.teleportChess && auth.teleporters && (state.status === 'playing' || state.status === 'teleport_pick')) {
      const oppColor = peerColor === 'w' ? 'b' : 'w';
      const maskTp = (tp) => {
        if (!tp || !tp[oppColor] || tp[oppColor].activated) return tp;
        return {
          ...tp,
          [oppColor]: {
            exitSq: null,
            entranceSq: null,
            activated: false,
            picked: Boolean(tp[oppColor].picked)
          }
        };
      };
      auth.teleporters = maskTp(auth.teleporters);
      if (Array.isArray(auth.historyFrames)) {
        auth.historyFrames = auth.historyFrames.map((f) =>
          f.teleporters ? { ...f, teleporters: maskTp(f.teleporters) } : f
        );
      }
    }
    return auth;
  }

  const vis = computeVisibleSquares(state, peerColor);
  const rawFrames =
    Array.isArray(state.historyFrames) && state.historyFrames.length > 0
      ? state.historyFrames
      : [makeHistoryFrame(state, null)];
  const tailRawFrames = rawFrames.length > 3 ? rawFrames.slice(-3) : rawFrames;
  const maskedFrames = tailRawFrames.map((f, idx) =>
    maskFrameForFogPeer(
      state,
      f,
      peerColor,
      vDef,
      idx === tailRawFrames.length - 1 ? vis : null
    )
  );
  const latestMasked = maskedFrames[maskedFrames.length - 1];

  const maskedHistory = state.moveHistory.map((san, idx) => {
    const plyColor = idx % 2 === 0 ? 'w' : 'b';
    return plyColor === peerColor ? san : '?';
  });

  return {
    variant: state.variant,
    board: latestMasked.board,
    turn: state.turn,
    castling: {
      wK: peerColor === 'w' ? Boolean(state.castling.wK) : false,
      wQ: peerColor === 'w' ? Boolean(state.castling.wQ) : false,
      bK: peerColor === 'b' ? Boolean(state.castling.bK) : false,
      bQ: peerColor === 'b' ? Boolean(state.castling.bQ) : false
    },
    enPassant:
      state.enPassant && vis.has(`${state.enPassant.r},${state.enPassant.c}`)
        ? { r: state.enPassant.r, c: state.enPassant.c }
        : null,
    halfMoveClock: state.halfMoveClock,
    fullMoveNumber: state.fullMoveNumber,
    status: state.status,
    winner: state.winner,
    inCheck: false,
    lastMove: latestMasked.lastMove,
    moveHistory: maskedHistory,
    captured: { w: [], b: [] },
    pockets: vDef.allowDrops
      ? { w: (state.pockets?.w || []).slice(), b: (state.pockets?.b || []).slice() }
      : { w: [], b: [] },
    promoted: [],
    historyFrames: maskedFrames,
    fogMasked: true,
    fogVisible: Array.from(vis),
    fogLegalMoves: getAllLegalMoves(state, peerColor)
  };
}

function validateAndHydrateState(raw) {
  if (typeof raw !== 'object' || raw === null) return null;
  const cleanBoard = validateCleanBoard(raw.board);
  if (!cleanBoard) return null;

  const cleanVariant =
    typeof raw.variant === 'string' && Object.prototype.hasOwnProperty.call(VARIANT_DEFS, raw.variant)
      ? raw.variant
      : 'standard';

  const allowedStatuses = [
    'secret_pick',
    'teleport_pick',
    'playing',
    'checkmate',
    'king_captured',
    'laser_king',
    'trapdoor_king',
    'trapdoor_draw',
    'no_moves',
    'stalemate',
    'draw_50',
    'draw_repetition',
    'draw_material',
    'draw_agreement',
    'resigned',
    'timeout'
  ];
  if (raw.turn !== 'w' && raw.turn !== 'b') return null;
  if (!allowedStatuses.includes(raw.status)) return null;
  if (raw.winner !== null && raw.winner !== 'w' && raw.winner !== 'b') return null;

  const cleanHistory = Array.isArray(raw.moveHistory)
    ? raw.moveHistory.slice(0, 600).map(sanitizeSAN)
    : [];

  const cleanCapturedSide = (arr) =>
    Array.isArray(arr)
      ? arr
          .slice(0, 64)
          .filter((t) => typeof t === 'string' && Object.prototype.hasOwnProperty.call(PIECE_DEFS, t))
      : [];

  const cleanPocketSide = (arr) =>
    Array.isArray(arr)
      ? arr
          .slice(0, 64)
          .filter(
            (t) =>
              typeof t === 'string' &&
              Object.prototype.hasOwnProperty.call(PIECE_DEFS, t) &&
              !PIECE_DEFS[t].isRoyal
          )
      : [];

  const cleanPromoted = Array.isArray(raw.promoted)
    ? raw.promoted.slice(0, 64).filter(isValidCoordKey)
    : [];

  const cleanDiceObj = (d) => {
    if (!d || typeof d !== 'object') return null;
    if (d.rolled === false || d.values === null) {
      return createPendingDiceState();
    }
    if (!Array.isArray(d.values) || d.values.length !== 2) {
      return null;
    }
    const v1 = Math.max(1, Math.min(6, Math.floor(Number(d.values[0]) || 1)));
    const v2 = Math.max(1, Math.min(6, Math.floor(Number(d.values[1]) || 1)));
    return {
      values: [v1, v2],
      rolled: true,
      isDoubles: v1 === v2,
      noLegalMoves: Boolean(d.noLegalMoves)
    };
  };

  const cleanSchrodingerObj = (s) => {
    if (!s || typeof s !== 'object') return createInitialSchrodingerMeta();
    const clamp = (n) => Math.max(0, Math.min(16, Math.floor(Number(n) || 0)));
    const side = (obj) => ({
      promoL: clamp(obj?.promoL),
      promoD: clamp(obj?.promoD),
      capL: clamp(obj?.capL),
      capD: clamp(obj?.capD)
    });
    return {
      w: side(s.w),
      b: side(s.b)
    };
  };

  const cleanTeleportersObj = (tp) => {
    if (!tp || typeof tp !== 'object') return createInitialTeleportersMeta();
    const cleanSide = (s) => {
      if (!s || typeof s !== 'object') return createInitialTeleporterSideMeta();
      const exitSq = isValidCoordObj(s.exitSq) ? { r: s.exitSq.r, c: s.exitSq.c } : null;
      const entranceSq = isValidCoordObj(s.entranceSq) ? { r: s.entranceSq.r, c: s.entranceSq.c } : null;
      const activated = Boolean(s.activated && exitSq && entranceSq);
      return {
        exitSq,
        entranceSq: activated ? entranceSq : null,
        activated,
        picked: Boolean(s.picked || exitSq)
      };
    };
    return {
      w: cleanSide(tp.w),
      b: cleanSide(tp.b)
    };
  };

  const isFogMasked = Boolean(raw.fogMasked && cleanVariant === 'fog' && raw.status === 'playing');
  const isPremoveMasked = Boolean(
    raw.premoveMasked && cleanVariant === 'premove' && raw.status === 'playing'
  );
  const cleanFogVisible =
    isFogMasked && Array.isArray(raw.fogVisible)
      ? raw.fogVisible.slice(0, 64).filter(isValidCoordKey)
      : null;
  const cleanFogMoves = isFogMasked ? sanitizeLegalMoveList(raw.fogLegalMoves) : null;
  const allowedFizzleReasons = [
    'captured',
    'friendly_occupied',
    'pawn_miss',
    'pawn_blocked',
    'rook_captured',
    'castle_blocked',
    'no_moves',
    'blocked'
  ];

  const cleanSecretQueensObj = (sqObj) => {
    if (!sqObj || typeof sqObj !== 'object') return null;
    const cleanSide = (s) => {
      if (!s || typeof s !== 'object') return { sq: null, revealed: false, picked: false };
      const sq = isValidCoordObj(s.sq) ? { r: s.sq.r, c: s.sq.c } : null;
      return {
        sq,
        revealed: Boolean(s.revealed),
        picked: Boolean(s.picked)
      };
    };
    return {
      w: cleanSide(sqObj.w),
      b: cleanSide(sqObj.b)
    };
  };

  const cleanFrames = [];
  if (Array.isArray(raw.historyFrames)) {
    for (const f of raw.historyFrames.slice(0, 601)) {
      if (!f || typeof f !== 'object') continue;
      const fb = validateCleanBoard(f.board);
      if (!fb) continue;
      cleanFrames.push({
        board: fb,
        turn: f.turn === 'b' ? 'b' : 'w',
        castling:
          f.castling && typeof f.castling === 'object'
            ? {
                wK: Boolean(f.castling.wK),
                wQ: Boolean(f.castling.wQ),
                bK: Boolean(f.castling.bK),
                bQ: Boolean(f.castling.bQ)
              }
            : null,
        inCheck: Boolean(f.inCheck),
        lastMove: sanitizeLastMoveObj(f.lastMove),
        captured: {
          w: cleanCapturedSide(f.captured?.w),
          b: cleanCapturedSide(f.captured?.b)
        },
        pockets: {
          w: cleanPocketSide(f.pockets?.w),
          b: cleanPocketSide(f.pockets?.b)
        },
        secretQueens: cleanVariant === 'secret' ? cleanSecretQueensObj(f.secretQueens) : null,
        dice: cleanVariant === 'dice' ? cleanDiceObj(f.dice) : null,
        schrodinger: cleanVariant === 'schrodinger' ? cleanSchrodingerObj(f.schrodinger) : null,
        laser: cleanVariant === 'laser' ? cloneLaserMeta(f.laser) || createInitialLaserMeta() : null,
        teleporters: cleanVariant === 'teleport' ? cleanTeleportersObj(f.teleporters) : null,
        rewind: cleanVariant === 'rewind' ? hydrateRewindGrid(f.rewind, fb) : null,
        trapdoor:
          cleanVariant === 'trapdoor' && typeof cloneTrapdoorMeta === 'function'
            ? cloneTrapdoorMeta(f.trapdoor) || createInitialTrapdoorMeta()
            : null,
        fogVisible:
          isFogMasked && Array.isArray(f.fogVisible)
            ? f.fogVisible.slice(0, 64).filter(isValidCoordKey)
            : null,
        meta:
          f.meta && typeof f.meta === 'object'
            ? {
                moverColor: f.meta.moverColor === 'b' ? 'b' : f.meta.moverColor === 'w' ? 'w' : null,
                isCapture: Boolean(f.meta.isCapture),
                isDrop: Boolean(f.meta.isDrop),
                dropType:
                  typeof f.meta.dropType === 'string' && PIECE_DEFS[f.meta.dropType]
                    ? f.meta.dropType
                    : null,
                castleSide: f.meta.castleSide === 'K' || f.meta.castleSide === 'Q' ? f.meta.castleSide : null,
                rookMove:
                  f.meta.rookMove &&
                  isValidCoordObj(f.meta.rookMove.from) &&
                  isValidCoordObj(f.meta.rookMove.to)
                    ? {
                        from: { r: f.meta.rookMove.from.r, c: f.meta.rookMove.from.c },
                        to: { r: f.meta.rookMove.to.r, c: f.meta.rookMove.to.c }
                      }
                    : null,
                promotion:
                  typeof f.meta.promotion === 'string' && PIECE_DEFS[f.meta.promotion]
                    ? f.meta.promotion
                    : null,
                isPass: Boolean(f.meta.isPass),
                fizzled: Boolean(f.meta.fizzled),
                fizzleReason:
                  typeof f.meta.fizzleReason === 'string' &&
                  allowedFizzleReasons.includes(f.meta.fizzleReason)
                    ? f.meta.fizzleReason
                    : null,
                intercepted: Boolean(f.meta.intercepted),
                isHidden: Boolean(f.meta.isHidden),
                plannedFrom: isValidCoordObj(f.meta.plannedFrom)
                  ? { r: f.meta.plannedFrom.r, c: f.meta.plannedFrom.c }
                  : null,
                plannedTo: isValidCoordObj(f.meta.plannedTo)
                  ? { r: f.meta.plannedTo.r, c: f.meta.plannedTo.c }
                  : null,
                laserGrade:
                  f.meta.laserGrade && typeof f.meta.laserGrade === 'object'
                    ? {
                        moverColor:
                          f.meta.laserGrade.moverColor === 'w' || f.meta.laserGrade.moverColor === 'b'
                            ? f.meta.laserGrade.moverColor
                            : null,
                        classification:
                          typeof f.meta.laserGrade.classification === 'string'
                            ? f.meta.laserGrade.classification.slice(0, 24)
                            : 'good',
                        label:
                          typeof f.meta.laserGrade.label === 'string'
                            ? f.meta.laserGrade.label.slice(0, 32)
                            : 'Good',
                        tier: Number.isFinite(f.meta.laserGrade.tier)
                          ? Math.max(1, Math.min(6, Math.floor(f.meta.laserGrade.tier)))
                          : null,
                        lasered: Boolean(f.meta.laserGrade.lasered),
                        laseredPieceCode:
                          typeof f.meta.laserGrade.laseredPieceCode === 'string' &&
                          (f.meta.laserGrade.laseredPieceCode[0] === 'w' ||
                            f.meta.laserGrade.laseredPieceCode[0] === 'b') &&
                          Object.prototype.hasOwnProperty.call(
                            PIECE_DEFS,
                            f.meta.laserGrade.laseredPieceCode.slice(1)
                          )
                            ? f.meta.laserGrade.laseredPieceCode
                            : null,
                        shieldUsed: Boolean(f.meta.laserGrade.shieldUsed),
                        shieldEarned: Number.isFinite(f.meta.laserGrade.shieldEarned)
                          ? Math.max(0, Math.min(2, Math.floor(f.meta.laserGrade.shieldEarned)))
                          : 0,
                        reason:
                          typeof f.meta.laserGrade.reason === 'string'
                            ? f.meta.laserGrade.reason.slice(0, 32)
                            : 'safe',
                        laserTargetSq: isValidCoordObj(f.meta.laserGrade.laserTargetSq)
                          ? { r: f.meta.laserGrade.laserTargetSq.r, c: f.meta.laserGrade.laserTargetSq.c }
                          : null,
                        badgeSq: isValidCoordObj(f.meta.laserGrade.badgeSq)
                          ? { r: f.meta.laserGrade.badgeSq.r, c: f.meta.laserGrade.badgeSq.c }
                          : null
                      }
                    : null,
                isTeleport: Boolean(f.meta.isTeleport),
                isTeleportSwap: Boolean(f.meta.isTeleportSwap),
                teleportActivated: Boolean(f.meta.teleportActivated),
                teleportVia: isValidCoordObj(f.meta.teleportVia)
                  ? { r: f.meta.teleportVia.r, c: f.meta.teleportVia.c }
                  : null,
                teleportEntranceSq: isValidCoordObj(f.meta.teleportEntranceSq)
                  ? { r: f.meta.teleportEntranceSq.r, c: f.meta.teleportEntranceSq.c }
                  : null,
                swappedCode:
                  typeof f.meta.swappedCode === 'string' &&
                  (f.meta.swappedCode[0] === 'w' || f.meta.swappedCode[0] === 'b') &&
                  Object.prototype.hasOwnProperty.call(PIECE_DEFS, f.meta.swappedCode.slice(1))
                    ? f.meta.swappedCode
                    : null,
                isRewind: Boolean(f.meta.isRewind),
                trapdoorDropped: Boolean(f.meta.trapdoorDropped),
                trapdoorDroppedCount: Number.isFinite(f.meta.trapdoorDroppedCount)
                  ? Math.max(0, Math.min(28, Math.floor(f.meta.trapdoorDroppedCount)))
                  : 0,
                trapdoorAutoPromotedCount: Number.isFinite(f.meta.trapdoorAutoPromotedCount)
                  ? Math.max(0, Math.min(12, Math.floor(f.meta.trapdoorAutoPromotedCount)))
                  : 0
              }
            : null
      });
    }
  }

  const cleanSecretQueens =
    cleanVariant === 'secret' ? cleanSecretQueensObj(raw.secretQueens) : null;

  const hydrated = {
    variant: cleanVariant,
    board: cleanBoard,
    turn: raw.turn,
    castling: {
      wK: Boolean(raw.castling?.wK),
      wQ: Boolean(raw.castling?.wQ),
      bK: Boolean(raw.castling?.bK),
      bQ: Boolean(raw.castling?.bQ)
    },
    enPassant: isValidCoordObj(raw.enPassant) ? { r: raw.enPassant.r, c: raw.enPassant.c } : null,
    halfMoveClock: Number.isInteger(raw.halfMoveClock) ? Math.max(0, raw.halfMoveClock) : 0,
    fullMoveNumber: Number.isInteger(raw.fullMoveNumber) ? Math.max(1, raw.fullMoveNumber) : 1,
    status: raw.status,
    winner: raw.winner,
    inCheck: Boolean(raw.inCheck),
    lastMove: sanitizeLastMoveObj(raw.lastMove),
    moveHistory: cleanHistory,
    captured: {
      w: cleanCapturedSide(raw.captured?.w),
      b: cleanCapturedSide(raw.captured?.b)
    },
    pockets: {
      w: cleanPocketSide(raw.pockets?.w),
      b: cleanPocketSide(raw.pockets?.b)
    },
    promoted: cleanPromoted,
    positionCounts: {},
    historyFrames: cleanFrames,
    fogMasked: isFogMasked,
    fogVisible: cleanFogVisible,
    fogLegalMoves: cleanFogMoves,
    premoveMasked: isPremoveMasked,
    secretQueens: cleanSecretQueens,
    dice: cleanVariant === 'dice' ? cleanDiceObj(raw.dice) : null,
    schrodinger: cleanVariant === 'schrodinger' ? cleanSchrodingerObj(raw.schrodinger) : null,
    laser: cleanVariant === 'laser' ? cloneLaserMeta(raw.laser) || createInitialLaserMeta() : null,
    teleporters: cleanVariant === 'teleport' ? cleanTeleportersObj(raw.teleporters) : null,
    rewind: cleanVariant === 'rewind' ? hydrateRewindGrid(raw.rewind, cleanBoard) : null,
    trapdoor:
      cleanVariant === 'trapdoor' && typeof cloneTrapdoorMeta === 'function'
        ? cloneTrapdoorMeta(raw.trapdoor) || createInitialTrapdoorMeta()
        : null
  };

  if (hydrated.historyFrames.length === 0) {
    hydrated.historyFrames.push(makeHistoryFrame(hydrated, null));
  }

  return hydrated;
}

function getInviteVariantSlug() {
  const v =
    net.mode === 'setup' || net.mode === 'waiting'
      ? setupConfig?.variant || gameState?.variant || 'standard'
      : gameState?.variant || setupConfig?.variant || 'standard';
  return Object.prototype.hasOwnProperty.call(VARIANT_DEFS, v) ? v : 'standard';
}

function buildInviteUrl(code) {
  const url = new URL(window.location.href);
  const slug = getInviteVariantSlug();
  let basePath = url.pathname || '/';
  if (/\/invite\/[^/]*\.html$/i.test(basePath)) {
    basePath = basePath.replace(/\/invite\/[^/]*\.html$/i, '/');
  } else if (/\/index\.html$/i.test(basePath)) {
    basePath = basePath.slice(0, -'index.html'.length);
  } else if (!basePath.endsWith('/')) {
    const lastSlash = basePath.lastIndexOf('/');
    basePath = lastSlash >= 0 ? basePath.slice(0, lastSlash + 1) : '/';
  }
  url.pathname = `${basePath}invite/${slug}.html`;
  url.search = '';
  url.hash = '';
  url.searchParams.set('game', code);
  return url.toString();
}
