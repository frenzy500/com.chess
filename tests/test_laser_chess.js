'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { loadAppExports, getAppSources, runAppInContext } = require('./load-app');

const app = loadAppExports();
const { repoDir, html: indexHtml, css: styleCss, js: gameJs } = getAppSources();

console.log('Running Laser Chess Complete Rules, Grader, Clocks, Premoves & P2P Sync Suite...\n');

// Helper: build custom Laser Chess state cleanly from piece list
function makeLaserBoard(pieces, turn = 'w', castling = { wK: false, wQ: false, bK: false, bQ: false }, halfMoveClock = 0) {
  const board = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (const [sq, code] of Object.entries(pieces)) {
    const c = sq.charCodeAt(0) - 97;
    const r = 8 - Number(sq[1]);
    board[r][c] = code;
  }
  const st = app.createCustomState({
    variant: 'laser',
    board,
    turn,
    castling,
    pockets: { w: [], b: [] }
  });
  st.halfMoveClock = halfMoveClock;
  return st;
}

function sqCoord(alg) {
  return { r: 8 - Number(alg[1]), c: alg.charCodeAt(0) - 97 };
}

function findMove(state, fromAlg, toAlg, promotion = null) {
  const f = sqCoord(fromAlg);
  const t = sqCoord(toAlg);
  const moves = app.getLegalMovesForSquare(state, f.r, f.c);
  const m = moves.find((cand) => cand.to.r === t.r && cand.to.c === t.c && (promotion ? cand.promotion === promotion : true));
  assert(m, `Expected legal move ${fromAlg}->${toAlg}${promotion ? '=' + promotion : ''}`);
  return m;
}

function playAndSettle(state, fromAlg, toAlg, classification, opts = {}) {
  const move = findMove(state, fromAlg, toAlg, opts.promotion || null);
  const post = app.applyMove(state, move);
  const info = app.getLaserClassificationInfo(classification);
  const grade = {
    classification: info.key,
    label: info.label,
    tier: info.tier,
    epLoss: opts.epLoss ?? 0,
    bestUci: opts.bestUci || null,
    evalBeforeCp: opts.evalBeforeCp ?? 0,
    evalAfterCp: opts.evalAfterCp ?? 0
  };
  const event = app.computeLaserResolutionEvent(state, post, move, state.turn, grade, opts);
  const settled = app.applyLaserSettlementToState(post, event);
  return { move, post, event, settled };
}

/* ============================================================================
 * 1. VARIANT REGISTRATION, ENGINE ROUTING, HTML & INVITE PAGE
 * ============================================================================ */
console.log('1. Checking Laser Chess variant registration, Stockfish routing, DOM & invite redirect...');
{
  const def = app.getVariantDef('laser');
  assert.strictEqual(def.name, 'Laser Chess');
  assert.strictEqual(def.laserChess, true);
  assert.strictEqual(app.usesWasmUciEngine('laser'), true, 'Laser Chess bots must use Stockfish 19 WASM');
  assert.strictEqual(app.getAnalysisEngineKind('laser'), 'sf19', 'Laser Chess analysis must use Stockfish 19');
  assert.strictEqual(app.getAnalysisEngineDisplayName('laser'), 'Stockfish 19');
  assert.strictEqual(app.normalizeImportedVariantName('Laser Chess'), 'laser');

  assert(indexHtml.includes('id="icon-variant-laser"'), 'SVG icon symbol for Laser Chess present');
  assert(indexHtml.includes('id="laser-vfx-layer"'), 'Board Laser VFX overlay layer present');
  assert(indexHtml.includes('id="coach-laser-overlay"'), 'Full-viewport Coach Dual Eye-Laser SVG overlay present');
  assert(indexHtml.includes('id="top-coach-card"') && indexHtml.includes('id="bottom-coach-card"'), 'Coach portrait cards present in player bars');
  assert(indexHtml.includes('id="laser-hud"'), 'Laser Chess HUD panel present');
  assert(indexHtml.includes('data-variant="laser"'), 'Laser Chess variant buttons present');
  assert(indexHtml.includes('value="laser"'), 'Laser Chess PGN import option present');
  assert(styleCss.includes('.coach-laser-overlay') && styleCss.includes('pointer-events: none'), 'Coach laser overlay CSS sets pointer-events: none');
  assert(!/innerHTML|outerHTML|insertAdjacentHTML/.test(gameJs), 'Strict zero innerHTML invariant preserved');

  // Verify all 4 cropped Coach sprites & geometry math
  for (const fn of ['levy-normal.png', 'levy-laser.png', 'mittens-normal.png', 'mittens-laser.png']) {
    const fp = path.join(repoDir, 'assets', 'coaches', fn);
    assert(fs.existsSync(fp) && fs.statSync(fp).size > 2000, `Missing or empty coach sprite: assets/coaches/${fn}`);
  }
  assert.strictEqual(app.LASER_COACHES.w.name, 'Levy');
  assert.strictEqual(app.LASER_COACHES.b.name, 'Mittens');
  assert.strictEqual(app.COACH_FUNNY_HOLD_MS, 1000, 'Funny face hold must be 1.0s');
  assert(
    app.isLaserDrawStatus('stalemate') &&
      app.isLaserDrawStatus('draw_repetition') &&
      app.isLaserDrawStatus('draw_50') &&
      app.isLaserDrawStatus('draw_material') &&
      app.isLaserDrawStatus('draw_agreement') &&
      !app.isLaserDrawStatus('checkmate') &&
      !app.isLaserDrawStatus('playing'),
    'Draw anime clash detector matches all 5 draw statuses'
  );
  assert(
    app.COACH_DRAW_CLASH_DURATIONS.clashMs >= 2000 && app.COACH_DRAW_CLASH_DURATIONS.explodeMs >= 700,
    'Anime draw beam clash has dramatic multi-second struggle and explosion'
  );
  assert(!indexHtml.includes('id="top-coach-ko"') && !indexHtml.includes('SF19 Max'), 'No cheesy KO text or internal SF19/T1 jargon in index.html');
  assert(
    indexHtml.includes('id="top-coach-bubble"') && indexHtml.includes('id="bottom-coach-bubble"'),
    'Coach speech bubble elements present in index.html'
  );
  const levyGeom = app.computeCoachLaserGeometry(
    { left: 100, top: 600, width: 40, height: 40 },
    { left: 300, top: 300, width: 80, height: 80 },
    'w'
  );
  assert(levyGeom && levyGeom.eye1.x < levyGeom.eye2.x && levyGeom.target.x === 340 && levyGeom.target.y === 340, 'Levy eye-to-square geometry computed accurately');
  const mittensGeom = app.computeCoachLaserGeometry(
    { left: 100, top: 20, width: 40, height: 40 },
    { left: 300, top: 300, width: 80, height: 80 },
    'b'
  );
  assert(mittensGeom && mittensGeom.eye1.x < mittensGeom.eye2.x && mittensGeom.target.x === 340, 'Mittens eye-to-square geometry computed accurately');

  // Verify invite/laser.html redirect safety
  const invitePath = path.join(repoDir, 'invite', 'laser.html');
  assert(fs.existsSync(invitePath), 'invite/laser.html exists');
  const inviteHtml = fs.readFileSync(invitePath, 'utf8');
  const scriptMatch = inviteHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert(scriptMatch, 'invite/laser.html has inline redirect script');
  function runInvite(search) {
    let target = null;
    const ctx = {
      URL,
      URLSearchParams,
      document: {
        addEventListener(ev, fn) { if (ev === 'DOMContentLoaded') fn(); },
        getElementById() { return { setAttribute() {} }; }
      },
      window: { location: { search, replace(u) { target = u; } } }
    };
    vm.runInContext(scriptMatch[1], vm.createContext(ctx));
    return target;
  }
  assert.strictEqual(runInvite('?game=z9k2p'), '../?game=Z9K2P');
  assert.strictEqual(runInvite('?game=javascript:alert(1)'), '../?variant=laser');
  assert.strictEqual(runInvite(''), '../?variant=laser');
}
console.log('   PASS: Variant registration, Stockfish routing, markup & invite redirect verified!');

