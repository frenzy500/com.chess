'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { loadAppExports, REPO_DIR } = require('./load-app');

const engine = loadAppExports();
const {
  createInitialState,
  createCustomState,
  getLegalMovesForSquare,
  getAllLegalMoves,
  applyMove,
  tryMakeMove,
  computePositionKey,
  serializeAuthoritativeState,
  validateAndHydrateState,
  parseFenOrPgnInput,
  TRAPDOOR_DROP_PLY,
  isTrapdoorChessState,
  isOuterRingSquare,
  isTrapdoorCollapsed,
  isSquareInActiveBoard,
  getTrapdoorPromoRow,
  getTrapdoorTurnsRemaining,
  countOuterRingPiecesForSide
} = engine;

function sq(alg) {
  return { r: 8 - Number(alg[1]), c: 'abcdefgh'.indexOf(alg[0]) };
}

function makeBoard(map) {
  const b = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (const [k, v] of Object.entries(map)) {
    const { r, c } = sq(k);
    b[r][c] = v;
  }
  return b;
}

console.log('=== Testing Trapdoor Chess Rules, Serialization, PGN & World-Class WASM Solver ===\n');

// ---------------------------------------------------------------------------
// 1. Initial Setup & Outer-Ring Geometry (28 Rim Squares, 36 Inner 6x6 Squares)
// ---------------------------------------------------------------------------
{
  const st = createInitialState('trapdoor');
  assert.strictEqual(st.variant, 'trapdoor');
  assert.strictEqual(isTrapdoorChessState(st), true);
  assert.strictEqual(isTrapdoorCollapsed(st), false);
  assert.strictEqual(st.trapdoor.pliesLeft, TRAPDOOR_DROP_PLY);
  assert.strictEqual(st.trapdoor.pliesLeft, 24);
  const turnsInfo = getTrapdoorTurnsRemaining(st);
  assert.strictEqual(turnsInfo.whiteTurnsLeft, 12);
  assert.strictEqual(turnsInfo.blackTurnsLeft, 12);
  assert.strictEqual(turnsInfo.collapsed, false);

  let rimCount = 0;
  let innerCount = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (isOuterRingSquare(r, c)) rimCount++;
      else innerCount++;
      assert.strictEqual(isSquareInActiveBoard(st, r, c), true, 'Before drop, all 64 squares are active');
    }
  }
  assert.strictEqual(rimCount, 28, 'Outer ring has exactly 28 squares');
  assert.strictEqual(innerCount, 36, 'Inner 6x6 arena has exactly 36 squares');
  const wRim = countOuterRingPiecesForSide(st, 'w');
  const bRim = countOuterRingPiecesForSide(st, 'b');
  assert.strictEqual(wRim.total, 10, 'Startpos has 8 rank-1 pieces + a2 + h2 pawns on outer ring');
  assert.strictEqual(wRim.kingOnRim, true, 'White King starts on outer ring');
  assert.strictEqual(bRim.total, 10, 'Startpos has 8 rank-8 pieces + a7 + h7 pawns on outer ring');
  assert.strictEqual(bRim.kingOnRim, true, 'Black King starts on outer ring');
  assert.strictEqual(getTrapdoorPromoRow(st, 'w'), 0);
  assert.strictEqual(getTrapdoorPromoRow(st, 'b'), 7);

  console.log('1. PASS: Initial Trapdoor geometry (28 rim / 36 inner), countdown=24 plies & piece counts verified!');
}

