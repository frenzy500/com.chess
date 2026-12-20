'use strict';

const assert = require('assert');
const { loadAppExports, runAppInContext } = require('./load-app');

const api = loadAppExports();
const {
  VARIANT_DEFS,
  createInitialState,
  createCustomState,
  getLegalMovesForSquare,
  getAllLegalMoves,
  tryMakeMove,
  applyMove,
  assignTeleportExitSquare,
  getTeleportExitAvailability,
  getTeleporterStatusForSide,
  serializeStateForPeer,
  validateAndHydrateState,
  findBestTier2BotMove,
  pickBotTeleportExitSq,
  parseUciMoveForState,
  parsePgnToState,
  normalizeImportedVariantName,
  getBotEngineName,
  getAnalysisEngineDisplayName
} = api;

function sq(alg) {
  const c = alg.charCodeAt(0) - 97;
  const r = 8 - Number(alg[1]);
  return { r, c };
}

function emptyBoard() {
  return Array.from({ length: 8 }, () => Array(8).fill(null));
}

function makeTpState(pieces, opts = {}) {
  const b = emptyBoard();
  for (const [alg, code] of Object.entries(pieces)) {
    const p = sq(alg);
    b[p.r][p.c] = code;
  }
  const st = createCustomState({
    variant: 'teleport',
    board: b,
    turn: opts.turn || 'w',
    castling: opts.castling || { wK: false, wQ: false, bK: false, bQ: false },
    ready: true
  });
  st.status = 'playing';
  if (opts.w) {
    st.teleporters.w = {
      exitSq: opts.w.exit ? sq(opts.w.exit) : null,
      entranceSq: opts.w.entrance ? sq(opts.w.entrance) : null,
      activated: Boolean(opts.w.activated),
      picked: opts.w.picked !== undefined ? Boolean(opts.w.picked) : Boolean(opts.w.exit)
    };
  }
  if (opts.b) {
    st.teleporters.b = {
      exitSq: opts.b.exit ? sq(opts.b.exit) : null,
      entranceSq: opts.b.entrance ? sq(opts.b.entrance) : null,
      activated: Boolean(opts.b.activated),
      picked: opts.b.picked !== undefined ? Boolean(opts.b.picked) : Boolean(opts.b.exit)
    };
  }
  if (opts.halfMoveClock !== undefined) {
    st.halfMoveClock = opts.halfMoveClock;
  }
  st.positionCounts = {};
  return st;
}

console.log('Running Teleport Chess Complete Official Rules & Integration Suite...\n');

// ============================================================================
// 1. Setup: Secret Exit Square (any 1 of 64 squares, shared squares, privacy)
// ============================================================================
{
  assert(VARIANT_DEFS.teleport && VARIANT_DEFS.teleport.teleportChess === true, 'teleport registered in VARIANT_DEFS');
  assert.strictEqual(getBotEngineName('teleport', 2000), 'Apex Teleport');
  assert.strictEqual(getAnalysisEngineDisplayName('teleport'), 'Apex Teleport');

  const st = createInitialState('teleport');
  assert.strictEqual(st.status, 'teleport_pick', 'Teleport Chess begins in teleport_pick setup phase');
  assert.strictEqual(st.teleporters.w.picked, false);
  assert.strictEqual(st.teleporters.b.picked, false);

  // Both players can pick ANY square (even occupied, even the EXACT same square!)
  assert.strictEqual(assignTeleportExitSquare(st, 'w', sq('e5')), true);
  assert.strictEqual(assignTeleportExitSquare(st, 'b', sq('e5')), true);
  assert.deepStrictEqual(st.teleporters.w.exitSq, sq('e5'));
  assert.deepStrictEqual(st.teleporters.b.exitSq, sq('e5'));

  // Occupied starting square is also legal to pick (e.g. a1 where White's Rook stands)
  const stOcc = createInitialState('teleport');
  assert.strictEqual(assignTeleportExitSquare(stOcc, 'w', sq('a1')), true);
  assert.strictEqual(assignTeleportExitSquare(stOcc, 'b', sq('d8')), true);

  // Strict Anti-Cheat Wire Masking: Guest/Host NEVER receives opponent's hidden Exit Square!
  st.status = 'playing';
  const forWhite = serializeStateForPeer(st, 'w');
  const forBlack = serializeStateForPeer(st, 'b');
  assert.deepStrictEqual(forWhite.teleporters.w.exitSq, sq('e5'), 'White sees own hidden Exit');
  assert.strictEqual(forWhite.teleporters.b.exitSq, null, 'White MUST NOT receive Black hidden Exit over wire');
  assert.strictEqual(forWhite.teleporters.b.picked, true, 'White still knows Black picked');
  assert.deepStrictEqual(forBlack.teleporters.b.exitSq, sq('e5'), 'Black sees own hidden Exit');
  assert.strictEqual(forBlack.teleporters.w.exitSq, null, 'Black MUST NOT receive White hidden Exit over wire');

  const hydratedW = validateAndHydrateState(forWhite);
  assert(hydratedW, 'Masked Teleport state hydrates cleanly');
  assert.deepStrictEqual(hydratedW.teleporters.w.exitSq, sq('e5'));
  assert.strictEqual(hydratedW.teleporters.b.exitSq, null);

  console.log('1. PASS: Setup (any 1 of 64 squares, shared exits) & strict P2P anti-cheat masking verified!');
}

