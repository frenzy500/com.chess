/* Laser Chess Max-Strength Stockfish 19 Grading, Clock Freeze & Laser Animation Controller */
'use strict';

const LASER_ASSET_QUERY = '?v=20261214g';
const LASER_REVEAL_DELAY_MS = 450;
const LASER_SAFE_REVEAL_MS = 650;
const LASER_MISSED_KING_REVEAL_MS = 1650;
const LASER_MISSED_KING_BEAM_MS = 580;
const LASER_BEAM_DURATION_MS = 560;
const LASER_PRE_EVAL_MOVETIME_MS = 1050;
const LASER_BEFORE_MOVETIME_MS = 680;
const LASER_AFTER_MOVETIME_MS = 580;

const laserRuntime = {
  sfWorker: null,
  sfReady: false,
  sfInitPromise: null,
  activeQuery: null, // Strictly 1 in-flight Stockfish UCI search at a time
  seqId: 0,
  querySeq: 0,
  resolving: false,
  timers: [],
  preEvalCache: new Map(), // fen -> { depth, lines: [{ uci, cp, mateIn }] }
  preEvalActiveFen: null,
  lastOppEpLoss: 0,
  customGrader: null // Optional test injection hook
};

function clearLaserTimers() {
  for (const tid of laserRuntime.timers) {
    clearTimeout(tid);
  }
  laserRuntime.timers = [];
}

function scheduleLaserTimer(fn, ms) {
  const tid = setTimeout(() => {
    const idx = laserRuntime.timers.indexOf(tid);
    if (idx >= 0) laserRuntime.timers.splice(idx, 1);
    fn();
  }, ms);
  laserRuntime.timers.push(tid);
  return tid;
}

function stopLaserEngineWork() {
  laserRuntime.seqId += 1;
  laserRuntime.querySeq += 1;
  laserRuntime.resolving = false;
  laserRuntime.preEvalActiveFen = null;
  clearLaserTimers();
  if (typeof resetCoachLaserVisuals === 'function') {
    resetCoachLaserVisuals();
  }
  if (laserRuntime.activeQuery && typeof laserRuntime.activeQuery.abort === 'function') {
    laserRuntime.activeQuery.abort();
  }
}

function resetLaserRuntimeForNewMatch() {
  stopLaserEngineWork();
  laserRuntime.lastOppEpLoss = 0;
  laserRuntime.preEvalCache.clear();
}

function isLaserResolvingNow() {
  return Boolean(laserRuntime.resolving || isLaserResolvingState(gameState));
}

function ensureLaserStockfishReady() {
  if (typeof Worker !== 'function') return Promise.resolve(null);
  if (laserRuntime.sfWorker && laserRuntime.sfReady) {
    return Promise.resolve(laserRuntime.sfWorker);
  }
  if (laserRuntime.sfInitPromise) return laserRuntime.sfInitPromise;

  laserRuntime.sfInitPromise = new Promise((resolve) => {
    let worker = null;
    try {
      worker = new Worker('assets/engine/stockfish-19-lite-single.js' + LASER_ASSET_QUERY);
    } catch (_) {
      laserRuntime.sfInitPromise = null;
      resolve(null);
      return;
    }
    laserRuntime.sfWorker = worker;
    laserRuntime.sfReady = false;

    const timeout = setTimeout(() => {
      if (!laserRuntime.sfReady) {
        laserRuntime.sfReady = true;
        laserRuntime.sfInitPromise = null;
        resolve(worker);
      }
    }, 6000);

    const onInitMsg = (e) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data || '');
      if (line.includes('uciok')) {
        worker.postMessage('setoption name Skill Level value 20');
        worker.postMessage('setoption name UCI_LimitStrength value false');
        worker.postMessage('setoption name MultiPV value 3');
        worker.postMessage('isready');
      } else if (line.includes('readyok')) {
        clearTimeout(timeout);
        worker.removeEventListener('message', onInitMsg);
        laserRuntime.sfReady = true;
        laserRuntime.sfInitPromise = null;
        resolve(worker);
      }
    };

    worker.addEventListener('message', onInitMsg);
    worker.onerror = () => {
      clearTimeout(timeout);
      laserRuntime.sfWorker = null;
      laserRuntime.sfReady = false;
      laserRuntime.sfInitPromise = null;
      resolve(null);
    };
    worker.postMessage('uci');
  });

  return laserRuntime.sfInitPromise;
}

