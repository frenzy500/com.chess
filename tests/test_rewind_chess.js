'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { getAppSources, loadAppExports } = require('./load-app');

const { repoDir, html: indexHtml } = getAppSources();
const app = loadAppExports();

const {
  VARIANT_DEFS,
  createInitialState,
  createCustomState,
  getLegalMovesForSquare,
  getAllLegalMoves,
  tryMakeMove,
  applyMove,
  isSquareAttacked,
  isInCheck,
  computePositionKey,
  serializeStateForPeer,
  validateAndHydrateState,
  findBestTier2BotMove,
  parseUciMoveForState,
  parsePgnToState,
  isRewindChessState,
  rewindSqToIdx,
  rewindIdxToSq,
  createInitialRewindGrid,
  isSquareAttackedByRewind,
  computeRewindMinefieldMap,
  countRemainingRewinds
} = app;

function sq(alg) {
  return { r: 8 - Number(alg[1]), c: alg.charCodeAt(0) - 97 };
}
function idx(alg) {
  const p = sq(alg);
  return rewindSqToIdx(p.r, p.c);
}
function emptyBoard() {
  return Array.from({ length: 8 }, () => Array(8).fill(null));
}
function play(state, fromAlg, toAlg, promo = null) {
  const next = tryMakeMove(state, sq(fromAlg), sq(toAlg), promo);
  assert(next, `Expected move ${fromAlg}->${toAlg} to be legal in state`);
  return next;
}
function findMove(state, fromAlg, toAlg) {
  const f = sq(fromAlg);
  const t = sq(toAlg);
  return getLegalMovesForSquare(state, f.r, f.c).find((m) => m.to.r === t.r && m.to.c === t.c) || null;
}

console.log('Running Rewind Chess Official Rules Verification Suite...\n');

// ---------------------------------------------------------------------------
// 0. Variant Registration, UI Markup & Code Hygiene
// ---------------------------------------------------------------------------
assert(VARIANT_DEFS.rewind && VARIANT_DEFS.rewind.rewindChess === true, 'Rewind variant registered');
assert(indexHtml.includes('id="icon-variant-rewind"'), 'SVG sprite includes #icon-variant-rewind');
assert(indexHtml.includes('id="rewind-vfx-layer"'), 'Board shell includes #rewind-vfx-layer');
assert(indexHtml.includes('id="rewind-hud"'), 'Board stage includes #rewind-hud');
assert(indexHtml.includes('id="rewind-danger-toggle"'), 'Rewind HUD includes danger squares toggle');
assert(indexHtml.includes('<option value="rewind">Rewind Chess</option>'), 'PGN modal includes Rewind Chess option');

const rewindCss = fs.readFileSync(path.join(repoDir, 'css', 'rewind.css'), 'utf8');
assert(!/backdrop-filter/i.test(rewindCss), 'css/rewind.css must not use backdrop-filter');
const rewindJs = fs.readFileSync(path.join(repoDir, 'js', 'rewind-chess.js'), 'utf8');
const uiRewindJs = fs.readFileSync(path.join(repoDir, 'js', 'ui-rewind.js'), 'utf8');
assert(!/innerHTML|outerHTML|insertAdjacentHTML/.test(rewindJs + uiRewindJs), 'No unsafe HTML injection in Rewind modules');
console.log('0. PASS: Variant registration, HTML/CSS wiring & hygiene verified.');

