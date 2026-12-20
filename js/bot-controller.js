/* Unified Bot Match Controller: Tier-1 Stockfish WASM (UCI) + Tier-2 Variant Worker */
'use strict';

const BOT_ASSET_QUERY = '?v=20261215a';

function isBotModeActive() {
  return net.mode === 'bot' && Boolean(botRuntime.active);
}

function clearBotTimers() {
  if (botRuntime.thinkTimer) {
    clearTimeout(botRuntime.thinkTimer);
    botRuntime.thinkTimer = null;
  }
  if (botRuntime.diceDelayTimer) {
    clearTimeout(botRuntime.diceDelayTimer);
    botRuntime.diceDelayTimer = null;
  }
}

function stopActiveBotSearch() {
  botRuntime.reqId += 1;
  botRuntime.thinking = false;
  clearBotTimers();
  try {
    if (botRuntime.sf19Worker) botRuntime.sf19Worker.postMessage('stop');
  } catch (_) {}
  try {
    if (botRuntime.sfMvWorker) botRuntime.sfMvWorker.postMessage('stop');
  } catch (_) {}
}

function stopBotMatch() {
  stopActiveBotSearch();
  if (typeof stopLaserEngineWork === 'function') stopLaserEngineWork();
  if (typeof setAnalysisModeEnabled === 'function' && typeof analysisState !== 'undefined' && analysisState.enabled) {
    setAnalysisModeEnabled(false);
  }
  if (typeof clearGameReviewData === 'function') clearGameReviewData();
  botRuntime.active = false;
  botRuntime.lastDepth = 0;
}

function openBotSetupPanel(fromCustom = false) {
  if (net.mode === 'online' || net.mode === 'joining' || net.mode === 'waiting') return;
  stopBotMatch();
  if (!fromCustom) {
    botConfig.customState = null;
    botConfig.variant = gameState.variant || botConfig.variant || 'standard';
  }
  net.mode = 'bot_setup';
  setGameFeedback('');
  syncBotSetupPanelUI();
  renderAll();
}

function syncBotSetupPanelUI() {
  const cleanElo = clampBotElo(botConfig.elo);
  botConfig.elo = cleanElo;
  const tierLabel = getBotTierLabel(cleanElo);
  const engineName = getBotEngineName(botConfig.variant, cleanElo);

  if (dom.botVariantGrid) {
    for (const btn of dom.botVariantGrid.querySelectorAll('.variant-btn')) {
      btn.classList.toggle('active', btn.dataset.variant === botConfig.variant);
    }
  }
  if (dom.botEloSlider) {
    dom.botEloSlider.value = String(cleanElo);
  }
  if (dom.botEloValue) {
    dom.botEloValue.textContent = `${cleanElo} Elo`;
  }
  if (dom.botEloTierBadge) {
    dom.botEloTierBadge.textContent = `${tierLabel} • ${engineName}`;
    dom.botEloTierBadge.classList.toggle('is-god', cleanElo >= 3100);
  }
  if (dom.botEloPresets) {
    for (const chip of dom.botEloPresets.querySelectorAll('.bot-elo-preset')) {
      const chipElo = Number(chip.dataset.elo);
      chip.classList.toggle('active', chipElo === cleanElo);
    }
  }
  if (dom.botSideButtons) {
    for (const btn of dom.botSideButtons.querySelectorAll('.side-btn')) {
      btn.classList.toggle('active', btn.dataset.side === botConfig.sidePref);
    }
  }
}

function setBotLiveElo(rawElo) {
  const cleanElo = clampBotElo(rawElo);
  botConfig.elo = cleanElo;
  botRuntime.elo = cleanElo;
  botRuntime.engineName = getBotEngineName(gameState.variant || botConfig.variant, cleanElo);
  if (net.mode === 'bot') {
    net.peerName = botRuntime.engineName;
  }
  try {
    localStorage.setItem('chess_bot_elo', String(cleanElo));
  } catch (_) {}
  syncBotSetupPanelUI();
  renderAll();
}

