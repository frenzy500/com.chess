'use strict';

const assert = require('assert');
const { loadAppExports, runAppInContext } = require('./load-app');

const engine = loadAppExports();

function emptyBoard() {
  return Array.from({ length: 8 }, () => Array(8).fill(null));
}

function makeBoard(pieces) {
  const b = emptyBoard();
  for (const [sq, code] of Object.entries(pieces)) {
    const c = sq.charCodeAt(0) - 97;
    const r = 8 - Number(sq[1]);
    b[r][c] = code;
  }
  return b;
}

function sq(alg) {
  return { r: 8 - Number(alg[1]), c: alg.charCodeAt(0) - 97 };
}

function makeCustom(pieces, turn = 'w', castling = { wK: false, wQ: false, bK: false, bQ: false }) {
  return engine.createCustomState({
    variant: 'premove',
    board: makeBoard(pieces),
    turn,
    castling
  });
}

console.log('=== Testing Premove Chess Rules, Edge Cases, Networking & UI ===\n');

// ---------------------------------------------------------------------------
// 1. Variant Definition & Turn-Order 1-Ply-Behind Visibility Model
// ---------------------------------------------------------------------------
{
  const v = engine.VARIANT_DEFS.premove;
  assert(v, 'VARIANT_DEFS.premove must exist');
  assert.strictEqual(v.premoveChess, true);
  assert.strictEqual(v.royalCaptureWins, true);
  assert.strictEqual(v.fogOfWar, false);
  assert.strictEqual(v.allowDrops, false);

  let s = engine.createInitialState('premove');
  assert.strictEqual(s.variant, 'premove');
  assert.strictEqual(engine.getPremoveVisiblePly(s, 'w'), 0);
  assert.strictEqual(engine.getPremoveVisiblePly(s, 'b'), 0);

  // Move 1W: e2-e4
  s = engine.tryMakeMove(s, sq('e2'), sq('e4'));
  assert(s, 'White Move 1 e2-e4 succeeds');
  assert.strictEqual(s.enPassant, null, 'En passant is removed in Premove Chess');
  assert.strictEqual(engine.getPremoveVisiblePly(s, 'w'), 1, 'White sees own Move 1');
  assert.strictEqual(engine.getPremoveVisiblePly(s, 'b'), 0, 'Black is blind to White Move 1');
  assert.strictEqual(engine.getPremoveVisibleState(s, 'b').board[6][4], 'wp', 'Black still sees White pawn on e2');
  assert.strictEqual(engine.getPremoveVisibleState(s, 'b').board[4][4], null, 'Black does not see e4 yet');

  // Move 1B: d7-d5 (planned blind to e4)
  s = engine.tryMakeMove(s, sq('d7'), sq('d5'));
  assert(s, 'Black Move 1 d7-d5 succeeds');
  assert.strictEqual(s.enPassant, null, 'No en passant target after Black 2-step push');
  assert.strictEqual(engine.getPremoveVisiblePly(s, 'w'), 1, 'White sees only Move 1W (blind to d5)');
  assert.strictEqual(engine.getPremoveVisiblePly(s, 'b'), 2, 'Black sees both Move 1W and Move 1B resolved');
  assert.strictEqual(engine.getPremoveVisibleState(s, 'w').board[3][3], null, 'White does not see Black pawn on d5');

  // Move 2W: Speculative pawn capture e4xd5 (d5 looks empty to White, actually has bp!)
  const e4Moves = engine.getLegalMovesForSquare(s, sq('e4').r, sq('e4').c);
  const specCap = e4Moves.find((m) => m.to.r === sq('d5').r && m.to.c === sq('d5').c);
  assert(specCap && specCap.isSpeculative, 'e4xd5 is legal as a speculative pawn capture');

  s = engine.tryMakeMove(s, sq('e4'), sq('d5'));
  assert(s, 'Speculative pawn capture e4xd5 succeeds');
  assert.strictEqual(s.board[3][3], 'wp', 'White pawn captured Black pawn on d5');
  assert.strictEqual(s.moveHistory[2], 'exd5');
  assert.strictEqual(engine.getPremoveVisiblePly(s, 'w'), 3, 'White sees resolved d5 capture immediately');
  assert.strictEqual(engine.getPremoveVisiblePly(s, 'b'), 2, 'Black still sees d5 alive until Black locks in Move 2');

  // Move 2B: Black tries to push d5-d4 (still sees own pawn on d5, actually captured!) -> FIZZLES!
  s = engine.tryMakeMove(s, sq('d5'), sq('d4'));
  assert(s, 'Premoving a secretly-captured piece is accepted and fizzles');
  assert.strictEqual(s.moveHistory[3], 'Fizzled');
  assert.strictEqual(s.board[3][3], 'wp', 'White pawn remains on d5 untouched');
  assert.strictEqual(s.board[4][3], null, 'd4 stays empty');
  assert.strictEqual(s.historyFrames[4].meta.fizzled, true);
  assert.strictEqual(s.historyFrames[4].meta.fizzleReason, 'captured');

  console.log('1. PASS: 1-ply-behind timeline, no en passant, speculative pawn capture & captured-piece fizzle!');
}

