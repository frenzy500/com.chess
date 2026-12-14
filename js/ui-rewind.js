/* Rewind Chess Board Minefield Overlay, Piece History Trails, Reverse-Warp VFX & HUD Tray */
'use strict';

let lastRewindBurstSig = '';
let rewindBurstTimer = null;
let rewindShowMinefield = true;

function isRewindModeVisibleNow() {
  return Boolean(
    typeof isRewindChessState === 'function' &&
      isRewindChessState(gameState) &&
      net.mode !== 'editor' &&
      net.mode !== 'setup' &&
      net.mode !== 'bot_setup' &&
      net.mode !== 'waiting' &&
      net.mode !== 'joining'
  );
}

function clearRewindBurstTimer() {
  if (rewindBurstTimer) {
    clearTimeout(rewindBurstTimer);
    rewindBurstTimer = null;
  }
}

function resetRewindRuntimeVisuals() {
  clearRewindBurstTimer();
  lastRewindBurstSig = '';
  if (dom.rewindVfxLayer) {
    dom.rewindVfxLayer.replaceChildren();
  }
}

function setRewindShowMinefield(enabled) {
  rewindShowMinefield = Boolean(enabled);
  if (dom.rewindDangerToggle) {
    dom.rewindDangerToggle.checked = rewindShowMinefield;
  }
  renderRewindHud();
}

function rewindCoordToVisualPercent(sq) {
  const visCol = boardFlipped ? 7 - sq.c : sq.c;
  const visRow = boardFlipped ? 7 - sq.r : sq.r;
  return {
    leftPct: visCol * 12.5,
    topPct: visRow * 12.5,
    cx: visCol * 100 + 50,
    cy: visRow * 100 + 50
  };
}

function buildRewindArcSvg(arcs) {
  const svgNs = 'http://www.w3.org/2000/svg';
  const make = (tag, attrs) => {
    const el = document.createElementNS(svgNs, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  };
  const svg = make('svg', {
    class: 'rewind-arc-svg',
    viewBox: '0 0 800 800',
    'aria-hidden': 'true'
  });

  const defs = make('defs', {});
  const marker = make('marker', {
    id: 'rw-arrow-gold',
    viewBox: '0 0 10 10',
    refX: '7',
    refY: '5',
    markerWidth: '5.5',
    markerHeight: '5.5',
    orient: 'auto-start-reverse'
  });
  marker.appendChild(make('path', { d: 'M 1 1.5 L 8.5 5 L 1 8.5 z', fill: '#f6c95e' }));
  defs.appendChild(marker);
  svg.appendChild(defs);

  for (const arc of arcs) {
    const p1 = rewindCoordToVisualPercent(arc.from);
    const p2 = rewindCoordToVisualPercent(arc.to);
    const dx = p2.cx - p1.cx;
    const dy = p2.cy - p1.cy;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) continue;

    const ux = dx / dist;
    const uy = dy / dist;
    const curveMag = Math.min(54, Math.max(18, dist * 0.14));
    const mx = (p1.cx + p2.cx) / 2 - uy * curveMag;
    const my = (p1.cy + p2.cy) / 2 + ux * curveMag;

    const sx = p1.cx + ux * 24;
    const sy = p1.cy + uy * 24;
    const ex = p2.cx - ux * 28;
    const ey = p2.cy - uy * 28;

    const dAttr = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
    const stroke = arc.isCapture ? '#fb923c' : '#f6c95e';

    svg.appendChild(
      make('path', {
        d: dAttr,
        fill: 'none',
        stroke,
        'stroke-width': arc.isBurst ? '9' : '6',
        'stroke-linecap': 'round',
        opacity: arc.isBurst ? '0.28' : '0.18'
      })
    );
    svg.appendChild(
      make('path', {
        d: dAttr,
        fill: 'none',
        stroke,
        'stroke-width': arc.isBurst ? '4.5' : '3.5',
        'stroke-dasharray': '10 8',
        'stroke-linecap': 'round',
        'marker-end': 'url(#rw-arrow-gold)',
        opacity: arc.isBurst ? '0.92' : '0.78'
      })
    );
  }

  return svg;
}

function getRewindThreatAttackerColor(frame) {
  if (net.mode === 'online' || net.mode === 'bot') {
    return net.myColor === 'w' ? 'b' : 'w';
  }
  const activeTurn = frame?.turn || gameState.turn || 'w';
  return activeTurn === 'w' ? 'b' : 'w';
}

