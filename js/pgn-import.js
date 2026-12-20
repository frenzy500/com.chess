/* Universal PGN & FEN Importer Across All 8 Chess Variants */
'use strict';

function normalizeImportedVariantName(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (!s || s === 'standard' || s === 'chess' || s === 'normal' || s === 'classic') return 'standard';
  if (s.includes('cannibal')) return 'cannibal';
  if (s.includes('crazyhouse') || s === 'zh') return 'crazyhouse';
  if (s.includes('fog')) return 'fog';
  if (s.includes('secret')) return 'secret';
  if (s.includes('dice')) return 'dice';
  if (s.includes('schr')) return 'schrodinger';
  if (s.includes('premove')) return 'premove';
  if (s.includes('laser')) return 'laser';
  if (s.includes('teleport')) return 'teleport';
  if (s.includes('rewind')) return 'rewind';
  if (s.includes('trapdoor') || s.includes('trap door') || s.includes('mrbeast')) return 'trapdoor';
  return null;
}

function looksLikeFenString(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || trimmed.includes('\n')) return false;
  const firstToken = trimmed.split(/\s+/)[0] || '';
  const placement = firstToken.replace(/\[[^\]]*\]$/, '');
  const ranks = placement.split('/');
  if (ranks.length !== 8) return false;
  return /^[pnbrqkPNBRQKmtldMTLD~1-8/]+$/.test(placement);
}

function parseFenToState(fenStr, preferredVariant = null) {
  const trimmed = String(fenStr || '').trim();
  if (!trimmed) return { ok: false, error: 'FEN string is empty.' };

  const parts = trimmed.split(/\s+/);
  let placement = parts[0] || '';
  let pockets = { w: [], b: [] };
  let hasPocketBracket = false;

  const pocketMatch = placement.match(/\[([PNBRQpnbrq]*)\]$/);
  if (pocketMatch) {
    hasPocketBracket = true;
    placement = placement.slice(0, pocketMatch.index);
    for (const ch of pocketMatch[1]) {
      const lower = ch.toLowerCase();
      if (ch === ch.toUpperCase()) pockets.w.push(lower);
      else pockets.b.push(lower);
    }
  }

  const ranks = placement.split('/');
  if (ranks.length !== 8) {
    return { ok: false, error: 'Invalid FEN: board placement must have 8 slash-separated ranks.' };
  }

  const board = Array.from({ length: 8 }, () => Array(8).fill(null));
  const promoted = [];
  let hasQuantumPieces = false;
  const quantumCharMap = { m: 'qm', t: 'rq', l: 'bl', d: 'bd' };

  for (let r = 0; r < 8; r++) {
    const rowStr = ranks[r];
    let c = 0;
    for (let i = 0; i < rowStr.length; i++) {
      const ch = rowStr[i];
      if (ch === '~') {
        if (c > 0) promoted.push(`${r},${c - 1}`);
        continue;
      }
      if (ch >= '1' && ch <= '8') {
        c += Number(ch);
      } else {
        const lower = ch.toLowerCase();
        const isWhite = ch === ch.toUpperCase();
        let pt = null;
        if ('pnbrqk'.includes(lower)) {
          pt = lower;
        } else if (quantumCharMap[lower]) {
          pt = quantumCharMap[lower];
          hasQuantumPieces = true;
        } else {
          return { ok: false, error: `Invalid FEN piece character "${ch}" on rank ${8 - r}.` };
        }
        if (c >= 8) {
          return { ok: false, error: `Invalid FEN: too many squares on rank ${8 - r}.` };
        }
        board[r][c] = (isWhite ? 'w' : 'b') + pt;
        c++;
      }
    }
    if (c !== 8) {
      return { ok: false, error: `Invalid FEN: rank ${8 - r} has ${c} squares instead of 8.` };
    }
  }

  const turn = parts[1] === 'b' ? 'b' : 'w';
  const crStr = parts[2] || '-';
  const castling = {
    wK: crStr.includes('K'),
    wQ: crStr.includes('Q'),
    bK: crStr.includes('k'),
    bQ: crStr.includes('q')
  };

  let enPassant = null;
  if (parts[3] && parts[3] !== '-' && /^[a-h][1-8]$/.test(parts[3])) {
    enPassant = {
      r: 8 - Number(parts[3][1]),
      c: parts[3].charCodeAt(0) - 97
    };
  }

  const halfMoveClock = Math.max(0, parseInt(parts[4], 10) || 0);
  const fullMoveNumber = Math.max(1, parseInt(parts[5], 10) || 1);

  let variant =
    preferredVariant && Object.prototype.hasOwnProperty.call(VARIANT_DEFS, preferredVariant)
      ? preferredVariant
      : 'standard';
  if (hasQuantumPieces) variant = 'schrodinger';
  else if (hasPocketBracket && variant === 'standard') variant = 'crazyhouse';

  const check = validateCustomPosition(board, turn, variant, pockets, castling);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }

  const state = createCustomState({
    variant,
    board,
    turn,
    castling,
    pockets,
    enPassant,
    halfMoveClock,
    fullMoveNumber
  });
  state.enPassant = enPassant;
  state.halfMoveClock = halfMoveClock;
  state.fullMoveNumber = fullMoveNumber;
  if (promoted.length > 0) state.promoted = promoted;
  if (variant === 'dice' && state.dice && state.dice.rolled === false) {
    setDiceRoll(state, 6, 6);
  }
  if (state.historyFrames.length > 0) {
    state.historyFrames[0].board = cloneBoard(state.board);
    state.historyFrames[0].castling = { ...state.castling };
  }

  return { ok: true, kind: 'fen', variant, state, headers: {}, plies: 0 };
}

