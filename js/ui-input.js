/* Pointer Input, Drag-and-Drop & Right-Click Tactical Arrow Drawing */
'use strict';

// --- Pointer Input (Click-to-Move, Drag-and-Drop, Pocket Drops, Multi-Premoves & Right-Click Arrows) ---

function clientPointToSquare(clientX, clientY) {
  if (!dom.board) return null;
  const rect = dom.board.getBoundingClientRect();
  if (
    clientX < rect.left ||
    clientX >= rect.right ||
    clientY < rect.top ||
    clientY >= rect.bottom
  ) {
    return null;
  }
  const visCol = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
  const visRow = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));
  return {
    r: boardFlipped ? 7 - visRow : visRow,
    c: boardFlipped ? 7 - visCol : visCol
  };
}

function updateDragHoverSquare(sq) {
  if (!dom.board) return;
  const prev = dom.board.querySelector('.square.drag-target');
  if (prev) prev.classList.remove('drag-target');
  drag.hoverSq = sq;
  if (sq) {
    const el = dom.board.querySelector(`.square[data-r="${sq.r}"][data-c="${sq.c}"]`);
    if (el) el.classList.add('drag-target');
  }
}

function endDragVisuals() {
  if (dom.dragGhost) {
    dom.dragGhost.classList.add('hidden');
    dom.dragGhost.classList.remove('touch-drag');
  }
  if (dom.board) {
    const hiddenPiece = dom.board.querySelector('.piece.dragging-source');
    if (hiddenPiece) hiddenPiece.classList.remove('dragging-source');
  }
  updateDragHoverSquare(null);
}

function toggleRightClickArrowOrMark(originSq, targetSq) {
  if (originSq.r === targetSq.r && originSq.c === targetSq.c) {
    if (cancelAllPremoves()) {
      return;
    }
    const idx = markedSquares.findIndex((s) => s.r === originSq.r && s.c === originSq.c);
    if (idx >= 0) markedSquares.splice(idx, 1);
    else markedSquares.push({ r: originSq.r, c: originSq.c });
    renderBoard();
  } else {
    const idx = drawnArrows.findIndex(
      (a) =>
        a.from.r === originSq.r &&
        a.from.c === originSq.c &&
        a.to.r === targetSq.r &&
        a.to.c === targetSq.c
    );
    if (idx >= 0) drawnArrows.splice(idx, 1);
    else drawnArrows.push({ from: { ...originSq }, to: { ...targetSq } });
    renderArrowsOverlay();
  }
}

function handlePocketPointerDown(e, sideColor, dropType) {
  if (dom.promoBackdrop && !dom.promoBackdrop.classList.contains('hidden')) return;
  if (pendingTeleportChoice) return;
  if (e.button === 2) {
    e.preventDefault();
    cancelAllPremoves();
    return;
  }
  if (e.button !== undefined && e.button !== 0) return;
  if (!isViewingLive() || !getVariantDef(gameState).allowDrops) return;

  if (drawnArrows.length > 0 || markedSquares.length > 0) {
    clearAnnotations();
  }

  if (canPlayerMovePiece(sideColor)) {
    const pocket = gameState.pockets?.[sideColor] || [];
    if (!pocket.includes(dropType)) return;
    e.preventDefault();
    const alreadySelected = selectedPocketType === dropType;
    selectPocketPiece(dropType);
    renderAll();

    drag.active = true;
    drag.moved = false;
    drag.isPremoveDrag = false;
    drag.wasAlreadySelected = alreadySelected;
    drag.pointerId = e.pointerId;
    drag.pointerType = e.pointerType || 'mouse';
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    drag.originSq = null;
    drag.pocketType = dropType;
    drag.pocketColor = sideColor;
    return;
  }

  if (canPlayerPremovePiece(sideColor)) {
    const projPocket = getProjectedPremoveState().pockets?.[sideColor] || [];
    if (!projPocket.includes(dropType)) return;
    e.preventDefault();
    const alreadyPreSelected = premovePocketType === dropType;
    selectPremovePocket(dropType);
    renderAll();

    drag.active = true;
    drag.moved = false;
    drag.isPremoveDrag = true;
    drag.wasAlreadySelected = alreadyPreSelected;
    drag.pointerId = e.pointerId;
    drag.pointerType = e.pointerType || 'mouse';
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    drag.originSq = null;
    drag.pocketType = dropType;
    drag.pocketColor = sideColor;
  }
}