function renderRewindBoardOverlay(frame) {
  if (!dom.rewindVfxLayer) return;
  dom.rewindVfxLayer.replaceChildren();

  if (!isRewindModeVisibleNow()) return;
  const rwGrid = frame?.rewind || gameState.rewind;
  const board = frame?.board || gameState.board;
  if (!rwGrid || !board) return;

  const evalState = {
    variant: 'rewind',
    board,
    rewind: rwGrid
  };

  // 1. Enemy minefield danger squares (toggleable, and always visible while King is selected!)
  const selectedCode =
    isViewingLive() && selectedSq ? board[selectedSq.r]?.[selectedSq.c] || null : null;
  const selectedIsKing = Boolean(selectedCode && getPieceType(selectedCode) === 'k');
  const showMine = rewindShowMinefield || selectedIsKing;
  const threatAttacker = getRewindThreatAttackerColor(frame);

  if (showMine) {
    const mineMap = computeRewindMinefieldMap(evalState, threatAttacker);
    for (const [sqIdx, attackers] of mineMap.entries()) {
      const sq = rewindIdxToSq(sqIdx);
      const pos = rewindCoordToVisualPercent(sq);
      const cell = document.createElement('div');
      cell.className = 'rewind-mine-sq' + (selectedIsKing ? ' is-king-alert' : '');
      cell.style.left = `${pos.leftPct}%`;
      cell.style.top = `${pos.topPct}%`;

      const badge = document.createElement('span');
      badge.className = 'rewind-mine-tag';
      badge.textContent = attackers.length > 1 ? `RWx${attackers.length}` : 'RW';
      cell.appendChild(badge);
      dom.rewindVfxLayer.appendChild(cell);
    }
  }

  // 2. Subtle golden "armed" pips on all pieces that still have an unused Rewind AND >= 1 past square
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const code = board[r]?.[c];
      if (!code) continue;
      const meta = rwGrid[r]?.[c];
      if (!meta || meta.used || meta.hist.length < 2) continue;
      const pos = rewindCoordToVisualPercent({ r, c });
      const pip = document.createElement('div');
      pip.className = `rewind-armed-pip side-${code[0]}`;
      pip.style.left = `${pos.leftPct}%`;
      pip.style.top = `${pos.topPct}%`;
      dom.rewindVfxLayer.appendChild(pip);
    }
  }

  // 3. Selected piece personal history trail + dashed Rewind arcs to legal Rewind targets
  const arcs = [];
  if (isViewingLive() && selectedSq) {
    const selMeta = rwGrid[selectedSq.r]?.[selectedSq.c];
    if (selMeta && Array.isArray(selMeta.hist) && selMeta.hist.length >= 2) {
      const curIdx = rewindSqToIdx(selectedSq.r, selectedSq.c);
      const legalRwTo = new Map();
      if (Array.isArray(selectedLegalMoves)) {
        for (const m of selectedLegalMoves) {
          if (m.isRewind && m.to) {
            legalRwTo.set(rewindSqToIdx(m.to.r, m.to.c), m);
          }
        }
      }
      for (const hIdx of selMeta.hist) {
        if (hIdx === curIdx) continue;
        const hSq = rewindIdxToSq(hIdx);
        const pos = rewindCoordToVisualPercent(hSq);
        const rwMove = legalRwTo.get(hIdx) || null;
        const marker = document.createElement('div');
        marker.className =
          'rewind-hist-sq' +
          (selMeta.used ? ' is-spent' : rwMove ? ' is-rewindable' : ' is-visited');
        marker.style.left = `${pos.leftPct}%`;
        marker.style.top = `${pos.topPct}%`;
        dom.rewindVfxLayer.appendChild(marker);

        if (rwMove) {
          arcs.push({
            from: selectedSq,
            to: hSq,
            isCapture: Boolean(rwMove.captureSq),
            isBurst: false
          });
        }
      }
    }
  }

  // 4. Reverse-time warp VFX burst when a Rewind move just occurred on this ply
  const meta = frame?.meta;
  const burstNodes = [];
  if (meta && meta.isRewind && frame.lastMove?.from && frame.lastMove?.to) {
    const burstSig = `${viewPly}|${frame.lastMove.from.r},${frame.lastMove.from.c}|${frame.lastMove.to.r},${frame.lastMove.to.c}`;
    if (burstSig !== lastRewindBurstSig) {
      lastRewindBurstSig = burstSig;
      clearRewindBurstTimer();
      arcs.push({
        from: frame.lastMove.from,
        to: frame.lastMove.to,
        isCapture: Boolean(meta.isCapture),
        isBurst: true
      });
      for (const bsq of [frame.lastMove.from, frame.lastMove.to]) {
        const bPos = rewindCoordToVisualPercent(bsq);
        const burst = document.createElement('div');
        burst.className = 'rewind-warp-burst' + (meta.isCapture ? ' is-capture' : '');
        burst.style.left = `${bPos.leftPct}%`;
        burst.style.top = `${bPos.topPct}%`;
        dom.rewindVfxLayer.appendChild(burst);
        burstNodes.push(burst);
      }
      rewindBurstTimer = setTimeout(() => {
        rewindBurstTimer = null;
        for (const n of burstNodes) {
          if (n.parentNode) n.parentNode.removeChild(n);
        }
      }, 460);
    }
  } else if (viewPly === 0) {
    lastRewindBurstSig = '';
  }

  if (arcs.length > 0) {
    dom.rewindVfxLayer.appendChild(buildRewindArcSvg(arcs));
  }
}