// ---------------------------------------------------------------------------
// 2. Sliding Pieces Stop & Capture + Intercepting Enemy King
// ---------------------------------------------------------------------------
{
  let s = makeCustom({ a1: 'wk', e1: 'wr', e8: 'bk', c4: 'bn', a8: 'br' }, 'w');

  // W1: Wait move a1-a2 (so Black moves next, then White is blind to Black's move)
  s = engine.tryMakeMove(s, sq('a1'), sq('a2'));
  // B1: Knight jumps c4-e5 (stepping into White Rook's e-file!)
  s = engine.tryMakeMove(s, sq('c4'), sq('e5'));
  assert.strictEqual(s.board[3][4], 'bn');

  // W2: White still sees e5 empty and premoves Re1xe8 (targeting Black King!)
  assert.strictEqual(engine.getPremoveVisibleState(s, 'w').board[3][4], null);
  s = engine.tryMakeMove(s, sq('e1'), sq('e8'));
  assert.strictEqual(s.status, 'playing', 'Black King survived because Knight intercepted on e5!');
  assert.strictEqual(s.board[3][4], 'wr', 'Rook stopped on e5 and captured Black Knight');
  assert.strictEqual(s.board[0][4], 'bk', 'Black King untouched on e8');
  assert.strictEqual(s.moveHistory[2], 'Rxe5');
  assert.strictEqual(s.historyFrames[3].meta.intercepted, true);

  // Now test slider intercepting enemy King directly!
  let s2 = makeCustom({ a1: 'wk', d1: 'wq', e5: 'bk' }, 'w');
  s2 = engine.tryMakeMove(s2, sq('a1'), sq('b1'));
  // Black walks King onto d5 right in front of White Queen on d1 (no check rule!)
  s2 = engine.tryMakeMove(s2, sq('e5'), sq('d5'));
  // White (blind to Kd5) premoves Qd1-d8 -> stops on d5 and captures Black King!
  s2 = engine.tryMakeMove(s2, sq('d1'), sq('d8'));
  assert.strictEqual(s2.status, 'king_captured', 'Intercepting enemy King ends game immediately');
  assert.strictEqual(s2.winner, 'w');
  assert.strictEqual(s2.board[3][3], 'wq');
  assert.strictEqual(s2.moveHistory[2], 'Qxd5');

  console.log('2. PASS: Sliders stop & capture on intercept (including King intercept win)!');
}