function handleBoardPointerDown(e) {
  if (dom.promoBackdrop && !dom.promoBackdrop.classList.contains('hidden')) return;
  if (pendingTeleportChoice) return;

  const sq = clientPointToSquare(e.clientX, e.clientY);
  if (!sq) return;

  if (net.mode === 'editor') {
    e.preventDefault();
    if (e.button === 2) {
      editorState.board[sq.r][sq.c] = null;
      editorSelectedSq = null;
      syncEditorCastlingValidity();
      renderBoard();
      return;
    }

    if (e.button !== undefined && e.button !== 0) return;

    if (editorState.selectedTool === 'erase') {
      editorState.board[sq.r][sq.c] = null;
      editorSelectedSq = null;
      syncEditorCastlingValidity();
      renderBoard();
      return;
    }

    if (editorState.selectedTool) {
      editorState.board[sq.r][sq.c] = editorState.selectedTool;
      editorSelectedSq = null;
      syncEditorCastlingValidity();
      renderBoard();
      return;
    }

    const occupant = editorState.board[sq.r][sq.c];
    if (editorSelectedSq) {
      if (editorSelectedSq.r === sq.r && editorSelectedSq.c === sq.c) {
        editorSelectedSq = null;
      } else {
        editorState.board[sq.r][sq.c] = editorState.board[editorSelectedSq.r][editorSelectedSq.c];
        editorState.board[editorSelectedSq.r][editorSelectedSq.c] = null;
        editorSelectedSq = null;
        syncEditorCastlingValidity();
      }
      renderBoard();
      return;
    }

    if (occupant) {
      editorSelectedSq = { r: sq.r, c: sq.c };
      drag.active = true;
      drag.moved = false;
      drag.pointerId = e.pointerId;
      drag.startX = e.clientX;
      drag.startY = e.clientY;
      drag.originSq = { r: sq.r, c: sq.c };
      drag.from = { r: sq.r, c: sq.c };
      drag.pieceCode = occupant;
      drag.isEditorDrag = true;
      drag.pointerType = e.pointerType;
      renderBoard();
      return;
    }
    return;
  }

  // Right-click (button 2): draw tactical arrows, mark squares, or cancel premoves
  if (e.button === 2) {
    e.preventDefault();
    rcDrag.active = true;
    rcDrag.pointerId = e.pointerId;
    rcDrag.originSq = sq;
    previewArrow = null;
    return;
  }

  if (e.button !== undefined && e.button !== 0) return;

  // Left-click clears any drawn right-click arrows/marks
  if (drawnArrows.length > 0 || markedSquares.length > 0) {
    clearAnnotations();
    renderBoard();
  }

  // If viewing historical move, allow playing exploratory variation moves in Analysis Mode!
  const exploringAnalysis =
    typeof isAnalysisExploreBoardActive === 'function' && isAnalysisExploreBoardActive();
  if (!isViewingLive() && !exploringAnalysis) return;

  const isInteractivePickMode =
    net.mode === 'local' || net.mode === 'online' || net.mode === 'bot';

  if (gameState.status === 'secret_pick') {
    if (!isInteractivePickMode) return;
    const myAlreadyPicked =
      (net.mode === 'online' || net.mode === 'bot') &&
      Boolean(gameState.secretQueens?.[net.myColor]?.picked);
    if (myAlreadyPicked) return;
    let pickColor = null;
    if (net.mode === 'online' || net.mode === 'bot') {
      pickColor = net.myColor;
    } else {
      pickColor = !gameState.secretQueens?.w?.picked ? 'w' : 'b';
    }
    if (gameState.board[sq.r]?.[sq.c] === pickColor + 'p') {
      secretPickSq = { r: sq.r, c: sq.c };
      secretPickCol = sq.c;
      if (dom.secretConfirmBtn) dom.secretConfirmBtn.disabled = false;
      renderBoard();
    }
    return;
  }

  if (gameState.status === 'teleport_pick') {
    if (!isInteractivePickMode) return;
    const alreadyPicked =
      (net.mode === 'online' || net.mode === 'bot') &&
      Boolean(gameState.teleporters?.[net.myColor]?.picked);
    if (!alreadyPicked) {
      teleportPickSq = { r: sq.r, c: sq.c };
      if (dom.teleportConfirmBtn) dom.teleportConfirmBtn.disabled = false;
      renderAll();
    }
    return;
  }

  const activeState =
    exploringAnalysis && typeof getInteractiveExploreState === 'function'
      ? getInteractiveExploreState()
      : gameState;
  const activeTurnColor = exploringAnalysis
    ? activeState.turn
    : net.mode === 'online' || net.mode === 'bot'
      ? net.myColor
      : gameState.turn;

  // 1A-Drop. Normal turn: Crazyhouse pocket piece is selected and player clicks a legal drop square -> Drop!
  if (selectedPocketType && canPlayerMovePiece(activeTurnColor)) {
    const isLegalDrop = selectedLegalMoves.some((m) => m.to.r === sq.r && m.to.c === sq.c);
    if (isLegalDrop) {
      e.preventDefault();
      submitPlayerDrop(selectedPocketType, sq, false, false);
      return;
    }
  }

  // 1A-Board. Normal turn: if friendly piece is selected and player clicks a legal target -> Move!
  if (selectedSq && canPlayerMovePiece(activeTurnColor)) {
    const isLegalTarget = selectedLegalMoves.some((m) => m.to.r === sq.r && m.to.c === sq.c);
    if (isLegalTarget) {
      e.preventDefault();
      requestOrOpenPromotion(selectedSq, sq, false);
      return;
    }
    if (!exploringAnalysis) {
      const pinTrigger = checkSecretQueenPinInteraction(gameState, selectedSq, sq);
      if (pinTrigger) {
        e.preventDefault();
        revealSecretQueen(gameState, pinTrigger.secretColor);
        setGameFeedback('Illegal move blocked: Secret Queen revealed!');
        playSound('illegal');
        if (net.mode === 'online' && net.role === 'host') {
          broadcastHostState();
        }
        clearSelection();
        renderAll();
        return;
      }
    }
  }

  // 1B-Drop. Opponent's turn (Premove mode): Crazyhouse pocket piece is selected -> Queue premove drop!
  if (premovePocketType && canUsePremoveMode()) {
    const isPreDrop = premoveTargets.some((t) => t.r === sq.r && t.c === sq.c);
    if (isPreDrop) {
      e.preventDefault();
      enqueuePremoveDrop(premovePocketType, sq);
      return;
    }
  }

  // 1B-Board. Opponent's turn (Premove mode): if premove origin is selected and player clicks a premove target -> Queue!
  if (premoveOriginSq && canUsePremoveMode()) {
    const isPreTarget = premoveTargets.some((t) => t.r === sq.r && t.c === sq.c);
    if (isPreTarget) {
      e.preventDefault();
      requestOrQueuePremove(premoveOriginSq, sq, false);
      return;
    }
  }

  const activeBoard = exploringAnalysis ? activeState.board : getInteractiveLiveBoard();
  const code = activeBoard[sq.r][sq.c];
  const pieceColor = getPieceColor(code);

  // 2A. Pressing on a movable piece on your turn
  if (code && canPlayerMovePiece(pieceColor)) {
    e.preventDefault();
    const alreadySelected = Boolean(selectedSq && selectedSq.r === sq.r && selectedSq.c === sq.c);
    selectSquare(sq.r, sq.c);
    renderAll();

    drag.active = true;
    drag.moved = false;
    drag.isPremoveDrag = false;
    drag.wasAlreadySelected = alreadySelected;
    drag.pointerId = e.pointerId;
    drag.pointerType = e.pointerType || 'mouse';
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    drag.originSq = sq;
    drag.pocketType = null;
    drag.pocketColor = null;
    return;
  }

  // 2B. Pressing on your piece (including projected premoved pieces!) during opponent's turn -> Premove select / drag!
  if (code && canPlayerPremovePiece(pieceColor)) {
    e.preventDefault();
    const alreadyPreSelected = Boolean(
      premoveOriginSq && premoveOriginSq.r === sq.r && premoveOriginSq.c === sq.c
    );
    selectPremoveOrigin(sq.r, sq.c);
    renderAll();

    drag.active = true;
    drag.moved = false;
    drag.isPremoveDrag = true;
    drag.wasAlreadySelected = alreadyPreSelected;
    drag.pointerId = e.pointerId;
    drag.pointerType = e.pointerType || 'mouse';
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    drag.originSq = sq;
    drag.pocketType = null;
    drag.pocketColor = null;
    return;
  }

  // 3. Clicking empty/non-target square clears selection & cancels queued premoves
  if (
    selectedSq ||
    selectedPocketType ||
    premoveOriginSq ||
    premovePocketType ||
    premoveQueue.length > 0
  ) {
    clearSelection();
    premoveQueue = [];
    renderAll();
  }
}