// ============================================================================
// 2. First Teleport Activation, No Pawns, No Same-Square & Ambiguity Choice
// ============================================================================
{
  const st = createInitialState('teleport', {
    ready: true,
    whiteExitSq: sq('f3'),
    blackExitSq: sq('c6')
  });

  // Pawns CANNOT teleport (Rule 4)
  const pawnMoves = getLegalMovesForSquare(st, sq('e2').r, sq('e2').c);
  assert(!pawnMoves.some((m) => m.isTeleport), 'Pawns can never teleport');

  // Non-pawn (Queen on d1) CAN First-Teleport directly to secret exit f3!
  const qMoves = getLegalMovesForSquare(st, sq('d1').r, sq('d1').c);
  const qTp = qMoves.find((m) => m.isTeleport && m.to.r === sq('f3').r && m.to.c === sq('f3').c);
  assert(qTp, 'Queen on d1 can First-Teleport to hidden exit f3');

  // Ambiguous overlap on First Teleport: Knight on g1 can reach f3 NORMALLY OR via FIRST TELEPORT!
  const nMoves = getLegalMovesForSquare(st, sq('g1').r, sq('g1').c).filter(
    (m) => m.to.r === sq('f3').r && m.to.c === sq('f3').c
  );
  assert.strictEqual(nMoves.length, 2, 'Ng1->f3 exposes BOTH normal move and First Teleport before activation');
  assert(nMoves.some((m) => !m.isTeleport) && nMoves.some((m) => m.isTeleport));

  // Choosing normal move (preferTeleport = false) keeps teleporter hidden!
  const afterNormal = tryMakeMove(st, sq('g1'), sq('f3'), null, false);
  assert(afterNormal, 'Normal move to secret exit succeeds');
  assert.strictEqual(afterNormal.teleporters.w.activated, false, 'Normal move onto secret exit does NOT activate portal');
  assert.strictEqual(afterNormal.teleporters.w.entranceSq, null);

  // Piece already standing ON exitSq cannot teleport onto itself (Rule 2: "other than your Exit Square")
  afterNormal.turn = 'w';
  const onExitMoves = getLegalMovesForSquare(afterNormal, sq('f3').r, sq('f3').c);
  assert(!onExitMoves.some((m) => m.isTeleport), 'Piece already on Exit Square cannot teleport to itself');

  // Choosing teleport (preferTeleport = true) permanently activates g1 -> f3!
  const afterTp = tryMakeMove(st, sq('g1'), sq('f3'), null, true);
  assert(afterTp, 'First Teleport move succeeds');
  assert.strictEqual(afterTp.teleporters.w.activated, true, 'First Teleport activates permanent portal');
  assert.deepStrictEqual(afterTp.teleporters.w.entranceSq, sq('g1'), 'Entrance permanently locked to g1');
  assert.deepStrictEqual(afterTp.teleporters.w.exitSq, sq('f3'), 'Exit stays f3');
  assert.strictEqual(afterTp.board[sq('g1').r][sq('g1').c], null);
  assert.strictEqual(afterTp.board[sq('f3').r][sq('f3').c], 'wn');
  assert.strictEqual(afterTp.moveHistory[0], 'Ng1->f3');

  // Once activated, Black CAN now see White's portal over the wire!
  const forBlackAfter = serializeStateForPeer(afterTp, 'b');
  assert.strictEqual(forBlackAfter.teleporters.w.activated, true);
  assert.deepStrictEqual(forBlackAfter.teleporters.w.entranceSq, sq('g1'));
  assert.deepStrictEqual(forBlackAfter.teleporters.w.exitSq, sq('f3'));

  console.log('2. PASS: First Teleport activation, pawn restriction, same-square block & move-vs-teleport choice verified!');
}