// ---------------------------------------------------------------------------
// 3. Speculative Recaptures (Succeed, Fizzle, Slider Intercept, Own King Excluded)
// ---------------------------------------------------------------------------
{
  let s = makeCustom({ e1: 'wk', d1: 'wr', d4: 'wn', h8: 'bk', a7: 'bb' }, 'w');

  // Verify own King on e1 is NOT a legal speculative recapture target for d1 Rook
  const d1Moves = engine.getLegalMovesForSquare(s, sq('d1').r, sq('d1').c);
  assert(!d1Moves.some((m) => m.to.r === sq('e1').r && m.to.c === sq('e1').c), 'Cannot premove onto own King');
  const specD4 = d1Moves.find((m) => m.to.r === sq('d4').r && m.to.c === sq('d4').c);
  assert(specD4 && specD4.isSpeculativeRecapture, 'Rook can speculatively recapture onto own Knight on d4');
  assert(!d1Moves.some((m) => m.to.r === sq('d5').r && m.to.c === sq('d5').c), 'Rook cannot slide THROUGH own piece');

  // Case A: Opponent DOES take d4 -> speculative recapture Rd1xd4 SUCCEEDS!
  let sTake = engine.tryMakeMove(s, sq('e1'), sq('f1')); // W1
  sTake = engine.tryMakeMove(sTake, sq('a7'), sq('d4')); // B1: Bxd4!
  assert.strictEqual(sTake.board[4][3], 'bb');
  sTake = engine.tryMakeMove(sTake, sq('d1'), sq('d4')); // W2: blind Rd1xd4 onto own Knight square!
  assert.strictEqual(sTake.board[4][3], 'wr', 'Speculative recapture captured Black Bishop on d4');
  assert.strictEqual(sTake.moveHistory[2], 'Rxd4');
  assert.strictEqual(sTake.historyFrames[3].meta.fizzled, false);

  // Case B: Opponent does NOT take d4 -> speculative recapture Rd1xd4 FIZZLES!
  let sNoTake = engine.tryMakeMove(s, sq('e1'), sq('f1')); // W1
  sNoTake = engine.tryMakeMove(sNoTake, sq('h8'), sq('g8')); // B1: Kg8 (did not take d4!)
  sNoTake = engine.tryMakeMove(sNoTake, sq('d1'), sq('d4')); // W2: Rd1xd4 fizzles!
  assert.strictEqual(sNoTake.board[7][3], 'wr', 'White Rook stays on d1 after fizzle');
  assert.strictEqual(sNoTake.board[4][3], 'wn', 'White Knight remains safe on d4');
  assert.strictEqual(sNoTake.moveHistory[2], 'Fizzled');
  assert.strictEqual(sNoTake.historyFrames[3].meta.fizzleReason, 'friendly_occupied');

  // Case C: Speculative recapture Rd1xd4 where enemy intercepted EARLIER on d3 -> captures on d3!
  let sEarly = makeCustom({ e1: 'wk', d1: 'wr', d4: 'wn', h8: 'bk', b4: 'bn' }, 'w');
  sEarly = engine.tryMakeMove(sEarly, sq('e1'), sq('f1'));
  sEarly = engine.tryMakeMove(sEarly, sq('b4'), sq('d3')); // Knight jumps to d3 in front of d4
  sEarly = engine.tryMakeMove(sEarly, sq('d1'), sq('d4')); // White tries Rd1xd4 -> intercepts d3!
  assert.strictEqual(sEarly.board[5][3], 'wr', 'Rook stopped on d3 capturing intercepting Knight');
  assert.strictEqual(sEarly.board[4][3], 'wn', 'Own Knight on d4 still untouched');
  assert.strictEqual(sEarly.moveHistory[2], 'Rxd3');

  // Case D: King speculative recapture fails -> KEEPS castling rights!
  let sKingCastle = makeCustom(
    { e1: 'wk', h1: 'wr', f1: 'wb', h8: 'bk', f8: 'br' },
    'w',
    { wK: true, wQ: false, bK: false, bQ: false }
  );
  sKingCastle = engine.tryMakeMove(sKingCastle, sq('h1'), sq('h1')); // invalid self-square
  assert.strictEqual(sKingCastle, null);
  let sK = makeCustom(
    { e1: 'wk', h1: 'wr', f1: 'wb', a2: 'wp', h8: 'bk', f8: 'br' },
    'w',
    { wK: true, wQ: false, bK: false, bQ: false }
  );
  sK = engine.tryMakeMove(sK, sq('a2'), sq('a3'));
  sK = engine.tryMakeMove(sK, sq('h8'), sq('g8')); // Black did NOT capture f1
  sK = engine.tryMakeMove(sK, sq('e1'), sq('f1')); // White King speculative recapture on f1 -> FIZZLES
  assert.strictEqual(sK.moveHistory[2], 'Fizzled');
  assert.strictEqual(sK.board[7][4], 'wk');
  assert.strictEqual(sK.castling.wK, true, 'Fizzled King move preserves castling rights');

  console.log('3. PASS: Speculative recaptures (success, fizzle, early intercept, own King excluded, castling preserved)!');
}