// ---------------------------------------------------------------------------
// 1. Section 1: Piece History (Landed Squares Only & Castling)
// ---------------------------------------------------------------------------
{
  let st = createInitialState('rewind');
  assert.strictEqual(isRewindChessState(st), true);
  assert.strictEqual(st.status, 'playing');

  // Every starting piece begins with used=false and hist=[starting square]
  const wCounts = countRemainingRewinds(st, 'w');
  assert.strictEqual(wCounts.unused, 16);
  assert.strictEqual(wCounts.armed, 0);
  assert.deepStrictEqual(st.rewind[7][3].hist.slice(), [idx('d1')]);

  // Sliding piece (Queen d1 -> h5): ONLY d1 and h5 recorded — NEVER e2, f3, g4!
  st = play(st, 'e2', 'e4');
  st = play(st, 'a7', 'a6');
  st = play(st, 'd1', 'h5');
  const qCell = st.rewind[sq('h5').r][sq('h5').c];
  assert.strictEqual(qCell.used, false);
  assert.deepStrictEqual(qCell.hist.slice(), [idx('h5'), idx('d1')].sort((a, b) => a - b));
  assert(!qCell.hist.includes(idx('e2')), 'Sliding Queen must NOT record passed-through e2');
  assert(!qCell.hist.includes(idx('f3')), 'Sliding Queen must NOT record passed-through f3');
  assert(!qCell.hist.includes(idx('g4')), 'Sliding Queen must NOT record passed-through g4');

  // Castling records castled squares for BOTH King and Rook while keeping their starting squares
  const b = emptyBoard();
  b[7][4] = 'wk';
  b[7][7] = 'wr';
  b[0][4] = 'bk';
  b[0][0] = 'br';
  let cst = createCustomState({
    variant: 'rewind',
    board: b,
    turn: 'w',
    castling: { wK: true, wQ: false, bK: false, bQ: true }
  });
  cst = play(cst, 'e1', 'g1'); // White O-O
  const wkCell = cst.rewind[7][6];
  const wrCell = cst.rewind[7][5];
  assert.deepStrictEqual(wkCell.hist.slice(), [idx('e1'), idx('g1')].sort((a, b) => a - b));
  assert.deepStrictEqual(wrCell.hist.slice(), [idx('f1'), idx('h1')].sort((a, b) => a - b));
  assert.strictEqual(wkCell.used, false);
  assert.strictEqual(wrCell.used, false);

  cst = play(cst, 'e8', 'c8'); // Black O-O-O
  const bkCell = cst.rewind[0][2];
  const brCell = cst.rewind[0][3];
  assert.deepStrictEqual(bkCell.hist.slice(), [idx('c8'), idx('e8')].sort((a, b) => a - b));
  assert.deepStrictEqual(brCell.hist.slice(), [idx('a8'), idx('d8')].sort((a, b) => a - b));
}
console.log('1. PASS: Section 1 — Landed-only sliding history & castling King/Rook histories verified.');

// ---------------------------------------------------------------------------
// 2. Section 2: One-Time Rewind, Unblocked Direct Jump, Capture, Friendly Block & Normal Retreat
// ---------------------------------------------------------------------------
{
  // Rook moves a1 -> a4, blocker placed on a2, enemy Knight walks onto a1 -> Rook rewinds a4x~a1 over blocker!
  const b2 = emptyBoard();
  b2[7][7] = 'wk'; // h1 (away from c2 knight)
  b2[7][0] = 'wr'; // a1
  b2[5][2] = 'wn'; // c3 -> will move to a2 to block a4..a1!
  b2[0][4] = 'bk';
  b2[6][2] = 'bn'; // c2 -> will move to a1!
  let st = createCustomState({ variant: 'rewind', board: b2, turn: 'w' });
  st = play(st, 'a1', 'a4'); // Rook history: [a1, a4]
  st = play(st, 'c2', 'a1'); // Black knight sits on a1!
  st = play(st, 'c3', 'a2'); // White knight now blocks normal a-file path between a4 and a1!
  st = play(st, 'e8', 'f8');

  // Verify Rook on a4 can STILL directly rewind-jump over own Knight on a2 to capture Black Knight on a1!
  const rwCap = findMove(st, 'a4', 'a1');
  assert(rwCap && rwCap.isRewind === true, 'Blocked Rook must be able to direct-jump Rewind over a2 to a1');
  assert(rwCap.captureSq && rwCap.captureSq.r === 7 && rwCap.captureSq.c === 0, 'Rewind onto enemy must capture it');

  st = applyMove(st, rwCap);
  assert.strictEqual(st.board[7][0], 'wr');
  assert.strictEqual(st.rewind[7][0].used, true, 'Rook Rewind charge must be spent after rewinding');
  assert.strictEqual(st.moveHistory[st.moveHistory.length - 1], 'Ra4x~a1');
  assert(st.captured.w.includes('n'), 'Captured enemy knight recorded in White tray');

  // After using Rewind, Rook moves a1 -> g1 -> cannot rewind to a4 or a1!
  st = play(st, 'f8', 'e8');
  st = play(st, 'a1', 'g1'); // Rook moves normally to g1, still used=true
  st = play(st, 'e8', 'f8');
  const spentRewinds = getLegalMovesForSquare(st, 7, 6).filter((m) => m.isRewind);
  assert.strictEqual(spentRewinds.length, 0, 'Once used, a piece can NEVER rewind again');

  // Friendly piece blocks Rewind destination:
  const b3 = emptyBoard();
  b3[7][4] = 'wk';
  b3[7][1] = 'wn';
  b3[7][0] = 'wr';
  b3[0][4] = 'bk';
  let st3 = createCustomState({ variant: 'rewind', board: b3, turn: 'w' });
  st3 = play(st3, 'b1', 'c3'); // Knight hist: [b1, c3]
  st3 = play(st3, 'e8', 'd8');
  st3 = play(st3, 'a1', 'b1'); // White Rook now occupies b1!
  st3 = play(st3, 'd8', 'e8');
  assert.strictEqual(findMove(st3, 'c3', 'b1'), null, 'Cannot rewind onto a square occupied by your own piece');

  // Normal retreat preserves unused Rewind charge (doesn't waste it!)
  let st4 = createInitialState('rewind');
  st4 = play(st4, 'g1', 'f3');
  st4 = play(st4, 'a7', 'a6');
  const retreat = findMove(st4, 'f3', 'g1');
  assert(retreat && !retreat.isRewind, 'Normal unblocked retreat Nf3-g1 must use normal move, preserving Rewind');
  st4 = applyMove(st4, retreat);
  assert.strictEqual(st4.rewind[7][6].used, false, 'Normal retreat keeps Rewind charge unused');
}
console.log('2. PASS: Section 2 — Unblocked Rewind jump, capture, one-time spend, friendly block & normal retreat verified.');