// ============================================================================
// 3. Active 1-Way Teleporter: Standing on Entrance, Pass-Through & Friendly Swaps
// ============================================================================
{
  // Spec Rule 3 example: teleporter a1 -> a8, Rook on b1, friendly Knight on a8!
  const st = makeTpState(
    {
      e1: 'wk',
      h8: 'bk',
      b1: 'wr',
      a8: 'wn'
    },
    {
      turn: 'w',
      w: { entrance: 'a1', exit: 'a8', activated: true }
    }
  );

  // Rook on b1 has BOTH normal move to a1 AND direct 1-turn swap teleport to a8!
  const rMoves = getLegalMovesForSquare(st, sq('b1').r, sq('b1').c);
  const toA1 = rMoves.find((m) => !m.isTeleport && m.to.r === sq('a1').r && m.to.c === sq('a1').c);
  const swapToA8 = rMoves.find((m) => m.isTeleport && m.to.r === sq('a8').r && m.to.c === sq('a8').c);
  assert(toA1, 'Rook on b1 retains optional normal move to empty Entrance a1');
  assert(swapToA8 && swapToA8.isTeleportSwap, 'Rook on b1 can directly teleport through empty a1 & swap with Knight on a8');

  const afterSwap = applyMove(st, swapToA8);
  assert.strictEqual(afterSwap.board[sq('a8').r][sq('a8').c], 'wr', 'Rook lands on Exit a8');
  assert.strictEqual(afterSwap.board[sq('a1').r][sq('a1').c], 'wn', 'Swapped Knight moves to Entrance a1');
  assert.strictEqual(afterSwap.board[sq('b1').r][sq('b1').c], null, 'Original square b1 is now empty');
  assert.strictEqual(afterSwap.moveHistory[0], 'Rb1=>a8+');

  // Strictly 1-way: Rook now on Exit a8 CANNOT teleport back to Entrance a1!
  afterSwap.turn = 'w';
  const backMoves = getLegalMovesForSquare(afterSwap, sq('a8').r, sq('a8').c);
  assert(!backMoves.some((m) => m.isTeleport), 'Teleporter is strictly 1-way (never Exit -> Entrance)');

  // Standing on Entrance: Knight now on a1 CAN teleport straight to a8 (swapping with Rook!) OR move normally!
  const kMoves = getLegalMovesForSquare(afterSwap, sq('a1').r, sq('a1').c);
  const kSwap = kMoves.find((m) => m.isTeleport && m.to.r === sq('a8').r && m.to.c === sq('a8').c);
  assert(kSwap && kSwap.isTeleportSwap, 'Piece already on Entrance a1 can swap directly to Exit a8');
  const afterBackSwap = applyMove(afterSwap, kSwap);
  assert.strictEqual(afterBackSwap.board[sq('a8').r][sq('a8').c], 'wn');
  assert.strictEqual(afterBackSwap.board[sq('a1').r][sq('a1').c], 'wr');

  // Black CANNOT use White's active teleporter!
  const stOpp = makeTpState(
    { e1: 'wk', h8: 'bk', a1: 'br' },
    { turn: 'b', w: { entrance: 'a1', exit: 'a8', activated: true }, b: { exit: 'd5', activated: false } }
  );
  const brMoves = getLegalMovesForSquare(stOpp, sq('a1').r, sq('a1').c);
  assert(!brMoves.some((m) => m.isTeleport && m.to.r === sq('a8').r && m.to.c === sq('a8').c), 'Black cannot use White portal');

  console.log('3. PASS: Strictly 1-way active portal, pass-through, friendly swap & owner-exclusivity verified!');
}

// ============================================================================
// 4. Blocking, Captures & Pawn Restrictions (Rule 4)
// ============================================================================
{
  // Own pawn on Exit blocks teleporting
  const stPawnExit = makeTpState(
    { e1: 'wk', h8: 'bk', a1: 'wr', a8: 'wp' },
    { turn: 'w', w: { entrance: 'a1', exit: 'a8', activated: true } }
  );
  assert.strictEqual(getTeleportExitAvailability(stPawnExit, 'w').allowed, false);
  assert.strictEqual(getTeleporterStatusForSide(stPawnExit, 'w').status, 'blocked');
  assert(!getLegalMovesForSquare(stPawnExit, sq('a1').r, sq('a1').c).some((m) => m.isTeleport), 'Own pawn on Exit blocks teleport');

  // Enemy piece on Exit blocks teleporting (no capture via teleport!)
  const stEnemyExit = makeTpState(
    { e1: 'wk', h8: 'bk', a1: 'wr', a8: 'bn' },
    { turn: 'w', w: { entrance: 'a1', exit: 'a8', activated: true } }
  );
  assert(!getLegalMovesForSquare(stEnemyExit, sq('a1').r, sq('a1').c).some((m) => m.isTeleport), 'Enemy piece on Exit blocks teleport (no capture via teleport)');

  // Spec Rule 4 example: Enemy Rook sits on a1 (White's Entrance), White Rook on b1:
  // White CAN capture enemy Rook on a1 normally, staying on a1, and CANNOT teleport to a8!
  const stEnemyEnt = makeTpState(
    { e1: 'wk', h8: 'bk', a1: 'br', b1: 'wr' },
    { turn: 'w', w: { entrance: 'a1', exit: 'a8', activated: true } }
  );
  assert.strictEqual(getTeleporterStatusForSide(stEnemyEnt, 'w').status, 'blocked');
  const b1Moves = getLegalMovesForSquare(stEnemyEnt, sq('b1').r, sq('b1').c);
  assert(b1Moves.some((m) => !m.isTeleport && m.to.r === sq('a1').r && m.to.c === sq('a1').c && m.captureSq), 'White can still capture enemy Rook on a1 normally');
  assert(!b1Moves.some((m) => m.isTeleport), 'Cannot capture on Entrance and teleport on same turn');

  // Friendly pawn moving onto empty Entrance CANNOT teleport through it!
  const stPawnThrough = makeTpState(
    { e1: 'wk', h8: 'bk', a2: 'wp' },
    { turn: 'w', w: { entrance: 'a3', exit: 'h6', activated: true } }
  );
  assert(!getLegalMovesForSquare(stPawnThrough, sq('a2').r, sq('a2').c).some((m) => m.isTeleport), 'Pawn moving onto empty Entrance cannot teleport');

  console.log('4. PASS: Pawn blocks, enemy Entrance/Exit blocks & no-capture-via-teleport verified!');
}