// Strictly serialized query to dedicated max-strength Stockfish 19 for a standard FEN.
// Drains any prior in-flight search cleanly before issuing setoption/position/isready/go,
// guaranteeing 0 cross-FEN contamination or stale readyok/bestmove leaks.
// Returns { depth, bestUci, lines: [{ uci, cp, mateIn }] } (scores from SIDE-TO-MOVE POV).
async function queryLaserStockfish(fen, options = {}) {
  const worker = await ensureLaserStockfishReady();
  if (!worker) return null;

  const multiPv = Math.max(1, Math.min(3, Number(options.multiPv) || 3));
  const movetime = Math.max(120, Number(options.movetime) || 650);
  const maxDepth = Math.max(8, Number(options.maxDepth) || 15);
  const myQuerySeq = ++laserRuntime.querySeq;

  // Drain any previous in-flight search until its final bestmove/readyok completes!
  while (laserRuntime.activeQuery) {
    const prev = laserRuntime.activeQuery;
    prev.abort();
    await prev.donePromise;
    if (myQuerySeq !== laserRuntime.querySeq) return null;
  }
  if (myQuerySeq !== laserRuntime.querySeq) return null;

  return new Promise((resolve) => {
    let settled = false;
    let aborted = false;
    let goSent = false;
    let stopSent = false;
    let bestDepth = 0;
    const pvMap = new Map();
    let resolveDone = null;
    const donePromise = new Promise((r) => {
      resolveDone = r;
    });

    const queryHandle = {
      donePromise,
      abort() {
        aborted = true;
        if (goSent && !stopSent) {
          stopSent = true;
          try {
            worker.postMessage('stop');
          } catch (_) {}
        }
      }
    };
    laserRuntime.activeQuery = queryHandle;

    const finish = (bestMoveUci = null, wasAborted = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(guardTimer);
      worker.removeEventListener('message', onMsg);
      if (laserRuntime.activeQuery === queryHandle) {
        laserRuntime.activeQuery = null;
      }
      if (resolveDone) resolveDone();

      if (wasAborted || myQuerySeq !== laserRuntime.querySeq) {
        resolve(null);
        return;
      }
      const lines = Array.from(pvMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, item]) => item);
      const topUci = lines[0]?.uci || bestMoveUci || null;
      resolve({
        depth: bestDepth,
        bestUci: topUci,
        lines
      });
    };

    const guardTimer = setTimeout(() => {
      queryHandle.abort();
      setTimeout(() => finish(null, aborted), 200);
    }, movetime + 3000);

    const onMsg = (e) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data || '');

      if (!goSent) {
        if (line.includes('readyok')) {
          if (aborted || myQuerySeq !== laserRuntime.querySeq) {
            finish(null, true);
            return;
          }
          goSent = true;
          try {
            worker.postMessage(`go depth ${maxDepth} movetime ${movetime}`);
          } catch (_) {
            finish(null, true);
          }
        }
        return;
      }

      if (line.startsWith('info ') && line.includes(' score ') && line.includes(' pv ')) {
        if (aborted || myQuerySeq !== laserRuntime.querySeq) return;
        const isBound = line.includes(' upperbound') || line.includes(' lowerbound');
        const dMatch = line.match(/\bdepth\s+(\d+)/);
        const mpvMatch = line.match(/\bmultipv\s+(\d+)/);
        const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);
        const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
        const pvMatch = line.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)/);
        if (!pvMatch) return;
        const depth = dMatch ? parseInt(dMatch[1], 10) : 0;
        const idx = mpvMatch ? parseInt(mpvMatch[1], 10) : 1;
        if (isBound && pvMap.has(idx) && pvMap.get(idx).depth >= depth - 1) return;
        let cp = 0;
        let mateIn = null;
        if (mateMatch) {
          mateIn = parseInt(mateMatch[1], 10);
          cp = mateIn > 0 ? 29000 - Math.abs(mateIn) * 10 : -29000 + Math.abs(mateIn) * 10;
        } else if (cpMatch) {
          cp = parseInt(cpMatch[1], 10);
        }
        if (depth >= bestDepth) bestDepth = depth;
        pvMap.set(idx, { uci: pvMatch[1], cp, mateIn, depth });
      } else if (line.startsWith('bestmove ')) {
        const parts = line.split(/\s+/);
        const bm = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
        finish(bm, aborted);
      }
    };

    worker.addEventListener('message', onMsg);
    try {
      worker.postMessage(`setoption name MultiPV value ${multiPv}`);
      worker.postMessage(`position fen ${fen}`);
      worker.postMessage('isready');
    } catch (_) {
      finish(null, true);
    }
  });
}