/* ============================================================================
 * 2. ALL 11 CHESS.COM CLASSIFICATIONS & 6-TIER MAPPING (RULE 1)
 * ============================================================================ */
console.log('2. Testing all 11 Chess.com Game Review classifications & exact 6-tier mapping...');
{
  const expectedTiers = {
    brilliant: 1,
    great: 1,
    best: 1,
    excellent: 1,
    forced: 1,
    good: 2,
    book: 2,
    inaccuracy: 3,
    mistake: 4,
    miss: 4,
    blunder: 5
  };
  for (const [key, tier] of Object.entries(expectedTiers)) {
    assert.strictEqual(app.getLaserTier(key), tier, `${key} must be Tier ${tier}`);
  }
  assert.strictEqual(app.LASER_CLASSIFICATIONS.brilliant.shieldGrant, 2);
  assert.strictEqual(app.LASER_CLASSIFICATIONS.great.shieldGrant, 1);
  assert.strictEqual(app.LASER_CLASSIFICATIONS.best.shieldGrant, 0);

  // Forced (only 1 legal move)
  const s0 = app.createInitialState('laser');
  const e4 = findMove(s0, 'e2', 'e4');
  const s1 = app.applyMove(s0, e4);
  const gForced = app.classifyLaserMove({
    preState: s0,
    postState: s1,
    move: e4,
    moverColor: 'w',
    legalMoveCount: 1,
    playedUci: 'e2e4',
    bestUci: 'e2e4',
    bestCp: 20,
    playedCp: 20
  });
  assert.strictEqual(gForced.classification, 'forced');
  assert.strictEqual(gForced.tier, 1);

  // Book (opening theory: 1. e4 e5 2. Nf3 Nc6)
  const gBook1 = app.classifyLaserMove({
    preState: s0,
    postState: s1,
    move: e4,
    moverColor: 'w',
    legalMoveCount: 20,
    playedUci: 'e2e4',
    bestUci: 'e2e4',
    bestCp: 30,
    secondCp: 25,
    playedCp: 30
  });
  assert.strictEqual(gBook1.classification, 'book');
  const e5 = findMove(s1, 'e7', 'e5');
  const s2 = app.applyMove(s1, e5);
  assert.strictEqual(app.isLaserBookPosition(s2), true, '1. e4 e5 must be recognized as Book');

  // Brilliant (!!): genuine non-pawn sacrifice that Stockfish confirms is top move!
  // White sacrifices Queen on f7 (or Knight on e6 defended only by Black pawn)
  const sacPre = makeLaserBoard({
    e1: 'wk', h5: 'wq', d3: 'wb', g1: 'wn',
    e8: 'bk', d8: 'bq', a8: 'br', f7: 'bp', e7: 'bp', g7: 'bp', h7: 'bp'
  }, 'w');
  // Qxf7+ sacrifices Queen (9) for pawn (1) — Black King can capture it on f7 (net sac = 8 >= 2)!
  const sacMove = findMove(sacPre, 'h5', 'f7');
  const sacPost = app.applyMove(sacPre, sacMove);
  assert.strictEqual(
    app.detectLaserBrilliantSacrifice(sacPre, sacPost, sacMove, 'w'),
    true,
    'Queen sacrifice Qxf7+ must be detected as a genuine sacrifice'
  );
  const gBrilliant = app.classifyLaserMove({
    preState: sacPre,
    postState: sacPost,
    move: sacMove,
    moverColor: 'w',
    legalMoveCount: 30,
    playedUci: 'h5f7',
    bestUci: 'h5f7',
    bestCp: 320,
    secondCp: 40,
    playedCp: 320
  });
  assert.strictEqual(gBrilliant.classification, 'brilliant');
  assert.strictEqual(gBrilliant.tier, 1);

  // Midgame non-book position for testing Great / Best / Excellent / Good / Inaccuracy / Mistake / Miss / Blunder
  const midPre = makeLaserBoard({
    g1: 'wk', d1: 'wq', e1: 'wr', f3: 'wn', g2: 'wp', h2: 'wp',
    g8: 'bk', d8: 'bq', e8: 'br', f6: 'bn', g7: 'bp', h7: 'bp'
  }, 'w');
  const midMove = findMove(midPre, 'd1', 'd4');
  const midPost = app.applyMove(midPre, midMove);

  // Great (!): only good move (decisive gap >= 0.16 EP to 2nd best)
  const gGreat = app.classifyLaserMove({
    preState: midPre, postState: midPost, move: midMove, moverColor: 'w',
    legalMoveCount: 25, playedUci: 'd1d4', bestUci: 'd1d4',
    bestCp: 260, secondCp: 10, playedCp: 260
  });
  assert.strictEqual(gGreat.classification, 'great');

  // Best (*): top engine move without uniqueness/sac
  const gBest = app.classifyLaserMove({
    preState: midPre, postState: midPost, move: midMove, moverColor: 'w',
    legalMoveCount: 25, playedUci: 'd1d4', bestUci: 'd1d4',
    bestCp: 80, secondCp: 65, playedCp: 80
  });
  assert.strictEqual(gBest.classification, 'best');

  // Excellent (EP loss ~ 0.017: 100cp -> 82cp) -> Tier 1 (never lasered!)
  const gExc = app.classifyLaserMove({
    preState: midPre, postState: midPost, move: midMove, moverColor: 'w',
    legalMoveCount: 25, playedUci: 'd1d4', bestUci: 'e1e5',
    bestCp: 100, secondCp: 85, playedCp: 82
  });
  assert.strictEqual(gExc.classification, 'excellent');
  assert.strictEqual(gExc.tier, 1);

  // Good (EP loss ~ 0.041: 100cp -> 55cp)
  const gGood = app.classifyLaserMove({
    preState: midPre, postState: midPost, move: midMove, moverColor: 'w',
    legalMoveCount: 25, playedUci: 'd1d4', bestUci: 'e1e5',
    bestCp: 100, secondCp: 80, playedCp: 55
  });
  assert.strictEqual(gGood.classification, 'good');
  assert.strictEqual(gGood.tier, 2);

  // Inaccuracy (EP loss ~ 0.082: 100cp -> 10cp)
  const gInacc = app.classifyLaserMove({
    preState: midPre, postState: midPost, move: midMove, moverColor: 'w',
    legalMoveCount: 25, playedUci: 'd1d4', bestUci: 'e1e5',
    bestCp: 100, secondCp: 80, playedCp: 10
  });
  assert.strictEqual(gInacc.classification, 'inaccuracy');
  assert.strictEqual(gInacc.tier, 3);

  // Mistake (EP loss ~ 0.165: 80cp -> -100cp, no prior opp blunder)
  const gMistake = app.classifyLaserMove({
    preState: midPre, postState: midPost, move: midMove, moverColor: 'w',
    legalMoveCount: 25, playedUci: 'd1d4', bestUci: 'e1e5',
    bestCp: 80, secondCp: 60, playedCp: -100, prevOppEpLoss: 0
  });
  assert.strictEqual(gMistake.classification, 'mistake');
  assert.strictEqual(gMistake.tier, 4);

  // Miss (opponent blundered prev turn, big winning reply missed -> dropped back near equal)
  const gMiss = app.classifyLaserMove({
    preState: midPre, postState: midPost, move: midMove, moverColor: 'w',
    legalMoveCount: 25, playedUci: 'd1d4', bestUci: 'e1e5',
    bestCp: 350, secondCp: 40, playedCp: 30, prevOppEpLoss: 0.25
  });
  assert.strictEqual(gMiss.classification, 'miss');
  assert.strictEqual(gMiss.tier, 4);

  // Blunder (large EP loss >= 0.27 OR allowing new forced mate)
  const gBlunder = app.classifyLaserMove({
    preState: midPre, postState: midPost, move: midMove, moverColor: 'w',
    legalMoveCount: 25, playedUci: 'd1d4', bestUci: 'e1e5',
    bestCp: 120, secondCp: 90, playedCp: -350
  });
  assert.strictEqual(gBlunder.classification, 'blunder');
  assert.strictEqual(gBlunder.tier, 5);

  const gMateBlunder = app.classifyLaserMove({
    preState: midPre, postState: midPost, move: midMove, moverColor: 'w',
    legalMoveCount: 25, playedUci: 'd1d4', bestUci: 'e1e5',
    bestCp: 50, playedCp: -10000, playedMateIn: -2
  });
  assert.strictEqual(gMateBlunder.classification, 'blunder');

  // Lopsided eval saturation protection: hanging a Bishop at +24.9 -> +15.6 MUST be Blunder, NEVER Best!
  const gLopsidedHang = app.classifyLaserMove({
    preState: midPre, postState: midPost, move: midMove, moverColor: 'w',
    legalMoveCount: 25, playedUci: 'd1d4', bestUci: 'e1e5',
    bestCp: 2490, secondCp: 2400, playedCp: 1560
  });
  assert.strictEqual(gLopsidedHang.classification, 'blunder', 'Dropping +24.9 -> +15.6 must be Blunder, never Best');

  // Losing side ignoring a free piece (-21.0 -> -24.5) MUST be Mistake, NEVER Best!
  const gLopsidedMissCap = app.classifyLaserMove({
    preState: midPre, postState: midPost, move: midMove, moverColor: 'w',
    legalMoveCount: 25, playedUci: 'd1d4', bestUci: 'e1e5',
    bestCp: -2100, secondCp: -2450, playedCp: -2450
  });
  assert.strictEqual(gLopsidedMissCap.classification, 'mistake', 'Ignoring a free piece at -21.0 -> -24.5 must be Mistake, never Best');
}
console.log('   PASS: All 11 Chess.com labels & 6 tiers classified accurately!');

