/* Teleport Chess Board Portals, Warp VFX, HUD Tray & Move-vs-Teleport Choice Popover */
'use strict';

let lastTeleportBurstSig = '';
let teleportBurstTimer = null;

function isTeleportModeVisibleNow() {
  return Boolean(
    typeof isTeleportChessState === 'function' &&
      isTeleportChessState(gameState) &&
      net.mode !== 'editor' &&
      net.mode !== 'setup' &&
      net.mode !== 'bot_setup' &&
      net.mode !== 'waiting' &&
      net.mode !== 'joining'
  );
}

function canViewerSeeUnactivatedExit(state, color) {
  const side = state?.teleporters?.[color];
  if (!side || !side.picked || !side.exitSq || side.activated) return false;
  if (state.status !== 'playing' && state.status !== 'teleport_pick') return true;
  if (typeof analysisState !== 'undefined' && analysisState.enabled) return true;
  if (net.mode === 'online' || net.mode === 'bot') {
    return color === net.myColor;
  }
  // In local pass-and-play, keep unactivated exits secret on the shared screen until activated
  return false;
}

function clearTeleportBurstTimer() {
  if (teleportBurstTimer) {
    clearTimeout(teleportBurstTimer);
    teleportBurstTimer = null;
  }
}

function resetTeleportRuntimeVisuals() {
  clearTeleportBurstTimer();
  lastTeleportBurstSig = '';
  closeTeleportChoicePicker();
  if (dom.teleportVfxLayer) {
    dom.teleportVfxLayer.replaceChildren();
  }
}

function closeTeleportChoicePicker() {
  pendingTeleportChoice = null;
  if (dom.teleportChoiceBackdrop) dom.teleportChoiceBackdrop.classList.add('hidden');
  if (dom.teleportChoiceMenu) dom.teleportChoiceMenu.replaceChildren();
}

function positionTeleportChoiceMenu() {
  if (!pendingTeleportChoice || !dom.teleportChoiceMenu) return;
  const to = pendingTeleportChoice.to;
  const visCol = boardFlipped ? 7 - to.c : to.c;
  const visRow = boardFlipped ? 7 - to.r : to.r;

  const pctX = Math.max(4, Math.min(62, visCol * 12.5 - 4));
  const pctY = visRow >= 6 ? Math.max(4, visRow * 12.5 - 16) : Math.min(76, visRow * 12.5 + 10);

  dom.teleportChoiceMenu.style.left = `${pctX}%`;
  dom.teleportChoiceMenu.style.top = `${pctY}%`;
}

function openTeleportChoicePicker(from, to, color, viaDrag = false) {
  if (!dom.teleportChoiceBackdrop || !dom.teleportChoiceMenu) {
    submitPlayerMove(from, to, null, viaDrag, false, true);
    return;
  }

  pendingTeleportChoice = {
    from: { r: from.r, c: from.c },
    to: { r: to.r, c: to.c },
    color,
    viaDrag: Boolean(viaDrag)
  };

  const title = document.createElement('div');
  title.className = 'teleport-choice-title';
  title.textContent = 'Choose Action';

  const fromAlg = coordToAlgebraic(from.r, from.c);
  const toAlg = coordToAlgebraic(to.r, to.c);

  const normalBtn = document.createElement('button');
  normalBtn.type = 'button';
  normalBtn.className = 'teleport-choice-btn is-normal';
  const normalMain = document.createElement('span');
  normalMain.className = 'teleport-choice-main';
  normalMain.textContent = `Move to ${toAlg}`;
  const normalSub = document.createElement('span');
  normalSub.className = 'teleport-choice-sub';
  normalSub.textContent = 'Keep portal secret';
  normalBtn.append(normalMain, normalSub);
  normalBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const pending = pendingTeleportChoice;
    closeTeleportChoicePicker();
    if (pending) {
      submitPlayerMove(pending.from, pending.to, null, pending.viaDrag, false, false);
    }
  });

  const tpBtn = document.createElement('button');
  tpBtn.type = 'button';
  tpBtn.className = 'teleport-choice-btn is-teleport';
  const tpMain = document.createElement('span');
  tpMain.className = 'teleport-choice-main';
  tpMain.textContent = `Teleport (${fromAlg} -> ${toAlg})`;
  const tpSub = document.createElement('span');
  tpSub.className = 'teleport-choice-sub';
  tpSub.textContent = 'Activate permanent 1-way portal';
  tpBtn.append(tpMain, tpSub);
  tpBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const pending = pendingTeleportChoice;
    closeTeleportChoicePicker();
    if (pending) {
      submitPlayerMove(pending.from, pending.to, null, pending.viaDrag, false, true);
    }
  });

  dom.teleportChoiceMenu.replaceChildren(title, normalBtn, tpBtn);
  positionTeleportChoiceMenu();
  dom.teleportChoiceBackdrop.classList.remove('hidden');
}