function handleGlobalPointerMove(e) {
  if (rcDrag.active && e.pointerId === rcDrag.pointerId) {
    const curSq = clientPointToSquare(e.clientX, e.clientY);
    if (curSq && (curSq.r !== rcDrag.originSq.r || curSq.c !== rcDrag.originSq.c)) {
      previewArrow = { from: rcDrag.originSq, to: curSq };
    } else {
      previewArrow = null;
    }
    renderArrowsOverlay();
    return;
  }

  if (!drag.active || e.pointerId !== drag.pointerId) return;

  const dx = e.clientX - drag.startX;
  const dy = e.clientY - drag.startY;
  const isTouchPointer = (e.pointerType || drag.pointerType) === 'touch';
  const dragThreshold = isTouchPointer ? 9 : 4;

  if (!drag.moved && Math.hypot(dx, dy) >= dragThreshold) {
    drag.moved = true;
    let originCode = null;
    if (drag.pocketType && drag.pocketColor) {
      originCode = drag.pocketColor + drag.pocketType;
    } else if (drag.originSq) {
      const displayBoard =
        net.mode === 'editor'
          ? editorState.board
          : isViewingLive()
          ? getInteractiveLiveBoard()
          : getDisplayedFrame().board;
      originCode = displayBoard[drag.originSq.r]?.[drag.originSq.c] || null;
    }
    if (!originCode) {
      drag.active = false;
      drag.moved = false;
      return;
    }
    const boardRect = dom.board.getBoundingClientRect();
    const piecePx = (boardRect.width / 8) * 0.92;
    dom.dragGhost.style.width = `${piecePx}px`;
    dom.dragGhost.style.height = `${piecePx}px`;
    dom.dragGhost.src = getPieceSvgDataUri(originCode);
    dom.dragGhost.classList.toggle('touch-drag', isTouchPointer);
    dom.dragGhost.classList.remove('hidden');

    if (drag.originSq) {
      const sourceImg = dom.board.querySelector(
        `.square[data-r="${drag.originSq.r}"][data-c="${drag.originSq.c}"] .piece`
      );
      if (sourceImg) sourceImg.classList.add('dragging-source');
    }
  }

  if (drag.moved) {
    dom.dragGhost.style.left = `${e.clientX}px`;
    dom.dragGhost.style.top = `${e.clientY}px`;
    updateDragHoverSquare(clientPointToSquare(e.clientX, e.clientY));
  }
}