/* ============================================================================
 * 3. MOVE 1 IMMUNITY, PERSONAL BENCHMARKS & TIER DROPS (RULE 2)
 * ============================================================================ */
console.log('3. Testing Move 1 immunity, independent benchmarks, safe tiers & laser triggers...');
{
  let st = app.createInitialState('laser');
  assert.strictEqual(st.laser.w.benchmarkTier, null);
  assert.strictEqual(st.laser.b.benchmarkTier, null);

  // White Move 1: Blunder (Tier 5) -> Move 1 immune! Sets White benchmark = 5.
  let r = playAndSettle(st, 'f2', 'f3', 'blunder');
  assert.strictEqual(r.event.lasered, false, 'White Move 1 cannot be lasered even on Blunder');
  assert.strictEqual(r.event.reason, 'move_1');
  st = r.settled;
  assert.strictEqual(st.board[5][5], 'wp', 'f3 pawn remains on board');
  assert.strictEqual(st.laser.w.benchmarkTier, 5);
  assert.strictEqual(st.laser.b.benchmarkTier, null, 'Black benchmark untouched');

  // Black Move 1: Best (Tier 1) -> Move 1 immune! Sets Black benchmark = 1.
  r = playAndSettle(st, 'e7', 'e5', 'best');
  assert.strictEqual(r.event.lasered, false, 'Black Move 1 immune');
  st = r.settled;
  assert.strictEqual(st.laser.b.benchmarkTier, 1);

  // White Move 2: Inaccuracy (Tier 3 <= 5) -> SAFE! Benchmark improves to 3.
  r = playAndSettle(st, 'e2', 'e4', 'inaccuracy');
  assert.strictEqual(r.event.lasered, false, 'Tier 3 beats Tier 5 benchmark');
  st = r.settled;
  assert.strictEqual(st.laser.w.benchmarkTier, 3);

  // Black Move 2: Excellent (Tier 1 <= 1) -> SAFE! Following Best with Excellent/Forced never fires laser.
  r = playAndSettle(st, 'd7', 'd5', 'excellent');
  assert.strictEqual(r.event.lasered, false, 'Tier 1 -> Tier 1 (Excellent) is safe');
  st = r.settled;
  assert.strictEqual(st.laser.b.benchmarkTier, 1);

  // White Move 3: Mistake (Tier 4 > 3) -> LASER FIRES! Moved piece disappears; benchmark becomes 4!
  r = playAndSettle(st, 'g1', 'h3', 'mistake');
  assert.strictEqual(r.event.lasered, true, 'Dropping from Tier 3 to Tier 4 must fire laser');
  assert.deepStrictEqual(r.event.laserTargetSq, sqCoord('h3'));
  st = r.settled;
  assert.strictEqual(st.board[5][7], null, 'Lasered Knight on h3 must disappear from board');
  assert.strictEqual(st.laser.w.benchmarkTier, 4, 'Benchmark updates to 4 even when lasered');
  assert.strictEqual(st.laser.bookBroken, true);

  // Book (Tier 2) is NEVER lasered even after Best (Tier 1), AND Good (Tier 2) after Book is safe, while Inaccuracy (Tier 3) lasers!
  let bkSt = app.createInitialState('laser');
  bkSt = playAndSettle(bkSt, 'e2', 'e4', 'best').settled;
  assert.strictEqual(bkSt.laser.w.benchmarkTier, 1);
  bkSt = playAndSettle(bkSt, 'e7', 'e5', 'book').settled;
  const bookAfterBest = playAndSettle(bkSt, 'g1', 'f3', 'book');
  assert.strictEqual(bookAfterBest.event.lasered, false, 'Book move must NEVER be lasered even after Tier 1 Best');
  bkSt = bookAfterBest.settled;
  assert.strictEqual(bkSt.laser.w.benchmarkTier, 2, 'Book sets benchmark to Tier 2 (same as Good)');
  const goodAfterBook = playAndSettle(bkSt, 'b8', 'c6', 'good');
  assert.strictEqual(goodAfterBook.event.lasered, false, 'Good move after Book must NOT fire laser');
  bkSt = goodAfterBook.settled;
  const inaccAfterBook = playAndSettle(bkSt, 'f1', 'a6', 'inaccuracy');
  assert.strictEqual(inaccAfterBook.event.lasered, true, 'Inaccuracy (Tier 3) after Book (Tier 2) MUST fire laser');
}
console.log('   PASS: Move 1 immunity, per-player benchmarks & tier-drop lasering verified!');