// ---------------------------------------------------------------------------
// 2. Exact Move-12 (Ply 24) Collapse: Outer Ring Drops, Castling Cleared, 6x6 Bounds, Auto-Promotion
// ---------------------------------------------------------------------------
{
  // Set up pliesLeft = 1 (Black's 12th move triggers drop immediately after moving!)
  // White has King safely on e2, pawn on d7 (auto-promotes on drop!), Rook on a1 (falls!), Knight on h5 (falls!)
  // Black has King safely on e7, pawn on c2 (auto-promotes on drop!), Rook on h8 (falls!), Knight on g6 (moves to f4 on ply 24)
  let st = createCustomState({
    variant: 'trapdoor',
    board: makeBoard({
      e2: 'wk',
      d7: 'wp',
      a1: 'wr',
      h5: 'wn',
      c3: 'wn',
      e7: 'bk',
      c2: 'bp',
      h8: 'br',
      g6: 'bn'
    }),
    turn: 'b',
    castling: { wK: false, wQ: true, bK: true, bQ: false },
    trapdoorPliesLeft: 1
  });

  assert.strictEqual(st.trapdoor.pliesLeft, 1);
  assert.strictEqual(st.trapdoor.collapsed, false);

  // Black plays 12... Nf4 -> triggers outer-ring collapse!
  st = tryMakeMove(st, sq('g6'), sq('f4'));
  assert(st, 'Black 12th move Nf4 succeeds');
  assert.strictEqual(st.status, 'playing', 'Both Kings survived on inner 6x6 board');
  assert.strictEqual(st.trapdoor.collapsed, true, 'Trapdoor collapsed immediately after ply 24');
  assert.strictEqual(st.trapdoor.pliesLeft, 0);
  assert.strictEqual(st.trapdoor.justCollapsed, true);

  // Verify outer-ring pieces vanished
  assert.strictEqual(st.board[sq('a1').r][sq('a1').c], null, 'White a1 Rook dropped into abyss');
  assert.strictEqual(st.board[sq('h5').r][sq('h5').c], null, 'White h5 Knight dropped into abyss');
  assert.strictEqual(st.board[sq('h8').r][sq('h8').c], null, 'Black h8 Rook dropped into abyss');
  assert.strictEqual(st.trapdoor.droppedPieces.length, 3, 'Exactly 3 rim pieces fell');

  // Verify auto-promotion to Queen on new promotion ranks (rank 7 for White, rank 2 for Black)!
  assert.strictEqual(st.board[sq('d7').r][sq('d7').c], 'wq', 'White pawn on d7 auto-promoted to Queen on collapse');
  assert.strictEqual(st.board[sq('c2').r][sq('c2').c], 'bq', 'Black pawn on c2 auto-promoted to Queen on collapse');
  assert.strictEqual(st.trapdoor.autoPromoted.length, 2, 'Both pawns recorded in autoPromoted');

  // Verify castling cleared & 6x6 boundaries enforced
  assert.deepStrictEqual(st.castling, { wK: false, wQ: false, bK: false, bQ: false });
  assert.strictEqual(getTrapdoorPromoRow(st, 'w'), 1, 'White promotes on rank 7 (row 1) on 6x6');
  assert.strictEqual(getTrapdoorPromoRow(st, 'b'), 6, 'Black promotes on rank 2 (row 6) on 6x6');

  // Verify no legal move can ever land on an outer-ring square after collapse!
  const postMoves = getAllLegalMoves(st, 'w');
  assert(postMoves.length > 0, 'White has legal moves on 6x6');
  for (const m of postMoves) {
    assert.strictEqual(isOuterRingSquare(m.to.r, m.to.c), false, `Post-drop move cannot land on outer ring (${m.to.r},${m.to.c})`);
  }

  // Verify normal pawn push to rank 7 promotes on 6x6!
  const promoSt = createCustomState({
    variant: 'trapdoor',
    board: makeBoard({ e2: 'wk', e6: 'wp', g6: 'bk' }),
    turn: 'w',
    trapdoorPliesLeft: 0,
    trapdoorCollapsed: true
  });
  const e6Moves = getLegalMovesForSquare(promoSt, sq('e6').r, sq('e6').c);
  assert.strictEqual(e6Moves.length, 4, 'Pawn pushing e6->e7 on collapsed 6x6 yields all 4 promotions (Q/R/B/N)');
  const afterPromo = tryMakeMove(promoSt, sq('e6'), sq('e7'), 'q');
  assert.strictEqual(afterPromo.board[sq('e7').r][sq('e7').c], 'wq', 'Pawn promoted to Queen on e7');

  console.log('2. PASS: Move-12 drop, rim elimination, auto-promotion, castling reset & 6x6 bounds/promotion verified!');
}

