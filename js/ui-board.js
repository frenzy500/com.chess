/* Board, Clocks, Pockets, Status Controls, Move History Replay & PGN Rendering */
'use strict';

// --- Board, Clocks, Replay & Sidebar Rendering ---

function renderEditorBoard() {
  const fragment = document.createDocumentFragment();
  const board = editorState.board;

  for (let visRow = 0; visRow < BOARD_SIZE; visRow++) {
    for (let visCol = 0; visCol < BOARD_SIZE; visCol++) {
      const r = boardFlipped ? 7 - visRow : visRow;
      const c = boardFlipped ? 7 - visCol : visCol;
      const sqEl = document.createElement('div');
      const isLight = (r + c) % 2 === 0;
      sqEl.className = `square ${isLight ? 'light' : 'dark'} editor-square`;
      sqEl.dataset.r = String(r);
      sqEl.dataset.c = String(c);

      if (editorSelectedSq && editorSelectedSq.r === r && editorSelectedSq.c === c) {
        sqEl.classList.add('editor-selected');
      }

      if (
        drag.active &&
        drag.moved &&
        drag.hoverSq &&
        drag.hoverSq.r === r &&
        drag.hoverSq.c === c
      ) {
        sqEl.classList.add('drag-target');
      }

      if (visCol === 0) {
        const rankSpan = document.createElement('span');
        rankSpan.className = 'coord coord-rank';
        rankSpan.textContent = String(BOARD_SIZE - r);
        sqEl.appendChild(rankSpan);
      }
      if (visRow === 7) {
        const fileSpan = document.createElement('span');
        fileSpan.className = 'coord coord-file';
        fileSpan.textContent = FILES[c];
        sqEl.appendChild(fileSpan);
      }

      const code = board[r][c];
      if (code) {
        const img = document.createElement('img');
        img.className = 'piece';
        img.src = getPieceSvgDataUri(code);
        img.alt = code;
        img.draggable = false;
        sqEl.appendChild(img);
      }

      fragment.appendChild(sqEl);
    }
  }

  dom.board.replaceChildren(fragment);
  if (dom.boardArrows) dom.boardArrows.replaceChildren();
}