// ============================================================================
// 5. Castling Rights, Check Safety, King Pass-Through & Escaping "Checkmate"
// ============================================================================
{
  // Castling rights revoked when Rook or King teleports OR is swapped!
  const stCastle = makeTpState(
    { e1: 'wk', h1: 'wr', a1: 'wr', e8: 'bk' },
    {
      turn: 'w',
      castling: { wK: true, wQ: true, bK: false, bQ: false },
      w: { exit: 'h1', activated: false }
    }
  );
  // Swap Queen-side Rook a1 onto King-side Rook h1 via First Teleport!
  const afterRookSwap = tryMakeMove(stCastle, sq('a1'), sq('h1'), null, true);
  assert(afterRookSwap, 'a1 Rook swaps with h1 Rook');
  assert.strictEqual(afterRookSwap.castling.wQ, false, 'Teleported a1 Rook loses wQ castling right');
  assert.strictEqual(afterRookSwap.castling.wK, false, 'Swapped h1 Rook loses wK castling right');

  // King teleport revokes both castling rights
  const stKingCastle = makeTpState(
    { e1: 'wk', h1: 'wr', a1: 'wr', e8: 'bk' },
    {
      turn: 'w',
      castling: { wK: true, wQ: true, bK: false, bQ: false },
      w: { exit: 'd4', activated: false }
    }
  );
  const afterKingTp = tryMakeMove(stKingCastle, sq('e1'), sq('d4'), null, true);
  assert.strictEqual(afterKingTp.castling.wK, false);
  assert.strictEqual(afterKingTp.castling.wQ, false);

  // Rule 5: King standing on Entrance / First Teleport CAN teleport out of check!
  const stEscapeCheck = makeTpState(
    { e1: 'wk', e8: 'br', d8: 'br', f8: 'br', a8: 'bk' },
    {
      turn: 'w',
      w: { exit: 'h4', activated: false }
    }
  );
  // Normally d1/f1/d2/e2/f2 are ALL attacked by the three Rooks -> looks like standard checkmate!
  const kMoves = getLegalMovesForSquare(stEscapeCheck, sq('e1').r, sq('e1').c);
  assert(kMoves.some((m) => m.isTeleport && m.to.r === sq('h4').r && m.to.c === sq('h4').c), 'King escapes apparent checkmate via hidden First Teleport');

  // Verify delivering apparent "checkmate" is NOT checkmate when defender has a hidden teleport escape!
  const stBeforeMate = makeTpState(
    { e1: 'wk', d8: 'br', f8: 'br', e7: 'br', a8: 'bk' },
    {
      turn: 'b',
      w: { exit: 'h4', activated: false },
      b: { exit: 'a2', activated: false }
    }
  );
  // Black moves Re7->e2+ (would be mate in standard chess, but White has hidden exit h4!)
  const afterApparentMate = tryMakeMove(stBeforeMate, sq('e7'), sq('e2'));
  assert.strictEqual(afterApparentMate.status, 'playing', 'Position is NOT checkmate because defender can First-Teleport King out of check!');
  assert.strictEqual(afterApparentMate.inCheck, true);

  // Rule 5: King passing THROUGH an empty Entrance CANNOT do so if enemy attacks Entrance OR Exit!
  const stPassAttackedEnt = makeTpState(
    { e1: 'wk', d8: 'br', h8: 'bk' },
    {
      turn: 'w',
      w: { entrance: 'd1', exit: 'h4', activated: true }
    }
  );
  // d1 is attacked by Black Rook on d8 -> King on e1 CANNOT pass through d1 to reach safe h4!
  const kPassEnt = getLegalMovesForSquare(stPassAttackedEnt, sq('e1').r, sq('e1').c);
  assert(!kPassEnt.some((m) => m.isTeleport), 'King cannot pass through attacked Entrance d1');

  // X-ray edge case: King on e1 currently shields d1 from Black Rook on h1 -> when King steps onto d1, h1 Rook attacks d1!
  const stPassXrayEnt = makeTpState(
    { e1: 'wk', h1: 'br', a8: 'bk' },
    {
      turn: 'w',
      w: { entrance: 'd1', exit: 'a4', activated: true }
    }
  );
  const kXray = getLegalMovesForSquare(stPassXrayEnt, sq('e1').r, sq('e1').c);
  assert(!kXray.some((m) => m.isTeleport), 'King cannot pass through d1 when leaving e1 exposes d1 to h1 Rook attack!');

  // King passing through SAFE empty Entrance d1 to SAFE Exit h4 IS allowed!
  const stPassSafe = makeTpState(
    { e1: 'wk', a8: 'bk' },
    {
      turn: 'w',
      w: { entrance: 'd1', exit: 'h4', activated: true }
    }
  );
  const kSafePass = getLegalMovesForSquare(stPassSafe, sq('e1').r, sq('e1').c);
  assert(kSafePass.some((m) => m.isTeleport && m.to.r === sq('h4').r && m.to.c === sq('h4').c), 'King can pass through safe empty Entrance to safe Exit');

  // King cannot teleport into attacked Exit square!
  const stExitAttacked = makeTpState(
    { e1: 'wk', h8: 'br', a8: 'bk' },
    {
      turn: 'w',
      w: { entrance: 'd1', exit: 'h4', activated: true }
    }
  );
  assert(!getLegalMovesForSquare(stExitAttacked, sq('e1').r, sq('e1').c).some((m) => m.isTeleport), 'King cannot teleport into attacked Exit square');

  // Stalemate avoidance: King boxed in with 0 normal moves, but has a legal teleport -> NOT stalemate!
  const stNoStale = makeTpState(
    { h1: 'wk', f2: 'bq', g3: 'bk' },
    {
      turn: 'b',
      w: { exit: 'a8', activated: false },
      b: { exit: 'a2', activated: false }
    }
  );
  // Black moves Queen f2 -> g2? Wait: g2 checks h1. Let's move f2 -> f3? Let's place Queen on e2 -> f2?
  // Direct test: Black moves g3->g3? Let's start with Queen on e2 -> g2 is check; instead Queen on e3 -> f2 leaves h1 stalemated normally, EXCEPT White can teleport h1->a8!
  const stBeforeStale = makeTpState(
    { h1: 'wk', e3: 'bq', f3: 'bk' },
    {
      turn: 'b',
      w: { exit: 'a8', activated: false },
      b: { exit: 'a2', activated: false }
    }
  );
  const afterStaleTrap = tryMakeMove(stBeforeStale, sq('e3'), sq('f2'));
  assert.strictEqual(afterStaleTrap.status, 'playing', 'NOT stalemate because White King can still legally teleport h1->a8!');

  console.log('5. PASS: Castling revocation, King check/pass-through X-ray safety & checkmate/stalemate escape verified!');
}