function handleGlobalPointerUp(e) {
  if (rcDrag.active && e.pointerId === rcDrag.pointerId) {
    const origin = rcDrag.originSq;
    rcDrag.active = false;
    rcDrag.pointerId = null;
    rcDrag.originSq = null;
    previewArrow = null;

    const dropSq = clientPointToSquare(e.clientX, e.clientY);
    if (dropSq && origin) {
      toggleRightClickArrowOrMark(origin, dropSq);
    } else {
      renderArrowsOverlay();
    }
    return;
  }

  if (!drag.active || e.pointerId !== drag.pointerId) return;

  if (drag.isEditorDrag) {
    const origin = drag.from || drag.originSq;
    const pieceCode = drag.pieceCode;
    const wasDragging = drag.moved;
    drag.active = false;
    drag.moved = false;
    drag.isEditorDrag = false;
    drag.pointerId = null;
    drag.originSq = null;
    drag.from = null;
    drag.pieceCode = null;
    endDragVisuals();

    const dropSq = clientPointToSquare(e.clientX, e.clientY);
    if (wasDragging) {
      if (dropSq) {
        if (origin && (dropSq.r !== origin.r || dropSq.c !== origin.c)) {
          editorState.board[dropSq.r][dropSq.c] = pieceCode;
          editorState.board[origin.r][origin.c] = null;
        }
      } else {
        if (origin) {
          editorState.board[origin.r][origin.c] = null;
        }
      }
      editorSelectedSq = null;
      syncEditorCastlingValidity();
    }
    renderBoard();
    return;
  }

  const wasDragging = drag.moved;
  const isPremove = drag.isPremoveDrag;
  const origin = drag.originSq;
  const pocketType = drag.pocketType;
  const wasSelected = drag.wasAlreadySelected;

  drag.active = false;
  drag.moved = false;
  drag.isPremoveDrag = false;
  drag.pointerId = null;
  drag.originSq = null;
  drag.pocketType = null;
  drag.pocketColor = null;
  endDragVisuals();

  const dropSq = clientPointToSquare(e.clientX, e.clientY);

  // Pocket Piece Drag / Click Release
  if (pocketType) {
    if (wasDragging) {
      if (dropSq) {
        if (isPremove) {
          const validPreDrop = premoveTargets.some((t) => t.r === dropSq.r && t.c === dropSq.c);
          if (validPreDrop) {
            enqueuePremoveDrop(pocketType, dropSq);
          } else {
            renderAll();
          }
        } else {
          const validDrop = selectedLegalMoves.some(
            (m) => m.to.r === dropSq.r && m.to.c === dropSq.c
          );
          if (validDrop) {
            submitPlayerDrop(pocketType, dropSq, true, false);
          } else {
            renderAll();
          }
        }
      } else {
        renderAll();
      }
    } else if (wasSelected) {
      clearSelection();
      renderAll();
    }
    return;
  }

  if (wasDragging) {
    if (dropSq && origin && (dropSq.r !== origin.r || dropSq.c !== origin.c)) {
      if (isPremove) {
        const validPre = premoveTargets.some((t) => t.r === dropSq.r && t.c === dropSq.c);
        if (validPre) {
          requestOrQueuePremove(origin, dropSq, true);
        } else {
          renderBoard();
        }
      } else {
        const moved = requestOrOpenPromotion(origin, dropSq, true);
        if (!moved) renderBoard();
      }
    } else if (dropSq && origin && dropSq.r === origin.r && dropSq.c === origin.c && wasSelected) {
      clearSelection();
      renderBoard();
    } else {
      renderBoard();
    }
  } else {
    if (wasSelected && dropSq && origin && dropSq.r === origin.r && dropSq.c === origin.c) {
      clearSelection();
      renderBoard();
    }
  }
}