function cacheLaserPreEval(fen, result) {
  if (!fen || !result || !Array.isArray(result.lines) || result.lines.length === 0) return;
  if (laserRuntime.preEvalCache.size >= 48) {
    const oldest = laserRuntime.preEvalCache.keys().next().value;
    if (oldest) laserRuntime.preEvalCache.delete(oldest);
  }
  laserRuntime.preEvalCache.set(fen, result);
}

// Silently pre-evaluates the current settled position while the player thinks
// so grading feels near-instant when they make their move!
function preEvaluateLaserPositionIfNeeded(state = gameState) {
  if (!state || !isLaserChessState(state) || state.status !== 'playing') return;
  if (isLaserResolvingNow()) return;
  if (net.mode === 'online' && net.role !== 'host') return;
  if (typeof Worker !== 'function') return;

  // Never feed Stockfish a position where the opponent's King is exposed/capturable
  if (getLaserKingCaptureMoves(state, state.turn).length > 0) return;
  if (getAllLegalMoves(state, state.turn).length <= 1) return;

  const fen = stateToFEN(state, false);
  if (laserRuntime.preEvalCache.has(fen) || laserRuntime.preEvalActiveFen === fen) return;

  laserRuntime.preEvalActiveFen = fen;
  queryLaserStockfish(fen, {
    multiPv: 3,
    movetime: LASER_PRE_EVAL_MOVETIME_MS,
    maxDepth: 16
  }).then((res) => {
    if (laserRuntime.preEvalActiveFen === fen) {
      laserRuntime.preEvalActiveFen = null;
    }
    if (res && res.lines && res.lines.length > 0) {
      cacheLaserPreEval(fen, res);
    }
  });
}

function moveToStandardUci(move) {
  if (!move || !move.from || !move.to) return '';
  return (
    FILES[move.from.c] +
    (8 - move.from.r) +
    FILES[move.to.c] +
    (8 - move.to.r) +
    (move.promotion ? String(move.promotion).toLowerCase() : '')
  );
}