// ============================================================================
// 6. Draws: True Stalemate, 50-Move Clock & Teleporter-Aware 3-Fold Repetition
// ============================================================================
{
  // True stalemate when Exit is blocked (e.g. enemy Queen on f2 AND enemy Rook on a8 blocking White's exit)
  const stTrueStale = makeTpState(
    { h1: 'wk', e3: 'bq', f3: 'bk', a8: 'br' },
    {
      turn: 'b',
      w: { exit: 'a8', activated: false },
      b: { exit: 'a2', activated: false }
    }
  );
  const afterTrueStale = tryMakeMove(stTrueStale, sq('e3'), sq('f2'));
  assert.strictEqual(afterTrueStale.status, 'stalemate', 'True stalemate triggers when both normal moves AND teleports are unavailable');

  // 50-move rule: teleport increments halfMoveClock -> hitting 100 draws!
  const st50 = makeTpState(
    { e1: 'wk', a1: 'wr', h8: 'bk' },
    {
      turn: 'w',
      halfMoveClock: 99,
      w: { entrance: 'a1', exit: 'd6', activated: true }
    }
  );
  const after50 = tryMakeMove(st50, sq('a1'), sq('d6'), null, true);
  assert.strictEqual(after50.halfMoveClock, 100);
  assert.strictEqual(after50.status, 'draw_50', '50-move rule counts teleports and triggers draw at 100 half-moves');

  // Threefold repetition includes teleporter state (Rule 6):
  // Moving Knight back and forth repeats board + identical teleporter state 3x -> draw_repetition!
  let stRep = makeTpState(
    { e1: 'wk', b1: 'wn', h8: 'bk', g8: 'bn' },
    {
      turn: 'w',
      w: { exit: 'd5', activated: false },
      b: { exit: 'd4', activated: false }
    }
  );
  stRep.positionCounts = {};
  // Play 1. Nc3 (1st) Nf6 2. Nb1 Ng8 3. Nc3 (2nd) Nf6 4. Nb1 Ng8 5. Nc3 (3rd -> draw_repetition!)
  stRep = tryMakeMove(stRep, sq('b1'), sq('c3'));
  stRep = tryMakeMove(stRep, sq('g8'), sq('f6'));
  stRep = tryMakeMove(stRep, sq('c3'), sq('b1'));
  stRep = tryMakeMove(stRep, sq('f6'), sq('g8'));
  assert.strictEqual(stRep.status, 'playing');
  stRep = tryMakeMove(stRep, sq('b1'), sq('c3'));
  stRep = tryMakeMove(stRep, sq('g8'), sq('f6'));
  stRep = tryMakeMove(stRep, sq('c3'), sq('b1'));
  stRep = tryMakeMove(stRep, sq('f6'), sq('g8'));
  assert.strictEqual(stRep.status, 'playing');
  stRep = tryMakeMove(stRep, sq('b1'), sq('c3'));
  assert.strictEqual(stRep.status, 'draw_repetition', 'Threefold repetition with identical teleporter state draws');

  // Activating teleporter changes the position key even on the EXACT same board layout!
  let stRepDiff = makeTpState(
    { e1: 'wk', b1: 'wn', h8: 'bk', g8: 'bn' },
    {
      turn: 'w',
      w: { exit: 'c3', activated: false },
      b: { exit: 'd4', activated: false }
    }
  );
  stRepDiff.positionCounts = {};
  stRepDiff = tryMakeMove(stRepDiff, sq('b1'), sq('c3'), null, false); // normal move (unactivated #1)
  stRepDiff = tryMakeMove(stRepDiff, sq('g8'), sq('f6'));
  stRepDiff = tryMakeMove(stRepDiff, sq('c3'), sq('b1'));
  stRepDiff = tryMakeMove(stRepDiff, sq('f6'), sq('g8'));
  stRepDiff = tryMakeMove(stRepDiff, sq('b1'), sq('c3'), null, false); // normal move (unactivated #2)
  stRepDiff = tryMakeMove(stRepDiff, sq('g8'), sq('f6'));
  stRepDiff = tryMakeMove(stRepDiff, sq('c3'), sq('b1'));
  stRepDiff = tryMakeMove(stRepDiff, sq('f6'), sq('g8'));
  // Now reach exact same board via First Teleport (b1->c3 activates portal -> DIFFERENT teleporter state!)
  stRepDiff = tryMakeMove(stRepDiff, sq('b1'), sq('c3'), null, true);
  assert.strictEqual(stRepDiff.teleporters.w.activated, true);
  assert.strictEqual(
    stRepDiff.status,
    'playing',
    'Same board with newly activated portal MUST NOT trigger threefold repetition of unactivated state!'
  );

  console.log('6. PASS: True stalemate, 50-move rule & teleporter-aware threefold repetition verified!');
}