// ---------------------------------------------------------------------------
// 3. Single King Drop (Instant Loss), Double King Drop (Draw) & Move-12 Pre-Drop Checkmate Priority
// ---------------------------------------------------------------------------
{
  // 3A. White King left on e1 falls -> Black wins (trapdoor_king)
  const wFalls = createCustomState({
    variant: 'trapdoor',
    board: makeBoard({ e1: 'wk', e7: 'bk', d6: 'bn' }),
    turn: 'b',
    trapdoorPliesLeft: 1
  });
  const afterWFalls = tryMakeMove(wFalls, sq('d6'), sq('c4'));
  assert.strictEqual(afterWFalls.status, 'trapdoor_king', 'White King falling ends game as trapdoor_king');
  assert.strictEqual(afterWFalls.winner, 'b', 'Black wins when only White King falls');

  // 3B. BOTH Kings left on outer ring (e1 & e8) -> Draw (trapdoor_draw)!
  const bothFall = createCustomState({
    variant: 'trapdoor',
    board: makeBoard({ e1: 'wk', e8: 'bk', d6: 'bn' }),
    turn: 'b',
    trapdoorPliesLeft: 1
  });
  const afterBoth = tryMakeMove(bothFall, sq('d6'), sq('c4'));
  assert.strictEqual(afterBoth.status, 'trapdoor_draw', 'Both Kings falling ends game as trapdoor_draw');
  assert.strictEqual(afterBoth.winner, null, 'Double king fall is a Draw');

  // 3C. Black's 12th move delivers checkmate on 8x8 BEFORE the drop -> Checkmate takes priority (even if Black King is on e8)!
  const mateBeforeDrop = createCustomState({
    variant: 'trapdoor',
    board: makeBoard({ h1: 'wk', g2: 'wp', h2: 'wp', e8: 'bk', a3: 'br' }),
    turn: 'b',
    trapdoorPliesLeft: 1
  });
  // 12... Ra1# delivers back-rank checkmate on 8x8 before the floor drops!
  const afterMate = tryMakeMove(mateBeforeDrop, sq('a3'), sq('a1'));
  assert.strictEqual(afterMate.status, 'checkmate', 'Move-12 checkmate wins BEFORE the outer ring drops!');
  assert.strictEqual(afterMate.winner, 'b', 'Black wins by checkmate instead of double-king draw');
  assert.strictEqual(afterMate.trapdoor.collapsed, false, 'Trapdoor did not collapse after Move-12 checkmate');

  console.log('3. PASS: Single-king win, double-king draw & Move-12 checkmate priority verified!');
}

// ---------------------------------------------------------------------------
// 4. Full 12-Move PGN Replay, Network Serialization & Position Key Sensitivity
// ---------------------------------------------------------------------------
{
  const pgn = `[Variant "Trapdoor Chess"]
[White "Player 1"]
[Black "Player 2"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Nf6 5. Nc3 Bb4 6. Ke2 O-O 7. Be3 d5 8. Qd3 Re8 9. Rd1 Bg4+ 10. f3 Bd7 11. g4 g6 12. Bg2 Kg7`;
  const parsed = parseFenOrPgnInput(pgn);
  assert.strictEqual(parsed.ok, true, `Trapdoor PGN must parse cleanly: ${parsed.error || ''}`);
  assert.strictEqual(parsed.variant, 'trapdoor');
  assert.strictEqual(parsed.plies, 24);
  assert.strictEqual(parsed.state.trapdoor.collapsed, true, '24th ply in Trapdoor PGN collapses outer ring');
  assert.strictEqual(parsed.state.status, 'playing', 'Both Kings evacuated to e2 & e7 so game continues on 6x6');
  assert.strictEqual(parsed.state.board[sq('d1').r][sq('d1').c], null, 'White Rd1 dropped into abyss');
  assert.strictEqual(parsed.state.board[sq('e8').r][sq('e8').c], null, 'Black Re8 dropped into abyss');

  // Network serialize -> hydrate round-trip preserves trapdoor metadata & history frames
  const wire = serializeAuthoritativeState(parsed.state);
  const hydrated = validateAndHydrateState(wire);
  assert(hydrated && hydrated.trapdoor, 'Hydrated state preserves trapdoor meta');
  assert.strictEqual(hydrated.trapdoor.collapsed, true);
  assert.strictEqual(hydrated.trapdoor.pliesLeft, 0);

  // Position key distinguishes pre-drop ply counts
  const sA = createCustomState({ variant: 'trapdoor', board: makeBoard({ e2: 'wk', e7: 'bk' }), turn: 'w', trapdoorPliesLeft: 6 });
  const sB = createCustomState({ variant: 'trapdoor', board: makeBoard({ e2: 'wk', e7: 'bk' }), turn: 'w', trapdoorPliesLeft: 2 });
  assert.notStrictEqual(computePositionKey(sA), computePositionKey(sB), 'Trapdoor position key encodes pliesLeft');

  console.log('4. PASS: 24-ply Trapdoor PGN replay, network codec round-trip & position key verified!');
}