// Grades a completed Laser Chess move using max-strength Stockfish 19 + Chess.com Game Review rules.
async function gradeLaserMoveWithStockfish(preState, postMoveState, move, moverColor) {
  const legalMoves = getAllLegalMoves(preState, moverColor);
  const legalMoveCount = legalMoves.length;
  const playedUci = moveToStandardUci(move);

  // Rule 1: Forced move (only 1 legal move) -> Tier 1 immediately without waiting on engine!
  if (legalMoveCount === 1) {
    return classifyLaserMove({
      preState,
      postState: postMoveState,
      move,
      moverColor,
      legalMoveCount: 1,
      playedUci,
      bestUci: playedUci,
      bestCp: 0,
      playedCp: 0,
      prevOppEpLoss: laserRuntime.lastOppEpLoss
    });
  }

  // Test hook override for deterministic unit/integration testing
  if (typeof laserRuntime.customGrader === 'function') {
    const custom = await laserRuntime.customGrader({
      preState,
      postState: postMoveState,
      move,
      moverColor,
      legalMoveCount,
      playedUci
    });
    if (custom) return custom;
  }

  const beforeFen = stateToFEN(preState, false);
  const afterFen = stateToFEN(postMoveState, false);

  let beforeRes = laserRuntime.preEvalCache.get(beforeFen) || null;
  if (!beforeRes || !beforeRes.lines || beforeRes.lines.length === 0) {
    beforeRes = await queryLaserStockfish(beforeFen, {
      multiPv: 3,
      movetime: LASER_BEFORE_MOVETIME_MS,
      maxDepth: 15
    });
    if (beforeRes) cacheLaserPreEval(beforeFen, beforeRes);
  }

  // Synchronous fallback if Web Workers are unavailable (e.g., Node test runner without customGrader)
  if (!beforeRes || !beforeRes.lines || beforeRes.lines.length === 0) {
    const fallbackBest = findBestTier2BotMove(preState, moverColor, { elo: 2400, timeBudgetMs: 180 });
    const bestUci = fallbackBest?.move ? moveToStandardUci(fallbackBest.move) : playedUci;
    const bestCp = Number.isFinite(fallbackBest?.evalCp) ? fallbackBest.evalCp : 0;
    let playedCp = bestCp;
    if (playedUci !== bestUci) {
      const oppColor = moverColor === 'w' ? 'b' : 'w';
      const oppReply = findBestTier2BotMove(postMoveState, oppColor, { elo: 2400, timeBudgetMs: 150 });
      playedCp = Number.isFinite(oppReply?.evalCp) ? -oppReply.evalCp : bestCp;
    }
    return classifyLaserMove({
      preState,
      postState: postMoveState,
      move,
      moverColor,
      legalMoveCount,
      playedUci,
      bestUci,
      bestCp,
      playedCp,
      prevOppEpLoss: laserRuntime.lastOppEpLoss
    });
  }

  const top1 = beforeRes.lines[0];
  const top2 = beforeRes.lines.length > 1 ? beforeRes.lines[1] : null;
  const bestUci = top1.uci || beforeRes.bestUci || '';
  const bestCp = top1.cp;
  const bestMateIn = top1.mateIn;
  const secondCp = top2 ? top2.cp : null;
  const secondMateIn = top2 ? top2.mateIn : null;

  let playedCp = bestCp;
  let playedMateIn = bestMateIn;

  // If mover played Stockfish's exact #1 move, avoid double-horizon noise: played == best!
  if (playedUci !== bestUci) {
    // Check if Stockfish's MultiPV 2 or 3 already evaluated this exact move at the same depth
    const matchedPv = beforeRes.lines.find((ln) => ln.uci === playedUci);
    // Also evaluate postMoveState so we get a dedicated high-depth reply check
    const afterRes = await queryLaserStockfish(afterFen, {
      multiPv: 1,
      movetime: LASER_AFTER_MOVETIME_MS,
      maxDepth: 15
    });

    if (afterRes && afterRes.lines && afterRes.lines.length > 0) {
      const oppLine = afterRes.lines[0];
      const postCp = -oppLine.cp;
      const postMateIn = oppLine.mateIn !== null && oppLine.mateIn !== undefined ? -oppLine.mateIn : null;

      // If move was already in MultiPV 2/3, blend conservatively toward the higher-accuracy result
      if (matchedPv && matchedPv.mateIn === null && postMateIn === null) {
        // Favor the slightly more generous of MultiPV vs post-search to avoid horizon false-blunders
        playedCp = Math.max(postCp, Math.round((matchedPv.cp + postCp) / 2));
        playedMateIn = null;
      } else {
        playedCp = postCp;
        playedMateIn = postMateIn;
      }
    } else if (matchedPv) {
      playedCp = matchedPv.cp;
      playedMateIn = matchedPv.mateIn;
    }
  }

  return classifyLaserMove({
    preState,
    postState: postMoveState,
    move,
    moverColor,
    legalMoveCount,
    playedUci,
    bestUci,
    bestCp,
    bestMateIn,
    secondCp,
    secondMateIn,
    playedCp,
    playedMateIn,
    prevOppEpLoss: laserRuntime.lastOppEpLoss
  });
}

function playLaserGradeAudio(event) {
  if (!event) return;
  if (event.shieldUsed) {
    playSound('laserShield');
  } else if (event.classification === 'brilliant' || event.classification === 'great') {
    playSound('laserBrilliant');
  } else if (event.lasered || event.tier >= 5) {
    playSound('laserWarn');
  }
}

/**
 * Full authoritative Laser Chess move resolution pipeline (Local, Bot, or Online Host).
 * Implements Rules 1-7:
 *  - Freezes both clocks immediately on move submission
 *  - Handles Mandatory King Capture & Checkmate immediately (bypassing Stockfish)
 *  - Grades move via Stockfish 19 max strength + Chess.com Game Review
 *  - Publicly reveals grade + shield update, plays laser beam animation if triggered
 *  - Resumes opponent's clock ONLY after board settles, then fires/cancels queued premoves
 */