function startBotMatch(isRematch = false) {
  const savedName = net.myName;
  if (net.mode === 'online' || net.mode === 'waiting' || net.mode === 'joining') {
    cleanupNetworkSession();
  }
  net.myName = savedName;
  stopActiveBotSearch();
  if (typeof setAnalysisModeEnabled === 'function' && typeof analysisState !== 'undefined' && analysisState.enabled) {
    setAnalysisModeEnabled(false);
  }
  if (typeof clearGameReviewData === 'function') clearGameReviewData();

  const matchVariant = isRematch
    ? gameState.variant || botConfig.variant || 'standard'
    : botConfig.variant || 'standard';
  botConfig.variant = matchVariant;
  const cleanElo = clampBotElo(botConfig.elo);
  botConfig.elo = cleanElo;

  if (isRematch) {
    net.myColor = net.myColor === 'w' ? 'b' : 'w';
  } else if (botConfig.sidePref === 'random') {
    net.myColor = Math.random() < 0.5 ? 'w' : 'b';
  } else {
    net.myColor = botConfig.sidePref === 'b' ? 'b' : 'w';
  }

  botRuntime.active = true;
  botRuntime.thinking = false;
  botRuntime.botColor = net.myColor === 'w' ? 'b' : 'w';
  botRuntime.elo = cleanElo;
  botRuntime.engineName = getBotEngineName(matchVariant, cleanElo);
  botRuntime.lastDepth = 0;

  net.mode = 'bot';
  net.role = null;
  net.peerName = botRuntime.engineName;
  net.drawOfferedBy = null;
  opponentDisconnected = false;
  boardFlipped = net.myColor === 'b';

  clockState.timed = false;
  clockState.running = false;
  premoveQueue = [];
  clearBoardTransientUI();
  if (typeof resetLaserRuntimeForNewMatch === 'function') {
    resetLaserRuntimeForNewMatch();
  }
  setGameFeedback('');

  if (!isRematch && botConfig.customState) {
    gameState = createCustomState(botConfig.customState);
  } else {
    gameState = createInitialState(matchVariant);
  }

  // In Secret Queen mode, let Bot secretly pick its hidden Queen column upfront!
  if (gameState.status === 'secret_pick') {
    const botCol = pickBotSecretQueenCol(gameState, botRuntime.botColor);
    assignSecretQueen(gameState, botRuntime.botColor, botCol);
  }

  // In Teleport Chess mode, let Bot secretly pick its hidden Exit Square upfront!
  if (gameState.status === 'teleport_pick' && typeof pickBotTeleportExitSq === 'function') {
    const botSq = pickBotTeleportExitSq(gameState, botRuntime.botColor);
    assignTeleportExitSquare(gameState, botRuntime.botColor, botSq);
  }

  viewPly = 0;
  playSound('gameStart');
  if (typeof setMobileTab === 'function') setMobileTab('play');
  if (typeof setDesktopTab === 'function') setDesktopTab('moves');
  renderAll();
  if (!isRematch && typeof scrollBoardIntoViewOnMobile === 'function') {
    scrollBoardIntoViewOnMobile();
  }
  if (typeof preEvaluateLaserPositionIfNeeded === 'function') {
    preEvaluateLaserPositionIfNeeded(gameState);
  }
  scheduleBotActionIfNeeded();
}

function handleBotResign() {
  if (net.mode !== 'bot' || gameState.status !== 'playing') return;
  stopActiveBotSearch();
  if (typeof stopLaserEngineWork === 'function') stopLaserEngineWork();
  if (typeof setAnalysisModeEnabled === 'function' && typeof analysisState !== 'undefined' && analysisState.enabled) {
    setAnalysisModeEnabled(false);
  }
  if (typeof clearGameReviewData === 'function') clearGameReviewData();
  gameState.status = 'resigned';
  gameState.winner = botRuntime.botColor;
  reconcileInteractionAfterTurnChange();
  playSound('gameEnd');
  renderAll();
}