// ---------------------------------------------------------------------------
// 3. Section 3: Pawn Rewinds, Starting Rank 2-Square Push, No Rewind En Passant & Promotions
// ---------------------------------------------------------------------------
{
  // 3A. Pawn rewinds back to starting rank (e4<-e2) -> regains 2-square push + en passant
  let st = createInitialState('rewind');
  st = play(st, 'e2', 'e4');
  st = play(st, 'd7', 'd5');
  st = play(st, 'a2', 'a3');
  st = play(st, 'd5', 'd4'); // Black pawn on d4 ready to capture e4 en passant later!

  const pawnRw = findMove(st, 'e4', 'e2');
  assert(pawnRw && pawnRw.isRewind === true, 'Pawn on e4 must be able to rewind back to e2');
  st = applyMove(st, pawnRw);
  assert.strictEqual(st.board[6][4], 'wp');
  assert.strictEqual(st.rewind[6][4].used, true);
  assert.strictEqual(st.moveHistory[st.moveHistory.length - 1], 'e4~e2');

  st = play(st, 'a7', 'a6');
  // Now White pawn on e2 must have 2-square forward push e2->e4 again!
  const twoPush = findMove(st, 'e2', 'e4');
  assert(twoPush && !twoPush.isRewind && twoPush.enPassantTarget, 'Pawn rewound to 2nd rank regains 2-square push');
  st = applyMove(st, twoPush);
  assert(st.enPassant && st.enPassant.r === 5 && st.enPassant.c === 4, 'Standard en passant enabled after re-earned 2-square push');
  const epCap = findMove(st, 'd4', 'e3');
  assert(epCap && epCap.isEnPassant, 'Black pawn on d4 can capture en passant on e3');

  // 3B. Rewinding a pawn onto 4th rank (e2->e4->e5 then e5<-e4) MUST NOT allow en passant!
  let stEp = createInitialState('rewind');
  stEp = play(stEp, 'e2', 'e4');
  stEp = play(stEp, 'd7', 'd5');
  stEp = play(stEp, 'e4', 'e5');
  stEp = play(stEp, 'd5', 'd4');
  const rwTo4th = findMove(stEp, 'e5', 'e4');
  assert(rwTo4th && rwTo4th.isRewind === true);
  stEp = applyMove(stEp, rwTo4th);
  assert.strictEqual(stEp.enPassant, null, 'Rewinding a pawn onto 4th rank must NOT set enPassant');
  assert.strictEqual(findMove(stEp, 'd4', 'e3'), null, 'Opponent cannot en passant a pawn that rewound onto 4th rank');

  // 3C. Pawn Rewind Capture: pawn captures enemy piece standing on its past square!
  let stCap = createInitialState('rewind');
  stCap = play(stCap, 'e2', 'e4');
  stCap = play(stCap, 'g8', 'f6');
  stCap = play(stCap, 'e4', 'e5');
  stCap = play(stCap, 'f6', 'e4'); // Black Knight lands on White pawn's past square e4!
  const pRwCap = findMove(stCap, 'e5', 'e4');
  assert(pRwCap && pRwCap.isRewind && pRwCap.captureSq, 'Pawn can rewind-capture enemy piece on e4');
  stCap = applyMove(stCap, pRwCap);
  assert.strictEqual(stCap.board[4][4], 'wp');
  assert.strictEqual(stCap.moveHistory[stCap.moveHistory.length - 1], 'e5x~e4');

  // 3D. Pawn Promotion keeps full history AND unused Rewind charge
  const bP1 = emptyBoard();
  bP1[7][4] = 'wk';
  bP1[3][7] = 'bk'; // h5 (off 8th rank & off a8-h1 diagonal!)
  bP1[2][0] = 'wp'; // a6 -> a7 -> a8=Q
  let stP1 = createCustomState({ variant: 'rewind', board: bP1, turn: 'w' });
  stP1 = play(stP1, 'a6', 'a7');
  stP1 = play(stP1, 'h5', 'h4');
  stP1 = play(stP1, 'a7', 'a8', 'q'); // Promotes to Queen!
  const qPromo = stP1.rewind[0][0];
  assert.strictEqual(qPromo.used, false, 'Promoted piece keeps unused Rewind');
  assert.deepStrictEqual(qPromo.hist.slice(), [idx('a8'), idx('a7'), idx('a6')].sort((a, b) => a - b));
  stP1 = play(stP1, 'h4', 'h5');
  stP1 = play(stP1, 'a8', 'h1'); // Move Queen away from a-file
  stP1 = play(stP1, 'h5', 'g5');
  // Queen on h1 can now Rewind straight back to the pawn's old square a6!
  const qRwToPawnSq = findMove(stP1, 'h1', 'a6');
  assert(qRwToPawnSq && qRwToPawnSq.isRewind, 'Promoted Queen can rewind to pawn past square a6');

  // 3E. Pawn Promotion after ALREADY using Rewind -> NO new Rewind!
  const bP2 = emptyBoard();
  bP2[7][4] = 'wk';
  bP2[3][7] = 'bk';
  bP2[2][0] = 'wp';
  let stP2 = createCustomState({ variant: 'rewind', board: bP2, turn: 'w' });
  stP2 = play(stP2, 'a6', 'a7');
  stP2 = play(stP2, 'h5', 'h4');
  stP2 = play(stP2, 'a7', 'a6'); // Rewind used by pawn!
  assert.strictEqual(stP2.rewind[2][0].used, true);
  stP2 = play(stP2, 'h4', 'h5');
  stP2 = play(stP2, 'a6', 'a7');
  stP2 = play(stP2, 'h5', 'h4');
  stP2 = play(stP2, 'a7', 'a8', 'q');
  assert.strictEqual(stP2.rewind[0][0].used, true, 'Promoted piece must NOT get a new Rewind if pawn already used it');
  stP2 = play(stP2, 'h4', 'h5');
  stP2 = play(stP2, 'a8', 'h1');
  stP2 = play(stP2, 'h5', 'g5');
  assert.strictEqual(findMove(stP2, 'h1', 'a6'), null, 'Used-before-promo Queen cannot rewind to a6');
}
console.log('3. PASS: Section 3 — Pawn Rewinds, 2-step restoration, no rewind EP, pawn capture & promotion rules verified.');