function coordToVisualPercent(sq) {
  const visCol = boardFlipped ? 7 - sq.c : sq.c;
  const visRow = boardFlipped ? 7 - sq.r : sq.r;
  return {
    leftPct: visCol * 12.5,
    topPct: visRow * 12.5,
    cx: visCol * 100 + 50,
    cy: visRow * 100 + 50
  };
}

function buildTeleportArcSvg(links) {
  const svgNs = 'http://www.w3.org/2000/svg';
  const make = (tag, attrs) => {
    const el = document.createElementNS(svgNs, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  };
  const svg = make('svg', {
    class: 'teleport-arc-svg',
    viewBox: '0 0 800 800',
    'aria-hidden': 'true'
  });

  const defs = make('defs', {});
  for (const col of ['w', 'b']) {
    const stroke = col === 'w' ? '#38bdf8' : '#c084fc';
    const marker = make('marker', {
      id: `tp-arrow-${col}`,
      viewBox: '0 0 10 10',
      refX: '7',
      refY: '5',
      markerWidth: '5.5',
      markerHeight: '5.5',
      orient: 'auto-start-reverse'
    });
    marker.appendChild(make('path', { d: 'M 1 1.5 L 8.5 5 L 1 8.5 z', fill: stroke }));
    defs.appendChild(marker);
  }
  svg.appendChild(defs);

  for (const link of links) {
    const p1 = coordToVisualPercent(link.entranceSq);
    const p2 = coordToVisualPercent(link.exitSq);
    const dx = p2.cx - p1.cx;
    const dy = p2.cy - p1.cy;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) continue;

    // Gentle quadratic curve offset perpendicular to segment so overlapping links stay clear
    const ux = dx / dist;
    const uy = dy / dist;
    const curveSign = link.color === 'w' ? 1 : -1;
    const curveMag = Math.min(72, Math.max(24, dist * 0.16)) * curveSign;
    const mx = (p1.cx + p2.cx) / 2 - uy * curveMag;
    const my = (p1.cy + p2.cy) / 2 + ux * curveMag;

    const sx = p1.cx + ux * 26;
    const sy = p1.cy + uy * 26;
    const ex = p2.cx - ux * 30;
    const ey = p2.cy - uy * 30;

    const strokeColor = link.color === 'w' ? '#38bdf8' : '#c084fc';
    const dAttr = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;

    // Soft outer halo
    svg.appendChild(
      make('path', {
        d: dAttr,
        fill: 'none',
        stroke: strokeColor,
        'stroke-width': link.highlighted ? '11' : '8',
        'stroke-linecap': 'round',
        opacity: link.blocked ? '0.1' : link.highlighted ? '0.28' : '0.16'
      })
    );

    // Crisp directional dashed beam
    svg.appendChild(
      make('path', {
        d: dAttr,
        fill: 'none',
        stroke: strokeColor,
        'stroke-width': link.highlighted ? '5.5' : '4',
        'stroke-dasharray': '12 10',
        'stroke-linecap': 'round',
        'marker-end': `url(#tp-arrow-${link.color})`,
        opacity: link.blocked ? '0.32' : link.highlighted ? '0.92' : '0.62'
      })
    );
  }

  return svg;
}