// --- SVG Tactical Arrow Renderer (Automatically Flips with Board!) ---

function createSvgEl(tag, attrs) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function buildDropHintElement(arrow, opacity = 0.86, rgb = '62, 207, 118', opts = {}) {
  const scale = Number.isFinite(opts.scale) ? opts.scale : 1;
  const toCol = boardFlipped ? 7 - arrow.to.c : arrow.to.c;
  const toRow = boardFlipped ? 7 - arrow.to.r : arrow.to.r;
  const cx = toCol * 100 + 50;
  const cy = toRow * 100 + 50;
  const g = createSvgEl('g', {});

  g.appendChild(
    createSvgEl('circle', {
      cx,
      cy,
      r: Math.round(38 * scale),
      fill: `rgba(${rgb}, ${(opacity * 0.28).toFixed(2)})`,
      stroke: `rgba(${rgb}, ${opacity})`,
      'stroke-width': Math.max(5, Math.round(8 * scale))
    })
  );
  const label = createSvgEl('text', {
    x: cx,
    y: cy + Math.round(12 * scale),
    'text-anchor': 'middle',
    fill: '#ffffff',
    stroke: 'rgba(0,0,0,0.65)',
    'stroke-width': 3,
    'paint-order': 'stroke',
    'font-size': Math.round(34 * scale),
    'font-weight': 800,
    'font-family': 'system-ui, sans-serif'
  });
  label.textContent = String(arrow.dropType || 'P').toUpperCase() + '@';
  g.appendChild(label);
  return g;
}