// ---------------------------------------------------------------------------
// 4. Section 4: Castling Rights Permanently Gone & No 1-Turn Un-Castle
// ---------------------------------------------------------------------------
{
  const b = emptyBoard();
  b[7][4] = 'wk';
  b[7][7] = 'wr';
  b[0][4] = 'bk';
  let st = createCustomState({
    variant: 'rewind',
    board: b,
    turn: 'w',
    castling: { wK: true, wQ: false, bK: false, bQ: false }
  });
  st = play(st, 'e1', 'g1'); // White O-O (King e1->g1, Rook h1->f1)
  assert.strictEqual(st.castling.wK, false);
  st = play(st, 'e8', 'd8');
  // White King rewinds g1<-e1 (f1 rook is in between, so King jumps right over f1!)
  const kRw = findMove(st, 'g1', 'e1');
  assert(kRw && kRw.isRewind, 'Castled King can rewind g1<-e1 jumping over Rook on f1');
  st = applyMove(st, kRw);
  assert.strictEqual(st.board[7][4], 'wk');
  assert.strictEqual(st.board[7][5], 'wr', 'No 1-turn un-castle: Rook stays on f1 when King rewinds');
  assert.strictEqual(st.rewind[7][4].used, true);
  assert.strictEqual(st.rewind[7][5].used, false);
  st = play(st, 'd8', 'e8');
  // Rook returns to h1 on a separate turn (normal move f1->h1)
  st = play(st, 'f1', 'h1');
  st = play(st, 'e8', 'd8');
  // Even with King back on e1 and Rook back on h1, castling is PERMANENTLY GONE!
  assert.strictEqual(st.castling.wK, false);
  assert.strictEqual(findMove(st, 'e1', 'g1'), null, 'Rewinding King/Rook back to starting squares NEVER restores castling');
}
console.log('4. PASS: Section 4 — Permanent castling loss & no 1-turn un-castle verified.');