function renderTeleportBoardOverlay(frame) {
  if (!dom.teleportVfxLayer) return;
  dom.teleportVfxLayer.replaceChildren();

  if (!isTeleportModeVisibleNow()) return;
  const tp = frame?.teleporters || gameState.teleporters;
  if (!tp) return;

  const evalState = {
    variant: 'teleport',
    board: frame?.board || gameState.board,
    teleporters: tp
  };

  // Collect all portal markers by square key so overlapping White/Black portals get concentric dual rings
  const sqEntries = new Map();
  const addEntry = (sq, entry) => {
    if (!sq) return;
    const key = `${sq.r},${sq.c}`;
    if (!sqEntries.has(key)) sqEntries.set(key, { sq, items: [] });
    sqEntries.get(key).items.push(entry);
  };

  const activeLinks = [];
  const selectedHasTeleport =
    isViewingLive() &&
    Array.isArray(selectedLegalMoves) &&
    selectedLegalMoves.some((m) => m.isTeleport);

  for (const col of ['w', 'b']) {
    const side = tp[col];
    if (!side || !side.picked || !side.exitSq) continue;
    const stInfo = getTeleporterStatusForSide(evalState, col);
    const isBlocked = stInfo.status === 'blocked';

    if (side.activated && side.entranceSq) {
      addEntry(side.entranceSq, { color: col, kind: 'entrance', blocked: isBlocked });
      addEntry(side.exitSq, { color: col, kind: 'exit', blocked: isBlocked });
      activeLinks.push({
        color: col,
        entranceSq: side.entranceSq,
        exitSq: side.exitSq,
        blocked: isBlocked,
        highlighted: selectedHasTeleport && gameState.turn === col
      });
    } else if (canViewerSeeUnactivatedExit(gameState, col)) {
      addEntry(side.exitSq, {
        color: col,
        kind: 'secret_exit',
        blocked: Boolean(stInfo.blockedReason)
      });
    }
  }

  if (activeLinks.length > 0) {
    dom.teleportVfxLayer.appendChild(buildTeleportArcSvg(activeLinks));
  }

  for (const { sq, items } of sqEntries.values()) {
    const pos = coordToVisualPercent(sq);
    const cell = document.createElement('div');
    cell.className = 'teleport-sq-overlay';
    cell.style.left = `${pos.leftPct}%`;
    cell.style.top = `${pos.topPct}%`;

    const isDual = items.length >= 2;
    items.forEach((item, idx) => {
      const ring = document.createElement('div');
      ring.className =
        `teleport-portal-ring side-${item.color} kind-${item.kind}` +
        (item.blocked ? ' is-blocked' : '') +
        (isDual && idx === 1 ? ' is-inner' : '');
      cell.appendChild(ring);
    });

    const tagRow = document.createElement('div');
    tagRow.className = 'teleport-tag-row';
    for (const item of items) {
      const tag = document.createElement('span');
      tag.className = `teleport-portal-tag side-${item.color} kind-${item.kind}` + (item.blocked ? ' is-blocked' : '');
      const sidePrefix = isDual ? (item.color === 'w' ? 'W ' : 'B ') : '';
      tag.textContent =
        item.kind === 'entrance'
          ? `${sidePrefix}IN`
          : item.kind === 'secret_exit'
            ? `${sidePrefix}EXIT`
            : `${sidePrefix}OUT`;
      tagRow.appendChild(tag);
    }
    cell.appendChild(tagRow);

    dom.teleportVfxLayer.appendChild(cell);
  }

  // Trigger brief portal warp burst rings when a teleport move just occurred on this ply
  const meta = frame?.meta;
  if (meta && meta.isTeleport && frame.lastMove?.from && frame.lastMove?.to) {
    const burstSig = `${viewPly}|${frame.lastMove.from.r},${frame.lastMove.from.c}|${frame.lastMove.to.r},${frame.lastMove.to.c}`;
    if (burstSig !== lastTeleportBurstSig) {
      lastTeleportBurstSig = burstSig;
      clearTeleportBurstTimer();
      const burstCoords = [frame.lastMove.from, frame.lastMove.to];
      if (
        meta.teleportVia &&
        (meta.teleportVia.r !== frame.lastMove.from.r || meta.teleportVia.c !== frame.lastMove.from.c)
      ) {
        burstCoords.push(meta.teleportVia);
      }
      const burstColor = meta.moverColor === 'b' ? 'b' : 'w';
      const burstNodes = [];
      for (const bsq of burstCoords) {
        const bPos = coordToVisualPercent(bsq);
        const burst = document.createElement('div');
        burst.className = `teleport-warp-burst side-${burstColor}`;
        burst.style.left = `${bPos.leftPct}%`;
        burst.style.top = `${bPos.topPct}%`;
        dom.teleportVfxLayer.appendChild(burst);
        burstNodes.push(burst);
      }
      teleportBurstTimer = setTimeout(() => {
        teleportBurstTimer = null;
        for (const n of burstNodes) {
          if (n.parentNode) n.parentNode.removeChild(n);
        }
      }, 460);
    }
  } else if (viewPly === 0) {
    lastTeleportBurstSig = '';
  }
}

function getTeleportSideDisplayName(color) {
  if (net.mode === 'online' || net.mode === 'bot') {
    return color === net.myColor ? net.myName : net.peerName;
  }
  return color === 'w' ? `${net.myName} (White)` : 'Black';
}