/* ============================================================================
 * 4. SHIELD PROTECTION MATH: BRILLIANT (+2), GREAT (+1), COUNTDOWN & REFRESH (RULE 3)
 * ============================================================================ */
console.log('4. Testing Shield Protection countdown, refresh-to-highest (no stacking) & blunder defense...');
{
  let st = app.createInitialState('laser');

  // White Move 1: Brilliant -> +2 Shield, Tier 1
  let r = playAndSettle(st, 'e2', 'e4', 'brilliant');
  st = r.settled;
  assert.strictEqual(st.laser.w.shield, 2, 'Brilliant grants 2 turns of shield');

  // Black Move 1: Great -> +1 Shield, Tier 1
  r = playAndSettle(st, 'e7', 'e5', 'great');
  st = r.settled;
  assert.strictEqual(st.laser.b.shield, 1, 'Great grants 1 turn of shield');

  // White Move 2: Brilliant -> Great: 2 - 1 = 1 left; Great grants 1 -> max(1, 1) = 1 left!
  r = playAndSettle(st, 'g1', 'f3', 'great');
  assert.strictEqual(r.event.shieldBefore, 2);
  assert.strictEqual(r.event.shieldAfter, 1, 'Brilliant -> Great must leave 1 turn (no stacking)');
  assert.strictEqual(r.event.shieldUsed, false, 'Safe move did not trigger laser');
  st = r.settled;
  assert.strictEqual(st.laser.w.shield, 1);

  // Black Move 2: Great (1) -> Safe Best: 1 - 1 = 0 left (even though move was safe!)
  r = playAndSettle(st, 'b8', 'c6', 'best');
  assert.strictEqual(r.event.shieldAfter, 0, 'Safe move while protected still decrements shield by 1');
  st = r.settled;
  assert.strictEqual(st.laser.b.shield, 0);

  // White Move 3: Shield=1, Benchmark=1 -> plays Brilliant: 1 - 1 = 0, Brilliant grants 2 -> 2!
  r = playAndSettle(st, 'f1', 'c4', 'brilliant');
  st = r.settled;
  assert.strictEqual(st.laser.w.shield, 2);

  // Black Move 3: Safe Best
  r = playAndSettle(st, 'g8', 'f6', 'best');
  st = r.settled;

  // White Move 4: Brilliant (2) -> Brilliant: 2 - 1 = 1; Brilliant grants 2 -> resets to 2!
  r = playAndSettle(st, 'd2', 'd3', 'brilliant');
  assert.strictEqual(r.event.shieldAfter, 2, 'Brilliant -> Brilliant resets to 2 turns left');
  st = r.settled;

  // Black Move 4: Safe Best
  r = playAndSettle(st, 'f8', 'c5', 'best');
  st = r.settled;

  // White Move 5: Shield=2, Benchmark=1 -> BLUNDER! Shield blocks laser, shield drops 2 -> 1, benchmark becomes 6!
  r = playAndSettle(st, 'b1', 'a3', 'blunder');
  assert.strictEqual(r.event.lasered, false, 'Shield must protect against a Blunder');
  assert.strictEqual(r.event.shieldUsed, true);
  assert.strictEqual(r.event.shieldAfter, 1);
  st = r.settled;
  assert.strictEqual(st.board[5][0], 'wn', 'Shielded Knight on a3 survives!');
  assert.strictEqual(st.laser.w.shield, 1);
  assert.strictEqual(st.laser.w.benchmarkTier, 5, 'Benchmark updates to Blunder (5) after shielded blunder');
}
console.log('   PASS: Exact Shield Protection countdown, refresh-to-highest & blunder deflection verified!');

/* ============================================================================
 * 5. LASER TARGETS: CAPTURE, PROMOTION, CASTLING (ROOK ONLY!), KING MOVE (RULE 5)
 * ============================================================================ */
console.log('5. Testing Laser targets on captures, promotions, castling (Rook only!) & King moves...');
{
  // 5a. Capture: BOTH pieces disappear
  const capSt = makeLaserBoard({ e1: 'wk', d1: 'wq', e8: 'bk', d5: 'br' }, 'w');
  capSt.laser.w.benchmarkTier = 1;
  const capRes = playAndSettle(capSt, 'd1', 'd5', 'blunder');
  assert.strictEqual(capRes.event.lasered, true);
  assert.strictEqual(capRes.settled.board[3][3], null, 'Both captured Rook and capturing Queen vanish from d5');

  // 5b. Promotion: newly promoted Queen vanishes
  const promoSt = makeLaserBoard({ e1: 'wk', a7: 'wp', e8: 'bk', h7: 'bp' }, 'w');
  promoSt.laser.w.benchmarkTier = 1;
  const promoRes = playAndSettle(promoSt, 'a7', 'a8', 'mistake', { promotion: 'q' });
  assert.strictEqual(promoRes.event.lasered, true);
  assert.strictEqual(promoRes.settled.board[0][0], null, 'Newly promoted Queen on a8 gets lasered off');

  // 5c. Castling Kingside (O-O): ROOK on f1 vanishes, KING stays safely on g1!
  const castleKSt = makeLaserBoard(
    { e1: 'wk', h1: 'wr', e8: 'bk', a8: 'br' },
    'w',
    { wK: true, wQ: false, bK: false, bQ: true }
  );
  castleKSt.laser.w.benchmarkTier = 1;
  const ckRes = playAndSettle(castleKSt, 'e1', 'g1', 'blunder');
  assert.strictEqual(ckRes.event.lasered, true);
  assert.deepStrictEqual(ckRes.event.laserTargetSq, sqCoord('f1'), 'O-O laser must target Rook on f1');
  assert.strictEqual(ckRes.settled.board[7][6], 'wk', 'White King MUST stay safely on g1');
  assert.strictEqual(ckRes.settled.board[7][5], null, 'White Rook on f1 MUST disappear');
  assert.strictEqual(ckRes.settled.status, 'playing', 'Castling laser does NOT kill the King');

  // 5d. Castling Queenside (O-O-O): ROOK on d1 vanishes, KING stays safely on c1!
  const castleQSt = makeLaserBoard(
    { e1: 'wk', a1: 'wr', e8: 'bk', h8: 'br' },
    'w',
    { wK: false, wQ: true, bK: true, bQ: false }
  );
  castleQSt.laser.w.benchmarkTier = 1;
  const cqRes = playAndSettle(castleQSt, 'e1', 'c1', 'inaccuracy');
  assert.strictEqual(cqRes.event.lasered, true);
  assert.deepStrictEqual(cqRes.event.laserTargetSq, sqCoord('d1'), 'O-O-O laser must target Rook on d1');
  assert.strictEqual(cqRes.settled.board[7][2], 'wk', 'White King stays safely on c1');
  assert.strictEqual(cqRes.settled.board[7][3], null, 'White Rook on d1 disappears');
  assert.strictEqual(cqRes.settled.status, 'playing');

  // 5e. Normal King Move lasered -> King disappears & instant loss!
  const kingSt = makeLaserBoard({ e1: 'wk', a2: 'wp', e8: 'bk', h7: 'bp' }, 'w');
  kingSt.laser.w.benchmarkTier = 1;
  const kingRes = playAndSettle(kingSt, 'e1', 'd2', 'blunder');
  assert.strictEqual(kingRes.event.lasered, true);
  assert.strictEqual(kingRes.settled.board[6][3], null, 'Lasered King vanishes from d2');
  assert.strictEqual(kingRes.settled.status, 'laser_king', 'King laser ends game immediately');
  assert.strictEqual(kingRes.settled.winner, 'b', 'Opponent wins immediately when King is lasered');
}
console.log('   PASS: Capture, Promotion, Castling (Rook only!) & King laser rules verified!');