function renderBoard() {
  if (net.mode === 'editor') {
    renderEditorBoard();
    return;
  }
  const frame = getDisplayedFrame();
  const viewingLive = isViewingLive();
  const exploringAnalysis =
    typeof isAnalysisExploreBoardActive === 'function' && isAnalysisExploreBoardActive();
  const canInteractBoard = viewingLive || exploringAnalysis;
  const fragment = document.createDocumentFragment();

  const fogActive = isFogActiveNow();
  const visibleSet = fogActive
    ? getVisibleSquaresForFrame(frame, getFogViewerColor(), viewingLive ? gameState : null)
    : null;

  const showProjectedPremoves =
    viewingLive &&
    (net.mode === 'online' || net.mode === 'bot') &&
    gameState.status === 'playing' &&
    !opponentDisconnected &&
    premoveQueue.length > 0;
  const displayBoard = showProjectedPremoves ? getProjectedPremoveState().board : frame.board;

  const legalMap = new Map();
  if (canInteractBoard) {
    const activeLegalState =
      exploringAnalysis && typeof getInteractiveExploreState === 'function'
        ? getInteractiveExploreState()
        : gameState;
    const visibleLegalMoves =
      selectedSq && getVariantDef(activeLegalState).secretQueen && !exploringAnalysis
        ? getDisplayedLegalMovesForSquare(activeLegalState, selectedSq.r, selectedSq.c)
        : selectedLegalMoves;
    for (const m of visibleLegalMoves) {
      const k = `${m.to.r},${m.to.c}`;
      const prev = legalMap.get(k);
      if (prev) {
        prev.isCapture = prev.isCapture || Boolean(m.captureSq);
        prev.isTeleport = prev.isTeleport || Boolean(m.isTeleport);
        prev.isTeleportSwap = prev.isTeleportSwap || Boolean(m.isTeleportSwap);
        prev.isRewind = prev.isRewind || Boolean(m.isRewind);
        prev.hasNormal = prev.hasNormal || (!m.isTeleport && !m.isRewind);
      } else {
        legalMap.set(k, {
          isCapture: Boolean(m.captureSq),
          isSpeculative: Boolean(m.isSpeculative),
          isSpeculativeRecapture: Boolean(m.isSpeculativeRecapture),
          isTeleport: Boolean(m.isTeleport),
          isTeleportSwap: Boolean(m.isTeleportSwap),
          isRewind: Boolean(m.isRewind),
          hasNormal: !m.isTeleport && !m.isRewind
        });
      }
    }
  }

  const premoveTargetSet = new Set();
  if (viewingLive && (premoveOriginSq || premovePocketType)) {
    for (const t of premoveTargets) {
      premoveTargetSet.add(`${t.r},${t.c}`);
    }
  }

  const premoveSquareSet = new Set();
  if (viewingLive) {
    for (const step of premoveQueue) {
      if (step.from) premoveSquareSet.add(`${step.from.r},${step.from.c}`);
      if (step.to) premoveSquareSet.add(`${step.to.r},${step.to.c}`);
    }
    if (pendingPromotion && pendingPromotion.isPremove) {
      if (pendingPromotion.from) {
        premoveSquareSet.add(`${pendingPromotion.from.r},${pendingPromotion.from.c}`);
      }
      if (pendingPromotion.to) {
        premoveSquareSet.add(`${pendingPromotion.to.r},${pendingPromotion.to.c}`);
      }
    }
  }

  const rcMarkSet = new Set(markedSquares.map((s) => `${s.r},${s.c}`));

  const checkedSquares = new Set();
  if (frame.inCheck && !getVariantDef(gameState).royalCaptureWins) {
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        const code = frame.board[r][c];
        if (code && getPieceColor(code) === frame.turn) {
          const def = PIECE_DEFS[getPieceType(code)];
          if (def && def.isRoyal && displayBoard[r][c] === code) {
            checkedSquares.add(`${r},${c}`);
          }
        }
      }
    }
  }

  const isDiceLive = Boolean(
    viewingLive &&
      getVariantDef(gameState).diceChess &&
      gameState.status === 'playing' &&
      gameState.dice &&
      gameState.dice.rolled !== false &&
      Array.isArray(gameState.dice.values) &&
      !gameState.dice.noLegalMoves &&
      !opponentDisconnected &&
      net.mode !== 'waiting' &&
      net.mode !== 'setup' &&
      net.mode !== 'bot_setup' &&
      net.mode !== 'joining'
  );
  const diceEligibleSet = new Set();
  if (isDiceLive && ((net.mode !== 'online' && net.mode !== 'bot') || gameState.turn === net.myColor)) {
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (gameState.board[r][c] && getLegalMovesForSquare(gameState, r, c).length > 0) {
          diceEligibleSet.add(`${r},${c}`);
        }
      }
    }
  }

  const isTrapdoorBoard =
    typeof isTrapdoorChessState === 'function' && isTrapdoorChessState(gameState);
  const tdMeta = isTrapdoorBoard ? frame?.trapdoor || gameState.trapdoor : null;
  const tdCollapsed = Boolean(tdMeta && tdMeta.collapsed);
  const tdUrgent = Boolean(tdMeta && !tdCollapsed && tdMeta.pliesLeft <= 6);

  for (let visRow = 0; visRow < BOARD_SIZE; visRow++) {
    for (let visCol = 0; visCol < BOARD_SIZE; visCol++) {
      const r = boardFlipped ? 7 - visRow : visRow;
      const c = boardFlipped ? 7 - visCol : visCol;
      const key = `${r},${c}`;
      const isFogSq = Boolean(fogActive && visibleSet && !visibleSet.has(key));
      const isRimSq = isTrapdoorBoard && typeof isOuterRingSquare === 'function' && isOuterRingSquare(r, c);

      const sqEl = document.createElement('div');
      const isLight = (r + c) % 2 === 0;
      sqEl.className = `square ${isLight ? 'light' : 'dark'}`;
      if (isFogSq) {
        sqEl.classList.add('fog');
      }
      if (isRimSq) {
        if (tdCollapsed) {
          sqEl.classList.add('trapdoor-abyss');
        } else {
          sqEl.classList.add('trapdoor-rim');
          if (tdUrgent) sqEl.classList.add('trapdoor-rim-urgent');
        }
      }
      sqEl.dataset.r = String(r);
      sqEl.dataset.c = String(c);

      const isSelected =
        canInteractBoard &&
        ((selectedSq && selectedSq.r === r && selectedSq.c === c) ||
          (viewingLive && premoveOriginSq && premoveOriginSq.r === r && premoveOriginSq.c === c));
      const isLastFrom = Boolean(
        !isFogSq &&
          frame.lastMove?.from &&
          frame.lastMove.from.r === r &&
          frame.lastMove.from.c === c
      );
      const isLastTo = Boolean(
        !isFogSq &&
          frame.lastMove?.to &&
          frame.lastMove.to.r === r &&
          frame.lastMove.to.c === c
      );

      if (isSelected || isLastFrom || isLastTo) {
        sqEl.classList.add('highlight');
      }

      if (rcMarkSet.has(key)) {
        sqEl.classList.add('rc-mark');
      }

      if (premoveSquareSet.has(key)) {
        sqEl.classList.add('premove');
      }

      if (
        viewingLive &&
        premovePendingMove &&
        ((premovePendingMove.from &&
          premovePendingMove.from.r === r &&
          premovePendingMove.from.c === c) ||
          (premovePendingMove.to &&
            premovePendingMove.to.r === r &&
            premovePendingMove.to.c === c))
      ) {
        sqEl.classList.add('premove-pending');
      }

      if (checkedSquares.has(key)) {
        sqEl.classList.add('in-check');
      }

      if (diceEligibleSet.has(key)) {
        sqEl.classList.add('dice-eligible');
        if (gameState.dice?.isDoubles) {
          sqEl.classList.add('dice-eligible-wild');
        }
      }

      const isInteractivePickMode =
        net.mode === 'local' || net.mode === 'online' || net.mode === 'bot';

      if (viewingLive && isInteractivePickMode && gameState.status === 'secret_pick') {
        const myAlreadyPicked =
          (net.mode === 'online' || net.mode === 'bot') &&
          Boolean(gameState.secretQueens?.[net.myColor]?.picked);
        if (!myAlreadyPicked) {
          let pickColor = null;
          if (net.mode === 'online' || net.mode === 'bot') {
            pickColor = net.myColor;
          } else {
            pickColor = !gameState.secretQueens?.w?.picked ? 'w' : 'b';
          }
          if (displayBoard[r][c] === pickColor + 'p') {
            sqEl.classList.add('secret-pickable');
            const isSelectedPick = secretPickSq
              ? secretPickSq.r === r && secretPickSq.c === c
              : secretPickCol === c;
            if (isSelectedPick) {
              sqEl.classList.add('secret-pick-selected');
            }
          }
        }
      }

      if (viewingLive && isInteractivePickMode && gameState.status === 'teleport_pick') {
        const myAlreadyPicked =
          (net.mode === 'online' || net.mode === 'bot') &&
          Boolean(gameState.teleporters?.[net.myColor]?.picked);
        if (!myAlreadyPicked) {
          sqEl.classList.add('teleport-pickable');
          if (teleportPickSq && teleportPickSq.r === r && teleportPickSq.c === c) {
            sqEl.classList.add('teleport-pick-selected');
          }
        }
      }

      if (
        canInteractBoard &&
        drag.active &&
        drag.moved &&
        drag.hoverSq &&
        drag.hoverSq.r === r &&
        drag.hoverSq.c === c
      ) {
        sqEl.classList.add('drag-target');
      }

      if (visCol === 0) {
        const rankSpan = document.createElement('span');
        rankSpan.className = 'coord coord-rank';
        rankSpan.textContent = String(BOARD_SIZE - r);
        sqEl.appendChild(rankSpan);
      }
      if (visRow === 7) {
        const fileSpan = document.createElement('span');
        fileSpan.className = 'coord coord-file';
        fileSpan.textContent = FILES[c];
        sqEl.appendChild(fileSpan);
      }

      const rawCode = displayBoard[r][c];
      const code =
        !isFogSq || (showProjectedPremoves && rawCode && getPieceColor(rawCode) === net.myColor)
          ? rawCode
          : null;

      if (code) {
        const pieceColor = getPieceColor(code);
        const pieceType = getPieceType(code);
        const canMoveThisSq = isDiceLive
          ? diceEligibleSet.has(key)
          : canPlayerMovePiece(pieceColor);
        if (canMoveThisSq || canPlayerPremovePiece(pieceColor)) {
          sqEl.classList.add('movable');
        }
        const img = document.createElement('img');
        img.className = 'piece';
        img.src = getPieceSvgDataUri(code);
        img.alt = `${pieceColor === 'w' ? 'White' : 'Black'} ${PIECE_DEFS[pieceType]?.name || pieceType}`;
        img.draggable = false;
        const hideForDrag =
          drag.active &&
          drag.moved &&
          drag.originSq &&
          drag.originSq.r === r &&
          drag.originSq.c === c;
        const hideForPromo =
          viewingLive &&
          pendingPromotion &&
          pendingPromotion.from &&
          pendingPromotion.from.r === r &&
          pendingPromotion.from.c === c;
        if (hideForDrag || hideForPromo) {
          img.classList.add('dragging-source');
        }
        sqEl.appendChild(img);

        if (getVariantDef(gameState).secretQueen && frame.secretQueens) {
          const sqObj = frame.secretQueens[pieceColor];
          if (sqObj && sqObj.sq && sqObj.sq.r === r && sqObj.sq.c === c && !sqObj.revealed) {
            const isOwner = (net.mode === 'online' || net.mode === 'bot') && pieceColor === net.myColor;
            if (isOwner) {
              const badge = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
              badge.setAttribute('class', 'secret-badge');
              badge.setAttribute('aria-hidden', 'true');
              const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
              use.setAttribute('href', '#icon-variant-secret');
              badge.appendChild(use);
              sqEl.appendChild(badge);
            }
          }
        }
      }

      if (legalMap.has(key)) {
        sqEl.classList.add('legal-dest');
        const info = legalMap.get(key);
        const indicator = document.createElement('span');
        if (info.isTeleport) {
          indicator.className = info.isTeleportSwap
            ? 'legal-ring teleport-ring teleport-swap-ring'
            : 'legal-ring teleport-ring';
        } else if (info.isRewind) {
          indicator.className =
            info.isCapture || Boolean(code)
              ? 'legal-ring rewind-ring rewind-capture-ring'
              : 'legal-ring rewind-ring';
        } else if (info.isSpeculativeRecapture) {
          indicator.className = 'legal-ring speculative-ring';
        } else if (info.isSpeculative) {
          indicator.className = 'legal-dot speculative-dot';
        } else {
          const isCaptureMove = info.isCapture || Boolean(code);
          indicator.className = isCaptureMove ? 'legal-ring' : 'legal-dot';
        }
        sqEl.appendChild(indicator);
      } else if (premoveTargetSet.has(key)) {
        sqEl.classList.add('legal-dest');
        const indicator = document.createElement('span');
        indicator.className = code ? 'legal-ring premove-ring' : 'legal-dot premove-dot';
        sqEl.appendChild(indicator);
      }

      fragment.appendChild(sqEl);
    }
  }

  dom.board.replaceChildren(fragment);
  renderArrowsOverlay();
  applyPendingSlideAnimations();
}