function getRewindSideDisplayName(color) {
  if (net.mode === 'online' || net.mode === 'bot') {
    return color === net.myColor ? net.myName : net.peerName;
  }
  return color === 'w' ? `${net.myName} (White)` : 'Black';
}

function renderRewindHud() {
  const active = isRewindModeVisibleNow();
  if (typeof document !== 'undefined' && document.body && document.body.classList) {
    document.body.classList.toggle('rewind-mode', active);
  }

  const frame = getDisplayedFrame();
  renderRewindBoardOverlay(frame);

  if (!dom.rewindHud) return;
  dom.rewindHud.classList.toggle('hidden', !active);
  if (!active) return;

  if (dom.rewindDangerToggle) {
    dom.rewindDangerToggle.checked = rewindShowMinefield;
  }

  const rwGrid = frame?.rewind || gameState.rewind;
  const board = frame?.board || gameState.board;
  const evalState = { variant: 'rewind', board, rewind: rwGrid };

  if (dom.rewindSides) {
    dom.rewindSides.replaceChildren();
    const order = boardFlipped ? ['w', 'b'] : ['b', 'w'];
    for (const col of order) {
      const counts = countRemainingRewinds(evalState, col);
      const mineCount = computeRewindMinefieldMap(evalState, col).size;

      const card = document.createElement('div');
      card.className =
        `rewind-side-card side-${col}` +
        (gameState.status === 'playing' && frame.turn === col ? ' is-turn' : '');

      const head = document.createElement('div');
      head.className = 'rewind-side-head';

      const nameWrap = document.createElement('span');
      nameWrap.className = 'rewind-side-name';
      const dot = document.createElement('span');
      dot.className = `rewind-side-dot side-${col}`;
      const label = document.createElement('span');
      label.textContent = getRewindSideDisplayName(col);
      nameWrap.append(dot, label);

      const pill = document.createElement('span');
      pill.className = 'rewind-count-pill' + (counts.armed > 0 ? ' has-armed' : '');
      pill.textContent = `${counts.unused}/${counts.total} left`;

      head.append(nameWrap, pill);

      const detail = document.createElement('div');
      detail.className = 'rewind-side-detail';
      if (counts.armed === 0) {
        detail.textContent = 'No armed past squares yet';
      } else {
        detail.textContent = `${counts.armed} armed • ${mineCount} threat sq${mineCount === 1 ? '' : 's'}`;
      }

      card.append(head, detail);
      dom.rewindSides.appendChild(card);
    }
  }

  if (dom.rewindEventBanner) {
    let note = '';
    if (isViewingLive() && selectedSq && board?.[selectedSq.r]?.[selectedSq.c]) {
      const code = board[selectedSq.r][selectedSq.c];
      const pName = PIECE_DEFS[getPieceType(code)]?.name || 'Piece';
      const sqAlg = coordToAlgebraic(selectedSq.r, selectedSq.c);
      const cell = rwGrid?.[selectedSq.r]?.[selectedSq.c];
      if (cell) {
        const curIdx = rewindSqToIdx(selectedSq.r, selectedSq.c);
        const past = cell.hist
          .filter((idx) => idx !== curIdx)
          .map((idx) => {
            const s = rewindIdxToSq(idx);
            return coordToAlgebraic(s.r, s.c);
          });
        if (cell.used) {
          note = `${pName} (${sqAlg}): Rewind already used.`;
        } else if (past.length === 0) {
          note = `${pName} (${sqAlg}): Unused Rewind (unmoved).`;
        } else {
          note = `${pName} (${sqAlg}) Rewind targets: ${past.join(', ')}`;
        }
      }
    } else if (frame?.meta?.isRewind && frame.lastMove?.from && frame.lastMove?.to) {
      const moverName = frame.meta.moverColor === 'w' ? 'White' : 'Black';
      const fromAlg = coordToAlgebraic(frame.lastMove.from.r, frame.lastMove.from.c);
      const toAlg = coordToAlgebraic(frame.lastMove.to.r, frame.lastMove.to.c);
      note = frame.meta.isCapture
        ? `${moverName} rewound ${fromAlg} to ${toAlg} and captured!`
        : `${moverName} rewound ${fromAlg} to ${toAlg}.`;
    } else {
      note = '1 Rewind per piece • Unused past squares attack the enemy King.';
    }
    dom.rewindEventBanner.textContent = note;
  }
}