/* ============================================================================
 * 6. CHECKMATE, EXPOSED KING AFTER LASER & MANDATORY KING CAPTURE (RULE 4)
 * ============================================================================ */
console.log('6. Testing Checkmate immunity, Exposed King after blocker laser & Mandatory King Capture...');
{
  // 6a. Exposed King after blocker gets lasered
  // White Rook on e1 checks Black King on e8; Black blocks with Bishop d6->e7 and drops tier -> Bishop lasered!
  const exposeSt = makeLaserBoard({ a1: 'wk', e1: 'wr', e8: 'bk', d6: 'bb', h7: 'bp' }, 'b');
  exposeSt.laser.b.benchmarkTier = 1;
  assert.strictEqual(app.isInCheck(exposeSt, 'b'), true, 'Black King starts in check from e1 Rook');

  const blkRes = playAndSettle(exposeSt, 'd6', 'e7', 'inaccuracy');
  assert.strictEqual(blkRes.event.lasered, true, 'Blocking Bishop gets lasered');
  const exposed = blkRes.settled;
  assert.strictEqual(exposed.board[1][4], null, 'Blocking Bishop on e7 vanished');
  assert.strictEqual(exposed.board[0][4], 'bk', 'Black King remains exposed on e8');
  assert.strictEqual(exposed.status, 'playing', 'Game continues to White turn with exposed Black King');
  assert.strictEqual(exposed.turn, 'w');

  const kCaps = app.getLaserKingCaptureMoves(exposed, 'w');
  assert.strictEqual(kCaps.length, 1, 'White Rook on e1 has 1 mandatory King capture move (e1->e8)');
  assert.deepStrictEqual(kCaps[0].to, sqCoord('e8'));

  // Even if White's own King is simultaneously attacked, capturing exposed Black King is STILL legal!
  const dualExpose = JSON.parse(JSON.stringify(exposed));
  dualExpose.board[0][0] = 'br'; // Black Rook on a8 attacks White King on a1!
  const kCapsDual = app.getLaserKingCaptureMoves(dualExpose, 'w');
  assert.strictEqual(kCapsDual.length, 1, 'Capturing exposed enemy King stays legal even if own King is attacked');

  // 6b. Capturing exposed King wins immediately (king_captured)
  const capKingPost = app.applyMove(exposed, kCaps[0]);
  assert.strictEqual(capKingPost.status, 'king_captured');
  assert.strictEqual(capKingPost.winner, 'w');

  // 6c. Failing to capture exposed King -> own King lasered IMMEDIATELY, EVEN WITH SHIELD = 2!
  const shieldedExposed = JSON.parse(JSON.stringify(exposed));
  shieldedExposed.laser.w.shield = 2; // Max shield!
  const nonKingMove = findMove(shieldedExposed, 'a1', 'b1');
  const afterMiss = app.applyMove(shieldedExposed, nonKingMove);
  const missEvent = app.computeLaserResolutionEvent(
    shieldedExposed,
    afterMiss,
    nonKingMove,
    'w',
    null,
    { missedKingCapture: true }
  );
  assert.strictEqual(missEvent.lasered, true, 'Missed King capture MUST laser active player King');
  assert.strictEqual(missEvent.shieldUsed, false, 'Shield MUST NOT protect against missed King capture');
  assert.strictEqual(missEvent.reason, 'missed_king_capture');
  assert.deepStrictEqual(missEvent.laserTargetSq, sqCoord('b1'), 'Targets White King on its new square b1');
  const settledLoss = app.applyLaserSettlementToState(afterMiss, missEvent);
  assert.strictEqual(settledLoss.status, 'laser_king');
  assert.strictEqual(settledLoss.winner, 'b');
  assert.strictEqual(settledLoss.board[7][1], null, 'White King removed from b1');
}
console.log('   PASS: Exposed King, Mandatory King Capture win & Shield-bypassing King laser loss verified!');

/* ============================================================================
 * 7. DRAWS: 50-MOVE RESET ON LASER, INSUFFICIENT MATERIAL, STALEMATE & 3-FOLD (RULE 7)
 * ============================================================================ */