function beginLaserMoveResolution(prevState, postMoveState, move, options = {}) {
  const moverColor = prevState.turn;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const wasAtLive = options.wasAtLive !== undefined ? options.wasAtLive : true;
  const isHostOnline = net.mode === 'online' && net.role === 'host';
  const seq = ++laserRuntime.seqId;
  clearLaserTimers();

  const kingCapMoves = getLaserKingCaptureMoves(prevState, moverColor);
  const hadMandatoryKingCapture = kingCapMoves.length > 0;
  const capturedEnemyKing = postMoveState.status === 'king_captured';

  // Ensure clock is immediately paused during grading/animations (Rule 6.1)
  if (clockState.timed) {
    clockState.running = false;
    clockState.lastSyncPerf = getNowPerf();
  }

  // Case 1: Captured opponent's exposed King -> immediate win, NO grade, NO laser! (Rule 4)
  if (capturedEnemyKing) {
    const winState = cloneState(postMoveState);
    if (!winState.laser) winState.laser = createInitialLaserMeta();
    winState.laser.phase = 'idle';
    winState.laser.lastEvent = {
      ply: winState.moveHistory.length,
      moverColor,
      classification: 'best',
      label: 'King Captured',
      tier: 1,
      prevTier: winState.laser[moverColor]?.benchmarkTier ?? null,
      shieldBefore: winState.laser[moverColor]?.shield || 0,
      shieldAfter: winState.laser[moverColor]?.shield || 0,
      shieldUsed: false,
      shieldEarned: 0,
      lasered: false,
      laserTargetSq: null,
      laseredPieceCode: null,
      badgeSq: move?.to ? { r: move.to.r, c: move.to.c } : null,
      reason: 'king_capture',
      bestUci: null,
      evalBeforeCp: null,
      evalAfterCp: null,
      epLoss: 0
    };
    laserRuntime.resolving = false;
    gameState = winState;
    if (wasAtLive) viewPly = gameState.moveHistory.length;
    playSound('gameEnd');
    if (isHostOnline) broadcastHostState();
    reconcileInteractionAfterTurnChange();
    renderAll();
    return Promise.resolve(gameState);
  }

  // Case 2: Mandatory King Capture FAILED -> active player's own King is lasered immediately! (Rule 4)
  // Shield Protection does NOT prevent this loss!
  if (hadMandatoryKingCapture && !capturedEnemyKing) {
    const event = computeLaserResolutionEvent(prevState, postMoveState, move, moverColor, null, {
      missedKingCapture: true
    });
    return runLaserVisualSequence(postMoveState, event, {
      seq,
      wasAtLive,
      isHostOnline,
      revealMs: options.instant ? 0 : LASER_MISSED_KING_REVEAL_MS,
      beamMs: options.instant ? 0 : LASER_MISSED_KING_BEAM_MS
    });
  }

  // Case 3: Move delivered immediate Checkmate -> instant win, NO laser fires! (Rule 4 & Rule 5.2)
  if (postMoveState.status === 'checkmate') {
    const mateState = cloneState(postMoveState);
    if (!mateState.laser) mateState.laser = createInitialLaserMeta();
    mateState.laser.phase = 'idle';
    mateState.laser.lastEvent = {
      ply: mateState.moveHistory.length,
      moverColor,
      classification: 'best',
      label: 'Checkmate',
      tier: 1,
      prevTier: mateState.laser[moverColor]?.benchmarkTier ?? null,
      shieldBefore: mateState.laser[moverColor]?.shield || 0,
      shieldAfter: mateState.laser[moverColor]?.shield || 0,
      shieldUsed: false,
      shieldEarned: 0,
      lasered: false,
      laserTargetSq: null,
      laseredPieceCode: null,
      badgeSq: move?.to ? { r: move.to.r, c: move.to.c } : null,
      reason: 'checkmate',
      bestUci: null,
      evalBeforeCp: null,
      evalAfterCp: null,
      epLoss: 0
    };
    laserRuntime.resolving = false;
    gameState = mateState;
    if (wasAtLive) viewPly = gameState.moveHistory.length;
    playSound('gameEnd');
    if (isHostOnline) broadcastHostState();
    reconcileInteractionAfterTurnChange();
    renderAll();
    return Promise.resolve(gameState);
  }

  // Case 4: Standard Laser Turn -> enter 'grading' phase with frozen clocks, evaluate with Stockfish 19!
  laserRuntime.resolving = true;
  const gradingState = cloneState(postMoveState);
  if (!gradingState.laser) gradingState.laser = createInitialLaserMeta();
  gradingState.laser.phase = 'grading';
  gradingState.laser.lastEvent = null;
  // Temporarily keep status 'playing' until laser settlement decides final draws/checks
  gradingState.status = 'playing';
  gradingState.winner = null;

  gameState = gradingState;
  if (wasAtLive) viewPly = gameState.moveHistory.length;
  if (isHostOnline) broadcastHostState();
  renderAll();

  return gradeLaserMoveWithStockfish(prevState, postMoveState, move, moverColor)
    .catch(() => ({
      classification: 'good',
      label: 'Good',
      tier: getLaserTier('good'),
      epLoss: 0.03,
      evalBeforeCp: 0,
      evalAfterCp: 0,
      bestUci: null
    }))
    .then((gradeResult) => {
      if (seq !== laserRuntime.seqId) return null;

      laserRuntime.lastOppEpLoss = Number.isFinite(gradeResult?.epLoss) ? gradeResult.epLoss : 0;
      const event = computeLaserResolutionEvent(prevState, postMoveState, move, moverColor, gradeResult);

      return runLaserVisualSequence(gradingState, event, {
        seq,
        wasAtLive,
        isHostOnline,
        revealMs: options.instant ? 0 : event.lasered ? LASER_REVEAL_DELAY_MS : LASER_SAFE_REVEAL_MS,
        beamMs: options.instant ? 0 : LASER_BEAM_DURATION_MS
      });
    });
}