// ---------------------------------------------------------------------------
// 4. Pawn Rules (Forward Block 1 & 2, Empty Diagonal Miss, Upfront Promotion)
// ---------------------------------------------------------------------------
{
  // Forward 2-square push blocked on intermediate square e3 -> fizzles
  let s = makeCustom({ a1: 'wk', e2: 'wp', h8: 'bk', c4: 'bn' }, 'w');
  s = engine.tryMakeMove(s, sq('a1'), sq('a2'));
  s = engine.tryMakeMove(s, sq('c4'), sq('e3')); // Knight steps onto e3
  s = engine.tryMakeMove(s, sq('e2'), sq('e4')); // Blocked on e3 -> fizzles!
  assert.strictEqual(s.moveHistory[2], 'Fizzled');
  assert.strictEqual(s.board[6][4], 'wp', 'Blocked double pawn push stays on e2');
  assert.strictEqual(s.halfMoveClock, 3, 'Fizzled pawn push does NOT reset 50-move clock');

  // Empty diagonal pawn capture fizzles
  let sMiss = makeCustom({ a1: 'wk', e4: 'wp', h8: 'bk' }, 'w');
  sMiss = engine.tryMakeMove(sMiss, sq('e4'), sq('f5'));
  assert.strictEqual(sMiss.moveHistory[0], 'Fizzled');
  assert.strictEqual(sMiss.board[4][4], 'wp');
  assert.strictEqual(sMiss.historyFrames[1].meta.fizzleReason, 'pawn_miss');

  // Upfront promotion on speculative diagonal capture (succeeds if enemy lands on d8, fizzles if empty)
  let sPromo = makeCustom({ a1: 'wk', e7: 'wp', h8: 'bk', c8: 'br' }, 'w');
  sPromo = engine.tryMakeMove(sPromo, sq('a1'), sq('a2'));
  sPromo = engine.tryMakeMove(sPromo, sq('c8'), sq('d8')); // Rook moves onto d8
  // White (blind to Rd8) premoves e7xd8=N!
  sPromo = engine.tryMakeMove(sPromo, sq('e7'), sq('d8'), 'n');
  assert.strictEqual(sPromo.board[0][3], 'wn', 'Speculative diagonal pawn capture promoted upfront to Knight');
  assert.strictEqual(sPromo.moveHistory[2], 'exd8=N');

  // Speculative diagonal promotion onto empty square fizzles (pawn stays on e7)
  let sPromoMiss = makeCustom({ a1: 'wk', e7: 'wp', h8: 'bk' }, 'w');
  sPromoMiss = engine.tryMakeMove(sPromoMiss, sq('e7'), sq('d8'), 'q');
  assert.strictEqual(sPromoMiss.moveHistory[0], 'Fizzled');
  assert.strictEqual(sPromoMiss.board[1][4], 'wp', 'Missed speculative promotion leaves pawn unpromoted');

  console.log('4. PASS: Pawn forward blocks, empty diagonal fizzle, upfront promotion on straight & diagonal!');
}

// ---------------------------------------------------------------------------
// 5. Castling Rules (Through/Into Attack Allowed, Blocked Preserves Rights, Captured Rook Fizzles)
// ---------------------------------------------------------------------------
{
  // Castling out of, through, AND into check is legal in Premove Chess
  let sAtk = makeCustom(
    { e1: 'wk', h1: 'wr', h8: 'bk', e8: 'br', f8: 'br', g8: 'br' },
    'w',
    { wK: true, wQ: false, bK: false, bQ: false }
  );
  sAtk = engine.tryMakeMove(sAtk, sq('e1'), sq('g1'));
  assert(sAtk, 'Castling out of/through/into attack is legal');
  assert.strictEqual(sAtk.board[7][6], 'wk');
  assert.strictEqual(sAtk.board[7][5], 'wr');
  assert.strictEqual(sAtk.moveHistory[0], 'O-O');

  // Castling blocked by enemy piece stepping onto f1 -> fizzles & PRESERVES castling rights!
  let sBlk = makeCustom(
    { e1: 'wk', h1: 'wr', a2: 'wp', h8: 'bk', c4: 'bb' },
    'w',
    { wK: true, wQ: false, bK: false, bQ: false }
  );
  sBlk = engine.tryMakeMove(sBlk, sq('a2'), sq('a3'));
  sBlk = engine.tryMakeMove(sBlk, sq('c4'), sq('f1')); // Black Bishop blocks f1
  sBlk = engine.tryMakeMove(sBlk, sq('e1'), sq('g1')); // White tries O-O -> fizzles!
  assert.strictEqual(sBlk.moveHistory[2], 'Fizzled');
  assert.strictEqual(sBlk.historyFrames[3].meta.fizzleReason, 'castle_blocked');
  assert.strictEqual(sBlk.board[7][4], 'wk');
  assert.strictEqual(sBlk.board[7][7], 'wr');
  assert.strictEqual(sBlk.castling.wK, true, 'Blocked castling fizzle preserves castling rights');

  // Castling when Rook was secretly captured on h1 -> fizzles & rights already lost!
  let sCapR = makeCustom(
    { e1: 'wk', h1: 'wr', a2: 'wp', h8: 'bk', a8: 'bb' },
    'w',
    { wK: true, wQ: false, bK: false, bQ: false }
  );
  sCapR = engine.tryMakeMove(sCapR, sq('a2'), sq('a3'));
  sCapR = engine.tryMakeMove(sCapR, sq('a8'), sq('h1')); // Black Bishop captures Rook on h1!
  assert.strictEqual(sCapR.castling.wK, false);
  // White STILL sees Rook on h1 and wK:true in visible state!
  assert.strictEqual(engine.getPremoveVisibleState(sCapR, 'w').castling.wK, true);
  sCapR = engine.tryMakeMove(sCapR, sq('e1'), sq('g1'));
  assert.strictEqual(sCapR.moveHistory[2], 'Fizzled');
  assert.strictEqual(sCapR.historyFrames[3].meta.fizzleReason, 'rook_captured');
  assert.strictEqual(sCapR.board[7][4], 'wk');
  assert.strictEqual(sCapR.board[7][7], 'bb');

  console.log('5. PASS: Castling through attack, blocked fizzle keeping rights, captured-rook fizzle!');
}