// ============================================================================
// 7. Bot Engine, UCI Teleport Suffix & PGN Import/Export Round-Trip
// ============================================================================
{
  assert.strictEqual(normalizeImportedVariantName('Teleport Chess'), 'teleport');
  assert.strictEqual(normalizeImportedVariantName('teleport'), 'teleport');

  // Bot picks valid exit square
  const initTp = createInitialState('teleport');
  const botSq = pickBotTeleportExitSq(initTp, 'b');
  assert(botSq && botSq.r >= 0 && botSq.r <= 7 && botSq.c >= 0 && botSq.c <= 7, 'Bot picks valid Exit Square');

  // Bot finds a winning Teleport Mate-in-1 (Queen teleports past own pawn to deliver checkmate!)
  const mateTp = makeTpState(
    { g1: 'wk', a1: 'wq', a2: 'wp', h8: 'bk', g7: 'bp', h7: 'bp' },
    {
      turn: 'w',
      w: { entrance: 'a1', exit: 'e8', activated: true },
      b: { entrance: 'c5', exit: 'a3', activated: true }
    }
  );
  const res = findBestTier2BotMove(mateTp, 'w', { elo: 3200, timeBudgetMs: 350, multiPv: 3 });
  assert(res && res.move, 'Bot returned a legal move in Teleport Chess');
  assert.strictEqual(res.move.isTeleport, true, 'Bot found the Mate-in-1 Teleport Qa1->e8#!');
  assert.deepStrictEqual(res.move.to, sq('e8'));
  assert(Array.isArray(res.cands) && res.cands.length >= 1, 'MultiPV returns cands array for Analysis Mode');
  assert(res.cands[0].uci.endsWith('t'), 'Teleport UCI string carries trailing "t" marker');

  // UCI round-trip distinguishes normal move vs teleport move cleanly
  const ambig = createInitialState('teleport', { ready: true, whiteExitSq: sq('f3'), blackExitSq: sq('c6') });
  const parsedNormal = parseUciMoveForState('g1f3', ambig);
  const parsedTp = parseUciMoveForState('g1f3t', ambig);
  assert(parsedNormal && !parsedNormal.isTeleport, 'g1f3 parses as normal Knight move');
  assert(parsedTp && parsedTp.isTeleport, 'g1f3t parses as First Teleport');

  // PGN import with [Variant "Teleport Chess"] + [WhiteExit] + teleport SAN tokens (-> and =>)
  const samplePgn = `[Variant "Teleport Chess"]
[WhiteExit "f3"]
[BlackExit "c6"]

1. Qd1->f3 Nb8->c6 2. e4 e5 *`;
  const imported = parsePgnToState(samplePgn);
  assert.strictEqual(imported.ok, true, `Teleport PGN import succeeded: ${imported.error || ''}`);
  assert.strictEqual(imported.variant, 'teleport');
  assert.strictEqual(imported.plies, 4);
  assert.strictEqual(imported.state.teleporters.w.activated, true);
  assert.deepStrictEqual(imported.state.teleporters.w.entranceSq, sq('d1'));
  assert.deepStrictEqual(imported.state.teleporters.w.exitSq, sq('f3'));
  assert.strictEqual(imported.state.teleporters.b.activated, true);
  assert.deepStrictEqual(imported.state.teleporters.b.entranceSq, sq('b8'));
  assert.deepStrictEqual(imported.state.teleporters.b.exitSq, sq('c6'));

  console.log('7. PASS: Apex Teleport Bot mate-in-1 search, UCI "t" disambiguation & PGN import verified!');
}