function formatClockText(ms) {
  const clamped = Math.max(0, ms);
  if (clamped < 20000) {
    const totalTenths = Math.ceil(clamped / 100);
    const secs = Math.floor(totalTenths / 10);
    const tenths = totalTenths % 10;
    return `0:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  const totalSec = Math.ceil(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function renderSingleClock(el, color) {
  if (!el) return;
  const showClock = net.mode === 'online' && clockState.timed;
  el.classList.toggle('hidden', !showClock);
  if (!showClock) return;

  const ms = getLiveClockMs(color);
  el.textContent = formatClockText(ms);

  const isLaserPaused = typeof isLaserResolvingNow === 'function' && isLaserResolvingNow();
  const isActive =
    gameState.status === 'playing' && !opponentDisconnected && !isLaserPaused && gameState.turn === color;
  el.classList.toggle('active', isActive && ms > 20000);
  el.classList.toggle('low-time', (isActive && ms <= 20000) || ms <= 0);
}

function renderClockBoxesOnly() {
  const bottomColor = boardFlipped ? 'b' : 'w';
  const topColor = bottomColor === 'w' ? 'b' : 'w';
  renderSingleClock(dom.topClock, topColor);
  renderSingleClock(dom.bottomClock, bottomColor);
}

function computeMaterialTotals(board, pockets = null, includePockets = false) {
  const totals = { w: 0, b: 0 };
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const code = board[r][c];
      if (!code) continue;
      const val = PIECE_DEFS[getPieceType(code)]?.value || 0;
      totals[getPieceColor(code)] += val;
    }
  }
  if (includePockets && pockets) {
    for (const side of ['w', 'b']) {
      for (const type of pockets[side] || []) {
        totals[side] += PIECE_DEFS[type]?.value || 0;
      }
    }
  }
  return totals;
}

function renderCapturedRow(containerEl, diffEl, capturedMap, sideColor, advantage) {
  containerEl.replaceChildren();
  const enemyColor = sideColor === 'w' ? 'b' : 'w';
  const capturedTypes = (capturedMap[sideColor] || [])
    .slice()
    .sort((a, b) => (PIECE_DEFS[b]?.value || 0) - (PIECE_DEFS[a]?.value || 0));

  for (const type of capturedTypes) {
    const img = document.createElement('img');
    img.className = 'captured-icon';
    img.src = getPieceSvgDataUri(enemyColor + type);
    img.alt = PIECE_DEFS[type]?.name || type;
    containerEl.appendChild(img);
  }

  diffEl.textContent = advantage > 0 ? `+${advantage}` : '';
}

function renderPocketBar(pocketEl, sideColor, pocketPieces) {
  if (!pocketEl) return;
  pocketEl.replaceChildren();

  const counts = {};
  for (const t of pocketPieces || []) {
    counts[t] = (counts[t] || 0) + 1;
  }

  const viewingLive = isViewingLive();
  const canMoveSide = canPlayerMovePiece(sideColor);
  const canPreSide = canPlayerPremovePiece(sideColor);

  for (const type of getDropPieceTypes()) {
    const count = counts[type] || 0;
    const slot = document.createElement('button');
    slot.type = 'button';
    slot.className = 'pocket-slot';
    slot.dataset.piece = type;
    slot.dataset.color = sideColor;
    slot.title =
      count > 0
        ? `${PIECE_DEFS[type]?.name || type} (${count} in pocket)`
        : `${PIECE_DEFS[type]?.name || type}`;

    if (count === 0) {
      slot.classList.add('empty');
    } else if (canMoveSide || canPreSide) {
      slot.classList.add('usable');
    }

    if (viewingLive && count > 0) {
      if (selectedPocketType === type && canMoveSide) {
        slot.classList.add('selected');
      } else if (premovePocketType === type && canPreSide) {
        slot.classList.add('premove-selected');
      }
    }

    const img = document.createElement('img');
    img.src = getPieceSvgDataUri(sideColor + type);
    img.alt = `${sideColor === 'w' ? 'White' : 'Black'} ${PIECE_DEFS[type]?.name || type}`;
    img.draggable = false;
    slot.appendChild(img);

    if (count > 0) {
      const badge = document.createElement('span');
      badge.className = 'pocket-count';
      badge.textContent = String(count);
      slot.appendChild(badge);
    }

    slot.addEventListener('pointerdown', (e) => handlePocketPointerDown(e, sideColor, type));
    pocketEl.appendChild(slot);
  }
}

function setEloElement(el, name) {
  if (!el) return;
  const elo = computeDisplayElo(name);
  el.textContent = `(${elo})`;
  el.classList.toggle('negative', elo < 0);
}

function renderPlayerBars() {
  const frame = getDisplayedFrame();
  const bottomColor = boardFlipped ? 'b' : 'w';
  const topColor = bottomColor === 'w' ? 'b' : 'w';
  const vDef = getVariantDef(gameState);
  const fogActive = isFogActiveNow();
  const showPockets = Boolean(vDef.allowDrops);

  dom.topSwatch.className = `color-swatch ${topColor === 'w' ? 'white' : 'black'}`;
  dom.bottomSwatch.className = `color-swatch ${bottomColor === 'w' ? 'white' : 'black'}`;

  let topLabel = '';
  let bottomLabel = '';

  if (net.mode === 'online' || net.mode === 'bot') {
    const topIsMe = topColor === net.myColor;
    topLabel = topIsMe ? net.myName : net.peerName;
    bottomLabel = !topIsMe ? net.myName : net.peerName;
  } else {
    topLabel = topColor === 'w' ? `${net.myName} (White)` : 'Black';
    bottomLabel = bottomColor === 'w' ? `${net.myName} (White)` : 'Black';
  }

  dom.topName.textContent = topLabel;
  dom.bottomName.textContent = bottomLabel;
  if (net.mode === 'bot') {
    const topIsBot = topColor === botRuntime.botColor;
    if (topIsBot) {
      if (dom.topElo) dom.topElo.textContent = `(${botRuntime.elo})`;
      setEloElement(dom.bottomElo, bottomLabel);
    } else {
      setEloElement(dom.topElo, topLabel);
      if (dom.bottomElo) dom.bottomElo.textContent = `(${botRuntime.elo})`;
    }
  } else {
    setEloElement(dom.topElo, topLabel);
    setEloElement(dom.bottomElo, bottomLabel);
  }

  const isLaserPaused = typeof isLaserResolvingNow === 'function' && isLaserResolvingNow();
  const activeGame =
    gameState.status === 'playing' &&
    !opponentDisconnected &&
    !isLaserPaused &&
    net.mode !== 'waiting' &&
    net.mode !== 'setup' &&
    net.mode !== 'bot_setup';
  dom.topTurn.classList.toggle('hidden', !(activeGame && gameState.turn === topColor));
  dom.bottomTurn.classList.toggle('hidden', !(activeGame && gameState.turn === bottomColor));
  const topBotThinking = Boolean(net.mode === 'bot' && botRuntime.thinking && topColor === botRuntime.botColor);
  const bottomBotThinking = Boolean(net.mode === 'bot' && botRuntime.thinking && bottomColor === botRuntime.botColor);
  dom.topTurn.textContent = topBotThinking ? 'Thinking...' : 'Turn';
  dom.topTurn.classList.toggle('thinking', topBotThinking);
  dom.bottomTurn.textContent = bottomBotThinking ? 'Thinking...' : 'Turn';
  dom.bottomTurn.classList.toggle('thinking', bottomBotThinking);

  if (dom.topPocket) dom.topPocket.classList.toggle('hidden', !showPockets);
  if (dom.bottomPocket) dom.bottomPocket.classList.toggle('hidden', !showPockets);

  if (showPockets) {
    const basePockets = frame.pockets || gameState.pockets || { w: [], b: [] };
    const projPockets =
      isViewingLive() && canUsePremoveMode() && premoveQueue.length > 0
        ? getProjectedPremoveState().pockets
        : null;
    const topPocketList =
      projPockets && topColor === net.myColor ? projPockets[topColor] : basePockets[topColor];
    const bottomPocketList =
      projPockets && bottomColor === net.myColor
        ? projPockets[bottomColor]
        : basePockets[bottomColor];
    renderPocketBar(dom.topPocket, topColor, topPocketList);
    renderPocketBar(dom.bottomPocket, bottomColor, bottomPocketList);
  }

  if (fogActive) {
    dom.topCaptured.replaceChildren();
    dom.bottomCaptured.replaceChildren();
    dom.topMaterial.textContent = '';
    dom.bottomMaterial.textContent = '';
  } else if (showPockets) {
    const basePockets = frame.pockets || gameState.pockets || { w: [], b: [] };
    const totals = computeMaterialTotals(frame.board, basePockets, true);
    dom.topCaptured.replaceChildren();
    dom.bottomCaptured.replaceChildren();
    const topAdv = totals[topColor] - totals[bottomColor];
    const bottomAdv = totals[bottomColor] - totals[topColor];
    dom.topMaterial.textContent = topAdv > 0 ? `+${topAdv}` : '';
    dom.bottomMaterial.textContent = bottomAdv > 0 ? `+${bottomAdv}` : '';
  } else {
    const totals = computeMaterialTotals(frame.board);
    renderCapturedRow(
      dom.topCaptured,
      dom.topMaterial,
      frame.captured,
      topColor,
      totals[topColor] - totals[bottomColor]
    );
    renderCapturedRow(
      dom.bottomCaptured,
      dom.bottomMaterial,
      frame.captured,
      bottomColor,
      totals[bottomColor] - totals[topColor]
    );
  }

  renderClockBoxesOnly();
}

function formatTimeSummary(timed, minutes, incrementSec) {
  if (!timed) return 'No Clock';
  return `${minutes}+${incrementSec}`;
}

function renderStatusAndControls() {
  const vDef = getVariantDef(gameState);
  const fogActive = isFogActiveNow();

  dom.gameIdle.classList.toggle('hidden', net.mode !== 'local' && net.mode !== 'joining');
  dom.gameSetup.classList.toggle('hidden', net.mode !== 'setup');
  dom.gameWaiting.classList.toggle('hidden', net.mode !== 'waiting');
  dom.gameConnected.classList.toggle('hidden', net.mode !== 'online');
  if (dom.gameBotSetup) dom.gameBotSetup.classList.toggle('hidden', net.mode !== 'bot_setup');
  if (dom.gameBotActive) dom.gameBotActive.classList.toggle('hidden', net.mode !== 'bot');
  if (dom.gameEditor) dom.gameEditor.classList.toggle('hidden', net.mode !== 'editor');
  if (dom.cancelJoinBtn) dom.cancelJoinBtn.classList.toggle('hidden', net.mode !== 'joining');

  if (dom.localVariantBar) {
    dom.localVariantBar.classList.toggle('hidden', net.mode !== 'local');
    for (const btn of dom.localVariantBar.querySelectorAll('.local-variant-btn')) {
      btn.classList.toggle('active', btn.dataset.variant === (gameState.variant || 'standard'));
    }
  }

  dom.localControls.classList.toggle('hidden', net.mode !== 'local');
  dom.onlineControls.classList.toggle('hidden', net.mode !== 'online');
  if (dom.botControls) dom.botControls.classList.toggle('hidden', net.mode !== 'bot');

  dom.openSetupBtn.disabled = net.mode === 'joining';
  if (dom.openBotSetupBtn) dom.openBotSetupBtn.disabled = net.mode === 'joining';
  dom.joinBtn.disabled = net.mode === 'joining';
  dom.joinInput.disabled = net.mode === 'joining';
  if (dom.pasteCodeBtn) dom.pasteCodeBtn.disabled = net.mode === 'joining';

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  if (dom.shareLinkBtn) dom.shareLinkBtn.classList.toggle('hidden', !canNativeShare);

  const tcSummary = formatTimeSummary(
    clockState.timed,
    clockState.minutes,
    clockState.incrementSec
  );

  const activeVariantKey =
    net.mode === 'setup' || net.mode === 'waiting'
      ? setupConfig.variant || 'standard'
      : net.mode === 'bot_setup'
        ? botConfig.variant || 'standard'
        : gameState.variant || 'standard';
  const pillVDef = getVariantDef(activeVariantKey);

  dom.modeBadge.classList.remove('online', 'bot', 'analysis');
  if (dom.sidebar) {
    const isFullscreenSetup =
      net.mode === 'setup' || net.mode === 'bot_setup' || net.mode === 'editor';
    dom.sidebar.classList.toggle('mode-fullscreen-panel', isFullscreenSetup);
  }
  if (net.mode === 'online') {
    dom.modeBadge.textContent = opponentDisconnected ? 'Offline' : 'Online';
    dom.modeBadge.classList.toggle('online', !opponentDisconnected);
    dom.activeGameCode.textContent = net.roomCode || '-----';
    if (dom.activeVariantTag) {
      dom.activeVariantTag.dataset.variant = gameState.variant || 'standard';
      dom.activeVariantTag.textContent = vDef.name;
    }
    dom.activeTimeTag.textContent = tcSummary;
  } else if (net.mode === 'bot' || net.mode === 'bot_setup') {
    dom.modeBadge.textContent = 'Bot';
    dom.modeBadge.classList.add('bot');
    if (net.mode === 'bot') {
      if (dom.botActiveEngine) dom.botActiveEngine.textContent = botRuntime.engineName;
      if (dom.botActiveVariantTag) {
        dom.botActiveVariantTag.dataset.variant = gameState.variant || 'standard';
        dom.botActiveVariantTag.textContent = vDef.shortName || vDef.name;
      }
      if (dom.botActiveEloTag) dom.botActiveEloTag.textContent = `${botRuntime.elo} Elo`;
      if (dom.botLiveEloSlider) dom.botLiveEloSlider.value = String(botRuntime.elo);
      if (dom.botLiveTier) dom.botLiveTier.textContent = getBotTierLabel(botRuntime.elo);
    }
  } else if (net.mode === 'waiting') {
    dom.modeBadge.textContent = 'Waiting';
    dom.codeDisplay.textContent = net.roomCode || '-----';
    const desc = clockState.timed
      ? `${clockState.minutes} min + ${clockState.incrementSec}s`
      : 'Unlimited time';
    const setupVDef = getVariantDef(setupConfig.variant);
    dom.waitingSummary.textContent = `${setupVDef.name} • ${desc} • Waiting for opponent`;
  } else if (net.mode === 'joining') {
    dom.modeBadge.textContent = 'Joining';
  } else if (net.mode === 'editor') {
    dom.modeBadge.textContent = 'Editor';
    if (dom.mobileModeBadge) dom.mobileModeBadge.textContent = 'Editor';
    syncEditorPanelUI();
  } else {
    const inAnalysis = typeof analysisState !== 'undefined' && analysisState.enabled;
    dom.modeBadge.textContent = inAnalysis ? 'Analysis' : 'Local';
    dom.modeBadge.classList.toggle('analysis', inAnalysis);
  }

  if (dom.mobileModeBadge) {
    dom.mobileModeBadge.textContent = dom.modeBadge.textContent;
    dom.mobileModeBadge.classList.toggle('online', dom.modeBadge.classList.contains('online'));
    dom.mobileModeBadge.classList.toggle('bot', dom.modeBadge.classList.contains('bot'));
  }

  if (dom.mobileVariantPill) {
    dom.mobileVariantPill.dataset.variant = activeVariantKey;
  }
  if (dom.mobileVariantUse && typeof dom.mobileVariantUse.setAttribute === 'function') {
    dom.mobileVariantUse.setAttribute('href', `#icon-variant-${activeVariantKey}`);
  }
  if (dom.mobileVariantLabel) {
    dom.mobileVariantLabel.textContent = pillVDef.shortName || pillVDef.name;
  }

  const variantLocked =
    net.mode === 'online' || net.mode === 'bot' || net.mode === 'waiting' || net.mode === 'joining';
  if (dom.mobileVariantGrid) {
    for (const btn of dom.mobileVariantGrid.querySelectorAll('.variant-btn')) {
      btn.classList.toggle('active', btn.dataset.variant === activeVariantKey);
      btn.disabled = variantLocked;
    }
  }
  if (dom.mobileVariantsHint) {
    dom.mobileVariantsHint.textContent = variantLocked
      ? net.mode === 'bot'
        ? 'Locked during bot match'
        : 'Locked during online game'
      : net.mode === 'setup' || net.mode === 'bot_setup'
        ? 'Tap variant to select • (i) for rules'
        : 'Tap to switch local board • (i) for rules';
  }

  // Incoming draw offer banner
  const incomingDraw =
    net.mode === 'online' &&
    gameState.status === 'playing' &&
    !opponentDisconnected &&
    net.drawOfferedBy &&
    net.drawOfferedBy !== net.myColor;
  dom.drawOfferBanner.classList.toggle('hidden', !incomingDraw);

  // Status banner
  dom.statusBanner.classList.remove('game-over', 'in-check', 'viewing-past');
  let statusText = '';

  if (!isViewingLive() && gameState.moveHistory.length > 0) {
    dom.statusBanner.classList.add('viewing-past');
    const moverAtPly = (viewPly - 1) % 2 === 0 ? 'w' : 'b';
    const sanLabel =
      fogActive && getFogViewerColor() !== moverAtPly ? '?' : gameState.moveHistory[viewPly - 1];
    statusText =
      viewPly === 0
        ? `Viewing start position (0/${gameState.moveHistory.length}) — click >| for live`
        : `Viewing move ${viewPly}/${gameState.moveHistory.length} (${sanLabel}) — click >| for live`;
  } else if (net.mode === 'editor') {
    statusText = 'Custom Board Editor — Tap pieces or drag to set up';
  } else if (net.mode === 'waiting') {
    statusText = 'Share your game code or invite link with a friend.';
  } else if (net.mode === 'joining') {
    statusText = `Connecting to game ${net.roomCode || ''}...`;
  } else if (opponentDisconnected) {
    if (opponentGraceTimer && opponentGraceSecondsLeft > 0) {
      statusText = `Opponent connection lost — waiting ${opponentGraceSecondsLeft}s for reconnect...`;
    } else {
      statusText = 'Opponent disconnected from the game.';
    }
    dom.statusBanner.classList.add('game-over');
  } else if (gameState.status === 'secret_pick') {
    statusText = 'Secret Queen Setup: choose your hidden Queen pawn!';
  } else if (gameState.status === 'teleport_pick') {
    statusText = 'Teleport Chess Setup: pick your secret Exit Square!';
  } else if (gameState.status === 'playing') {
    const sideLabel = gameState.turn === 'w' ? 'White' : 'Black';
    const laserPhase = vDef.laserChess ? gameState.laser?.phase || 'idle' : 'idle';
    const laserExposedKing =
      vDef.laserChess &&
      laserPhase === 'idle' &&
      typeof getLaserKingCaptureMoves === 'function' &&
      getLaserKingCaptureMoves(gameState, gameState.turn).length > 0;
    const premoveSuffix =
      (net.mode === 'online' || net.mode === 'bot') && premoveQueue.length > 0
        ? premoveQueue.length === 1
          ? ' • 1 premove queued'
          : ` • ${premoveQueue.length} premoves queued`
        : '';

    if (vDef.laserChess && laserPhase === 'grading') {
      statusText = 'Grading move...' + premoveSuffix;
    } else if (vDef.laserChess && laserPhase === 'lasering') {
      statusText = 'Lasered!' + premoveSuffix;
      dom.statusBanner.classList.add('in-check');
    } else if (vDef.laserChess && laserPhase === 'revealing' && gameState.laser?.lastEvent) {
      const ev = gameState.laser.lastEvent;
      if (ev.lasered) {
        statusText = `${ev.label} — Lasered!${premoveSuffix}`;
        dom.statusBanner.classList.add('in-check');
      } else if (ev.shieldUsed) {
        statusText = `${ev.label} — Shielded${premoveSuffix}`;
      } else if (ev.shieldEarned > 0) {
        statusText = `${ev.label}! +${ev.shieldEarned} Shield${premoveSuffix}`;
      } else {
        statusText = `${ev.label}${premoveSuffix}`;
      }
    } else if (laserExposedKing) {
      statusText = `${sideLabel} to move — Capture exposed King or lose!${premoveSuffix}`;
      dom.statusBanner.classList.add('in-check');
    } else if (net.mode === 'bot' && botRuntime.thinking && gameState.turn === botRuntime.botColor) {
      statusText = `${botRuntime.engineName} (${botRuntime.elo}) is thinking...`;
    } else if (vDef.premoveChess) {
      if (net.mode === 'online' || net.mode === 'bot') {
        if (premovePendingMove) {
          statusText = 'Locking in move...';
        } else if (gameState.turn === net.myColor) {
          statusText =
            gameState.moveHistory.length > 0
              ? `Your turn (${sideLabel}) • Opponent's move hidden`
              : `Your turn (${sideLabel}) • Lock in Move 1`;
        } else {
          statusText =
            net.mode === 'bot'
              ? `${botRuntime.engineName}'s turn (${sideLabel})`
              : `Opponent's turn (${sideLabel})`;
        }
      } else if (premoveLocalPhase === 'review') {
        const moverLabel = premoveLocalViewer === 'w' ? 'White' : 'Black';
        statusText = `${moverLabel} moved • Pass to ${sideLabel}`;
      } else if (premoveLocalPhase === 'handoff') {
        statusText = `${sideLabel}'s turn • Tap to reveal board`;
      } else {
        statusText =
          gameState.moveHistory.length > 0
            ? `${sideLabel} to move • Opponent's move hidden`
            : `${sideLabel} to move • Lock in Move 1`;
      }
    } else if (net.mode === 'online' || net.mode === 'bot') {
      const turnText =
        gameState.turn === net.myColor
          ? 'Your turn'
          : net.mode === 'bot'
            ? `${botRuntime.engineName}'s turn`
            : "Opponent's turn";
      statusText = `${turnText} (${sideLabel})${premoveSuffix}`;
    } else {
      statusText = `${sideLabel} to move`;
    }
    if (gameState.inCheck && !vDef.royalCaptureWins && !laserExposedKing && laserPhase === 'idle') {
      statusText += ' — Check!';
      dom.statusBanner.classList.add('in-check');
    }
  } else {
    dom.statusBanner.classList.add('game-over');
    const winLabel = gameState.winner === 'w' ? 'White' : 'Black';
    if (gameState.status === 'checkmate') {
      statusText = `Checkmate — ${winLabel} wins!`;
    } else if (gameState.status === 'laser_king') {
      const loserLabel = gameState.winner === 'w' ? 'Black' : 'White';
      const missedCap = gameState.laser?.lastEvent?.reason === 'missed_king_capture';
      statusText = missedCap
        ? `${loserLabel} missed King capture — King lasered! ${winLabel} wins!`
        : `${loserLabel}'s King was lasered — ${winLabel} wins!`;
    } else if (gameState.status === 'king_captured') {
      statusText = `King captured — ${winLabel} wins!`;
    } else if (gameState.status === 'trapdoor_king') {
      const loserLabel = gameState.winner === 'w' ? 'Black' : 'White';
      statusText = `${loserLabel}'s King fell through the trapdoor — ${winLabel} wins!`;
    } else if (gameState.status === 'trapdoor_draw') {
      statusText = 'Both Kings fell through the trapdoor — Draw!';
    } else if (gameState.status === 'no_moves') {
      statusText = `No legal moves — ${winLabel} wins!`;
    } else if (gameState.status === 'timeout') {
      statusText = `Time out — ${winLabel} wins on time!`;
    } else if (gameState.status === 'resigned') {
      statusText = `${gameState.winner === 'w' ? 'Black' : 'White'} resigned — ${winLabel} wins!`;
    } else if (gameState.status === 'draw_agreement') {
      statusText = 'Draw by mutual agreement';
    } else if (gameState.status === 'stalemate') {
      statusText = 'Draw by stalemate';
    } else if (gameState.status === 'draw_repetition') {
      statusText = 'Draw by threefold repetition';
    } else if (gameState.status === 'draw_50') {
      statusText = 'Draw by 50-move rule';
    } else if (gameState.status === 'draw_material') {
      statusText = 'Draw by insufficient material';
    }
  }

  if (
    isViewingLive() &&
    net.mode === 'online' &&
    !opponentDisconnected &&
    gameState.status !== 'playing' &&
    net.peerRematchWanted
  ) {
    statusText += ' • Opponent wants a rematch!';
  }

  dom.statusBanner.textContent = statusText;

  const hasActivePremoves =
    (net.mode === 'online' || net.mode === 'bot') &&
    gameState.status === 'playing' &&
    !opponentDisconnected &&
    premoveQueue.length > 0;
  if (dom.premoveCancelBar) {
    dom.premoveCancelBar.classList.toggle('hidden', !hasActivePremoves);
  }
  if (dom.premoveCountLabel && hasActivePremoves) {
    dom.premoveCountLabel.textContent =
      premoveQueue.length === 1 ? '1 premove queued' : `${premoveQueue.length} premoves queued`;
  }
  if (dom.mobileCancelPremoveBtn) {
    dom.mobileCancelPremoveBtn.classList.toggle('hidden', !hasActivePremoves);
    if (hasActivePremoves) {
      dom.mobileCancelPremoveBtn.textContent =
        premoveQueue.length > 1 ? `Clear (${premoveQueue.length})` : 'Clear Premove';
    }
  }

  if (dom.mobileStatusStrip) {
    dom.mobileStatusStrip.classList.toggle(
      'game-over',
      dom.statusBanner.classList.contains('game-over')
    );
    dom.mobileStatusStrip.classList.toggle(
      'in-check',
      dom.statusBanner.classList.contains('in-check')
    );
    dom.mobileStatusStrip.classList.toggle(
      'viewing-past',
      dom.statusBanner.classList.contains('viewing-past')
    );
  }
  if (dom.mobileStatusText) {
    dom.mobileStatusText.textContent = statusText;
  }
  if (dom.mobileDrawBanner) {
    dom.mobileDrawBanner.classList.toggle('hidden', !incomingDraw);
  }

  const isInteractivePickBarMode =
    net.mode === 'local' || net.mode === 'online' || net.mode === 'bot';

  if (dom.secretPickBar) {
    const inPick = isInteractivePickBarMode && gameState.status === 'secret_pick';
    dom.secretPickBar.classList.toggle('hidden', !inPick);
    if (inPick) {
      const noPickSelected = secretPickSq === null && secretPickCol === null;
      if (net.mode === 'online' || net.mode === 'bot') {
        const mySQ = gameState.secretQueens?.[net.myColor];
        if (mySQ && mySQ.picked) {
          dom.secretPickText.textContent = 'Secret Queen confirmed! Waiting for opponent...';
          dom.secretConfirmBtn.disabled = true;
          dom.secretRandomBtn.disabled = true;
        } else {
          dom.secretPickText.textContent = 'Choose your Secret Queen: tap any pawn';
          dom.secretConfirmBtn.disabled = noPickSelected;
          dom.secretRandomBtn.disabled = false;
        }
      } else {
        const whitePicked = Boolean(gameState.secretQueens?.w?.picked);
        if (!whitePicked) {
          dom.secretPickText.textContent = 'White: tap a pawn to choose your Secret Queen';
        } else {
          dom.secretPickText.textContent = 'Black: tap a pawn to choose your Secret Queen';
        }
        dom.secretConfirmBtn.disabled = noPickSelected;
        dom.secretRandomBtn.disabled = false;
      }
    }
  }

  if (dom.teleportPickBar) {
    const inTpPick = isInteractivePickBarMode && gameState.status === 'teleport_pick';
    dom.teleportPickBar.classList.toggle('hidden', !inTpPick);
    if (inTpPick) {
      const selLabel = teleportPickSq
        ? ` (${coordToAlgebraic(teleportPickSq.r, teleportPickSq.c)})`
        : '';
      if (net.mode === 'online' || net.mode === 'bot') {
        const myTp = gameState.teleporters?.[net.myColor];
        if (myTp && myTp.picked) {
          const exAlg = myTp.exitSq ? coordToAlgebraic(myTp.exitSq.r, myTp.exitSq.c) : '';
          dom.teleportPickText.textContent = exAlg
            ? `Secret Exit (${exAlg}) locked! Waiting for opponent...`
            : 'Secret Exit locked! Waiting for opponent...';
          dom.teleportConfirmBtn.disabled = true;
          dom.teleportRandomBtn.disabled = true;
        } else {
          dom.teleportPickText.textContent = `Pick your secret Exit Square: tap any square${selLabel}`;
          dom.teleportConfirmBtn.disabled = teleportPickSq === null;
          dom.teleportRandomBtn.disabled = false;
        }
      } else {
        const whitePicked = Boolean(gameState.teleporters?.w?.picked);
        if (!whitePicked) {
          dom.teleportPickText.textContent = `White: tap any square for your secret Exit${selLabel}`;
        } else {
          dom.teleportPickText.textContent = `Black: tap any square for your secret Exit${selLabel}`;
        }
        dom.teleportConfirmBtn.disabled = teleportPickSq === null;
        dom.teleportRandomBtn.disabled = false;
      }
    }
  }

  // Replay Navigation Buttons (supported in live Fog of War & Premove Chess with privacy preserved!)
  const totalPlies = gameState.moveHistory.length;
  const minReplayPly = getReplayMinPly();
  const blindBlockedBack =
    isPremoveBlindTurnNow() && viewPly === totalPlies && totalPlies - 1 <= minReplayPly;
  dom.navFirstBtn.disabled = viewPly <= minReplayPly || blindBlockedBack;
  dom.navPrevBtn.disabled = viewPly <= minReplayPly || blindBlockedBack;
  dom.navNextBtn.disabled = viewPly >= totalPlies;
  dom.navLastBtn.disabled = viewPly >= totalPlies;
  dom.navLastBtn.classList.toggle('live-behind', viewPly < totalPlies);

  if (dom.mobPrevBtn) dom.mobPrevBtn.disabled = viewPly <= minReplayPly || blindBlockedBack;
  if (dom.mobNextBtn) dom.mobNextBtn.disabled = viewPly >= totalPlies;
  if (dom.mobLocalActions) dom.mobLocalActions.classList.toggle('hidden', net.mode !== 'local');
  if (dom.mobWaitingActions) dom.mobWaitingActions.classList.toggle('hidden', net.mode !== 'waiting');
  if (dom.mobJoiningActions) dom.mobJoiningActions.classList.toggle('hidden', net.mode !== 'joining');
  if (dom.mobSetupActions) {
    dom.mobSetupActions.classList.toggle(
      'hidden',
      net.mode !== 'setup' && net.mode !== 'bot_setup' && net.mode !== 'editor'
    );
  }
  if (dom.mobSetupBackBtn) {
    dom.mobSetupBackBtn.textContent = net.mode === 'editor' ? 'Exit Editor' : 'Back';
  }
  if (dom.mobShareLinkBtn) dom.mobShareLinkBtn.classList.toggle('hidden', !canNativeShare);
  if (dom.mobCopyLinkBtn) {
    dom.mobCopyLinkBtn.textContent = canNativeShare ? 'Copy' : 'Copy Link';
  }
  if (dom.mobOnlineActions) dom.mobOnlineActions.classList.toggle('hidden', net.mode !== 'online');
  if (dom.mobBotActions) dom.mobBotActions.classList.toggle('hidden', net.mode !== 'bot');
  if (dom.mobPlayFriendBtn) {
    dom.mobPlayFriendBtn.disabled = net.mode === 'joining';
    dom.mobPlayFriendBtn.textContent = 'Friend';
  }
  if (dom.mobPlayBotBtn) {
    dom.mobPlayBotBtn.disabled = net.mode === 'joining';
  }
  if (net.mode === 'bot') {
    const botGamePlaying = gameState.status === 'playing';
    if (dom.botResignBtn) dom.botResignBtn.disabled = !botGamePlaying;
    if (dom.mobBotResignBtn) dom.mobBotResignBtn.disabled = !botGamePlaying;
  }

  // Online Action Buttons (Offer Draw, Resign, Rematch)
  if (net.mode === 'online') {
    const isPlaying = gameState.status === 'playing' && !opponentDisconnected;
    dom.resignBtn.disabled = !isPlaying;
    if (dom.mobResignBtn) dom.mobResignBtn.disabled = !isPlaying;
    if (!isPlaying) resetResignConfirm();

    if (!isPlaying) {
      dom.drawBtn.disabled = true;
      dom.drawBtn.textContent = 'Offer Draw';
      if (dom.mobDrawBtn) {
        dom.mobDrawBtn.disabled = true;
        dom.mobDrawBtn.textContent = 'Draw';
      }
    } else if (net.drawOfferedBy === net.myColor) {
      dom.drawBtn.disabled = true;
      dom.drawBtn.textContent = 'Draw Sent';
      if (dom.mobDrawBtn) {
        dom.mobDrawBtn.disabled = true;
        dom.mobDrawBtn.textContent = 'Sent';
      }
    } else {
      dom.drawBtn.disabled = false;
      dom.drawBtn.textContent = 'Offer Draw';
      if (dom.mobDrawBtn) {
        dom.mobDrawBtn.disabled = false;
        dom.mobDrawBtn.textContent = 'Draw';
      }
    }

    const isMatchOngoing =
      gameState.status === 'playing' ||
      gameState.status === 'secret_pick' ||
      gameState.status === 'teleport_pick';

    if (opponentDisconnected || isMatchOngoing) {
      dom.rematchBtn.disabled = true;
      dom.rematchBtn.textContent = 'Rematch';
      if (dom.mobRematchBtn) {
        dom.mobRematchBtn.disabled = true;
        dom.mobRematchBtn.textContent = 'Rematch';
      }
    } else if (net.myRematchWanted) {
      dom.rematchBtn.disabled = true;
      dom.rematchBtn.textContent = 'Sent...';
      if (dom.mobRematchBtn) {
        dom.mobRematchBtn.disabled = true;
        dom.mobRematchBtn.textContent = 'Sent...';
      }
    } else if (net.peerRematchWanted) {
      dom.rematchBtn.disabled = false;
      dom.rematchBtn.textContent = 'Accept Rematch';
      if (dom.mobRematchBtn) {
        dom.mobRematchBtn.disabled = false;
        dom.mobRematchBtn.textContent = 'Accept';
      }
    } else {
      dom.rematchBtn.disabled = false;
      dom.rematchBtn.textContent = 'Rematch';
      if (dom.mobRematchBtn) {
        dom.mobRematchBtn.disabled = false;
        dom.mobRematchBtn.textContent = 'Rematch';
      }
    }
  }

  renderChatUI();
}