console.log('7. Testing 50-move clock reset on laser, post-laser insufficient material, stalemate & 3-fold...');
{
  // 7a. 50-move rule resets on lasered piece!
  const fiftySt = makeLaserBoard({ e1: 'wk', a1: 'wr', e8: 'bk', h8: 'br' }, 'w', undefined, 99);
  fiftySt.laser.w.benchmarkTier = 1;
  const fiftyLaser = playAndSettle(fiftySt, 'a1', 'a2', 'blunder');
  assert.strictEqual(fiftyLaser.event.lasered, true);
  assert.strictEqual(fiftyLaser.settled.halfMoveClock, 0, 'Lasered piece MUST reset 50-move halfMoveClock to 0');
  assert.strictEqual(fiftyLaser.settled.status, 'playing', 'Not a 50-move draw because a piece was lasered');

  // Without laser at halfMoveClock = 99 -> draw_50!
  const fiftySafe = playAndSettle(fiftySt, 'a1', 'a2', 'best');
  assert.strictEqual(fiftySafe.event.lasered, false);
  assert.strictEqual(fiftySafe.settled.halfMoveClock, 100);
  assert.strictEqual(fiftySafe.settled.status, 'draw_50');

  // 7b. Insufficient material created by laser (White Rook lasered -> K vs K -> draw_material)
  const matSt = makeLaserBoard({ e1: 'wk', a1: 'wr', e8: 'bk' }, 'w');
  matSt.laser.w.benchmarkTier = 1;
  const matRes = playAndSettle(matSt, 'a1', 'b1', 'blunder');
  assert.strictEqual(matRes.settled.board[7][1], null);
  assert.strictEqual(matRes.settled.status, 'draw_material', 'K vs K after laser must end in draw_material');

  // 7c. Stalemate created by laser
  // Black King on a8, White King on c7, White Queen on b6 — wait: White Rook on a7 moves to a6 and gets lasered?
  // Better: Black King on h8, White King on f7, White Knight on g6 blocks stalemate, White Queen on d1->g4 gets lasered? No, simpler:
  // Black King on h8, White King on f7, White Queen on g5. White plays Qg5-g6 -> stalemate if safe!
  // Let's test a laser that removes a Black-freeing piece or leaves Black stalemated:
  // White has Kf6, Qg6, Ra1; Black has Kh8 and Ra8? No: White has Kf7, Qg5, Bb7 (pinned/blocking?);
  // Simplest: Black has Kh8 and pawn h7? No, if White moves a piece from g7->g8? Let's put Black Kh8, White Kf7, White Qg6 (already stalemate on Black's turn if White just played a Rook move that vanished!).
  // Start with White Kf7, Qg6, Rh1; Black Kh8 (White's turn, Black has h8->g8 blocked by Qg6 & Kf7, Wait h8 is stalemated if Black has NO pawn; so start with Black having a7? No, put White Rook on h2 blocking? No, put White piece on g8? Wait if White has piece on h7, Black can capture it! If White moves h7->h6 and it gets lasered, Black is stalemated!)
  const staleSt = makeLaserBoard({ f6: 'wk', g6: 'wq', a1: 'wr', h8: 'bk' }, 'w');
  staleSt.laser.w.benchmarkTier = 1;
  const staleRes = playAndSettle(staleSt, 'a1', 'a2', 'blunder');
  assert.strictEqual(staleRes.settled.board[6][0], null, 'White Rook lasered from a2');
  assert.strictEqual(staleRes.settled.status, 'stalemate', 'Post-laser stalemate detected cleanly');

  // 7d. Pre-laser transient position must NOT falsely count toward threefold repetition
  const repSt = makeLaserBoard({ e1: 'wk', a1: 'wr', e8: 'bk', h8: 'br' }, 'w');
  repSt.laser.w.benchmarkTier = 1;
  const moveA2 = findMove(repSt, 'a1', 'a2');
  const postA2 = app.applyMove(repSt, moveA2);
  // Compute pre-laser key manually (a2 has wr)
  const evA2 = app.computeLaserResolutionEvent(repSt, postA2, moveA2, 'w', { classification: 'blunder', label: 'Blunder', tier: 6 });
  const settledA2 = app.applyLaserSettlementToState(postA2, evA2);
  const countsAfter = Object.values(settledA2.positionCounts);
  assert(!countsAfter.some((n) => n >= 2), 'Pre-laser transient position must not double-count in positionCounts');
}
console.log('   PASS: All Laser Chess draw rules verified!');

/* ============================================================================
 * 8. FULL RUNTIME INTEGRATION: CLOCK FREEZE, PREMOVES, CHECKMATE & HOST<->GUEST P2P
 * ============================================================================ */
console.log('8. Testing live Clock Freeze, Premove queuing/canceling on laser & Host<->Guest P2P sync...');