// ============================================================================
// 8. End-to-End Online Host <-> Guest P2P Setup, Masking & Disambiguated Warp
// ============================================================================
{
  function makeOnlineTab(role, sendOut) {
    const elements = new Map();
    const makeEl = (id) => {
      const classes = new Set();
      return {
        id,
        value: '',
        textContent: '',
        disabled: false,
        dataset: {},
        style: {},
        children: [],
        classList: {
          add: (...c) => c.forEach((x) => classes.add(x)),
          remove: (...c) => c.forEach((x) => classes.delete(x)),
          toggle: (c, f) =>
            f === undefined
              ? classes.has(c)
                ? classes.delete(c)
                : classes.add(c)
              : f
                ? classes.add(c)
                : classes.delete(c),
          contains: (c) => classes.has(c)
        },
        appendChild(ch) { this.children.push(ch); return ch; },
        append(...nodes) { this.children.push(...nodes); },
        removeChild(ch) { this.children = this.children.filter((x) => x !== ch); },
        replaceChildren(...nodes) { this.children = [...nodes]; },
        setAttribute() {},
        getAttribute() { return null; },
        addEventListener() {},
        getBoundingClientRect() { return { left: 0, top: 0, width: 400, height: 400 }; },
        querySelector() { return null; },
        querySelectorAll() { return []; }
      };
    };
    const sandbox = {
      console,
      setTimeout: (fn) => { return { unref() {} }; },
      clearTimeout() {},
      setInterval: () => ({ unref() {} }),
      clearInterval() {},
      URL,
      URLSearchParams,
      performance: { now: () => 1000 },
      navigator: {},
      window: {
        location: { search: '', href: 'https://frenzy500.github.io/com.chess/' },
        addEventListener() {},
        matchMedia: () => ({ matches: false })
      },
      document: {
        readyState: 'complete',
        body: makeEl('body'),
        documentElement: { setAttribute() {} },
        getElementById(id) {
          if (!elements.has(id)) elements.set(id, makeEl(id));
          return elements.get(id);
        },
        createElement(t) { return makeEl(t); },
        createElementNS(_ns, t) { return makeEl(t); },
        createDocumentFragment() { return makeEl('frag'); },
        querySelectorAll() { return []; },
        addEventListener() {}
      },
      module: { exports: {} },
      exports: {}
    };
    sandbox.window.document = sandbox.document;
    runAppInContext(
      sandbox,
      `
      net.mode = 'online';
      net.role = '${role}';
      net.myColor = '${role === 'host' ? 'w' : 'b'}';
      net.currentMatchId = 'tp_match_1';
      net.conn = { open: true, send: (pkt) => globalThis.__sendOut(JSON.parse(JSON.stringify(pkt))) };
      globalThis.__api = {
        startHostTeleport: () => {
          setupConfig.variant = 'teleport';
          setupConfig.timed = true;
          setupConfig.minutes = 5;
          setupConfig.incrementSec = 3;
          setupConfig.sidePref = 'w';
          startNewMatchAsHost(false);
        },
        receive: (pkt) => {
          if (net.role === 'host') handleHostIncomingData(pkt);
          else handleGuestIncomingData(pkt);
        },
        hostPick: (s) => {
          assignTeleportExitSquare(gameState, 'w', s);
          if (gameState.teleporters.w.picked && gameState.teleporters.b.picked) {
            gameState.status = 'playing';
            clockState.running = clockState.timed;
          }
          broadcastHostState();
        },
        guestPick: (s) => {
          sendPacket(net.conn, { type: 'teleport_pick', sq: s });
          gameState.teleporters.b.picked = true;
          gameState.teleporters.b.exitSq = s;
        },
        move: (f, t, tp) => submitPlayerMove(f, t, null, false, false, tp),
        getState: () => gameState,
        getClock: () => clockState
      };
      `
    );
    sandbox.__sendOut = sendOut;
    return sandbox.__api;
  }

  let hostApi = null;
  let guestApi = null;
  const hostPacketsToGuest = [];
  hostApi = makeOnlineTab('host', (pkt) => {
    hostPacketsToGuest.push(pkt);
    if (guestApi) guestApi.receive(pkt);
  });
  guestApi = makeOnlineTab('guest', (pkt) => {
    if (hostApi) hostApi.receive(pkt);
  });

  hostApi.startHostTeleport();
  assert.strictEqual(hostApi.getState().status, 'teleport_pick', 'Host starts in teleport_pick');
  assert.strictEqual(hostApi.getClock().running, false, 'Clocks stay paused during teleport_pick');
  assert.strictEqual(guestApi.getState().status, 'teleport_pick', 'Guest hydrated teleport_pick');

  // Host picks f3 secretly; Guest must NOT see f3 over the wire!
  hostApi.hostPick(sq('f3'));
  assert.strictEqual(guestApi.getState().teleporters.w.picked, true, 'Guest sees White picked');
  assert.strictEqual(guestApi.getState().teleporters.w.exitSq, null, 'Wire masked White secret Exit from Guest!');
  assert.strictEqual(hostApi.getState().status, 'teleport_pick', 'Still waiting for Guest pick');

  // Guest picks c6 secretly -> game automatically enters playing & starts clocks!
  guestApi.guestPick(sq('c6'));
  assert.strictEqual(hostApi.getState().status, 'playing', 'Both picked -> match starts!');
  assert.strictEqual(hostApi.getClock().running, true, 'Clocks resume once both exits picked');
  assert.strictEqual(guestApi.getState().status, 'playing', 'Guest transitioned to playing');
  assert.strictEqual(guestApi.getState().teleporters.w.exitSq, null, 'White exit STILL hidden from Guest after pick!');
  assert.deepStrictEqual({ ...guestApi.getState().teleporters.b.exitSq }, sq('c6'), 'Guest retains own exit c6');

  // Host plays NORMAL Ng1-f3 (preferTeleport = false) -> White portal remains hidden!
  hostApi.move(sq('g1'), sq('f3'), false);
  assert.strictEqual(hostApi.getState().teleporters.w.activated, false);
  assert.strictEqual(guestApi.getState().teleporters.w.activated, false);
  assert.strictEqual(guestApi.getState().teleporters.w.exitSq, null, 'White exit STILL hidden after normal move onto it!');

  // Guest plays FIRST TELEPORT Nb8->c6 (isTeleport: true) -> Host honors isTeleport=true & both reveal Black portal b8->c6!
  guestApi.move(sq('b8'), sq('c6'), true);
  assert.strictEqual(hostApi.getState().teleporters.b.activated, true, 'Host honored Guest isTeleport=true!');
  assert.deepStrictEqual({ ...hostApi.getState().teleporters.b.entranceSq }, sq('b8'));
  assert.deepStrictEqual({ ...hostApi.getState().teleporters.b.exitSq }, sq('c6'));
  assert.strictEqual(hostApi.getState().moveHistory[1], 'Nb8->c6');
  assert.strictEqual(guestApi.getState().moveHistory[1], 'Nb8->c6');

  console.log('8. PASS: End-to-end Online Host <-> Guest P2P pick, anti-cheat masking & ambiguous First-Teleport sync verified!');
}