// ---------------------------------------------------------------------------
// 5. Section 5: Check, Checkmate & Minefield Squares
// ---------------------------------------------------------------------------
{
  // 5A. King cannot step onto OR castle through/into an enemy Rewind minefield square
  const bCastle = emptyBoard();
  bCastle[7][4] = 'wk';
  bCastle[7][7] = 'wr';
  bCastle[0][4] = 'bk';
  bCastle[7][5] = 'bn'; // Black Knight starts on f1
  let st = createCustomState({
    variant: 'rewind',
    board: bCastle,
    turn: 'b',
    castling: { wK: true, wQ: false, bK: false, bQ: false }
  });
  st = play(st, 'f1', 'h2'); // f1 is now empty, NOT attacked normally by Nh2, BUT is in Nh2's unused Rewind history!
  assert.strictEqual(isSquareAttackedByRewind(st, 7, 5, 'b'), true, 'f1 must be attacked by Black Knight Rewind minefield');
  assert.strictEqual(isSquareAttacked(st, 7, 5, 'b'), true, 'isSquareAttacked includes Rewind minefields');
  assert.strictEqual(findMove(st, 'e1', 'f1'), null, 'White King cannot step onto minefield square f1');
  assert.strictEqual(findMove(st, 'e1', 'g1'), null, 'White King cannot castle through minefield square f1');

  // Capturing enemy piece on h2 removes its Rewind minefield immediately!
  st = play(st, 'h1', 'h2');
  assert.strictEqual(isSquareAttackedByRewind(st, 7, 5, 'b'), false, 'Capturing enemy piece immediately removes its Rewind minefield');
  st = play(st, 'e8', 'd8');
  assert(findMove(st, 'e1', 'f1'), 'White King can now step onto f1 after minefield owner was captured');

  // Spending Rewind also removes minefield immediately, unlocking O-O!
  const bSpend = emptyBoard();
  bSpend[7][4] = 'wk';
  bSpend[7][7] = 'wr';
  bSpend[6][2] = 'wp';
  bSpend[0][4] = 'bk';
  bSpend[7][5] = 'bn';
  let stS = createCustomState({
    variant: 'rewind',
    board: bSpend,
    turn: 'b',
    castling: { wK: true, wQ: false, bK: false, bQ: false }
  });
  stS = play(stS, 'f1', 'h2');
  stS = play(stS, 'c2', 'c3');
  stS = play(stS, 'h2', 'g4');
  stS = play(stS, 'c3', 'c4');
  stS = play(stS, 'g4', 'f6');
  stS = play(stS, 'c4', 'c5');
  stS = play(stS, 'f6', 'd5'); // hist: [f1, h2, g4, f6, d5]
  stS = play(stS, 'c5', 'c6');
  assert.strictEqual(findMove(stS, 'e1', 'g1'), null, 'Cannot castle O-O while f1 is a Rewind minefield');
  const spendRw = findMove(stS, 'd5', 'g4');
  assert(spendRw && spendRw.isRewind, 'Black Knight on d5 rewinds to g4, spending its Rewind');
  stS = applyMove(stS, spendRw);
  assert.strictEqual(stS.rewind[sq('g4').r][sq('g4').c].used, true);
  assert.strictEqual(isSquareAttackedByRewind(stS, 7, 5, 'b'), false, 'Minefield on f1 disappears once Black Knight uses its Rewind');
  assert(findMove(stS, 'e1', 'g1'), 'White can now castle O-O once minefield owner spent its Rewind');

  // King cannot capture an enemy piece standing on another unused enemy piece's past square (protected by Rewind!)
  const bProt = emptyBoard();
  bProt[7][4] = 'wk';
  bProt[0][4] = 'bk';
  bProt[6][4] = 'bp'; // Black pawn on e2 — standing on Black Rook's past square e2!
  bProt[0][0] = 'br'; // Black Rook on a8 with hist [a8, e2], used=false
  const rwProt = createInitialRewindGrid(bProt);
  rwProt[0][0] = { used: false, hist: [idx('a8'), idx('e2')].sort((a, b) => a - b) };
  const stProt = createCustomState({ variant: 'rewind', board: bProt, turn: 'w', rewind: rwProt });
  assert.strictEqual(findMove(stProt, 'e1', 'e2'), null, 'White King cannot capture enemy pawn on e2 defended by unused enemy Rewind');

  // 5B. King escapes apparent checkmate by Rewinding out of check (including capturing undefended enemy!)
  const bEsc = emptyBoard();
  bEsc[0][7] = 'bk';
  bEsc[2][7] = 'wk'; // wait: Black King on h8, White Rook on a8 checks, White Rook on b7 covers 7th rank -> normal checkmate!
  const bMateEsc = emptyBoard();
  bMateEsc[0][7] = 'bk'; // Black King on h8
  bMateEsc[7][4] = 'wk';
  bMateEsc[0][0] = 'wr'; // Ra8 checks h8!
  bMateEsc[1][1] = 'wr'; // Rb7 covers g7 & h7!
  bMateEsc[5][4] = 'wn'; // Undefended White Knight on e3 — which is in Black King's history!
  const rwEsc = createInitialRewindGrid(bMateEsc);
  rwEsc[0][7] = { used: false, hist: [idx('h8'), idx('e3')].sort((a, b) => a - b) };
  const stEsc = createCustomState({ variant: 'rewind', board: bMateEsc, turn: 'b', rewind: rwEsc });
  assert.strictEqual(stEsc.status, 'playing', 'NOT checkmate because Black King can rewind-capture undefended Knight on e3!');
  assert.strictEqual(stEsc.inCheck, true);
  const kEscMove = findMove(stEsc, 'h8', 'e3');
  assert(kEscMove && kEscMove.isRewind && kEscMove.captureSq, 'Black King escapes check by rewind-capturing on e3');
  const afterEsc = applyMove(stEsc, kEscMove);
  assert.strictEqual(afterEsc.board[sq('e3').r][sq('e3').c], 'bk');
  assert.strictEqual(afterEsc.inCheck, false);

  // 5C. Non-King piece rewinds to capture checking piece -> escapes apparent checkmate!
  const bSave = emptyBoard();
  bSave[0][7] = 'bk';
  bSave[7][4] = 'wk';
  bSave[0][0] = 'wr'; // Checking on a8
  bSave[1][1] = 'wr'; // Covers 7th rank
  bSave[4][4] = 'bp'; // Black pawn on e4 whose history includes a8!
  const rwSave = createInitialRewindGrid(bSave);
  rwSave[4][4] = { used: false, hist: [idx('a8'), idx('e4')].sort((a, b) => a - b) };
  const stSave = createCustomState({ variant: 'rewind', board: bSave, turn: 'b', rewind: rwSave });
  assert.strictEqual(stSave.status, 'playing', 'NOT checkmate because Black pawn can rewind-capture checker on a8');
  const pSave = findMove(stSave, 'e4', 'a8');
  assert(pSave && pSave.isRewind && pSave.captureSq);

  // 5D. Not stalemate if defender has a legal Rewind!
  const bNoStale = emptyBoard();
  bNoStale[0][7] = 'bk';
  bNoStale[2][6] = 'wq'; // Covers g8, g7, h7 -> Black King has 0 normal moves!
  bNoStale[7][4] = 'wk';
  const rwNoStale = createInitialRewindGrid(bNoStale);
  rwNoStale[0][7] = { used: false, hist: [idx('a1'), idx('h8')].sort((a, b) => a - b) };
  const stNoStale = createCustomState({ variant: 'rewind', board: bNoStale, turn: 'b', rewind: rwNoStale });
  assert.strictEqual(stNoStale.status, 'playing', 'NOT stalemate because Black King can rewind to a1');
  assert(findMove(stNoStale, 'h8', 'a1')?.isRewind);

  // 5E. Delivering checkmate via Rewind!
  const bDel2 = emptyBoard();
  bDel2[0][7] = 'bk';
  bDel2[1][5] = 'wk'; // White King on f7 defends g7 and covers g8
  bDel2[7][1] = 'wq'; // White Queen on b1 (cannot reach g7 normally!) with history [b1, g7]
  const rwDel = createInitialRewindGrid(bDel2);
  rwDel[7][1] = { used: false, hist: [idx('b1'), idx('g7')].sort((a, b) => a - b) };
  const stDel = createCustomState({ variant: 'rewind', board: bDel2, turn: 'w', rewind: rwDel });
  const rwMate = findMove(stDel, 'b1', 'g7');
  assert(rwMate && rwMate.isRewind);
  const afterMate = applyMove(stDel, rwMate);
  assert.strictEqual(afterMate.status, 'checkmate', 'Rewinding a piece can deliver checkmate');
  assert.strictEqual(afterMate.winner, 'w');
  assert.strictEqual(afterMate.moveHistory[afterMate.moveHistory.length - 1], 'Qb1~g7#');

  // 5F. Pin safety: cannot rewind a pinned piece if doing so exposes King!
  const bPin = emptyBoard();
  bPin[7][4] = 'wk';
  bPin[5][4] = 'wr'; // Pinned on e3 by Black Rook on e8!
  bPin[0][4] = 'br';
  bPin[0][0] = 'bk';
  const rwPin = createInitialRewindGrid(bPin);
  rwPin[5][4] = { used: false, hist: [idx('a1'), idx('e3')].sort((a, b) => a - b) };
  const stPin = createCustomState({ variant: 'rewind', board: bPin, turn: 'w', rewind: rwPin });
  assert.strictEqual(findMove(stPin, 'e3', 'a1'), null, 'Pinned Rook cannot rewind off the e-file exposing King');
}
console.log('5. PASS: Section 5 — Minefield attacks, capture/spend clearing, pins, Rewind escapes & Rewind checkmate verified.');