function scrollChildInsideContainer(container, child) {
  if (!container || !child) return;
  if (
    typeof container.getBoundingClientRect === 'function' &&
    typeof child.getBoundingClientRect === 'function'
  ) {
    const cRect = container.getBoundingClientRect();
    const elRect = child.getBoundingClientRect();
    if (cRect.height <= 0 || elRect.height <= 0) return;
    const relTop = elRect.top - cRect.top + container.scrollTop;
    const relBottom = elRect.bottom - cRect.top + container.scrollTop;
    if (relTop < container.scrollTop) {
      container.scrollTop = Math.max(0, relTop - 4);
    } else if (relBottom > container.scrollTop + container.clientHeight) {
      container.scrollTop = relBottom - container.clientHeight + 4;
    }
    return;
  }
  const elTop = child.offsetTop || 0;
  const elBottom = elTop + (child.offsetHeight || 24);
  const viewH = container.clientHeight || 200;
  if (elTop < container.scrollTop) {
    container.scrollTop = elTop;
  } else if (elBottom > container.scrollTop + viewH) {
    container.scrollTop = elBottom - viewH;
  }
}

function renderMoveHistory() {
  const moves = gameState.moveHistory;
  if (moves.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'move-empty';
    empty.textContent = 'No moves played yet.';
    dom.moveList.replaceChildren(empty);
    return;
  }

  const fogActive = isFogActiveNow();
  const viewerColor = getFogViewerColor();
  const premoveBlind = isPremoveBlindTurnNow();
  const activeDisplayPly =
    premoveBlind && viewPly === moves.length ? Math.max(0, moves.length - 1) : viewPly;
  const minReplayPly = getReplayMinPly();

  const frag = document.createDocumentFragment();
  for (let i = 0; i < moves.length; i += 2) {
    const row = document.createElement('div');
    row.className = 'move-row';

    const num = document.createElement('span');
    num.className = 'move-num';
    num.textContent = `${Math.floor(i / 2) + 1}.`;

    const appendMoveGradeBadge = (el, ply, hidden) => {
      if (hidden) return;
      if (getVariantDef(gameState).laserChess && typeof getLaserClassificationInfo === 'function') {
        const lg = getFrameForPly(ply)?.meta?.laserGrade;
        if (lg && lg.classification && lg.reason !== 'king_capture' && lg.reason !== 'checkmate') {
          const info = getLaserClassificationInfo(lg.classification);
          const tag = document.createElement('span');
          tag.className = 'move-laser-tag' + (lg.lasered ? ' is-lasered' : '');
          tag.style.backgroundColor = info.bg;
          tag.style.color = info.color || '#ffffff';
          tag.textContent = info.symbol;
          let tip = info.label;
          if (lg.lasered) tip += ' — Lasered';
          else if (lg.shieldUsed) tip += ' — Shielded';
          else if (lg.shieldEarned > 0) tip += ` (+${lg.shieldEarned} Shield)`;
          if (lg.lasered) {
            el.classList.add('is-lasered-move');
          }
          tag.title = tip;
          el.appendChild(tag);
          return;
        }
      }
      if (
        typeof analysisState !== 'undefined' &&
        analysisState.enabled &&
        analysisState.review.done &&
        analysisState.review.moves[ply]
      ) {
        const rev = analysisState.review.moves[ply];
        const tag = document.createElement('span');
        tag.className = `move-review-tag tag-${rev.tag}`;
        if (rev.bg) tag.style.backgroundColor = rev.bg;
        if (rev.color) tag.style.color = rev.color;
        tag.textContent = rev.symbol;
        tag.title = rev.bestSan ? `${rev.label} (Best: ${rev.bestSan})` : rev.label;
        el.appendChild(tag);
      }
    };

    const wPly = i + 1;
    const wIsBlindHidden = premoveBlind && i === moves.length - 1;
    const wText = wIsBlindHidden ? '?' : fogActive && viewerColor !== 'w' ? '?' : moves[i];
    const wMove = document.createElement('span');
    wMove.className =
      'move-san' +
      (activeDisplayPly === wPly && !wIsBlindHidden ? ' active-ply' : '') +
      (wIsBlindHidden ? ' move-hidden' : wText === 'Fizzled' ? ' move-fizzled' : '');
    wMove.textContent = wText;
    appendMoveGradeBadge(wMove, wPly, wIsBlindHidden);
    if (!wIsBlindHidden && wPly >= minReplayPly) {
      wMove.addEventListener('click', () =>
        stepHistoryTo(premoveBlind && wPly === moves.length - 1 ? moves.length : wPly)
      );
    }

    const bPly = i + 2;
    const bMove = document.createElement('span');
    if (moves[i + 1]) {
      const bIsBlindHidden = premoveBlind && i + 1 === moves.length - 1;
      const bText = bIsBlindHidden ? '?' : fogActive && viewerColor !== 'b' ? '?' : moves[i + 1];
      bMove.className =
        'move-san' +
        (activeDisplayPly === bPly && !bIsBlindHidden ? ' active-ply' : '') +
        (bIsBlindHidden ? ' move-hidden' : bText === 'Fizzled' ? ' move-fizzled' : '');
      bMove.textContent = bText;
      appendMoveGradeBadge(bMove, bPly, bIsBlindHidden);
      if (!bIsBlindHidden && bPly >= minReplayPly) {
        bMove.addEventListener('click', () =>
          stepHistoryTo(premoveBlind && bPly === moves.length - 1 ? moves.length : bPly)
        );
      }
    } else {
      bMove.className = 'move-san empty';
      bMove.textContent = '';
    }

    row.append(num, wMove, bMove);
    frag.appendChild(row);
  }

  dom.moveList.replaceChildren(frag);
  const activeEl = dom.moveList.querySelector('.move-san.active-ply');
  if (activeEl) {
    // Scroll ONLY the internal move-list box, NEVER window/page scroll (fixes mobile jump-down on < / >!)
    scrollChildInsideContainer(dom.moveList, activeEl);
  } else if (viewPly === moves.length) {
    dom.moveList.scrollTop = dom.moveList.scrollHeight;
  }
}