function runLaserVisualSequence(baseState, event, cfg) {
  const { seq, wasAtLive, isHostOnline, revealMs, beamMs } = cfg;

  return new Promise((resolve) => {
    if (seq !== laserRuntime.seqId) {
      resolve(null);
      return;
    }

    const finalize = () => {
      if (seq !== laserRuntime.seqId) {
        resolve(null);
        return;
      }
      laserRuntime.resolving = false;
      const settled = applyLaserSettlementToState(baseState, event);
      gameState = settled;
      if (wasAtLive) viewPly = gameState.moveHistory.length;

      // Resume opponent's clock ONLY now that board has fully settled (Rule 6.3)
      if (gameState.status !== 'playing') {
        clockState.running = false;
        playSound('gameEnd');
      } else if (net.mode === 'online' && clockState.timed) {
        clockState.running = true;
        clockState.lastSyncPerf = getNowPerf();
      }

      if (isHostOnline) broadcastHostState();
      reconcileInteractionAfterTurnChange();
      renderAll();

      if (gameState.status === 'playing') {
        if (net.mode === 'bot' && typeof scheduleBotActionIfNeeded === 'function') {
          scheduleBotActionIfNeeded();
        }
        preEvaluateLaserPositionIfNeeded(gameState);
      }

      resolve(gameState);
    };

    if (revealMs <= 0 && beamMs <= 0) {
      finalize();
      return;
    }

    // Step A: Public Grade Reveal Beat
    laserRuntime.resolving = true;
    const revealState = cloneState(baseState);
    if (!revealState.laser) revealState.laser = createInitialLaserMeta();
    revealState.laser.phase = 'revealing';
    revealState.laser.lastEvent = cloneLaserEvent(event);
    gameState = revealState;
    if (wasAtLive) viewPly = gameState.moveHistory.length;

    playLaserGradeAudio(event);
    if (isHostOnline) broadcastHostState();
    renderAll();

    scheduleLaserTimer(() => {
      if (seq !== laserRuntime.seqId) {
        resolve(null);
        return;
      }

      if (event.lasered && beamMs > 0) {
        // Step B: Laser Beam Destruction Animation!
        const beamState = cloneState(revealState);
        beamState.laser.phase = 'lasering';
        gameState = beamState;
        playSound('laserFire');
        if (isHostOnline) broadcastHostState();
        renderAll();

        scheduleLaserTimer(finalize, beamMs);
      } else {
        finalize();
      }
    }, revealMs);
  });
}