async function runRuntimeIntegrationTests() {
  const sentByHost = [];

  function makeSandbox(role) {
    const noop = () => {};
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
      Promise,
      Error,
      performance: { now: () => Date.now() },
      setTimeout: (fn, ms) => {
        const id = setTimeout(fn, ms);
        if (id.unref) id.unref();
        return id;
      },
      clearTimeout,
      setInterval: (fn, ms) => {
        const id = setInterval(fn, ms);
        if (id.unref) id.unref();
        return id;
      },
      clearInterval,
      URL,
      URLSearchParams,
      navigator: {},
      localStorage: { getItem: () => null, setItem: noop },
      document: undefined,
      window: undefined
    };
    runAppInContext(sandbox, `
      this.__get = (expr) => eval(expr);
      this.__set = (code) => eval(code);
    `);
    return sandbox;
  }

  const host = makeSandbox('host');
  const guest = makeSandbox('guest');

  // Wire fake PeerJS connection from Host -> Guest
  host.__set(`
    net.mode = 'online';
    net.role = 'host';
    net.myColor = 'w';
    net.myName = 'HostPlayer';
    net.peerName = 'GuestPlayer';
    net.currentMatchId = 'm_laser_test';
    net.conn = {
      open: true,
      send(pkt) {
        globalThis.__hostOutbox.push(JSON.parse(JSON.stringify(pkt)));
      }
    };
    setupConfig.variant = 'laser';
    setupConfig.timed = true;
    setupConfig.minutes = 5;
    setupConfig.incrementSec = 3;
    initClockForNewMatch();
    clockState.running = true;
    clockState.lastSyncPerf = getNowPerf();
    gameState = createInitialState('laser');
    viewPly = 0;
  `);
  host.__hostOutbox = sentByHost;

  guest.__set(`
    net.mode = 'online';
    net.role = 'guest';
    net.myColor = 'b';
    net.myName = 'GuestPlayer';
    net.peerName = 'HostPlayer';
    net.currentMatchId = 'm_laser_test';
    net.conn = { open: true, send(pkt) { globalThis.__guestOutbox.push(JSON.parse(JSON.stringify(pkt))); } };
    clockState.timed = true;
    gameState = createInitialState('laser');
    viewPly = 0;
  `);
  guest.__guestOutbox = [];

  // Inject deterministic async grader with observable grading window
  let resolveGrade = null;
  host.__set(`
    laserRuntime.customGrader = (prev, post, move, color) => {
      return new Promise((res) => {
        globalThis.__pendingGradeResolve = res;
      });
    };
  `);

  // Step A: Host (White) plays Move 1 e2->e4 -> clocks MUST freeze immediately during grading!
  const p1 = host.__get(`
    (function() {
      const m = getLegalMovesForSquare(gameState, 6, 4).find(x => x.to.r === 4 && x.to.c === 4);
      const prev = cloneState(gameState);
      commitHostClockTurn('w');
      const post = applyMove(gameState, m);
      return beginLaserMoveResolution(prev, post, m, { instant: true });
    })()
  `);

  assert.strictEqual(host.__get('clockState.running'), false, 'Clocks MUST pause immediately when move starts grading');
  assert.strictEqual(host.__get('gameState.laser.phase'), 'grading', 'State enters grading phase');
  assert.strictEqual(host.__get('isLaserResolvingNow()'), true);
  assert.strictEqual(host.__get('canPlayerMovePiece("b")'), false, 'Live moves blocked while grading');
  assert(sentByHost.length >= 1, 'Host broadcast grading state to Guest');

  // Sync grading packet to Guest and verify Guest CAN queue a premove while grading!
  guest.__syncPkt = sentByHost[sentByHost.length - 1];
  guest.__set(`handleGuestIncomingData(globalThis.__syncPkt);`);
  assert.strictEqual(guest.__get('gameState.laser.phase'), 'grading', 'Guest received grading phase');
  assert.strictEqual(guest.__get('clockState.running'), false, 'Guest clock also paused during grading');
  assert.strictEqual(guest.__get('canUsePremoveMode()'), true, 'Guest CAN queue premoves during grading!');
  assert.strictEqual(guest.__get('canPlayerMovePiece("b")'), false, 'Guest cannot play live move before laser settles');

  // Queue Black premove e7->e5 while White Move 1 is still grading
  guest.__set(`
    premoveQueue.push({
      isDrop: false,
      from: { r: 1, c: 4 },
      to: { r: 3, c: 4 },
      promotion: null
    });
  `);
  assert.strictEqual(guest.__get('premoveQueue.length'), 1);

  // Resolve White Move 1 grade as 'book' (Tier 2)
  host.__pendingGradeResolve({ classification: 'book', label: 'Book', tier: 2, epLoss: 0 });
  await p1;

  assert.strictEqual(host.__get('gameState.laser.phase'), 'idle', 'Host settled Move 1');
  assert.strictEqual(host.__get('clockState.running'), true, 'Opponent clock resumes ONLY after settlement');
  assert.strictEqual(host.__get('gameState.laser.w.benchmarkTier'), 2);
  assert.strictEqual(
    host.__get('gameState.historyFrames[1].meta.laserGrade.classification'),
    'book',
    'History frame stamped with authoritative Laser grade'
  );

  // Deliver settled state to Guest -> queued premove e7->e5 fires cleanly!
  guest.__syncPkt = sentByHost[sentByHost.length - 1];
  guest.__set(`handleGuestIncomingData(globalThis.__syncPkt);`);
  assert.strictEqual(guest.__get('premoveQueue.length'), 0, 'Legal queued premove executed upon settlement');
  const stepAMoves = guest.__guestOutbox.filter((p) => p.type === 'move_request');
  assert.strictEqual(stepAMoves.length, 1, 'Guest sent queued premove request to Host');
  assert.deepStrictEqual(stepAMoves[0].to, { r: 3, c: 4 });
  assert(guest.__guestOutbox.some((p) => p.type === 'state_ack'), 'Guest sent state_ack upon receiving sync_state');

  // Step B: Now test premove CANCELLATION when a laser removes the target piece!
  // Put White Queen on d1 -> d5 (blunder, benchmark 1), Guest queues premove exd5 (capturing d5 Queen).
  // When Queen on d5 gets lasered off, exd5 becomes ILLEGAL -> premove MUST cancel cleanly!
  host.__set(`
    const b = Array.from({ length: 8 }, () => Array(8).fill(null));
    b[7][4] = 'wk'; b[7][3] = 'wq'; b[0][4] = 'bk'; b[2][4] = 'bp';
    gameState = createCustomState({ variant: 'laser', board: b, turn: 'w', castling: { wK: false, wQ: false, bK: false, bQ: false } });
    gameState.laser.w.benchmarkTier = 1;
    gameState.laser.w.benchmarkLabel = 'best';
    viewPly = 0;
  `);

  const p2 = host.__get(`
    (function() {
      const m = getLegalMovesForSquare(gameState, 7, 3).find(x => x.to.r === 3 && x.to.c === 3); // Qd1-d5
      const prev = cloneState(gameState);
      const post = applyMove(gameState, m);
      return beginLaserMoveResolution(prev, post, m, { instant: true });
    })()
  `);

  // Sync grading state to Guest (Queen currently sits on d5!)
  guest.__guestOutbox = [];
  guest.__syncPkt = sentByHost[sentByHost.length - 1];
  guest.__set(`handleGuestIncomingData(globalThis.__syncPkt);`);
  assert.strictEqual(guest.__get('gameState.board[3][3]'), 'wq', 'During grading Queen is still visible on d5');

  // Guest queues premove e6xd5 trying to capture White's Queen on d5!
  guest.__set(`
    premoveQueue = [{ isDrop: false, from: { r: 2, c: 4 }, to: { r: 3, c: 3 }, promotion: null }];
  `);

  // Stockfish grades Qd5 as a Blunder -> LASER vaporizes White Queen on d5!
  host.__pendingGradeResolve({ classification: 'blunder', label: 'Blunder', tier: 6, epLoss: 0.5 });
  await p2;

  assert.strictEqual(host.__get('gameState.board[3][3]'), null, 'White Queen on d5 was lasered off');
  assert.strictEqual(
    host.__get('gameState.historyFrames[1].meta.laserGrade.laseredPieceCode'),
    'wq',
    'History frame persists laseredPieceCode ("wq") for charred ghost visualization'
  );
  assert.strictEqual(
    host.__get('gameState.historyFrames[1].meta.laserGrade.moverColor'),
    'w',
    'History frame persists moverColor for laser visuals'
  );

  // Sync settled state to Guest -> queued premove e6xd5 MUST cancel cleanly without sending anything!
  guest.__syncPkt = sentByHost[sentByHost.length - 1];
  guest.__set(`handleGuestIncomingData(globalThis.__syncPkt);`);
  assert.strictEqual(
    guest.__get('gameState.historyFrames[gameState.historyFrames.length - 1].meta.laserGrade.laseredPieceCode'),
    'wq',
    'Guest preserves laseredPieceCode across P2P serialization & hydration'
  );
  assert.strictEqual(guest.__get('premoveQueue.length'), 0, 'Illegal premove canceled cleanly');
  const stepBMoves = guest.__guestOutbox.filter((p) => p.type === 'move_request');
  assert.strictEqual(stepBMoves.length, 0, 'No illegal move sent after target vanished');
  assert.strictEqual(guest.__get('gameState.turn'), 'b', 'Black turn starts normally after premove cancel');

  // Step C: Checkmate bypasses Stockfish grading and fires NO laser!
  let graderCalledOnMate = false;
  host.__set(`
    const b = Array.from({ length: 8 }, () => Array(8).fill(null));
    b[7][4] = 'wk'; b[7][0] = 'wr'; b[0][4] = 'bk'; b[1][3] = 'bp'; b[1][4] = 'bp'; b[1][5] = 'bp';
    gameState = createCustomState({ variant: 'laser', board: b, turn: 'w', castling: { wK: false, wQ: false, bK: false, bQ: false } });
    gameState.laser.w.benchmarkTier = 1;
    laserRuntime.customGrader = () => {
      globalThis.__mateGraderCalled = true;
      return Promise.resolve({ classification: 'blunder', label: 'Blunder', tier: 6, epLoss: 1 });
    };
    globalThis.__mateGraderCalled = false;
  `);
  await host.__get(`
    (function() {
      const m = getLegalMovesForSquare(gameState, 7, 0).find(x => x.to.r === 0 && x.to.c === 0); // Ra1-a8#
      const prev = cloneState(gameState);
      const post = applyMove(gameState, m);
      return beginLaserMoveResolution(prev, post, m, { instant: true });
    })()
  `);
  assert.strictEqual(host.__mateGraderCalled, false, 'Checkmate must bypass Stockfish grading completely');
  assert.strictEqual(host.__get('gameState.status'), 'checkmate');
  assert.strictEqual(host.__get('gameState.winner'), 'w');
  assert.strictEqual(host.__get('gameState.board[0][0]'), 'wr', 'Checkmating Rook is NOT lasered');

  // Step D: Out-of-order dual-transport sync_state protection (stale 'revealing' arriving AFTER 'idle' MUST be rejected!)
  host.__set(`
    gameState = createInitialState('laser');
    viewPly = 0;
    net.hostStateSeq = 10;
    laserRuntime.customGrader = () => Promise.resolve({ classification: 'best', label: 'Best', tier: 1, epLoss: 0 });
  `);
  guest.__set(`
    gameState = createInitialState('laser');
    viewPly = 0;
    net.lastAppliedStateSeq = 10;
    premoveQueue = [];
    clearGuestLaserWatchdog();
  `);
  sentByHost.length = 0;
  guest.__guestOutbox = [];

  // Run a non-instant move on Host (with short 15ms revealMs) so Host emits grading -> revealing -> idle with monotonic stateSeq
  const pOutOfOrder = host.__get(`
    (function() {
      const m = getLegalMovesForSquare(gameState, 6, 4).find(x => x.to.r === 4 && x.to.c === 4); // e2-e4
      const prev = cloneState(gameState);
      const post = applyMove(gameState, m);
      return beginLaserMoveResolution(prev, post, m, { instant: false });
    })()
  `);
  // Wait for Host's reveal timer (650ms) to finish settling so sentByHost has [grading, revealing, idle]
  await pOutOfOrder;

  const gradingPkt = sentByHost.find((p) => p.type === 'sync_state' && p.state?.laser?.phase === 'grading');
  const revealPkt = sentByHost.find((p) => p.type === 'sync_state' && p.state?.laser?.phase === 'revealing');
  const idlePkt = sentByHost.find((p) => p.type === 'sync_state' && p.state?.laser?.phase === 'idle');
  assert(gradingPkt && revealPkt && idlePkt, 'Host emitted grading, revealing, and idle sync_state packets');
  assert(
    gradingPkt.stateSeq < revealPkt.stateSeq && revealPkt.stateSeq < idlePkt.stateSeq,
    'Host stateSeq strictly increases across grading -> revealing -> idle'
  );

  // Deliver settled 'idle' FIRST (fast WebRTC), then deliver stale 'revealing' SECOND (slow chunked WSS relay)!
  guest.__syncPkt = idlePkt;
  guest.__set(`handleGuestIncomingData(globalThis.__syncPkt);`);
  assert.strictEqual(guest.__get('gameState.laser.phase'), 'idle', 'Guest settled to idle');
  assert.strictEqual(guest.__get('canPlayerMovePiece("b")'), true, 'Guest can move live on Black turn');
  assert.strictEqual(guest.__get('canUsePremoveMode()'), false, 'Guest is NOT stuck in premove mode');

  guest.__syncPkt = revealPkt;
  guest.__set(`handleGuestIncomingData(globalThis.__syncPkt);`);
  assert.strictEqual(
    guest.__get('gameState.laser.phase'),
    'idle',
    'Stale out-of-order revealing packet MUST NOT overwrite settled idle state!'
  );
  assert.strictEqual(
    guest.__get('canPlayerMovePiece("b")'),
    true,
    'Guest retains live move control after stale packet rejection'
  );

  // Step E: Dropped 'idle' settlement self-heals via sync_request AND heartbeat ping/pong, firing stranded premove!
  // Simulate exact screenshot bug: Guest received 'revealing' (Best) and queued premove e7->e5, while 'idle' was dropped.
  guest.__set(`
    gameState = createInitialState('laser');
    viewPly = 0;
    net.lastAppliedStateSeq = 10;
    premoveQueue = [];
    clearGuestLaserWatchdog();
  `);
  guest.__guestOutbox = [];
  guest.__syncPkt = revealPkt;
  guest.__set(`handleGuestIncomingData(globalThis.__syncPkt);`);
  assert.strictEqual(guest.__get('gameState.laser.phase'), 'revealing', 'Guest stuck in revealing after idle dropped');
  assert.strictEqual(guest.__get('canPlayerMovePiece("b")'), false, 'Guest blocked from live move while stuck');
  assert.strictEqual(guest.__get('canUsePremoveMode()'), true, 'Guest forced into premove mode while stuck');
  assert(guest.__get('net.guestLaserWatchdogTimer !== null'), 'Guest armed Laser desync watchdog timer');

  // Guest queues premove e7->e5 while stuck in revealing
  guest.__set(`
    premoveQueue.push({
      isDrop: false,
      from: { r: 1, c: 4 },
      to: { r: 3, c: 4 },
      promotion: null
    });
  `);

  // 1) Verify Host self-heals when Guest sends heartbeat 'ping' reporting stale revealing phase
  sentByHost.length = 0;
  host.__incomingPkt = {
    type: 'ping',
    t: Date.now(),
    matchId: 'm_laser_test',
    stateSeq: guest.__get('net.lastAppliedStateSeq'),
    ply: guest.__get('gameState.moveHistory.length'),
    laserPhase: guest.__get('gameState.laser.phase')
  };
  host.__set(`handleHostIncomingData(globalThis.__incomingPkt);`);
  const healedByPing = sentByHost.find((p) => p.type === 'sync_state' && p.state?.laser?.phase === 'idle');
  assert(healedByPing, 'Host immediately broadcasts authoritative idle state on desynced Guest ping');

  // 2) Verify Host ALSO self-heals on Guest heartbeat 'pong' reporting stale revealing phase
  sentByHost.length = 0;
  host.__incomingPkt = {
    type: 'pong',
    t: Date.now(),
    matchId: 'm_laser_test',
    stateSeq: guest.__get('net.lastAppliedStateSeq'),
    ply: guest.__get('gameState.moveHistory.length'),
    laserPhase: guest.__get('gameState.laser.phase')
  };
  host.__set(`handleHostIncomingData(globalThis.__incomingPkt);`);
  const healedByPong = sentByHost.find((p) => p.type === 'sync_state' && p.state?.laser?.phase === 'idle');
  assert(healedByPong, 'Host immediately broadcasts authoritative idle state on desynced Guest pong');

  // 3) Verify Host ALSO self-heals on explicit Guest 'sync_request' from watchdog
  sentByHost.length = 0;
  host.__incomingPkt = {
    type: 'sync_request',
    matchId: 'm_laser_test',
    stateSeq: guest.__get('net.lastAppliedStateSeq'),
    ply: guest.__get('gameState.moveHistory.length'),
    laserPhase: guest.__get('gameState.laser.phase')
  };
  host.__set(`handleHostIncomingData(globalThis.__incomingPkt);`);
  const healedByReq = sentByHost.find((p) => p.type === 'sync_state' && p.state?.laser?.phase === 'idle');
  assert(healedByReq, 'Host immediately broadcasts authoritative idle state on Guest sync_request');

  // Deliver healed idle state to Guest -> Guest exits revealing, clears watchdog, AND executes stranded premove e7->e5!
  guest.__syncPkt = healedByReq;
  guest.__set(`handleGuestIncomingData(globalThis.__syncPkt);`);
  assert.strictEqual(guest.__get('premoveQueue.length'), 0, 'Stranded premove executed immediately upon self-heal');
  const stepEMoves = guest.__guestOutbox.filter((p) => p.type === 'move_request');
  assert.strictEqual(stepEMoves.length, 1, 'Guest sent move_request for stranded premove');
  assert.deepStrictEqual(stepEMoves[0].to, { r: 3, c: 4 });
  guest.__set(`clearGuestLaserWatchdog();`);
}

runRuntimeIntegrationTests()
  .then(() => {
    console.log('   PASS: Clock freeze, premove execution/cancellation on laser, checkmate bypass & P2P sync verified!\n');
    console.log('ALL LASER CHESS TESTS PASSED!');
  })
  .catch((err) => {
    console.error('Laser Chess runtime integration test FAILED:', err);
    process.exit(1);
  });