// ---------------------------------------------------------------------------
// 6. Section 6: Draws (Stalemate, Insufficient Material, 50-Move Rule & Threefold Repetition)
// ---------------------------------------------------------------------------
{
  // 6A. True stalemate (0 normal moves AND 0 Rewinds)
  const bStale = emptyBoard();
  bStale[0][7] = 'bk';
  bStale[2][6] = 'wq';
  bStale[7][4] = 'wk';
  const stStale = createCustomState({ variant: 'rewind', board: bStale, turn: 'b' });
  assert.strictEqual(stStale.status, 'stalemate');

  // 6B. Insufficient material (K vs K)
  const bMat = emptyBoard();
  bMat[7][4] = 'wk';
  bMat[0][4] = 'bk';
  bMat[6][4] = 'bp';
  let stMat = createCustomState({ variant: 'rewind', board: bMat, turn: 'w' });
  stMat = play(stMat, 'e1', 'e2'); // White King captures last Black pawn -> K vs K draw!
  assert.strictEqual(stMat.status, 'draw_material');

  // 6C. 50-move rule: pawn Rewind resets clock to 0; non-capture non-pawn Rewind increments to 100 -> draw_50!
  const b50 = emptyBoard();
  b50[7][4] = 'wk';
  b50[4][4] = 'wp';
  b50[7][0] = 'wr';
  b50[0][4] = 'bk';
  const rw50 = createInitialRewindGrid(b50);
  rw50[4][4] = { used: false, hist: [idx('e2'), idx('e4')].sort((a, b) => a - b) };
  rw50[7][0] = { used: false, hist: [idx('a1'), idx('b3')].sort((a, b) => a - b) };
  const st50 = createCustomState({ variant: 'rewind', board: b50, turn: 'w', rewind: rw50 });
  st50.halfMoveClock = 99;
  const afterPawnRw = play(st50, 'e4', 'e2');
  assert.strictEqual(afterPawnRw.halfMoveClock, 0, 'Non-capture pawn Rewind MUST reset 50-move counter to 0');
  assert.strictEqual(afterPawnRw.status, 'playing');

  const st50b = createCustomState({ variant: 'rewind', board: b50, turn: 'w', rewind: rw50 });
  st50b.halfMoveClock = 99;
  const afterRookRw = play(st50b, 'a1', 'b3');
  assert.strictEqual(afterRookRw.halfMoveClock, 100, 'Non-capture non-pawn Rewind increments 50-move counter');
  assert.strictEqual(afterRookRw.status, 'draw_50', '50-move rule draws at halfMoveClock === 100');

  // 6D. Threefold repetition includes remaining Rewind charges and visited histories!
  let stRep = createInitialState('rewind');
  const k0 = computePositionKey(stRep);
  stRep = play(stRep, 'g1', 'f3');
  stRep = play(stRep, 'g8', 'f6'); // 1st occurrence of (Nf3, Nf6) with histories [f3,g1] & [f6,g8]
  stRep = play(stRep, 'f3', 'g1');
  stRep = play(stRep, 'f6', 'g8');
  const k1 = computePositionKey(stRep);
  // Same board/turn/castling, BUT Knights now have f3/f6 in their visited histories -> MUST differ from k0!
  assert.notStrictEqual(k0, k1, 'Position key must distinguish newly visited square histories');
  assert.strictEqual(stRep.status, 'playing');
  stRep = play(stRep, 'g1', 'f3');
  stRep = play(stRep, 'g8', 'f6'); // 2nd occurrence of (Nf3, Nf6)
  assert.strictEqual(stRep.status, 'playing', '2nd occurrence is not yet threefold');
  stRep = play(stRep, 'f3', 'g1');
  stRep = play(stRep, 'f6', 'g8');
  assert.strictEqual(stRep.status, 'playing', 'Still not threefold after 2nd Ng8 because initial position had different histories');
  stRep = play(stRep, 'g1', 'f3');
  stRep = play(stRep, 'g8', 'f6'); // 3rd occurrence of exact same board + histories + unused charges!
  assert.strictEqual(stRep.status, 'draw_repetition', '3rd occurrence with identical Rewind state triggers threefold draw');
}
console.log('6. PASS: Section 6 — Stalemate, insufficient material, 50-move clock & Rewind-aware threefold repetition verified.');