function renderPremoveChessUI() {
  const isPremoveVar = Boolean(getVariantDef(gameState).premoveChess);
  const inMatchView =
    isPremoveVar &&
    net.mode !== 'setup' &&
    net.mode !== 'bot_setup' &&
    net.mode !== 'waiting' &&
    net.mode !== 'joining' &&
    net.mode !== 'editor';

  const showCurtain = Boolean(
    inMatchView &&
      gameState.status === 'playing' &&
      net.mode === 'local' &&
      premoveLocalPhase === 'handoff'
  );
  if (dom.premovePrivacyOverlay) {
    dom.premovePrivacyOverlay.classList.toggle('hidden', !showCurtain);
  }
  if (showCurtain && dom.premovePrivacyTitle) {
    dom.premovePrivacyTitle.textContent = gameState.turn === 'w' ? "White's Turn" : "Black's Turn";
  }

  if (!dom.premoveActionBar) return;

  const isLocalReview = Boolean(
    inMatchView &&
      gameState.status === 'playing' &&
      net.mode === 'local' &&
      premoveLocalPhase === 'review'
  );
  const canActNow = Boolean(
    inMatchView &&
      gameState.status === 'playing' &&
      !opponentDisconnected &&
      (net.mode === 'local'
        ? premoveLocalPhase === 'play'
        : gameState.turn === net.myColor && !premovePendingMove)
  );
  const hasNoLegalMoves = Boolean(canActNow && getAllLegalMoves(gameState, gameState.turn).length === 0);
  const showNotice = Boolean(inMatchView && premoveOutcomeNotice && !showCurtain);

  const visible = isLocalReview || hasNoLegalMoves || showNotice;
  dom.premoveActionBar.classList.toggle('hidden', !visible);
  if (!visible) return;

  dom.premoveActionBar.classList.toggle(
    'is-fizzle',
    Boolean(showNotice && premoveOutcomeNotice.toLowerCase().includes('fizzle'))
  );
  dom.premoveActionBar.classList.toggle(
    'is-intercept',
    Boolean(showNotice && premoveOutcomeNotice.toLowerCase().includes('intercept'))
  );

  if (dom.premoveActionText) {
    if (hasNoLegalMoves) {
      dom.premoveActionText.textContent = 'No legal premoves available.';
    } else if (showNotice) {
      dom.premoveActionText.textContent = premoveOutcomeNotice;
    } else if (isLocalReview) {
      dom.premoveActionText.textContent = 'Move locked in.';
    } else {
      dom.premoveActionText.textContent = '';
    }
  }
  if (dom.premovePassTurnBtn) {
    dom.premovePassTurnBtn.classList.toggle('hidden', !hasNoLegalMoves);
  }
  if (dom.premoveHandoffBtn) {
    dom.premoveHandoffBtn.classList.toggle('hidden', !isLocalReview);
    if (isLocalReview) {
      dom.premoveHandoffBtn.textContent =
        gameState.turn === 'w' ? 'Pass to White' : 'Pass to Black';
    }
  }
}