function ensureWasmWorker(kind) {
  if (typeof Worker !== 'function') return null;
  const isMv = kind === 'mv';
  const existing = isMv ? botRuntime.sfMvWorker : botRuntime.sf19Worker;
  if (existing) return existing;

  const url = isMv
    ? 'assets/engine/mv/stockfish.wasm.js' + BOT_ASSET_QUERY
    : 'assets/engine/stockfish-19-lite-single.js' + BOT_ASSET_QUERY;

  try {
    const worker = new Worker(url);
    if (isMv) {
      botRuntime.sfMvWorker = worker;
      botRuntime.sfMvReady = false;
    } else {
      botRuntime.sf19Worker = worker;
      botRuntime.sf19Ready = false;
    }
    return worker;
  } catch (_) {
    return null;
  }
}

function ensureTier2Worker() {
  if (typeof Worker !== 'function') return null;
  if (botRuntime.tier2Worker) return botRuntime.tier2Worker;
  try {
    botRuntime.tier2Worker = new Worker('js/bot-worker.js' + BOT_ASSET_QUERY);
    return botRuntime.tier2Worker;
  } catch (_) {
    return null;
  }
}

function requestTier1WasmUciMove(state, botColor, elo, reqId, startedAt) {
  const variant = state.variant || 'standard';
  const isCrazyhouse = variant === 'crazyhouse';
  const worker = ensureWasmWorker(isCrazyhouse ? 'mv' : 'sf19');
  if (!worker) {
    requestTier2WorkerMove(state, botColor, elo, reqId, startedAt);
    return;
  }

  const settings = getBotUciSettings(variant, elo);
  const fen = stateToFEN(state, isCrazyhouse);
  const multiPvMap = new Map();
  let lastDepth = 0;
  let finished = false;

  const fallbackToTier2 = () => {
    if (finished || reqId !== botRuntime.reqId) return;
    finished = true;
    requestTier2WorkerMove(state, botColor, elo, reqId, startedAt);
  };

  const safetyTimer = setTimeout(() => {
    if (!finished && reqId === botRuntime.reqId) {
      try {
        worker.postMessage('stop');
      } catch (_) {}
      setTimeout(() => {
        if (!finished && reqId === botRuntime.reqId) {
          fallbackToTier2();
        }
      }, 800);
    }
  }, settings.movetime + 4500);

  const handleLine = (line) => {
    if (finished || reqId !== botRuntime.reqId) return;
    if (typeof line !== 'string') return;

    if (line.startsWith('info ')) {
      const dMatch = line.match(/\bdepth (\d+)/);
      if (dMatch) lastDepth = Math.max(lastDepth, Number(dMatch[1]) || 0);

      if (settings.multiPv > 1) {
        const pvIdxMatch = line.match(/\bmultipv (\d+)/);
        const pvMoveMatch = line.match(/\bpv ([a-zA-Z0-9@]+)/);
        const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)/);
        if (pvMoveMatch && scoreMatch) {
          const idx = pvIdxMatch ? Number(pvIdxMatch[1]) : 1;
          const rawScore = Number(scoreMatch[2]);
          const cp =
            scoreMatch[1] === 'mate'
              ? rawScore > 0
                ? 29000 - rawScore * 10
                : -29000 - rawScore * 10
              : rawScore;
          multiPvMap.set(idx, { uci: pvMoveMatch[1], score: cp });
        }
      }
      return;
    }

    if (line.startsWith('bestmove ')) {
      finished = true;
      clearTimeout(safetyTimer);
      const bestUci = line.split(/\s+/)[1] || '';

      let chosenUci = bestUci;
      if (settings.multiPv > 1 && multiPvMap.size > 1) {
        const cands = Array.from(multiPvMap.values());
        const picked = selectBotMoveByElo(cands, elo);
        if (picked && picked.uci) chosenUci = picked.uci;
      }

      let resolved = parseUciMoveForState(chosenUci, gameState);
      if (!resolved && chosenUci !== bestUci) {
        resolved = parseUciMoveForState(bestUci, gameState);
      }
      if (!resolved) {
        requestTier2WorkerMove(state, botColor, elo, reqId, startedAt);
        return;
      }

      commitBotResolvedMove(reqId, resolved, { depth: lastDepth, startedAt });
    }
  };

  worker.onmessage = (e) => {
    const raw = e && e.data !== undefined ? e.data : '';
    const text = typeof raw === 'string' ? raw : String(raw || '');
    for (const part of text.split(/\r?\n/)) {
      if (part) handleLine(part);
    }
  };
  worker.onerror = () => {
    clearTimeout(safetyTimer);
    if (isCrazyhouse) {
      botRuntime.sfMvWorker = null;
      botRuntime.sfMvReady = false;
    } else {
      botRuntime.sf19Worker = null;
      botRuntime.sf19Ready = false;
    }
    fallbackToTier2();
  };

  try {
    const isReadyFlag = isCrazyhouse ? botRuntime.sfMvReady : botRuntime.sf19Ready;
    if (!isReadyFlag) {
      worker.postMessage('uci');
      if (isCrazyhouse) botRuntime.sfMvReady = true;
      else botRuntime.sf19Ready = true;
    }
    if (isCrazyhouse) {
      worker.postMessage('setoption name UCI_Variant value crazyhouse');
    } else {
      worker.postMessage(`setoption name UCI_LimitStrength value ${settings.limitStrength ? 'true' : 'false'}`);
      if (settings.limitStrength) {
        worker.postMessage(`setoption name UCI_Elo value ${settings.uciElo}`);
      }
    }
    worker.postMessage(`setoption name Skill Level value ${settings.skillLevel}`);
    worker.postMessage(`setoption name MultiPV value ${settings.multiPv}`);
    worker.postMessage('isready');
    worker.postMessage(`position fen ${fen}`);
    if (settings.maxDepth > 0) {
      worker.postMessage(`go depth ${settings.maxDepth} movetime ${settings.movetime}`);
    } else {
      worker.postMessage(`go movetime ${settings.movetime}`);
    }
  } catch (_) {
    clearTimeout(safetyTimer);
    fallbackToTier2();
  }
}