function renderTeleportHud() {
  const active = isTeleportModeVisibleNow();
  if (typeof document !== 'undefined' && document.body && document.body.classList) {
    document.body.classList.toggle('teleport-mode', active);
  }

  const frame = getDisplayedFrame();
  renderTeleportBoardOverlay(frame);

  if (!dom.teleportHud) return;
  dom.teleportHud.classList.toggle('hidden', !active);
  if (!active) return;

  const tp = frame?.teleporters || gameState.teleporters || createInitialTeleportersMeta();
  const evalState = {
    variant: 'teleport',
    board: frame?.board || gameState.board,
    teleporters: tp
  };

  if (dom.teleportSides) {
    dom.teleportSides.replaceChildren();
    const order = boardFlipped ? ['w', 'b'] : ['b', 'w'];
    for (const col of order) {
      const side = tp[col] || createInitialTeleporterSideMeta();
      const st = getTeleporterStatusForSide(evalState, col);

      const card = document.createElement('div');
      card.className = `teleport-side-card side-${col}` + (gameState.status === 'playing' && frame.turn === col ? ' is-turn' : '');

      const head = document.createElement('div');
      head.className = 'teleport-side-head';

      const nameWrap = document.createElement('span');
      nameWrap.className = 'teleport-side-name';
      const dot = document.createElement('span');
      dot.className = `teleport-side-dot side-${col}`;
      const label = document.createElement('span');
      label.textContent = getTeleportSideDisplayName(col);
      nameWrap.append(dot, label);

      const pill = document.createElement('span');
      pill.className = 'teleport-status-pill';
      if (!side.picked) {
        pill.textContent = 'Picking';
        pill.classList.add('is-picking');
      } else if (!side.activated) {
        pill.textContent = 'Hidden';
        pill.classList.add('is-hidden');
      } else if (st.status === 'blocked') {
        pill.textContent = 'Blocked';
        pill.classList.add('is-blocked');
      } else {
        pill.textContent = 'Active';
        pill.classList.add('is-ready');
      }

      head.append(nameWrap, pill);

      const detail = document.createElement('div');
      detail.className = 'teleport-side-detail';
      if (!side.picked) {
        detail.textContent = 'Choosing secret Exit Square...';
      } else if (!side.activated) {
        if (canViewerSeeUnactivatedExit(gameState, col)) {
          const exAlg = coordToAlgebraic(side.exitSq.r, side.exitSq.c);
          detail.textContent = st.blockedReason
            ? `Secret Exit: ${exAlg} (${st.blockedReason})`
            : `Secret Exit: ${exAlg} (Ready)`;
        } else {
          detail.textContent = 'Secret Exit hidden until first warp';
        }
      } else {
        const inAlg = side.entranceSq ? coordToAlgebraic(side.entranceSq.r, side.entranceSq.c) : '?';
        const exAlg = side.exitSq ? coordToAlgebraic(side.exitSq.r, side.exitSq.c) : '?';
        detail.textContent = st.blockedReason
          ? `${inAlg} -> ${exAlg} • ${st.blockedReason}`
          : `${inAlg} -> ${exAlg} (1-way)`;
      }

      card.append(head, detail);
      dom.teleportSides.appendChild(card);
    }
  }

  if (dom.teleportEventBanner) {
    const meta = frame?.meta;
    let note = '';
    if (gameState.status === 'teleport_pick') {
      note = 'Pick any of the 64 squares as your permanent secret Exit Square.';
    } else if (meta?.isTeleport && frame.lastMove?.from && frame.lastMove?.to) {
      const moverName = meta.moverColor === 'w' ? 'White' : 'Black';
      const fromAlg = coordToAlgebraic(frame.lastMove.from.r, frame.lastMove.from.c);
      const toAlg = coordToAlgebraic(frame.lastMove.to.r, frame.lastMove.to.c);
      if (meta.teleportActivated) {
        const entAlg = meta.teleportEntranceSq
          ? coordToAlgebraic(meta.teleportEntranceSq.r, meta.teleportEntranceSq.c)
          : fromAlg;
        note = meta.isTeleportSwap
          ? `${moverName} activated portal ${entAlg} -> ${toAlg} & swapped!`
          : `${moverName} activated permanent portal ${entAlg} -> ${toAlg}!`;
      } else if (meta.isTeleportSwap) {
        note = `${moverName} teleported & swapped ${fromAlg} <=> ${toAlg}.`;
      } else {
        note = `${moverName} teleported ${fromAlg} -> ${toAlg}.`;
      }
    } else {
      note = 'Non-pawns only • No captures via teleport • Enemy blocks both portals.';
    }
    dom.teleportEventBanner.textContent = note;
  }
}