// ============================================================================
// 9. Dynamic 64-Square Exit Solver & Top-10 Variety Picker
// ============================================================================
{
  const { evaluateAllTeleportExitSquares } = api;
  const st = createInitialState('teleport');

  const rankedW = evaluateAllTeleportExitSquares(st, 'w');
  const rankedB = evaluateAllTeleportExitSquares(st, 'b');
  assert.strictEqual(rankedW.length, 64, 'Evaluates all 64 squares for White');
  assert.strictEqual(rankedB.length, 64, 'Evaluates all 64 squares for Black');
  for (let i = 1; i < rankedW.length; i++) {
    assert(rankedW[i - 1].score >= rankedW[i].score, 'White exit squares strictly sorted descending by score');
  }
  const top10WKeys = new Set(rankedW.slice(0, 10).map((x) => `${x.sq.r},${x.sq.c}`));
  const top10BKeys = new Set(rankedB.slice(0, 10).map((x) => `${x.sq.r},${x.sq.c}`));

  // Pick 25 times with deterministic PRNG: MUST stay within Top-10, NEVER repeat back-to-back, and hit >= 5 distinct squares!
  let seed = 42;
  const detRng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const seenW = new Set();
  let prevKey = '';
  for (let i = 0; i < 25; i++) {
    const pick = pickBotTeleportExitSq(st, 'w', detRng);
    const k = `${pick.r},${pick.c}`;
    assert(top10WKeys.has(k), `Bot pick ${k} must belong to Top-10 ranked exit squares`);
    assert.notStrictEqual(k, prevKey, 'Bot must never repeat the exact same exit square back-to-back');
    prevKey = k;
    seenW.add(k);
  }
  assert(seenW.size >= 5, `Expected strong Top-10 variety (>=5 distinct squares in 25 picks), got ${seenW.size}`);

  const seenB = new Set();
  let prevB = '';
  for (let i = 0; i < 25; i++) {
    const pick = pickBotTeleportExitSq(st, 'b', detRng);
    const k = `${pick.r},${pick.c}`;
    assert(top10BKeys.has(k), `Black bot pick ${k} must belong to Black Top-10`);
    assert.notStrictEqual(k, prevB, 'Black bot must never repeat back-to-back');
    prevB = k;
    seenB.add(k);
  }
  assert(seenB.size >= 5, `Expected Black Top-10 variety >=5, got ${seenB.size}`);

  console.log(`9. PASS: Dynamic 64-square Teleport Exit solver verified (White ${seenW.size}/10, Black ${seenB.size}/10 distinct picks)!`);
}

console.log('\nALL TELEPORT CHESS TESTS PASSED!');