function requestTier2WorkerMove(state, botColor, elo, reqId, startedAt) {
  // Enforce strict anti-cheat boundary: serialize ONLY what botColor is legally allowed to see!
  const maskedState = serializeStateForPeer(state, botColor);
  const worker = ensureTier2Worker();

  if (!worker) {
    // Headless Node / fallback path without Web Workers
    botRuntime.thinkTimer = setTimeout(() => {
      botRuntime.thinkTimer = null;
      if (reqId !== botRuntime.reqId) return;
      const result = findBestTier2BotMove(maskedState, botColor, { elo });
      commitBotResolvedMove(reqId, result.move, { depth: result.depth, startedAt });
    }, 30);
    return;
  }

  worker.onmessage = (e) => {
    const data = e && e.data ? e.data : {};
    if (data.reqId !== botRuntime.reqId) return;
    if (data.type === 'result') {
      commitBotResolvedMove(reqId, data.move, { depth: data.depth || 0, startedAt });
    } else {
      // Fallback synchronous rescue if worker errored
      const rescue = findBestTier2BotMove(maskedState, botColor, { elo, timeBudgetMs: 200 });
      commitBotResolvedMove(reqId, rescue.move, { depth: rescue.depth, startedAt });
    }
  };
  worker.onerror = () => {
    botRuntime.tier2Worker = null;
    if (reqId !== botRuntime.reqId) return;
    const rescue = findBestTier2BotMove(maskedState, botColor, { elo, timeBudgetMs: 200 });
    commitBotResolvedMove(reqId, rescue.move, { depth: rescue.depth, startedAt });
  };

  worker.postMessage({
    type: 'search',
    reqId,
    state: maskedState,
    botColor,
    elo
  });
}