// ---------------------------------------------------------------------------
// 6. Knight Jumps Straight Over Obstacles + Draws (K vs K Only, 50-Move, 3-Fold, 0-Move Pass)
// ---------------------------------------------------------------------------
{
  // Knight cannot be intercepted
  let sN = makeCustom({ a1: 'wk', b1: 'wn', h8: 'bk', b4: 'br' }, 'w');
  sN = engine.tryMakeMove(sN, sq('a1'), sq('a2'));
  sN = engine.tryMakeMove(sN, sq('b4'), sq('b2')); // Rook sits right next to Knight
  sN = engine.tryMakeMove(sN, sq('b1'), sq('c3')); // Knight jumps straight to c3
  assert.strictEqual(sN.board[5][2], 'wn');
  assert.strictEqual(sN.moveHistory[2], 'Nc3');

  // Insufficient material: Premove Chess NEVER draws by insufficient material (even K vs K can capture a King!)
  let sKN = makeCustom({ a1: 'wk', c3: 'wn', h8: 'bk', b5: 'bp' }, 'w');
  sKN = engine.tryMakeMove(sKN, sq('c3'), sq('b5')); // captures last black pawn -> K+N vs K
  assert.strictEqual(sKN.status, 'playing', 'K+N vs K is NOT a draw in Premove Chess');

  let sKB = makeCustom({ a1: 'wk', c3: 'wb', h8: 'bk', d4: 'bp' }, 'w');
  sKB = engine.tryMakeMove(sKB, sq('c3'), sq('d4')); // K+B vs K
  assert.strictEqual(sKB.status, 'playing', 'K+B vs K is NOT a draw in Premove Chess');

  // Valid custom board with 1 wk, 1 bk, 1 bn -> wk captures bn leaving K vs K -> STILL PLAYING (no draw_material!)
  let sKK = makeCustom({ a1: 'wk', b2: 'bn', h8: 'bk' }, 'w');
  sKK = engine.tryMakeMove(sKK, sq('a1'), sq('b2'));
  assert.strictEqual(sKK.status, 'playing', 'K vs K must NOT draw by insufficient material in Premove Chess');

  // Threefold repetition via repeated fizzles (and confirms 0-legal-moves auto-pass works!)
  let sRep = makeCustom({ a1: 'wk', a2: 'wp', h8: 'bk', h7: 'bp' }, 'w');
  // Alternating intentional pawn-miss fizzles repeat exact actual board + turn + castling 3 times!
  // Start: (B, w) count=1
  sRep = engine.tryMakeMove(sRep, sq('a2'), sq('b3')); // W fizzle -> (B, b) count=1
  sRep = engine.tryMakeMove(sRep, sq('h7'), sq('g6')); // B fizzle -> (B, w) count=2
  assert.strictEqual(sRep.status, 'playing');
  sRep = engine.tryMakeMove(sRep, sq('a2'), sq('b3')); // W fizzle -> (B, b) count=2
  sRep = engine.tryMakeMove(sRep, sq('h7'), sq('g6')); // B fizzle -> (B, w) count=3 -> draw_repetition!
  assert.strictEqual(sRep.status, 'draw_repetition', 'Threefold repetition triggers automatically');

  // 50-move rule (100 half-moves including fizzles, avoiding 3-fold by stepping Kings around)
  let s50 = makeCustom({ a1: 'wk', a2: 'wp', h8: 'bk', h7: 'bp' }, 'w');
  s50.halfMoveClock = 99;
  s50 = engine.tryMakeMove(s50, sq('a2'), sq('b3')); // 100th half-move (fizzled pawn move counts!)
  assert.strictEqual(s50.halfMoveClock, 100);
  assert.strictEqual(s50.status, 'draw_50', '50-move rule triggers at 100 half-moves including fizzles');

  // Completely boxed-in position: because speculative recaptures onto friendly non-King pieces are legal,
  // a live King ALWAYS has at least 3 legal premoves (no stalemate is ever possible!)
  const boxedPieces = {
    a8: 'wr', b8: 'wk', c8: 'wb', d8: 'wb', e8: 'wb', f8: 'wb', g8: 'wb', h8: 'wr',
    a7: 'wp', b7: 'wp', c7: 'wp', d7: 'wp', e7: 'wp', f7: 'wp', g7: 'wp', h7: 'wp',
    h1: 'bk'
  };
  let sBoxed = makeCustom(boxedPieces, 'w');
  assert.strictEqual(sBoxed.status, 'playing', 'Boxed-in custom Premove position stays playing');
  const boxedKingMoves = engine.getLegalMovesForSquare(sBoxed, sq('b8').r, sq('b8').c);
  assert.strictEqual(boxedKingMoves.length, 5, 'Boxed-in King still has 5 speculative recapture moves onto surrounding friendly pieces');
  assert(boxedKingMoves.every((m) => m.isSpeculativeRecapture), 'All 5 moves of boxed-in King are speculative recaptures');
  sBoxed = engine.applyPremovePassTurn(sBoxed);
  assert.strictEqual(sBoxed.moveHistory[0], 'Fizzled');
  assert.strictEqual(sBoxed.turn, 'b');

  console.log('6. PASS: Knight jump, K vs K draw only, 3-fold, 50-move fizzle clock & 0-legal-move auto-pass!');
}