function renderAll() {
  if (typeof document === 'undefined') return;
  renderBoard();
  renderDiceBar();
  if (typeof renderSchrodingerBar === 'function') renderSchrodingerBar();
  if (typeof renderLaserHud === 'function') renderLaserHud();
  if (typeof renderTeleportHud === 'function') renderTeleportHud();
  if (typeof renderRewindHud === 'function') renderRewindHud();
  if (typeof renderTrapdoorHud === 'function') renderTrapdoorHud();
  renderPremoveChessUI();
  renderPlayerBars();
  renderStatusAndControls();
  renderMoveHistory();
  if (typeof renderAnalysisUI === 'function') renderAnalysisUI();
  if (typeof triggerLiveAnalysisIfNeeded === 'function') triggerLiveAnalysisIfNeeded();
  if (typeof triggerSecretAssistIfNeeded === 'function') triggerSecretAssistIfNeeded();
}

// --- Move History Replay (< / > & Arrow Keys) ---

function stepHistoryTo(targetPly) {
  const maxPly = gameState.moveHistory.length;
  const minPly = getReplayMinPly();
  let adjusted = targetPly;
  if (isPremoveBlindTurnNow() && maxPly > 0 && adjusted === maxPly - 1) {
    if (adjusted < viewPly) {
      adjusted = maxPly >= 2 ? maxPly - 2 : maxPly;
    } else if (adjusted > viewPly) {
      adjusted = maxPly;
    }
  }
  const clamped = Math.max(minPly, Math.min(maxPly, adjusted));
  if (clamped === viewPly) return;

  const delta = clamped - viewPly;
  const prevPly = viewPly;
  viewPly = clamped;
  cancelActiveDrag();
  clearSelection();
  closePromotionPicker();

  const fogActive = isFogActiveNow();
  const viewerColor = getFogViewerColor();

  if (delta >= 1 && (delta === 1 || (isPremoveBlindTurnNow() && clamped === maxPly && prevPly === maxPly - 2))) {
    const frame = getFrameForPly(isPremoveBlindTurnNow() && clamped === maxPly ? maxPly - 1 : clamped);
    if (frame?.meta?.fizzled) {
      playSound('fizzle');
    } else if (frame?.meta?.isPass) {
      playSound('turnPass');
    } else if (frame?.meta?.isTeleport) {
      playSound('teleport');
    } else if (frame?.meta?.isRewind) {
      playSound('rewind');
    } else if (frame?.meta?.trapdoorDropped) {
      if (typeof markTrapdoorReplayBurst === 'function') {
        markTrapdoorReplayBurst(clamped);
      }
      playSound('trapdoorDrop');
    } else if (frame?.meta?.laserGrade?.lasered) {
      if (typeof coachLaserVisual !== 'undefined') {
        coachLaserVisual.replayFlashPly = clamped;
      }
      playSound('laserFire');
    } else {
      queueSlideAnimationFromFrame(frame, false);
      const moverColor = (clamped - 1) % 2 === 0 ? 'w' : 'b';
      const hideMetaAudio = fogActive && moverColor !== viewerColor && !frame?.lastMove?.to;
      if (hideMetaAudio) {
        playSound('moveSelf');
      } else if (frame?.inCheck && !getVariantDef(gameState).royalCaptureWins) {
        playSound('check');
      } else if (frame?.meta?.promotion) {
        playSound('promote');
      } else if (frame?.meta?.castleSide) {
        playSound('castle');
      } else if (frame?.meta?.isCapture) {
        playSound('capture');
      } else {
        playSound('moveSelf');
      }
    }
  } else if (delta <= -1 && (delta === -1 || (isPremoveBlindTurnNow() && prevPly === maxPly && clamped === maxPly - 2))) {
    const undoneFrame = getFrameForPly(isPremoveBlindTurnNow() && prevPly === maxPly ? maxPly - 1 : prevPly);
    if (undoneFrame?.meta?.fizzled) {
      playSound('fizzle');
    } else if (undoneFrame?.meta?.isPass) {
      playSound('turnPass');
    } else if (undoneFrame?.meta?.isTeleport) {
      playSound('teleport');
    } else if (undoneFrame?.meta?.isRewind) {
      playSound('rewind');
    } else {
      queueSlideAnimationFromFrame(undoneFrame, true);
      playSound('moveSelf');
    }
  }

  renderAll();
}

