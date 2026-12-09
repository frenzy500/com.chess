/* Laser Chess Live HUD, On-Board Chess.com Classification Badges & Laser Beam VFX */
'use strict';

function buildLaserBadgeSvg(classification, size = 22) {
  const info = getLaserClassificationInfo(classification);
  const svgNs = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => {
    const node = document.createElementNS(svgNs, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };

  const svg = el('svg', {
    viewBox: '0 0 28 28',
    width: size,
    height: size,
    class: `laser-badge-svg badge-${info.key}`,
    'aria-hidden': 'true'
  });

  svg.appendChild(el('circle', { cx: 14, cy: 14, r: 13, fill: info.bg, stroke: info.ring, 'stroke-width': 1.6 }));

  if (info.key === 'best') {
    svg.appendChild(
      el('path', {
        fill: '#ffffff',
        d: 'M14 5.8l2.2 4.9 5.3.5-4 3.5 1.2 5.2-4.7-2.8-4.7 2.8 1.2-5.2-4-3.5 5.3-.5z'
      })
    );
  } else if (info.key === 'good') {
    svg.appendChild(
      el('path', {
        fill: 'none',
        stroke: '#ffffff',
        'stroke-width': 2.8,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        d: 'M8.2 14.4l3.9 3.9 7.8-8.2'
      })
    );
  } else if (info.key === 'excellent') {
    svg.appendChild(
      el('path', {
        fill: '#ffffff',
        d: 'M11.6 12.2V8.7c0-1.1.8-2 1.8-2 .9 0 1.4.6 1.4 1.6v2.8h4.1c1.2 0 2 .9 1.8 2.1l-.9 5.1c-.2 1.1-1.1 1.9-2.2 1.9H11.6v-8zm-3.8 0h2.5v8H7.8v-8z'
      })
    );
  } else if (info.key === 'book') {
    svg.appendChild(
      el('path', {
        fill: '#ffffff',
        d: 'M7.5 8.5c2.2 0 4.5.7 5.8 1.9v9.5c-1.4-1.1-3.6-1.7-5.8-1.7V8.5zm13 0c-2.2 0-4.5.7-5.8 1.9v9.5c1.4-1.1 3.6-1.7 5.8-1.7V8.5z'
      })
    );
  } else if (info.key === 'forced') {
    svg.appendChild(
      el('path', {
        fill: 'none',
        stroke: '#ffffff',
        'stroke-width': 2.6,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        d: 'M7.5 14h12m-4.8-4.8L19.8 14l-5.1 4.8'
      })
    );
  } else if (info.key === 'miss') {
    svg.appendChild(
      el('path', {
        fill: 'none',
        stroke: '#ffffff',
        'stroke-width': 2.9,
        'stroke-linecap': 'round',
        d: 'M9.3 9.3l9.4 9.4m0-9.4l-9.4 9.4'
      })
    );
  } else {
    const txt = el('text', {
      x: 14,
      y: 18.8,
      'text-anchor': 'middle',
      fill: info.color || '#ffffff',
      'font-size': info.symbol.length > 1 ? '13.2' : '16.8',
      'font-weight': '900',
      'font-family': 'system-ui, -apple-system, Segoe UI, sans-serif'
    });
    txt.textContent = info.symbol;
    svg.appendChild(txt);
  }

  return svg;
}

function buildLaserShieldIcon(active) {
  const svgNs = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => {
    const node = document.createElementNS(svgNs, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  const svg = el('svg', {
    viewBox: '0 0 24 24',
    width: 14,
    height: 14,
    class: active ? 'laser-shield-svg active' : 'laser-shield-svg',
    'aria-hidden': 'true'
  });
  svg.appendChild(
    el('path', {
      fill: active ? 'currentColor' : 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linejoin': 'round',
      d: 'M12 3l7 3v5.5c0 4.6-3 8.5-7 9.8-4-1.3-7-5.2-7-9.8V6l7-3z'
    })
  );
  return svg;
}

function laserSquareToBoardPct(sq) {
  const visRow = boardFlipped ? 7 - sq.r : sq.r;
  const visCol = boardFlipped ? 7 - sq.c : sq.c;
  return {
    leftPct: visCol * 12.5,
    topPct: visRow * 12.5,
    centerXPct: (visCol + 0.5) * 12.5,
    centerYPct: (visRow + 0.5) * 12.5
  };
}

function renderLaserBoardOverlays() {
  if (!dom.laserVfxLayer) return;

  const isLaser = Boolean(getVariantDef(gameState).laserChess);
  const inMatch =
    isLaser &&
    net.mode !== 'editor' &&
    net.mode !== 'setup' &&
    net.mode !== 'bot_setup' &&
    net.mode !== 'waiting' &&
    net.mode !== 'joining';

  if (!inMatch) {
    dom.laserVfxLayer.replaceChildren();
    dom.laserVfxLayer.classList.add('hidden');
    return;
  }

  const frag = document.createDocumentFragment();
  const viewingLive = isViewingLive();
  const displayFrame = getDisplayedFrame();
  const liveLaser = gameState.laser || createInitialLaserMeta();
  const phase = viewingLive ? liveLaser.phase || 'idle' : 'idle';
  let hasElements = false;

  // 1. Grading spinner chip on moved square while Stockfish grades
  if (viewingLive && phase === 'grading' && gameState.lastMove?.to) {
    const pos = laserSquareToBoardPct(gameState.lastMove.to);
    const chip = document.createElement('div');
    chip.className = 'laser-grading-chip';
    chip.style.left = `${pos.centerXPct}%`;
    chip.style.top = `${pos.topPct}%`;
    chip.textContent = 'Grading...';
    frag.appendChild(chip);
    hasElements = true;
  }

  // 2. Public Chess.com move grade badge on moved square (live reveal/laser/settled OR replay!)
  const activeEvent =
    viewingLive && liveLaser.lastEvent && liveLaser.lastEvent.ply === gameState.moveHistory.length
      ? liveLaser.lastEvent
      : !viewingLive && displayFrame?.meta?.laserGrade
        ? displayFrame.meta.laserGrade
        : null;

  if (activeEvent && activeEvent.badgeSq && activeEvent.reason !== 'king_capture' && activeEvent.reason !== 'checkmate') {
    const badgeSq = activeEvent.badgeSq;
    const pos = laserSquareToBoardPct(badgeSq);

    const badgeWrap = document.createElement('div');
    badgeWrap.className = 'laser-sq-badge' + (phase === 'revealing' ? ' is-popping' : '');
    badgeWrap.style.left = `${pos.leftPct + 12.5}%`;
    badgeWrap.style.top = `${pos.topPct}%`;
    badgeWrap.title = activeEvent.label || getLaserClassificationInfo(activeEvent.classification).label;
    badgeWrap.appendChild(buildLaserBadgeSvg(activeEvent.classification, 24));
    frag.appendChild(badgeWrap);
    hasElements = true;

    // Show public grade label callout during revealing & lasering beats (Rule 6.2)
    if (viewingLive && (phase === 'revealing' || phase === 'lasering')) {
      const info = getLaserClassificationInfo(activeEvent.classification);
      const pill = document.createElement('div');
      pill.className = 'laser-grade-pill' + (activeEvent.lasered ? ' is-danger' : activeEvent.shieldUsed ? ' is-shielded' : '');
      pill.style.left = `${Math.max(14, Math.min(86, pos.centerXPct))}%`;
      pill.style.top = `${Math.max(6, pos.topPct)}%`;
      pill.style.borderColor = info.bg;

      let pillText = activeEvent.label || info.label;
      if (activeEvent.shieldUsed) {
        pillText += ' - Shielded!';
      } else if (activeEvent.shieldEarned > 0) {
        pillText += ` (+${activeEvent.shieldEarned} Shield)`;
      } else if (activeEvent.lasered) {
        pillText += ' - LASER!';
      }
      pill.textContent = pillText;
      frag.appendChild(pill);
    }

    // Energy shield deflect ring on the square when Shield absorbed the laser!
    if (viewingLive && phase === 'revealing' && activeEvent.shieldUsed) {
      const ring = document.createElement('div');
      ring.className = 'laser-shield-ring';
      ring.style.left = `${pos.leftPct}%`;
      ring.style.top = `${pos.topPct}%`;
      frag.appendChild(ring);
    }
  }

  // 3. Laser Beam + Vaporize Impact VFX during 'lasering' phase (Rule 6.3)
  if (viewingLive && phase === 'lasering' && activeEvent?.lasered && activeEvent.laserTargetSq) {
    const tPos = laserSquareToBoardPct(activeEvent.laserTargetSq);

    const beam = document.createElement('div');
    beam.className = 'laser-beam-strike';
    beam.style.left = `${tPos.centerXPct}%`;
    beam.style.height = `${tPos.centerYPct}%`;
    frag.appendChild(beam);

    const impact = document.createElement('div');
    impact.className = 'laser-impact-burst';
    impact.style.left = `${tPos.leftPct}%`;
    impact.style.top = `${tPos.topPct}%`;
    frag.appendChild(impact);

    // Also tag the piece DOM node on the board so it shakes & vaporizes!
    if (dom.board) {
      const victimSqEl = dom.board.querySelector(
        `.square[data-r="${activeEvent.laserTargetSq.r}"][data-c="${activeEvent.laserTargetSq.c}"]`
      );
      if (victimSqEl) {
        victimSqEl.classList.add('laser-vaporizing');
      }
    }
    hasElements = true;
  }

  // 4. Exposed King Mandatory Capture Warning Ring (Rule 4)
  if (viewingLive && phase === 'idle' && gameState.status === 'playing') {
    const kCaps = getLaserKingCaptureMoves(gameState, gameState.turn);
    if (kCaps.length > 0) {
      const enemy = gameState.turn === 'w' ? 'b' : 'w';
      const ekSq = findKingSquareOnBoard(gameState.board, enemy);
      if (ekSq) {
        const kPos = laserSquareToBoardPct(ekSq);
        const warnRing = document.createElement('div');
        warnRing.className = 'laser-exposed-king-ring';
        warnRing.style.left = `${kPos.leftPct}%`;
        warnRing.style.top = `${kPos.topPct}%`;
        frag.appendChild(warnRing);
        hasElements = true;
      }
    }
  }

  dom.laserVfxLayer.replaceChildren(frag);
  dom.laserVfxLayer.classList.toggle('hidden', !hasElements);
}

function renderLaserSideCard(laserMeta, sideColor, isBottomSide) {
  const side = laserMeta[sideColor] || createInitialLaserSideMeta();
  const activeTurn =
    gameState.status === 'playing' &&
    gameState.turn === sideColor &&
    isViewingLive() &&
    (laserMeta.phase || 'idle') === 'idle';

  const card = document.createElement('div');
  card.className =
    'laser-side-card' +
    (sideColor === 'b' ? ' is-black' : ' is-white') +
    (activeTurn ? ' active-turn' : '') +
    (side.shield > 0 ? ' has-shield' : '') +
    (isBottomSide ? ' is-bottom' : ' is-top');

  const head = document.createElement('div');
  head.className = 'laser-side-head';

  const nameWrap = document.createElement('div');
  nameWrap.className = 'laser-side-identity';

  const swatch = document.createElement('span');
  swatch.className = `laser-swatch ${sideColor === 'w' ? 'white' : 'black'}`;

  const nameSpan = document.createElement('span');
  nameSpan.className = 'laser-side-name';
  if (net.mode === 'online' || net.mode === 'bot') {
    nameSpan.textContent = sideColor === net.myColor ? 'You' : net.peerName || 'Opponent';
  } else {
    nameSpan.textContent = sideColor === 'w' ? 'White' : 'Black';
  }
  nameWrap.append(swatch, nameSpan);

  const shieldBadge = document.createElement('span');
  shieldBadge.className = 'laser-shield-pill' + (side.shield > 0 ? ' active' : '');
  shieldBadge.title =
    side.shield > 0
      ? `Shield Protection: ${side.shield} turn${side.shield === 1 ? '' : 's'} left`
      : 'No Shield (play Brilliant +2 or Great +1 to earn)';
  shieldBadge.appendChild(buildLaserShieldIcon(side.shield > 0));
  const shieldTxt = document.createElement('span');
  shieldTxt.textContent = side.shield > 0 ? `${side.shield}` : '0';
  shieldBadge.appendChild(shieldTxt);

  head.append(nameWrap, shieldBadge);
  card.appendChild(head);

  const benchRow = document.createElement('div');
  benchRow.className = 'laser-bench-row';

  const benchLbl = document.createElement('span');
  benchLbl.className = 'laser-bench-label';
  benchLbl.textContent = 'Target';

  const benchVal = document.createElement('span');
  benchVal.className = 'laser-bench-val';

  if (side.benchmarkTier === null) {
    benchVal.textContent = 'Move 1 Safe';
    benchVal.classList.add('is-safe');
  } else {
    const info = getLaserClassificationInfo(side.benchmarkLabel || 'good');
    benchVal.appendChild(buildLaserBadgeSvg(info.key, 15));
    const txt = document.createElement('span');
    txt.textContent = `T${side.benchmarkTier} ${info.label}`;
    benchVal.appendChild(txt);
    benchVal.style.borderColor = info.bg;
  }

  benchRow.append(benchLbl, benchVal);
  card.appendChild(benchRow);

  return card;
}

function renderLaserHud() {
  const isLaser = Boolean(getVariantDef(gameState).laserChess);
  const showHud =
    isLaser &&
    net.mode !== 'editor' &&
    net.mode !== 'setup' &&
    net.mode !== 'bot_setup' &&
    net.mode !== 'waiting' &&
    net.mode !== 'joining';

  if (typeof document !== 'undefined' && document.body && document.body.classList) {
    document.body.classList.toggle('laser-mode', showHud);
  }

  renderLaserBoardOverlays();

  if (!dom.laserHud) return;
  dom.laserHud.classList.toggle('hidden', !showHud);
  if (!showHud) return;

  const viewingLive = isViewingLive();
  const displayFrame = getDisplayedFrame();
  const laserMeta =
    viewingLive
      ? gameState.laser || createInitialLaserMeta()
      : displayFrame?.laser || createInitialLaserMeta();

  const phase = viewingLive ? laserMeta.phase || 'idle' : 'idle';
  const lastEvent = laserMeta.lastEvent || null;
  const exposedKing =
    viewingLive &&
    phase === 'idle' &&
    gameState.status === 'playing' &&
    getLaserKingCaptureMoves(gameState, gameState.turn).length > 0;

  if (dom.laserPhaseBadge) {
    dom.laserPhaseBadge.className = 'laser-phase-badge';
    if (exposedKing) {
      dom.laserPhaseBadge.textContent = 'Capture King!';
      dom.laserPhaseBadge.classList.add('is-danger');
    } else if (phase === 'grading') {
      dom.laserPhaseBadge.textContent = 'Grading...';
      dom.laserPhaseBadge.classList.add('is-grading');
    } else if (phase === 'lasering') {
      dom.laserPhaseBadge.textContent = 'LASER!';
      dom.laserPhaseBadge.classList.add('is-danger');
    } else if (phase === 'revealing' && lastEvent?.shieldUsed) {
      dom.laserPhaseBadge.textContent = 'Shielded';
      dom.laserPhaseBadge.classList.add('is-shield');
    } else if (phase === 'revealing' && lastEvent) {
      dom.laserPhaseBadge.textContent = lastEvent.label;
      dom.laserPhaseBadge.classList.add(lastEvent.lasered ? 'is-danger' : 'is-ok');
    } else {
      dom.laserPhaseBadge.textContent = 'SF19 Max';
    }
  }

  if (dom.laserSides) {
    const topColor = boardFlipped ? 'w' : 'b';
    const bottomColor = boardFlipped ? 'b' : 'w';
    dom.laserSides.replaceChildren(
      renderLaserSideCard(laserMeta, topColor, false),
      renderLaserSideCard(laserMeta, bottomColor, true)
    );
  }

  if (dom.laserEventBanner) {
    dom.laserEventBanner.className = 'laser-event-banner';
    if (exposedKing) {
      dom.laserEventBanner.textContent = 'Exposed King! Capture it now or your King gets lasered!';
      dom.laserEventBanner.classList.add('is-danger');
    } else if (phase === 'grading') {
      dom.laserEventBanner.textContent = 'Stockfish grading move (clocks paused)...';
      dom.laserEventBanner.classList.add('is-grading');
    } else if (lastEvent) {
      const who = lastEvent.moverColor === 'w' ? 'White' : 'Black';
      if (lastEvent.reason === 'missed_king_capture') {
        dom.laserEventBanner.textContent = `${who} missed King capture - King lasered!`;
        dom.laserEventBanner.classList.add('is-danger');
      } else if (lastEvent.reason === 'king_capture') {
        dom.laserEventBanner.textContent = `${who} captured the exposed King!`;
        dom.laserEventBanner.classList.add('is-ok');
      } else if (lastEvent.reason === 'checkmate') {
        dom.laserEventBanner.textContent = `${who} delivered Checkmate!`;
        dom.laserEventBanner.classList.add('is-ok');
      } else if (lastEvent.lasered) {
        dom.laserEventBanner.textContent = `${who}: ${lastEvent.label} (T${lastEvent.prevTier}->T${lastEvent.tier}) - LASERED!`;
        dom.laserEventBanner.classList.add('is-danger');
      } else if (lastEvent.shieldUsed) {
        dom.laserEventBanner.textContent = `${who}: ${lastEvent.label} - Shield saved piece (${lastEvent.shieldAfter} left)`;
        dom.laserEventBanner.classList.add('is-shield');
      } else if (lastEvent.shieldEarned > 0) {
        dom.laserEventBanner.textContent = `${who}: ${lastEvent.label}! +${lastEvent.shieldEarned} Shield`;
        dom.laserEventBanner.classList.add('is-shield');
      } else if (lastEvent.reason === 'move_1') {
        dom.laserEventBanner.textContent = `${who} Move 1: ${lastEvent.label} (sets T${lastEvent.tier} benchmark)`;
      } else {
        dom.laserEventBanner.textContent = `${who}: ${lastEvent.label} (T${lastEvent.tier} - Safe)`;
      }
    } else {
      dom.laserEventBanner.textContent = 'Match or beat your previous move tier to stay safe.';
    }
  }
}