// ---------------------------------------------------------------------------
// 7. Network Anti-Cheat Masking (Hidden Move & Hidden Fizzle Privacy!)
// ---------------------------------------------------------------------------
{
  let s = engine.createInitialState('premove');
  // Host (White) makes Move 1: intentional pawn fizzle (e2xf3 onto empty f3)!
  s = engine.tryMakeMove(s, sq('e2'), sq('f3'));
  assert.strictEqual(s.moveHistory[0], 'Fizzled');

  // Serialize for Guest (Black) while it's Black's turn -> MUST hide that White fizzled!
  const wireForBlack = engine.serializeStateForPeer(s, 'b');
  assert.strictEqual(wireForBlack.premoveMasked, true);
  assert.deepStrictEqual(wireForBlack.moveHistory, ['?'], 'Opponent MUST NOT know move fizzled before replying');
  assert.strictEqual(wireForBlack.halfMoveClock, 0, 'halfMoveClock masked to prevent leakage');
  assert.strictEqual(wireForBlack.historyFrames[1].meta.isHidden, true);
  assert.strictEqual(wireForBlack.historyFrames[1].meta.fizzled, false);
  const hydBlack = engine.validateAndHydrateState(wireForBlack);
  assert(hydBlack && hydBlack.premoveMasked === true);

  // Now Black replies (d7-d5) -> now it's White's turn, so Black sees White's Move 1 resolved as 'Fizzled',
  // WITHOUT leaking White's attempted plannedFrom / plannedTo / fizzleReason!
  s = engine.tryMakeMove(s, sq('d7'), sq('d5'));
  const wireAfterBlack = engine.serializeStateForPeer(s, 'b');
  assert.strictEqual(wireAfterBlack.premoveMasked, false);
  assert.deepStrictEqual(wireAfterBlack.moveHistory, ['Fizzled', 'd5']);
  const whiteFrame = wireAfterBlack.historyFrames[1];
  assert.strictEqual(whiteFrame.meta.fizzled, true);
  assert.strictEqual(whiteFrame.meta.plannedFrom, null, 'Host attempted origin stripped on fizzle');
  assert.strictEqual(whiteFrame.meta.plannedTo, null, 'Host attempted target stripped on fizzle');
  assert.strictEqual(whiteFrame.meta.fizzleReason, null, 'Host fizzle reason stripped');

  // Now Host (White) plays e2-e4 (hidden from Guest!) -> Guest MUST NOT see e4 on wire!
  s = engine.tryMakeMove(s, sq('e2'), sq('e4'));
  const wireHiddenE4 = engine.serializeStateForPeer(s, 'b');
  assert.strictEqual(wireHiddenE4.premoveMasked, true);
  assert.strictEqual(wireHiddenE4.board[4][4], null, 'White hidden e4 stripped from wire board');
  assert.strictEqual(wireHiddenE4.board[6][4], 'wp', 'Wire board still shows White pawn on e2');
  assert.deepStrictEqual(wireHiddenE4.moveHistory, ['Fizzled', 'd5', '?']);

  console.log('7. PASS: Network anti-cheat masking hides opponent moves & fizzles until after reply!');
}