// --- PGN Export ---

function buildPGNString() {
  const whiteName =
    net.mode === 'online' || net.mode === 'bot'
      ? net.myColor === 'w'
        ? net.myName
        : net.peerName
      : `${net.myName}`;
  const blackName =
    net.mode === 'online' || net.mode === 'bot'
      ? net.myColor === 'b'
        ? net.myName
        : net.peerName
      : 'Black';

  let result = '*';
  if (gameState.status !== 'playing') {
    if (gameState.winner === 'w') result = '1-0';
    else if (gameState.winner === 'b') result = '0-1';
    else result = '1/2-1/2';
  }

  const tc =
    net.mode === 'online' && clockState.timed
      ? `${clockState.minutes * 60}+${clockState.incrementSec}`
      : '-';

  const vDef = getVariantDef(gameState);
  const headers = [];
  if (gameState.variant && gameState.variant !== 'standard') {
    headers.push(`[Variant "${vDef.name}"]`);
  }
  if (
    gameState.variant === 'teleport' &&
    gameState.teleporters &&
    (gameState.status !== 'playing' || net.mode === 'local')
  ) {
    if (gameState.teleporters.w?.exitSq) {
      headers.push(
        `[WhiteExit "${coordToAlgebraic(gameState.teleporters.w.exitSq.r, gameState.teleporters.w.exitSq.c)}"]`
      );
    }
    if (gameState.teleporters.b?.exitSq) {
      headers.push(
        `[BlackExit "${coordToAlgebraic(gameState.teleporters.b.exitSq.r, gameState.teleporters.b.exitSq.c)}"]`
      );
    }
  }
  headers.push(
    `[White "${whiteName.replace(/"/g, '')}"]`,
    `[Black "${blackName.replace(/"/g, '')}"]`,
    `[TimeControl "${tc}"]`,
    `[Result "${result}"]`
  );

  const fogActive = isFogActiveNow();
  const viewerColor = getFogViewerColor();
  const premoveBlind = isPremoveBlindTurnNow();
  const lastIdx = gameState.moveHistory.length - 1;

  const moveTokens = [];
  for (let i = 0; i < gameState.moveHistory.length; i += 2) {
    const moveNo = Math.floor(i / 2) + 1;
    const w =
      premoveBlind && i === lastIdx
        ? '?'
        : fogActive && viewerColor !== 'w'
          ? '?'
          : gameState.moveHistory[i];
    const bRaw = gameState.moveHistory[i + 1];
    const b = bRaw
      ? premoveBlind && i + 1 === lastIdx
        ? '?'
        : fogActive && viewerColor !== 'b'
          ? '?'
          : bRaw
      : null;
    moveTokens.push(b ? `${moveNo}. ${w} ${b}` : `${moveNo}. ${w}`);
  }
  if (result !== '*' || moveTokens.length > 0) {
    moveTokens.push(result);
  }

  return `${headers.join('\n')}\n\n${moveTokens.join(' ')}`.trim();
}