// ---------------------------------------------------------------------------
// 7. P2P Wire Codec Round-Trip, Apex Rewind Bot & PGN Import/Export
// ---------------------------------------------------------------------------
{
  // 7A. P2P serializeStateForPeer -> validateAndHydrateState
  let st = createInitialState('rewind');
  st = play(st, 'e2', 'e4');
  st = play(st, 'e7', 'e5');
  st = play(st, 'e4', 'e2'); // White pawn rewinds e4<-e2!
  const wire = serializeStateForPeer(st, 'b');
  const hydrated = validateAndHydrateState(JSON.parse(JSON.stringify(wire)));
  assert(hydrated, 'Hydrated Rewind state must be valid');
  assert.strictEqual(hydrated.variant, 'rewind');
  assert.strictEqual(hydrated.rewind[6][4].used, true, 'Spent Rewind flag preserved across P2P wire');
  assert.deepStrictEqual(hydrated.rewind[6][4].hist.slice(), [idx('e4'), idx('e2')].sort((a, b) => a - b));
  assert.strictEqual(hydrated.lastMove.isRewind, true);
  assert.strictEqual(hydrated.moveHistory[2], 'e4~e2', 'sanitizeSAN preserves ~ Rewind notation');

  // 7B. Apex Rewind Bot finds forced Rewind checkmate-in-1 and parses 'w' UCI cleanly
  const bBot = emptyBoard();
  bBot[0][7] = 'bk';
  bBot[1][5] = 'wk';
  bBot[7][1] = 'wq';
  bBot[3][1] = 'bp'; // Blocks b-file so Qb8# is NOT available!
  bBot[4][4] = 'bp'; // Blocks b1-h7 diagonal so Qh7# is NOT available!
  const rwBot = createInitialRewindGrid(bBot);
  rwBot[7][1] = { used: false, hist: [idx('b1'), idx('g7')].sort((a, b) => a - b) };
  const stBot = createCustomState({ variant: 'rewind', board: bBot, turn: 'w', rewind: rwBot });
  const botRes = findBestTier2BotMove(stBot, 'w', { elo: 2400, timeBudgetMs: 400 });
  assert(botRes && botRes.move, 'Apex Rewind bot returned a move');
  assert.strictEqual(botRes.move.isRewind, true, 'Bot found the unique Rewind checkmate Qb1~g7#');
  assert.strictEqual(botRes.move.to.r, 1);
  assert.strictEqual(botRes.move.to.c, 6);
  const parsedUci = parseUciMoveForState('b1g7w', stBot);
  assert(parsedUci && parsedUci.isRewind && parsedUci.to.r === 1 && parsedUci.to.c === 6, 'UCI b1g7w parses to Rewind move');

  // 7C. PGN auto-detection & replay with Rewind tokens (quiet & capture!)
  const pgn = '1. e4 Nf6 2. e5 Ne4 3. e5x~e4 d5 4. d4 c5 5. d4~d2';
  const parsed = parsePgnToState(pgn);
  assert.strictEqual(parsed.ok, true, `PGN import failed: ${parsed.error}`);
  assert.strictEqual(parsed.variant, 'rewind', 'PGN importer auto-detects Rewind Chess from ~ tokens');
  assert.strictEqual(parsed.plies, 9);
  assert.strictEqual(parsed.state.board[4][4], 'wp', 'White e-pawn captured on e4');
  assert.strictEqual(parsed.state.board[6][3], 'wp', 'White d-pawn rewound back to d2');
  // Double-rewinding the same pawn must be rejected!
  const illegalDouble = parsePgnToState('1. e4 Nf6 2. e5 Ne4 3. e5x~e4 d5 4. e4~e2');
  assert.strictEqual(illegalDouble.ok, false, 'PGN replay must reject a piece rewinding twice');
}
console.log('7. PASS: P2P wire serialization, Apex Rewind bot mate search & PGN import auto-detection verified.\n');

console.log('ALL REWIND CHESS TESTS PASSED!');