function stripPgnCommentsAndVariations(body) {
  let out = '';
  let inBrace = false;
  let parenDepth = 0;
  let inLineComment = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inLineComment) {
      if (ch === '\n' || ch === '\r') {
        inLineComment = false;
        out += ' ';
      }
      continue;
    }
    if (inBrace) {
      if (ch === '}') {
        inBrace = false;
        out += ' ';
      }
      continue;
    }
    if (ch === '{') {
      inBrace = true;
      continue;
    }
    if (ch === ';') {
      inLineComment = true;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      continue;
    }
    if (ch === ')') {
      if (parenDepth > 0) parenDepth--;
      out += ' ';
      continue;
    }
    if (parenDepth === 0) {
      out += ch;
    }
  }
  return out;
}

function resolveSanOrUciToken(state, rawToken) {
  const token = String(rawToken || '')
    .trim()
    .replace(/[+#!?]+$/g, '');
  if (!token) return null;

  // 1. Direct UCI match (e.g. e2e4, e7e8q, N@e5)
  const directUci = parseUciMoveForState(token, state);
  if (directUci) return directUci;

  const legal = getAllLegalMoves(state, state.turn);
  if (legal.length === 0) return null;

  // 2. Castling (O-O / O-O-O / 0-0 / 0-0-0)
  const upper = token.toUpperCase();
  if (upper === 'O-O' || upper === '0-0') {
    return legal.find((m) => m.castleSide === 'K') || null;
  }
  if (upper === 'O-O-O' || upper === '0-0-0') {
    return legal.find((m) => m.castleSide === 'Q') || null;
  }

  // 3. Crazyhouse Drop (e.g. N@e5, P@f6, @e5)
  const dropM = token.match(/^([PNBRQpnbrq])?@([a-h])([1-8])$/);
  if (dropM) {
    const dt = (dropM[1] || 'p').toLowerCase();
    const tr = 8 - Number(dropM[3]);
    const tc = dropM[2].charCodeAt(0) - 97;
    return legal.find((m) => m.isDrop && m.dropType === dt && m.to.r === tr && m.to.c === tc) || null;
  }

  // 3b. Teleport Chess SAN (e.g. Qd1->h5, Rb1=>a8, Ke1->g1)
  const tpM = token.match(/^([KQRBN])([a-h])([1-8])(?:->|=>)([a-h])([1-8])$/);
  if (tpM && state.variant === 'teleport') {
    const fr = 8 - Number(tpM[3]);
    const fc = tpM[2].charCodeAt(0) - 97;
    const tr = 8 - Number(tpM[5]);
    const tc = tpM[4].charCodeAt(0) - 97;
    const side = state.teleporters?.[state.turn];
    if (side && !side.activated && !side.exitSq && typeof assignTeleportExitSquare === 'function') {
      assignTeleportExitSquare(state, state.turn, { r: tr, c: tc });
    }
    const freshLegal = getLegalMovesForSquare(state, fr, fc);
    return freshLegal.find((m) => m.isTeleport && m.to.r === tr && m.to.c === tc) || null;
  }

  // 3c. Rewind Chess SAN (e.g. Qh5~d1, Qh5x~d1, e5~e2, e5x~e4, or legacy <- / ~>)
  const rwM = token.match(/^([KQRBN])?([a-h])([1-8])(x)?(?:~>|~|<-)(x)?([a-h])([1-8])$/);
  if (rwM && state.variant === 'rewind') {
    const fr = 8 - Number(rwM[3]);
    const fc = rwM[2].charCodeAt(0) - 97;
    const tr = 8 - Number(rwM[7]);
    const tc = rwM[6].charCodeAt(0) - 97;
    const freshLegal = getLegalMovesForSquare(state, fr, fc);
    return freshLegal.find((m) => m.isRewind && m.to.r === tr && m.to.c === tc) || null;
  }

  // 4. Standard / Cannibal / Variant SAN: e.g. e4, exd5, Nf3, Nbxd7, R1a3, Qd1xf3, a8=Q, e8Q
  let promo = null;
  let core = token;
  const promoEq = core.match(/=([QRBNqrbn?])$/);
  if (promoEq) {
    promo = promoEq[1] === '?' ? 'qm' : promoEq[1].toLowerCase();
    core = core.slice(0, promoEq.index);
  } else if (/^[a-h](?:x[a-h])?[18][QRBN]$/.test(core)) {
    promo = core[core.length - 1].toLowerCase();
    core = core.slice(0, -1);
  }

  const destMatch = core.match(/([a-h])([1-8])$/);
  if (!destMatch) return null;
  const destC = destMatch[1].charCodeAt(0) - 97;
  const destR = 8 - Number(destMatch[2]);
  let prefix = core.slice(0, destMatch.index);

  const isCapture = prefix.includes('x');
  prefix = prefix.replace(/x/g, '');

  let pieceType = 'p';
  if (prefix.length > 0 && 'KQRBN'.includes(prefix[0])) {
    pieceType = prefix[0].toLowerCase();
    prefix = prefix.slice(1);
  } else if (prefix.startsWith('?')) {
    pieceType = 'qm';
    prefix = prefix.slice(1);
  }

  let disambFile = null;
  let disambRank = null;
  for (const ch of prefix) {
    if (ch >= 'a' && ch <= 'h') disambFile = ch.charCodeAt(0) - 97;
    else if (ch >= '1' && ch <= '8') disambRank = 8 - Number(ch);
  }

  const matches = legal.filter((m) => {
    if (m.isDrop || !m.from || !m.to) return false;
    if (m.to.r !== destR || m.to.c !== destC) return false;
    if (disambFile !== null && m.from.c !== disambFile) return false;
    if (disambRank !== null && m.from.r !== disambRank) return false;

    const code = state.board[m.from.r]?.[m.from.c];
    const actualType = code ? getPieceType(code) : null;
    if (state.variant === 'schrodinger' && isQuantumType(actualType)) {
      // Allow matching collapsed SAN symbol or '?' for Schrödinger quantum pieces
      if (pieceType === 'p' || pieceType === 'k') return false;
    } else if (actualType !== pieceType) {
      return false;
    }

    if (promo !== null) {
      if (m.promotion !== promo && !(state.variant === 'schrodinger' && m.promotion === 'qm')) {
        return false;
      }
    } else if (m.promotion !== null && m.promotion !== 'qm') {
      return false;
    }
    return true;
  });

  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    // Prefer capture match if 'x' was specified
    const capMatch = matches.find((m) => Boolean(m.captureSq) === isCapture);
    return capMatch || matches[0];
  }
  return null;
}

function parseAlgSqObj(str) {
  if (typeof str !== 'string') return null;
  const m = str.trim().toLowerCase().match(/^([a-h])([1-8])$/);
  if (!m) return null;
  return { r: 8 - Number(m[2]), c: m[1].charCodeAt(0) - 97 };
}

function replayPgnTokensOnVariant(tokens, variant, startFen, headers = {}) {
  let state;
  if (startFen) {
    const parsedFen = parseFenToState(startFen, variant);
    if (!parsedFen.ok) return parsedFen;
    state = parsedFen.state;
  } else {
    const initOpts = variant === 'secret' || variant === 'teleport' ? { ready: true } : {};
    if (variant === 'teleport') {
      const wEx = parseAlgSqObj(headers.WhiteExit);
      const bEx = parseAlgSqObj(headers.BlackExit);
      if (wEx) initOpts.whiteExitSq = wEx;
      if (bEx) initOpts.blackExitSq = bEx;
    }
    state = createInitialState(variant, initOpts);
  }
  if (variant === 'dice' && state.dice) {
    setDiceRoll(state, 6, 6);
  }

  let plies = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (
      !tok ||
      /^\d+\.+$/.test(tok) ||
      /^\.\.\.$/.test(tok) ||
      tok === '1-0' ||
      tok === '0-1' ||
      tok === '1/2-1/2' ||
      tok === '*' ||
      tok.startsWith('$')
    ) {
      continue;
    }
    // Strip inline move numbers like "1.e4" or "12...Nf6"
    const cleanTok = tok.replace(/^\d+\.+/, '');
    if (!cleanTok) continue;

    if (variant === 'dice' && state.dice && state.dice.rolled === false) {
      setDiceRoll(state, 6, 6);
    }

    const mv = resolveSanOrUciToken(state, cleanTok);
    if (!mv) {
      return {
        ok: false,
        error: `Could not apply move "${cleanTok}" at ply ${plies + 1} (${getVariantDef(variant).name}).`
      };
    }
    const next = mv.isDrop
      ? tryMakeDrop(state, mv.dropType, mv.to)
      : tryMakeMove(
          state,
          mv.from,
          mv.to,
          mv.promotion || null,
          typeof mv.isTeleport === 'boolean' ? mv.isTeleport : null
        );
    if (!next) {
      return {
        ok: false,
        error: `Illegal move "${cleanTok}" at ply ${plies + 1}.`
      };
    }
    state = next;
    if (variant === 'dice' && state.status === 'playing' && state.dice && state.dice.rolled === false) {
      setDiceRoll(state, 6, 6);
    }
    plies++;
  }

  return { ok: true, kind: 'pgn', variant, state, plies };
}