function commitBotResolvedMove(reqId, move, meta = {}) {
  if (reqId !== botRuntime.reqId) return;
  if (!isBotModeActive() || gameState.status !== 'playing' || gameState.turn !== botRuntime.botColor) {
    botRuntime.thinking = false;
    renderAll();
    return;
  }

  const elapsed = getNowMs() - (meta.startedAt || getNowMs());
  const minDelay = typeof window !== 'undefined' && typeof Worker === 'function' ? 240 : 0;
  const waitMs = Math.max(0, minDelay - elapsed);

  const finalize = () => {
    botRuntime.thinkTimer = null;
    if (reqId !== botRuntime.reqId) return;
    if (!isBotModeActive() || gameState.status !== 'playing' || gameState.turn !== botRuntime.botColor) {
      botRuntime.thinking = false;
      renderAll();
      return;
    }

    const prevState = gameState;
    const isLaserVar = Boolean(getVariantDef(gameState).laserChess);
    let matchedMove = null;
    let next = null;
    if (move && move.isDrop) {
      next = tryMakeDrop(gameState, move.dropType, move.to);
    } else if (move && move.from && move.to) {
      if (isLaserVar && typeof findMatchedLegalMove === 'function') {
        matchedMove = findMatchedLegalMove(gameState, move.from, move.to, move.promotion || null);
        next = matchedMove ? applyMove(gameState, matchedMove) : null;
      } else {
        const preferTp = typeof move.isTeleport === 'boolean' ? move.isTeleport : null;
        next = tryMakeMove(gameState, move.from, move.to, move.promotion || null, preferTp);
      }
    }

    // Defensive rescue if chosen move didn't validate
    if (!next) {
      const legal = getAllLegalMoves(gameState, botRuntime.botColor);
      if (legal.length > 0) {
        const fb = legal[0];
        matchedMove = fb;
        next = fb.isDrop
          ? tryMakeDrop(gameState, fb.dropType, fb.to)
          : applyMove(gameState, fb);
      } else if (getVariantDef(gameState).premoveChess) {
        next = applyPremovePassTurn(gameState);
      }
    }

    botRuntime.thinking = false;
    botRuntime.lastDepth = meta.depth || 0;

    if (!next) {
      renderAll();
      return;
    }

    const wasAtLive = viewPly === prevState.moveHistory.length;
    gameState = next;
    if (wasAtLive) {
      viewPly = gameState.moveHistory.length;
      const latestFrame = gameState.historyFrames[gameState.historyFrames.length - 1];
      const hideBlindAnim =
        getVariantDef(gameState).premoveChess && gameState.status === 'playing';
      if (
        !hideBlindAnim &&
        !latestFrame?.meta?.fizzled &&
        !latestFrame?.meta?.isTeleport &&
        !latestFrame?.meta?.isRewind
      ) {
        queueSlideAnimationFromFrame(latestFrame);
      }
    }
    if (getVariantDef(gameState).premoveChess && gameState.status !== 'playing') {
      premoveOutcomeNotice = '';
    }

    if (isLaserVar && typeof beginLaserMoveResolution === 'function') {
      if (gameState.status === 'playing') {
        playMoveFeedbackSound(prevState, gameState, false);
      }
      beginLaserMoveResolution(prevState, gameState, matchedMove, { wasAtLive });
      return;
    }

    playMoveFeedbackSound(prevState, gameState, false);
    reconcileInteractionAfterTurnChange();
    renderAll();

    // If human's queued premove immediately fired and switched turn back to Bot, keep rolling!
    if (isBotModeActive() && gameState.status === 'playing' && gameState.turn === botRuntime.botColor) {
      scheduleBotActionIfNeeded();
    }
  };

  if (waitMs > 0) {
    botRuntime.thinkTimer = setTimeout(finalize, waitMs);
  } else {
    finalize();
  }
}