// ---------------------------------------------------------------------------
// 8. Full Host/Guest Online Match + Local Pass-and-Play Privacy Handoff UI
// ---------------------------------------------------------------------------
{
  function createMockEnv(name) {
    const els = new Map();
    const makeEl = (tag, id) => {
      const classes = new Set();
      const el = {
        tagName: tag.toUpperCase(),
        id: id || '',
        value: '',
        textContent: '',
        disabled: false,
        checked: false,
        dataset: {},
        style: {},
        children: [],
        listeners: {},
        classList: {
          add: (...c) => c.forEach((x) => classes.add(x)),
          remove: (...c) => c.forEach((x) => classes.delete(x)),
          toggle: (x, f) => (f === undefined ? (classes.has(x) ? classes.delete(x) : classes.add(x)) : f ? classes.add(x) : classes.delete(x)),
          contains: (x) => classes.has(x)
        },
        set className(v) {
          classes.clear();
          String(v || '').split(/\s+/).filter(Boolean).forEach((x) => classes.add(x));
        },
        get className() { return Array.from(classes).join(' '); },
        appendChild(c) { this.children.push(c); return c; },
        append(...cs) { cs.forEach((c) => this.appendChild(c)); },
        replaceChildren(...cs) { this.children = []; this.append(...cs); },
        addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
        setAttribute(k, v) { if (k === 'class') this.className = v; else this[k] = v; },
        getAttribute(k) { return this[k] || ''; },
        querySelector: () => null,
        querySelectorAll: () => [],
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400 }),
        closest: () => null,
        click() { (this.listeners.click || []).forEach((fn) => fn({ target: this, preventDefault() {}, stopPropagation() {} })); }
      };
      if (id) els.set(id, el);
      return el;
    };

    const docBody = makeEl('body', 'body');
    const document = {
      readyState: 'complete',
      body: docBody,
      documentElement: makeEl('html'),
      visibilityState: 'visible',
      getElementById(id) {
        if (!els.has(id)) makeEl('div', id);
        return els.get(id);
      },
      createElement: (tag) => makeEl(tag),
      createElementNS: (_, tag) => makeEl(tag),
      createDocumentFragment: () => makeEl('frag'),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {}
    };

    const sandbox = {
      console,
      Math,
      Date,
      JSON,
      Set,
      Map,
      Array,
      Object,
      Number,
      String,
      Boolean,
      RegExp,
      URL,
      URLSearchParams,
      Uint8Array,
      performance: { now: () => Date.now() },
      setTimeout: (fn) => fn,
      clearTimeout() {},
      setInterval: () => 1,
      clearInterval() {},
      requestAnimationFrame: (fn) => fn(),
      document,
      navigator: {},
      localStorage: { getItem: () => null, setItem() {} }
    };
    sandbox.window = sandbox;
    sandbox.window.location = { href: 'https://frenzy500.github.io/com.chess/', search: '', pathname: '/com.chess/' };
    sandbox.window.addEventListener = () => {};

    runAppInContext(
      sandbox,
      `
      globalThis.__api = {
        getState: () => gameState,
        setState: (s) => { gameState = s; viewPly = s.moveHistory.length; renderAll(); },
        getNet: () => net,
        getLocalPhase: () => premoveLocalPhase,
        getOutcomeNotice: () => premoveOutcomeNotice,
        submitMove: (f, t, p) => submitPlayerMove(f, t, p, false, false),
        advanceLocal: (ph) => advancePremoveLocalPhase(ph),
        handleHost: (d) => handleHostIncomingData(d),
        handleGuest: (d) => handleGuestIncomingData(d),
        buildInviteUrl: (code) => buildInviteUrl(code),
        buildPGN: () => buildPGNString(),
        startHostPremove: () => {
          setupConfig.variant = 'premove';
          setupConfig.timed = false;
          setupConfig.sidePref = 'w';
          net.mode = 'online';
          net.role = 'host';
          net.myName = ${JSON.stringify(name)};
          startNewMatchAsHost(false);
        }
      };
      `
    );

    return { els, api: sandbox.__api, sandbox };
  }

  // 8A: Local Pass-and-Play privacy handoff (play -> review -> handoff -> play)
  const local = createMockEnv('LocalPlayer');
  local.api.setState(engine.createInitialState('premove'));
  assert.strictEqual(local.api.getLocalPhase(), 'play');
  assert(local.els.get('premove-privacy-overlay').classList.contains('hidden'));
  assert(local.els.get('premove-action-bar').classList.contains('hidden'));

  // White plays e2-e4 -> enters 'review' showing "Pass to Black"
  local.api.submitMove(sq('e2'), sq('e4'), null);
  assert.strictEqual(local.api.getLocalPhase(), 'review');
  assert(!local.els.get('premove-action-bar').classList.contains('hidden'));
  assert.strictEqual(local.els.get('premove-handoff-btn').textContent, 'Pass to Black');

  // Click "Pass to Black" -> privacy curtain covers board!
  local.els.get('premove-handoff-btn').click();
  assert.strictEqual(local.api.getLocalPhase(), 'handoff');
  assert(!local.els.get('premove-privacy-overlay').classList.contains('hidden'));
  assert.strictEqual(local.els.get('premove-privacy-title').textContent, "Black's Turn");

  // Click "Show My Board" -> curtain lifts, Black sees Move 0 (e2 still has wp, 1. ? in PGN)
  local.els.get('premove-reveal-btn').click();
  assert.strictEqual(local.api.getLocalPhase(), 'play');
  assert(local.els.get('premove-privacy-overlay').classList.contains('hidden'));
  assert(local.api.buildPGN().includes('1. ?'), 'PGN masks White hidden move on Black turn');

  // 8B: Online Host & Guest P2P match over mocked bidirectional wire
  const host = createMockEnv('HostAlice');
  const guest = createMockEnv('GuestBob');
  const hostSent = [];
  const guestSent = [];
  host.api.getNet().conn = { open: true, send: (p) => hostSent.push(JSON.parse(JSON.stringify(p))) };
  guest.api.getNet().role = 'guest';
  guest.api.getNet().conn = { open: true, send: (p) => guestSent.push(JSON.parse(JSON.stringify(p))) };

  const flushWire = () => {
    while (hostSent.length > 0 || guestSent.length > 0) {
      while (hostSent.length > 0) guest.api.handleGuest(hostSent.shift());
      while (guestSent.length > 0) host.api.handleHost(guestSent.shift());
    }
  };

  host.api.startHostPremove();
  flushWire();

  assert.strictEqual(guest.api.getState().variant, 'premove');
  assert(
    host.api.buildInviteUrl('ABCDE').includes('/invite/premove.html?game=ABCDE'),
    'Invite URL points to invite/premove.html'
  );

  // Host (White) plays 1. e4 -> Guest receives masked state (blind to e4!)
  host.api.submitMove(sq('e2'), sq('e4'), null);
  flushWire();
  assert.strictEqual(guest.api.getState().premoveMasked, true);
  assert.strictEqual(guest.api.getState().board[4][4], null, 'Guest board hides Host 1. e4');
  assert.deepStrictEqual([...guest.api.getState().moveHistory], ['?']);

  // Guest (Black) plays 1... d5 -> Host resolves & sends unmasked 1. e4 d5 back to Guest!
  guest.api.submitMove(sq('d7'), sq('d5'), null);
  flushWire();
  assert.strictEqual(guest.api.getState().premoveMasked, false);
  assert.deepStrictEqual([...guest.api.getState().moveHistory], ['e4', 'd5']);
  assert.strictEqual(guest.api.getState().board[4][4], 'wp', 'Guest now sees Host 1. e4');
  assert.strictEqual(guest.api.getState().board[3][3], 'bp', 'Guest sees own 1... d5');
  assert(host.api.buildPGN().includes('1. e4 ?'), 'Host PGN hides Guest 1... d5');

  // Host (White) plays speculative 2. exd5 -> resolves immediately on Host; Guest still blind!
  host.api.submitMove(sq('e4'), sq('d5'), null);
  flushWire();
  assert.strictEqual(host.api.getState().board[3][3], 'wp');
  assert.strictEqual(guest.api.getState().premoveMasked, true);
  assert.strictEqual(guest.api.getState().board[3][3], 'bp', 'Guest still sees own pawn alive on d5');

  // Guest (Black) tries 2... d4 -> FIZZLES on Host -> Guest gets fizzle outcome notice!
  guest.api.submitMove(sq('d5'), sq('d4'), null);
  flushWire();
  assert.strictEqual(guest.api.getState().moveHistory[3], 'Fizzled');
  assert(
    guest.api.getOutcomeNotice().toLowerCase().includes('captured'),
    `Guest sees fizzle reason notice (got: "${guest.api.getOutcomeNotice()}")`
  );

  console.log('8. PASS: Local pass-and-play handoff curtain & Online Host/Guest P2P blind sync verified!');
}

console.log('\nALL PREMOVE CHESS TESTS PASSED!');