// ---------------------------------------------------------------------------
// 5. Compiled Rust -> WASM World-Class Trapdoor Solver (Reversibility, Tactics & MultiPV PVs)
// ---------------------------------------------------------------------------
{
  const wasmBytes = fs.readFileSync(path.join(REPO_DIR, 'assets/engine/custom/apex_engine.wasm'));
  const inst = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {
    env: { js_now_ms: () => performance.now() }
  });
  const ex = inst.exports;
  ex.init_engine(16);

  const writeStr = (s) => {
    const enc = new TextEncoder().encode(s);
    const ptr = ex.get_io_ptr();
    new Uint8Array(ex.memory.buffer, ptr, enc.length).set(enc);
    return enc.length;
  };
  const readStr = (len) => new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ex.get_io_ptr(), len));

  // 5A. Exact zero-mismatch make/unmake reversibility across the Move-12 drop + auto-promotion!
  // Returns 0 on ANY bitboard/mailbox/score/hash/countdown mismatch, or verified node count > 0 on 100% parity!
  const dropFen = 'r3k2r/1Ppp1ppp/8/8/8/8/1pPP1PPP/R3K2R w KQkq - 0 12|td:2';
  const revNodes = ex.verify_trapdoor_reversibility(writeStr(dropFen), 3);
  assert(revNodes > 500, `Trapdoor WASM reversibility must verify >500 nodes with 0 mismatches, got ${revNodes}`);

  // 5B. Rim King Evacuation vs Hanging Queen bait (td:2): MUST evacuate Ke1->e2/d2 instead of greedily taking Qc5 with Rc3!
  const baitFen = '8/4k3/8/2q5/8/2R5/5PP1/4K3 w - - 0 12|td:2';
  const baitRes = JSON.parse(readStr(ex.search_position(7, writeStr(baitFen), 10, 400, 3, 64, 64, 0x3f, 1)));
  assert(
    ['e1d2', 'e1e2', 'e1f2'].includes(baitRes.best),
    `Engine MUST evacuate rim King on Move 12 instead of taking Queen, got ${baitRes.best}`
  );
  assert(Array.isArray(baitRes.cands) && baitRes.cands.length >= 2, 'Returns MultiPV candidates');
  assert(typeof baitRes.cands[0].pv === 'string' && baitRes.cands[0].pv.length >= 4, 'Line 1 includes full PV');
  assert(typeof baitRes.cands[1].pv === 'string' && baitRes.cands[1].pv.length >= 4, 'Line 2 ALSO includes full PV');

  // 5C. Trap Enemy Rim King! Black King on h8, only escape g7; g6 blocks Rg1, so ONLY Rxf7!! slices the 7th rank to trap Kh8 -> +29998!
  const trapFen = '7k/5p2/6p1/8/8/8/4K3/5R2 w - - 0 12|td:2';
  const trapRes = JSON.parse(readStr(ex.search_position(7, writeStr(trapFen), 10, 400, 3, 64, 64, 0x3f, 1)));
  assert.strictEqual(trapRes.best, 'f1f7', `Engine MUST find Rxf7!! trapping Black King on h8, got ${trapRes.best}`);
  assert(trapRes.eval >= 29000, `Expected forced drop-win eval >= 29000, got ${trapRes.eval}`);

  // 5D. Post-Drop 6x6 Mate-in-2 Solver: 1. Kf5!! (+29997) beats 1. c7=Q+ (+29995, M3) because
  // on the 6x6 board 1. Kf5!! threatens 2. c7=Q# against EVERY Black reply (including 1... b2=Q, 1... Ke7, 1... Kg7)!
  const promo6x6Fen = '8/5k2/2P5/4K3/8/1p6/8/8 w - - 0 13|td:0';
  const promoRes = JSON.parse(readStr(ex.search_position(7, writeStr(promo6x6Fen), 16, 400, 3, 64, 64, 0x3f, 1)));
  assert.strictEqual(promoRes.best, 'e5f5', `6x6 solver MUST find quiet Mate-in-2 Kf5!! over M3 c7=Q+, got ${promoRes.best}`);
  assert.strictEqual(promoRes.eval, 29997, `Expected exact Mate-in-2 score +29997, got ${promoRes.eval}`);
  assert(promoRes.cands.some((c) => c.uci === 'c6c7q' && c.score >= 29990), 'MultiPV also finds c6c7q forced mate on 6x6 rank 7');

  console.log(`5. PASS: Compiled Apex Trapdoor WASM verified (${revNodes} rev nodes/0 mismatches, Rxf7!! +${trapRes.eval}, 6x6 Kf5!! +M2 [${promoRes.nps} NPS], MultiPV PVs)!`);
}

console.log('\nALL TRAPDOOR CHESS TESTS PASSED!');