function buildArrowElement(arrow, opacity = 0.82, rgb = '248, 170, 35', opts = {}) {
  if (arrow && arrow.isDrop && arrow.to) {
    return buildDropHintElement(arrow, opacity, rgb, opts);
  }
  if (!arrow || !arrow.from || !arrow.to) {
    return createSvgEl('g', {});
  }
  const scale = Number.isFinite(opts.scale) ? opts.scale : 1;
  const outline = Boolean(opts.outline);
  const fromCol = boardFlipped ? 7 - arrow.from.c : arrow.from.c;
  const fromRow = boardFlipped ? 7 - arrow.from.r : arrow.from.r;
  const toCol = boardFlipped ? 7 - arrow.to.c : arrow.to.c;
  const toRow = boardFlipped ? 7 - arrow.to.r : arrow.to.r;

  const x1 = fromCol * 100 + 50;
  const y1 = fromRow * 100 + 50;
  const x2 = toCol * 100 + 50;
  const y2 = toRow * 100 + 50;

  const dCol = toCol - fromCol;
  const dRow = toRow - fromRow;
  const isKnightL =
    (Math.abs(dCol) === 1 && Math.abs(dRow) === 2) ||
    (Math.abs(dCol) === 2 && Math.abs(dRow) === 1);

  const color = `rgba(${rgb}, ${opacity})`;
  const g = createSvgEl('g', {});
  const neckDist = Math.round(36 * Math.max(0.84, scale));
  const headHalf = Math.round(28 * scale);

  if (isKnightL) {
    // Chess.com-style bent L-arrow for Knight jumps
    const cornerX = Math.abs(dRow) === 2 ? x1 : x2;
    const cornerY = Math.abs(dRow) === 2 ? y2 : y1;
    const ux = Math.sign(x2 - cornerX);
    const uy = Math.sign(y2 - cornerY);
    const neckX = x2 - ux * neckDist;
    const neckY = y2 - uy * neckDist;
    const strokeW = Math.round(22 * scale);

    const px = -uy;
    const py = ux;
    const tipX = x2 - ux * 6;
    const tipY = y2 - uy * 6;
    const headPts = `${tipX},${tipY} ${neckX + px * headHalf},${neckY + py * headHalf} ${neckX - px * headHalf},${neckY - py * headHalf}`;

    if (outline) {
      g.appendChild(
        createSvgEl('polyline', {
          points: `${x1},${y1} ${cornerX},${cornerY} ${neckX},${neckY}`,
          fill: 'none',
          stroke: 'rgba(14, 20, 15, 0.44)',
          'stroke-width': strokeW + 5,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        })
      );
      g.appendChild(
        createSvgEl('polygon', {
          points: headPts,
          fill: 'rgba(14, 20, 15, 0.44)',
          stroke: 'rgba(14, 20, 15, 0.44)',
          'stroke-width': 5,
          'stroke-linejoin': 'round'
        })
      );
    }

    const polyLine = createSvgEl('polyline', {
      points: `${x1},${y1} ${cornerX},${cornerY} ${neckX},${neckY}`,
      fill: 'none',
      stroke: color,
      'stroke-width': strokeW,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    });
    const head = createSvgEl('polygon', {
      points: headPts,
      fill: color
    });

    g.appendChild(polyLine);
    g.appendChild(head);
    return g;
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return g;

  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;

  const startX = x1 + ux * 18;
  const startY = y1 + uy * 18;
  const neckX = x2 - ux * neckDist;
  const neckY = y2 - uy * neckDist;
  const tipX = x2 - ux * 6;
  const tipY = y2 - uy * 6;

  const shaftHalf = Math.round(11 * scale);

  const pts = [
    `${startX + px * shaftHalf},${startY + py * shaftHalf}`,
    `${neckX + px * shaftHalf},${neckY + py * shaftHalf}`,
    `${neckX + px * headHalf},${neckY + py * headHalf}`,
    `${tipX},${tipY}`,
    `${neckX - px * headHalf},${neckY - py * headHalf}`,
    `${neckX - px * shaftHalf},${neckY - py * shaftHalf}`,
    `${startX - px * shaftHalf},${startY - py * shaftHalf}`
  ].join(' ');

  const polyAttrs = { points: pts, fill: color };
  if (outline) {
    polyAttrs.stroke = 'rgba(14, 20, 15, 0.44)';
    polyAttrs['stroke-width'] = 3.2;
    polyAttrs['stroke-linejoin'] = 'round';
    polyAttrs['paint-order'] = 'stroke';
  }
  g.appendChild(createSvgEl('polygon', polyAttrs));
  return g;
}

function renderArrowsOverlay() {
  if (!dom.boardArrows) return;
  dom.boardArrows.replaceChildren();

  // Engine best-move arrows (Analysis Mode OR silent secret "lol" assist mode)
  if (typeof analysisState !== 'undefined') {
    if (analysisState.enabled && analysisState.showArrows && net.mode !== 'editor') {
      if (
        gameState.status === 'teleport_pick' &&
        Array.isArray(analysisState.teleportRecommendations) &&
        analysisState.teleportRecommendations.length > 0
      ) {
        const topCount = Math.min(3, analysisState.teleportRecommendations.length);
        const ringColors = ['62, 207, 118', '78, 178, 250', '192, 132, 252'];
        for (let i = topCount - 1; i >= 0; i--) {
          const rec = analysisState.teleportRecommendations[i];
          if (!rec || !rec.sq) continue;
          const vc = boardFlipped ? 7 - rec.sq.c : rec.sq.c;
          const vr = boardFlipped ? 7 - rec.sq.r : rec.sq.r;
          const cx = vc * 100 + 50;
          const cy = vr * 100 + 50;
          const rgb = ringColors[i] || ringColors[2];
          const g = createSvgEl('g', {});
          g.appendChild(
            createSvgEl('circle', {
              cx,
              cy,
              r: 36,
              fill: `rgba(${rgb}, 0.22)`,
              stroke: `rgba(${rgb}, 0.92)`,
              'stroke-width': 7
            })
          );
          const lbl = createSvgEl('text', {
            x: cx,
            y: cy + 11,
            'text-anchor': 'middle',
            fill: '#ffffff',
            stroke: 'rgba(0,0,0,0.72)',
            'stroke-width': 3,
            'paint-order': 'stroke',
            'font-size': 30,
            'font-weight': 800,
            'font-family': 'system-ui, sans-serif'
          });
          lbl.textContent = `#${i + 1}`;
          g.appendChild(lbl);
          dom.boardArrows.appendChild(g);
        }
      }
      if (analysisState.secondArrow) {
        const sArr = analysisState.secondArrow;
        dom.boardArrows.appendChild(
          buildArrowElement(
            sArr,
            Number.isFinite(sArr.opacity) ? sArr.opacity : 0.62,
            sArr.rgb || '96, 168, 240',
            { scale: Number.isFinite(sArr.scale) ? sArr.scale : 0.76, outline: false }
          )
        );
      }
      if (analysisState.bestArrow) {
        const bArr = analysisState.bestArrow;
        dom.boardArrows.appendChild(
          buildArrowElement(
            bArr,
            Number.isFinite(bArr.opacity) ? bArr.opacity : 0.90,
            bArr.rgb || '62, 207, 118',
            { scale: Number.isFinite(bArr.scale) ? bArr.scale : 1.0, outline: true }
          )
        );
      }
    } else if (typeof isSecretAssistActive === 'function' && isSecretAssistActive() && analysisState.secretArrow) {
      dom.boardArrows.appendChild(
        buildArrowElement(analysisState.secretArrow, 0.86, '62, 207, 118', { scale: 1.0, outline: true })
      );
    }
  }

  for (const arrow of drawnArrows) {
    dom.boardArrows.appendChild(buildArrowElement(arrow, 0.82));
  }
  if (previewArrow) {
    dom.boardArrows.appendChild(buildArrowElement(previewArrow, 0.55));
  }
}