function parsePgnToState(pgnText, preferredVariant = null) {
  const raw = String(pgnText || '').trim();
  if (!raw) return { ok: false, error: 'Paste a PGN or FEN first.' };

  const headers = {};
  const headerRegex = /^\s*\[([A-Za-z0-9_]+)\s+"([^"]*)"\]\s*$/gm;
  let match;
  while ((match = headerRegex.exec(raw)) !== null) {
    headers[match[1]] = match[2];
  }

  const bodyOnly = raw.replace(/^\s*\[[^\]]+\]\s*$/gm, ' ');
  const cleaned = stripPgnCommentsAndVariations(bodyOnly);
  const tokens = cleaned.split(/\s+/).filter(Boolean);

  const headerVariant = normalizeImportedVariantName(headers.Variant || headers.Mode);
  const startFen = headers.FEN || null;
  let variant =
    headerVariant ||
    (preferredVariant && Object.prototype.hasOwnProperty.call(VARIANT_DEFS, preferredVariant)
      ? preferredVariant
      : 'standard');

  // Auto-detect Crazyhouse if any drop token like N@e5 is present and variant wasn't locked
  if (!headerVariant && !preferredVariant && tokens.some((t) => /^[PNBRQpnbrq]?@[a-h][1-8]/.test(t.replace(/^\d+\.+/, '')))) {
    variant = 'crazyhouse';
  }

  // Auto-detect Teleport Chess if any teleport token (-> or =>) is present and variant wasn't locked
  if (!headerVariant && !preferredVariant && tokens.some((t) => /^[KQRBN][a-h][1-8](?:->|=>)[a-h][1-8]/.test(t.replace(/^\d+\.+/, '')))) {
    variant = 'teleport';
  }

  // Auto-detect Rewind Chess if any rewind token (~, ~>, or <-) is present and variant wasn't locked
  if (!headerVariant && !preferredVariant && tokens.some((t) => /^[KQRBN]?[a-h][1-8]x?(?:~>|~|<-)x?[a-h][1-8]/.test(t.replace(/^\d+\.+/, '')))) {
    variant = 'rewind';
  }

  let res = replayPgnTokensOnVariant(tokens, variant, startFen, headers);
  // Smart auto-detection: if a standard PGN fails because of a self-capture (like Nbxd7), retry as Cannibal!
  if (!res.ok && !headerVariant && (!preferredVariant || preferredVariant === 'standard')) {
    const cannibalRetry = replayPgnTokensOnVariant(tokens, 'cannibal', startFen, headers);
    if (cannibalRetry.ok) {
      res = cannibalRetry;
    }
  }
  if (!res.ok) return res;

  return {
    ...res,
    headers
  };
}

function parseFenOrPgnInput(rawText, preferredVariant = null) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return { ok: false, error: 'Please paste a FEN or PGN.' };
  if (looksLikeFenString(trimmed)) {
    return parseFenToState(trimmed, preferredVariant);
  }
  return parsePgnToState(trimmed, preferredVariant);
}