function scheduleBotActionIfNeeded() {
  if (!isBotModeActive()) return;

  // Secret Queen setup: ensure Bot has picked its hidden column
  if (gameState.status === 'secret_pick') {
    const botSQ = gameState.secretQueens?.[botRuntime.botColor];
    if (botSQ && !botSQ.picked) {
      const botCol = pickBotSecretQueenCol(gameState, botRuntime.botColor);
      assignSecretQueen(gameState, botRuntime.botColor, botCol);
      if (gameState.secretQueens.w.picked && gameState.secretQueens.b.picked) {
        gameState.status = 'playing';
        playSound('gameStart');
      }
      renderAll();
    }
    if (gameState.status !== 'playing') return;
  }

  // Teleport Chess setup: ensure Bot has picked its hidden Exit Square
  if (gameState.status === 'teleport_pick') {
    const botTp = gameState.teleporters?.[botRuntime.botColor];
    if (botTp && !botTp.picked && typeof pickBotTeleportExitSq === 'function') {
      const botSq = pickBotTeleportExitSq(gameState, botRuntime.botColor);
      assignTeleportExitSquare(gameState, botRuntime.botColor, botSq);
      if (gameState.teleporters.w.picked && gameState.teleporters.b.picked) {
        gameState.status = 'playing';
        playSound('gameStart');
      }
      renderAll();
    }
    if (gameState.status !== 'playing') return;
  }

  if (gameState.status !== 'playing' || gameState.turn !== botRuntime.botColor) return;
  if (typeof isLaserResolvingNow === 'function' && isLaserResolvingNow()) return;
  if (botRuntime.thinking) return;

  const vDef = getVariantDef(gameState);

  // Laser Chess: if opponent's King is exposed & capturable, immediately capture it! (Rule 4)
  if (vDef.laserChess && typeof getLaserKingCaptureMoves === 'function') {
    const kCaps = getLaserKingCaptureMoves(gameState, botRuntime.botColor);
    if (kCaps.length > 0) {
      const reqId = ++botRuntime.reqId;
      botRuntime.thinking = true;
      commitBotResolvedMove(reqId, kCaps[0], { depth: 1, startedAt: getNowMs() });
      return;
    }
  }

  // Dice Chess: Bot rolls its dice with natural visual pacing first!
  if (vDef.diceChess) {
    if (!gameState.dice || gameState.dice.rolled === false) {
      clearBotTimers();
      botRuntime.diceDelayTimer = setTimeout(() => {
        botRuntime.diceDelayTimer = null;
        if (!isBotModeActive() || gameState.status !== 'playing' || gameState.turn !== botRuntime.botColor) return;
        rollDiceForState(gameState);
        playDiceOutcomeSounds(gameState.dice);
        renderAll();
        botRuntime.diceDelayTimer = setTimeout(() => {
          botRuntime.diceDelayTimer = null;
          if (!isBotModeActive() || gameState.status !== 'playing' || gameState.turn !== botRuntime.botColor) return;
          if (gameState.dice?.noLegalMoves) {
            executeDicePassTurn();
          } else {
            scheduleBotActionIfNeeded();
          }
        }, 460);
      }, 300);
      return;
    }
    if (gameState.dice.noLegalMoves) {
      botRuntime.diceDelayTimer = setTimeout(() => {
        botRuntime.diceDelayTimer = null;
        if (isBotModeActive() && gameState.status === 'playing' && gameState.turn === botRuntime.botColor) {
          executeDicePassTurn();
        }
      }, 450);
      return;
    }
  }

  const reqId = ++botRuntime.reqId;
  const startedAt = getNowMs();
  botRuntime.thinking = true;
  renderAll();

  if (usesWasmUciEngine(gameState.variant)) {
    requestTier1WasmUciMove(gameState, botRuntime.botColor, botRuntime.elo, reqId, startedAt);
  } else {
    requestTier2WorkerMove(gameState, botRuntime.botColor, botRuntime.elo, reqId, startedAt);
  }
}
