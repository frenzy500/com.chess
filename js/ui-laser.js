/* Laser Chess Live HUD, Coach Dual Eye-Laser System & Chess.com Classification Badges */
'use strict';

const COACH_ASSET_QUERY = '?v=20261214d';
const COACH_FUNNY_HOLD_MS = 1000;
const COACH_MISSED_KING_LINE = 'what the fuck are you doing';
const COACH_DRAW_CLASH_DURATIONS = Object.freeze({
  chargeMs: 420,
  clashMs: 2200,
  explodeMs: 850,
  annihilateOffsetMs: 140
});

const LASER_COACHES = Object.freeze({
  w: Object.freeze({
    id: 'levy',
    name: 'Levy',
    normalSrc: 'assets/coaches/levy-normal.png' + COACH_ASSET_QUERY,
    laserSrc: 'assets/coaches/levy-laser.png' + COACH_ASSET_QUERY,
    clashOuter: '#ff1a1a',
    clashMid: '#ff4b2b',
    eyes: Object.freeze([
      Object.freeze({ x: 0.398, y: 0.418 }),
      Object.freeze({ x: 0.586, y: 0.414 })
    ])
  }),
  b: Object.freeze({
    id: 'mittens',
    name: 'Mittens',
    normalSrc: 'assets/coaches/mittens-normal.png' + COACH_ASSET_QUERY,
    laserSrc: 'assets/coaches/mittens-laser.png' + COACH_ASSET_QUERY,
    clashOuter: '#c026ff',
    clashMid: '#ff2e93',
    eyes: Object.freeze([
      Object.freeze({ x: 0.342, y: 0.369 }),
      Object.freeze({ x: 0.658, y: 0.362 })
    ])
  })
});

const coachLaserVisual = {
  preloaded: false,
  angryColor: null,      // 'w' | 'b' during pre-laser angry staredown (missed King capture)
  speechColor: null,     // 'w' | 'b' showing coach speech bubble
  speechText: '',
  firingColor: null,     // 'w' | 'b' while single-piece dual eye-lasers are firing
  firingTargetSq: null,  // { r, c } target square being lasered
  holdColor: null,       // 'w' | 'b' during 1.0s post-fire funny face hold
  holdTimer: null,
  catchupTimer: null,    // Local catch-up beam timer if Guest missed 'lasering' packet
  catchupActive: false,
  lastFiredPly: 0,       // Highest ply whose coach laser beam already fired visually
  replayFlashPly: null,  // Briefly flashes scorch burst when stepping forward onto a lasered move
  permanentColor: null,  // 'w' | 'b' locked on game-over if a King was lasered
  lastBeamKey: '',
  // Anime Draw Beam-Clash state
  drawClashKey: null,
  drawClashPhase: 'idle', // 'idle' | 'charge' | 'clash' | 'explode' | 'aftermath'
  drawClashStartMs: 0,
  drawClashRafId: null,
  drawClashExplodedSfx: false,
  annihilated: false
};

function isLaserDrawStatus(status) {
  return (
    status === 'stalemate' ||
    status === 'draw_repetition' ||
    status === 'draw_50' ||
    status === 'draw_material' ||
    status === 'draw_agreement'
  );
}

function preloadLaserCoachAssets() {
  if (coachLaserVisual.preloaded || typeof Image !== 'function') return;
  coachLaserVisual.preloaded = true;
  for (const side of ['w', 'b']) {
    const coach = LASER_COACHES[side];
    const imgNorm = new Image();
    imgNorm.src = coach.normalSrc;
    const imgLaser = new Image();
    imgLaser.src = coach.laserSrc;
  }
}

function cancelCoachDrawClashAnimation() {
  if (coachLaserVisual.drawClashRafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(coachLaserVisual.drawClashRafId);
  }
  coachLaserVisual.drawClashRafId = null;
  if (dom.boardShell) {
    dom.boardShell.classList.remove('laser-clash-shake', 'laser-clash-shake-intense');
  }
}

function resetCoachLaserVisuals() {
  if (coachLaserVisual.holdTimer) {
    clearTimeout(coachLaserVisual.holdTimer);
    coachLaserVisual.holdTimer = null;
  }
  if (coachLaserVisual.catchupTimer) {
    clearTimeout(coachLaserVisual.catchupTimer);
    coachLaserVisual.catchupTimer = null;
  }
  cancelCoachDrawClashAnimation();
  coachLaserVisual.angryColor = null;
  coachLaserVisual.speechColor = null;
  coachLaserVisual.speechText = '';
  coachLaserVisual.firingColor = null;
  coachLaserVisual.firingTargetSq = null;
  coachLaserVisual.holdColor = null;
  coachLaserVisual.catchupActive = false;
  coachLaserVisual.lastFiredPly = 0;
  coachLaserVisual.replayFlashPly = null;
  coachLaserVisual.permanentColor = null;
  coachLaserVisual.lastBeamKey = '';
  coachLaserVisual.drawClashKey = null;
  coachLaserVisual.drawClashPhase = 'idle';
  coachLaserVisual.drawClashStartMs = 0;
  coachLaserVisual.drawClashExplodedSfx = false;
  coachLaserVisual.annihilated = false;

  if (dom.coachLaserOverlay) {
    dom.coachLaserOverlay.replaceChildren();
    dom.coachLaserOverlay.classList.remove('is-active');
    dom.coachLaserOverlay.classList.add('hidden');
  }
  if (dom.boardShell) {
    dom.boardShell.classList.remove(
      'laser-clash-shake',
      'laser-clash-shake-intense',
      'laser-hit-shake',
      'laser-annihilated'
    );
  }
  for (const card of [dom.topCoachCard, dom.bottomCoachCard]) {
    if (card) card.classList.remove('is-triggered', 'is-angry', 'is-firing', 'is-charging', 'is-clashing', 'is-ko');
  }
  for (const bubble of [dom.topCoachBubble, dom.bottomCoachBubble]) {
    if (bubble) {
      bubble.textContent = '';
      bubble.classList.add('hidden');
    }
  }
}

function getCoachAvatarStateForSide(sideColor) {
  if (coachLaserVisual.annihilated) return 'ko';
  if (coachLaserVisual.drawClashPhase === 'charge') return 'charging';
  if (coachLaserVisual.drawClashPhase === 'clash' || coachLaserVisual.drawClashPhase === 'explode') {
    return 'clashing';
  }
  if (coachLaserVisual.firingColor === sideColor) return 'firing';
  if (coachLaserVisual.angryColor === sideColor) return 'angry';
  if (coachLaserVisual.permanentColor === sideColor || coachLaserVisual.holdColor === sideColor) {
    return 'triggered';
  }
  return 'normal';
}

function computeCoachLaserGeometry(coachRect, sqRect, sideColor) {
  const coach = LASER_COACHES[sideColor] || LASER_COACHES.w;
  if (!coachRect || !sqRect || coachRect.width <= 0 || coachRect.height <= 0 || sqRect.width <= 0 || sqRect.height <= 0) {
    return null;
  }
  return {
    eye1: {
      x: coachRect.left + coachRect.width * coach.eyes[0].x,
      y: coachRect.top + coachRect.height * coach.eyes[0].y
    },
    eye2: {
      x: coachRect.left + coachRect.width * coach.eyes[1].x,
      y: coachRect.top + coachRect.height * coach.eyes[1].y
    },
    target: {
      x: sqRect.left + sqRect.width * 0.5,
      y: sqRect.top + sqRect.height * 0.5
    },
    sqSize: Math.min(sqRect.width, sqRect.height)
  };
}

function getCoachEyesFromRect(rect, sideColor) {
  const coach = LASER_COACHES[sideColor] || LASER_COACHES.w;
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  return [
    { x: rect.left + rect.width * coach.eyes[0].x, y: rect.top + rect.height * coach.eyes[0].y },
    { x: rect.left + rect.width * coach.eyes[1].x, y: rect.top + rect.height * coach.eyes[1].y }
  ];
}

function buildJaggedBoltPath(x1, y1, x2, y2, segments, jitter, seed) {
  let d = `M ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  for (let i = 1; i < segments; i++) {
    const t = i / segments;
    const h = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
    const rand = (h - Math.floor(h)) * 2 - 1;
    const offset = rand * jitter * (1 - Math.abs(t - 0.5));
    const px = x1 + dx * t + nx * offset;
    const py = y1 + dy * t + ny * offset;
    d += ` L ${px.toFixed(1)} ${py.toFixed(1)}`;
  }
  d += ` L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  return d;
}

function renderCoachDrawClashFrame(elapsedMs) {
  const overlay = dom.coachLaserOverlay;
  if (!overlay || !dom.board || !dom.topCoachImg || !dom.bottomCoachImg) return;

  const { chargeMs, clashMs, explodeMs, annihilateOffsetMs } = COACH_DRAW_CLASH_DURATIONS;
  const clashEndMs = chargeMs + clashMs;
  const totalMs = clashEndMs + explodeMs;

  if (
    typeof dom.topCoachImg.getBoundingClientRect !== 'function' ||
    typeof dom.bottomCoachImg.getBoundingClientRect !== 'function' ||
    typeof dom.board.getBoundingClientRect !== 'function'
  ) {
    return;
  }

  const topColor = boardFlipped ? 'w' : 'b';
  const bottomColor = boardFlipped ? 'b' : 'w';
  const topCoach = LASER_COACHES[topColor];
  const bottomCoach = LASER_COACHES[bottomColor];
  const topEyes = getCoachEyesFromRect(dom.topCoachImg.getBoundingClientRect(), topColor);
  const bottomEyes = getCoachEyesFromRect(dom.bottomCoachImg.getBoundingClientRect(), bottomColor);
  const boardRect = dom.board.getBoundingClientRect();

  if (!topEyes || !bottomEyes || boardRect.width <= 0) return;

  const vw = (typeof window !== 'undefined' && window.innerWidth) || 1280;
  const vh = (typeof window !== 'undefined' && window.innerHeight) || 800;
  const cx = boardRect.left + boardRect.width * 0.5;
  const cy = boardRect.top + boardRect.height * 0.5;
  const boardSize = Math.min(boardRect.width, boardRect.height);

  const svgNs = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs) => {
    const n = document.createElementNS(svgNs, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  };

  overlay.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  overlay.setAttribute('width', String(vw));
  overlay.setAttribute('height', String(vh));
  overlay.classList.remove('is-active');

  const frag = document.createDocumentFragment();
  const defs = mk('defs', {});

  const blur = mk('filter', {
    id: 'clash-beam-blur',
    x: '-45%',
    y: '-45%',
    width: '190%',
    height: '190%'
  });
  blur.appendChild(mk('feGaussianBlur', { stdDeviation: '6.5' }));
  defs.appendChild(blur);

  const orbGrad = mk('radialGradient', { id: 'clash-orb-grad' });
  orbGrad.appendChild(mk('stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': '1' }));
  orbGrad.appendChild(mk('stop', { offset: '30%', 'stop-color': '#fff4cc', 'stop-opacity': '0.98' }));
  orbGrad.appendChild(mk('stop', { offset: '58%', 'stop-color': '#ff2b4a', 'stop-opacity': '0.9' }));
  orbGrad.appendChild(mk('stop', { offset: '84%', 'stop-color': '#b829ff', 'stop-opacity': '0.45' }));
  orbGrad.appendChild(mk('stop', { offset: '100%', 'stop-color': '#ff0000', 'stop-opacity': '0' }));
  defs.appendChild(orbGrad);

  const blastGrad = mk('radialGradient', { id: 'clash-blast-grad' });
  blastGrad.appendChild(mk('stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': '1' }));
  blastGrad.appendChild(mk('stop', { offset: '35%', 'stop-color': '#fff0c2', 'stop-opacity': '0.98' }));
  blastGrad.appendChild(mk('stop', { offset: '62%', 'stop-color': '#ff4d1a', 'stop-opacity': '0.92' }));
  blastGrad.appendChild(mk('stop', { offset: '84%', 'stop-color': '#c81dff', 'stop-opacity': '0.52' }));
  blastGrad.appendChild(mk('stop', { offset: '100%', 'stop-color': '#ff0000', 'stop-opacity': '0' }));
  defs.appendChild(blastGrad);

  frag.appendChild(defs);

  if (elapsedMs < chargeMs) {
    // PHASE 1: Staredown & Eye Power-Up Charge!
    const p = Math.max(0, Math.min(1, elapsedMs / chargeMs));
    const ringR = 26 * (1 - p * 0.68);
    const flareR = 4 + p * 12;

    for (const [eyes, coach] of [
      [topEyes, topCoach],
      [bottomEyes, bottomCoach]
    ]) {
      for (const eye of eyes) {
        frag.appendChild(
          mk('circle', {
            cx: eye.x.toFixed(1),
            cy: eye.y.toFixed(1),
            r: ringR.toFixed(1),
            fill: 'none',
            stroke: coach.clashOuter,
            'stroke-width': '2.4',
            opacity: (0.35 + p * 0.65).toFixed(2)
          })
        );
        frag.appendChild(
          mk('circle', {
            cx: eye.x.toFixed(1),
            cy: eye.y.toFixed(1),
            r: flareR.toFixed(1),
            fill: coach.clashOuter,
            opacity: (0.45 + p * 0.55).toFixed(2),
            filter: 'url(#clash-beam-blur)'
          })
        );
        frag.appendChild(
          mk('circle', {
            cx: eye.x.toFixed(1),
            cy: eye.y.toFixed(1),
            r: (2.2 + p * 3.4).toFixed(1),
            fill: '#ffffff'
          })
        );
      }
    }
  } else if (elapsedMs < clashEndMs) {
    // PHASE 2: Anime Beam Struggle Tug-of-War in the Center of the Board!
    const u = Math.max(0, Math.min(1, (elapsedMs - chargeMs) / clashMs));
    // Tug-of-war oscillation: one coach pushes, other surges back, then high-frequency strain!
    const macroWave = Math.sin(u * Math.PI * 2.45) * 0.21 * (1 - u * 0.35);
    const microStrain = Math.sin(u * Math.PI * 19) * (0.025 + u * 0.032);
    const swayX = Math.cos(u * Math.PI * 11) * (6 + u * 10);
    const clashX = cx + swayX;
    const clashY = cy + (macroWave + microStrain) * boardSize;

    const beamPulse = 1 + Math.sin(elapsedMs * 0.055) * 0.16;
    const outerW = (17 + u * 8) * beamPulse;
    const midW = (9.5 + u * 4.5) * beamPulse;
    const coreW = (4.5 + u * 2.2) * beamPulse;

    const drawPair = (eyes, coach) => {
      for (const eye of eyes) {
        frag.appendChild(
          mk('line', {
            x1: eye.x.toFixed(1),
            y1: eye.y.toFixed(1),
            x2: clashX.toFixed(1),
            y2: clashY.toFixed(1),
            stroke: coach.clashOuter,
            'stroke-width': outerW.toFixed(1),
            'stroke-linecap': 'round',
            opacity: '0.92',
            filter: 'url(#clash-beam-blur)'
          })
        );
        frag.appendChild(
          mk('line', {
            x1: eye.x.toFixed(1),
            y1: eye.y.toFixed(1),
            x2: clashX.toFixed(1),
            y2: clashY.toFixed(1),
            stroke: coach.clashMid,
            'stroke-width': midW.toFixed(1),
            'stroke-linecap': 'round',
            opacity: '0.96'
          })
        );
        frag.appendChild(
          mk('line', {
            x1: eye.x.toFixed(1),
            y1: eye.y.toFixed(1),
            x2: clashX.toFixed(1),
            y2: clashY.toFixed(1),
            stroke: '#ffffff',
            'stroke-width': coreW.toFixed(1),
            'stroke-linecap': 'round'
          })
        );
      }
      for (const eye of eyes) {
        frag.appendChild(
          mk('circle', {
            cx: eye.x.toFixed(1),
            cy: eye.y.toFixed(1),
            r: (11 + u * 5).toFixed(1),
            fill: coach.clashOuter,
            opacity: '0.88',
            filter: 'url(#clash-beam-blur)'
          })
        );
        frag.appendChild(
          mk('circle', {
            cx: eye.x.toFixed(1),
            cy: eye.y.toFixed(1),
            r: (4.2 + u * 1.4).toFixed(1),
            fill: '#ffffff'
          })
        );
      }
    };

    drawPair(topEyes, topCoach);
    drawPair(bottomEyes, bottomCoach);

    // Expanding shockwave rings pulsing off the clash point
    const ringPhase1 = (elapsedMs % 420) / 420;
    const ringPhase2 = ((elapsedMs + 210) % 420) / 420;
    for (const rp of [ringPhase1, ringPhase2]) {
      const rr = (26 + u * 30) + rp * (boardSize * 0.34);
      frag.appendChild(
        mk('circle', {
          cx: clashX.toFixed(1),
          cy: clashY.toFixed(1),
          r: rr.toFixed(1),
          fill: 'none',
          stroke: rp < 0.5 ? '#ffffff' : '#ff4060',
          'stroke-width': (3.6 * (1 - rp) + 0.8).toFixed(1),
          opacity: ((1 - rp) * (0.45 + u * 0.45)).toFixed(2)
        })
      );
    }

    // Swelling white-hot anime clash sphere
    const orbR = (34 + u * 58) * (1 + Math.sin(elapsedMs * 0.08) * 0.12);
    frag.appendChild(
      mk('circle', {
        cx: clashX.toFixed(1),
        cy: clashY.toFixed(1),
        r: (orbR * 1.38).toFixed(1),
        fill: 'url(#clash-orb-grad)'
      })
    );
    frag.appendChild(
      mk('circle', {
        cx: clashX.toFixed(1),
        cy: clashY.toFixed(1),
        r: (orbR * 0.52).toFixed(1),
        fill: '#ffffff',
        opacity: '0.98'
      })
    );

    // 10 jagged crackling anime lightning arcs radiating out from clash center
    const tickSeed = Math.floor(elapsedMs / 42);
    const boltCount = 10;
    for (let b = 0; b < boltCount; b++) {
      const ang = (b / boltCount) * Math.PI * 2 + Math.sin(tickSeed * 3.1 + b) * 0.45;
      const reach = orbR * (1.25 + ((b * 37 + tickSeed * 13) % 10) * 0.14) + u * 45;
      const bx2 = clashX + Math.cos(ang) * reach;
      const by2 = clashY + Math.sin(ang) * reach;
      const d = buildJaggedBoltPath(clashX, clashY, bx2, by2, 5, 16 + u * 14, tickSeed * 17 + b * 5);
      frag.appendChild(
        mk('path', {
          d,
          fill: 'none',
          stroke: b % 2 === 0 ? topCoach.clashOuter : bottomCoach.clashOuter,
          'stroke-width': '4.4',
          'stroke-linecap': 'round',
          opacity: '0.82',
          filter: 'url(#clash-beam-blur)'
        })
      );
      frag.appendChild(
        mk('path', {
          d,
          fill: 'none',
          stroke: '#ffffff',
          'stroke-width': '1.9',
          'stroke-linecap': 'round',
          opacity: '0.95'
        })
      );
    }
  } else {
    // PHASE 3: CRITICAL OVERLOAD SUPER-EXPLOSION!
    const expElapsed = elapsedMs - clashEndMs;
    const e = Math.max(0, Math.min(1, expElapsed / explodeMs));
    const fadeOut = e < 0.22 ? 1 : Math.max(0, 1 - (e - 0.22) / 0.78);
    const blastR = boardSize * (0.28 + Math.pow(e, 0.48) * 0.92);

    // Massive expanding plasma fireball
    frag.appendChild(
      mk('circle', {
        cx: cx.toFixed(1),
        cy: cy.toFixed(1),
        r: blastR.toFixed(1),
        fill: 'url(#clash-blast-grad)',
        opacity: fadeOut.toFixed(3)
      })
    );

    // Expanding double shockwave rings
    frag.appendChild(
      mk('circle', {
        cx: cx.toFixed(1),
        cy: cy.toFixed(1),
        r: (blastR * 1.12).toFixed(1),
        fill: 'none',
        stroke: '#ffffff',
        'stroke-width': (12 * (1 - e) + 2).toFixed(1),
        opacity: (fadeOut * 0.92).toFixed(3)
      })
    );
    frag.appendChild(
      mk('circle', {
        cx: cx.toFixed(1),
        cy: cy.toFixed(1),
        r: (blastR * 0.82).toFixed(1),
        fill: 'none',
        stroke: '#ff3b3b',
        'stroke-width': (18 * (1 - e) + 3).toFixed(1),
        opacity: (fadeOut * 0.85).toFixed(3),
        filter: 'url(#clash-beam-blur)'
      })
    );

    // 18 radial blast rays flying outward
    const rayCount = 18;
    for (let i = 0; i < rayCount; i++) {
      const ang = (i / rayCount) * Math.PI * 2 + 0.14;
      const inner = blastR * (0.18 + e * 0.35);
      const outer = blastR * (0.95 + (i % 3) * 0.16);
      frag.appendChild(
        mk('line', {
          x1: (cx + Math.cos(ang) * inner).toFixed(1),
          y1: (cy + Math.sin(ang) * inner).toFixed(1),
          x2: (cx + Math.cos(ang) * outer).toFixed(1),
          y2: (cy + Math.sin(ang) * outer).toFixed(1),
          stroke: i % 2 === 0 ? '#ffffff' : '#ffcf5c',
          'stroke-width': ((5.5 - e * 3.8) + (i % 2)).toFixed(1),
          'stroke-linecap': 'round',
          opacity: (fadeOut * 0.9).toFixed(3)
        })
      );
    }

    // Smooth full-viewport blinding white-out flash peaking right as everything vaporizes
    if (e < 0.44) {
      const flashOp = e < 0.14 ? e / 0.14 : Math.max(0, 1 - (e - 0.14) / 0.3);
      frag.appendChild(
        mk('rect', {
          x: '0',
          y: '0',
          width: String(vw),
          height: String(vh),
          fill: '#ffffff',
          opacity: (flashOp * 0.78).toFixed(3)
        })
      );
    }

    // Trigger Total Annihilation right inside the white-out peak!
    if (expElapsed >= annihilateOffsetMs && !coachLaserVisual.annihilated) {
      coachLaserVisual.annihilated = true;
      if (dom.boardShell) {
        dom.boardShell.classList.remove('laser-clash-shake', 'laser-clash-shake-intense');
        dom.boardShell.classList.add('laser-annihilated');
      }
      renderCoachAvatars(true);
      renderLaserBoardOverlays();
    }
  }

  overlay.replaceChildren(frag);
  overlay.classList.remove('hidden');

  if (elapsedMs >= totalMs) {
    coachLaserVisual.drawClashPhase = 'aftermath';
    cancelCoachDrawClashAnimation();
    overlay.replaceChildren();
    overlay.classList.add('hidden');
  }
}

function startCoachDrawClashSequence(drawKey) {
  if (coachLaserVisual.holdTimer) {
    clearTimeout(coachLaserVisual.holdTimer);
    coachLaserVisual.holdTimer = null;
  }
  cancelCoachDrawClashAnimation();

  coachLaserVisual.firingColor = null;
  coachLaserVisual.firingTargetSq = null;
  coachLaserVisual.holdColor = null;
  coachLaserVisual.permanentColor = null;
  coachLaserVisual.drawClashKey = drawKey;
  coachLaserVisual.drawClashPhase = 'charge';
  coachLaserVisual.drawClashStartMs = getNowPerf();
  coachLaserVisual.drawClashExplodedSfx = false;
  coachLaserVisual.annihilated = false;

  if (dom.boardShell) {
    dom.boardShell.classList.remove('laser-annihilated');
  }

  playSound('laserClash');
  renderCoachAvatars(true);

  if (typeof requestAnimationFrame !== 'function') {
    coachLaserVisual.drawClashPhase = 'aftermath';
    coachLaserVisual.annihilated = true;
    return;
  }

  const { chargeMs, clashMs, explodeMs } = COACH_DRAW_CLASH_DURATIONS;
  const clashEndMs = chargeMs + clashMs;
  const totalMs = clashEndMs + explodeMs;

  const step = () => {
    if (coachLaserVisual.drawClashKey !== drawKey) return;
    const elapsed = Math.max(0, getNowPerf() - coachLaserVisual.drawClashStartMs);

    const prevPhase = coachLaserVisual.drawClashPhase;
    let nextPhase = 'charge';
    if (elapsed >= totalMs) nextPhase = 'aftermath';
    else if (elapsed >= clashEndMs) nextPhase = 'explode';
    else if (elapsed >= chargeMs) nextPhase = 'clash';

    if (nextPhase !== prevPhase) {
      coachLaserVisual.drawClashPhase = nextPhase;
      if (nextPhase === 'clash') {
        if (dom.boardShell) dom.boardShell.classList.add('laser-clash-shake');
        renderCoachAvatars(true);
      } else if (nextPhase === 'explode') {
        if (!coachLaserVisual.drawClashExplodedSfx) {
          coachLaserVisual.drawClashExplodedSfx = true;
          playSound('laserExplosion');
        }
        if (dom.boardShell) {
          dom.boardShell.classList.remove('laser-clash-shake');
          dom.boardShell.classList.add('laser-clash-shake-intense');
        }
        renderCoachAvatars(true);
      }
    } else if (nextPhase === 'clash' && elapsed >= chargeMs + clashMs * 0.58 && dom.boardShell) {
      dom.boardShell.classList.remove('laser-clash-shake');
      dom.boardShell.classList.add('laser-clash-shake-intense');
    }

    renderCoachDrawClashFrame(elapsed);

    if (coachLaserVisual.drawClashPhase !== 'aftermath' && coachLaserVisual.drawClashKey === drawKey) {
      coachLaserVisual.drawClashRafId = requestAnimationFrame(step);
    } else {
      coachLaserVisual.drawClashRafId = null;
    }
  };

  coachLaserVisual.drawClashRafId = requestAnimationFrame(step);
}

function syncCoachLaserStateFromGame(showHud) {
  if (!showHud) {
    resetCoachLaserVisuals();
    return;
  }
  preloadLaserCoachAssets();

  const viewingLive = isViewingLive();
  const liveLaser = gameState.laser || createInitialLaserMeta();
  const phase = viewingLive ? liveLaser.phase || 'idle' : 'idle';
  const ev = liveLaser.lastEvent || null;

  // Toggle live board annihilation CSS off when browsing replay history (< / >)
  if (dom.boardShell) {
    dom.boardShell.classList.toggle('laser-annihilated', Boolean(viewingLive && coachLaserVisual.annihilated));
  }

  // Trigger Epic Anime Draw Beam-Clash whenever a Laser Chess match settles into ANY Draw!
  if (viewingLive && phase === 'idle' && isLaserDrawStatus(gameState.status)) {
    const drawKey = `${net.currentMatchId || 'local'}:${gameState.moveHistory.length}:${gameState.status}`;
    if (coachLaserVisual.drawClashKey !== drawKey) {
      startCoachDrawClashSequence(drawKey);
    }
    return;
  }

  // If a new match started after a draw clash, clear the clash state cleanly
  if (gameState.status === 'playing' && coachLaserVisual.drawClashKey !== null) {
    resetCoachLaserVisuals();
  }

  // Missed King Capture: Angry staredown + speech bubble beat BEFORE lasering the King!
  if (viewingLive && phase === 'revealing' && ev?.reason === 'missed_king_capture' && ev.moverColor) {
    if (coachLaserVisual.holdTimer) {
      clearTimeout(coachLaserVisual.holdTimer);
      coachLaserVisual.holdTimer = null;
    }
    coachLaserVisual.angryColor = ev.moverColor;
    coachLaserVisual.speechColor = ev.moverColor;
    coachLaserVisual.speechText = COACH_MISSED_KING_LINE;
    coachLaserVisual.firingColor = null;
    coachLaserVisual.firingTargetSq = null;
    coachLaserVisual.holdColor = ev.moverColor;
    coachLaserVisual.permanentColor = null;
    return;
  }

  if (viewingLive && phase === 'lasering' && ev?.lasered && ev.laserTargetSq) {
    if (coachLaserVisual.holdTimer) {
      clearTimeout(coachLaserVisual.holdTimer);
      coachLaserVisual.holdTimer = null;
    }
    if (coachLaserVisual.catchupTimer) {
      clearTimeout(coachLaserVisual.catchupTimer);
      coachLaserVisual.catchupTimer = null;
    }
    coachLaserVisual.catchupActive = false;
    coachLaserVisual.angryColor = null;
    coachLaserVisual.firingColor = ev.moverColor;
    coachLaserVisual.firingTargetSq = { r: ev.laserTargetSq.r, c: ev.laserTargetSq.c };
    coachLaserVisual.lastFiredPly = Math.max(coachLaserVisual.lastFiredPly, ev.ply || gameState.moveHistory.length);
    coachLaserVisual.holdColor = ev.moverColor;
    coachLaserVisual.permanentColor = null;
    if (dom.boardShell) {
      dom.boardShell.classList.add('laser-hit-shake');
    }
    if (ev.reason === 'missed_king_capture') {
      coachLaserVisual.speechColor = ev.moverColor;
      coachLaserVisual.speechText = COACH_MISSED_KING_LINE;
    } else {
      coachLaserVisual.speechColor = null;
      coachLaserVisual.speechText = '';
    }
    return;
  }

  // Catch-up beam for online Guest (or skipped 'lasering' frame): if a lasered move settled directly to 'idle'
  // without ever firing visually on this client, play a 480ms non-blocking Coach Eye-Laser right now!
  if (
    viewingLive &&
    phase === 'idle' &&
    ev?.lasered &&
    ev.laserTargetSq &&
    ev.moverColor &&
    (ev.ply || 0) > coachLaserVisual.lastFiredPly &&
    (ev.ply || 0) === gameState.moveHistory.length &&
    !coachLaserVisual.catchupActive
  ) {
    coachLaserVisual.lastFiredPly = ev.ply || gameState.moveHistory.length;
    coachLaserVisual.catchupActive = true;
    coachLaserVisual.angryColor = null;
    coachLaserVisual.firingColor = ev.moverColor;
    coachLaserVisual.firingTargetSq = { r: ev.laserTargetSq.r, c: ev.laserTargetSq.c };
    coachLaserVisual.holdColor = ev.moverColor;
    if (dom.boardShell) {
      dom.boardShell.classList.add('laser-hit-shake');
    }
    playSound('laserFire');
    if (coachLaserVisual.catchupTimer) clearTimeout(coachLaserVisual.catchupTimer);
    coachLaserVisual.catchupTimer = setTimeout(() => {
      coachLaserVisual.catchupTimer = null;
      coachLaserVisual.catchupActive = false;
      if (dom.boardShell) dom.boardShell.classList.remove('laser-hit-shake');
      if (typeof renderLaserHud === 'function') renderLaserHud();
    }, 480);
    return;
  }

  // Keep local catch-up beam alive until its 480ms timer completes
  if (coachLaserVisual.catchupActive) {
    if (viewingLive) return;
    if (coachLaserVisual.catchupTimer) {
      clearTimeout(coachLaserVisual.catchupTimer);
      coachLaserVisual.catchupTimer = null;
    }
    coachLaserVisual.catchupActive = false;
  }

  if (dom.boardShell) {
    dom.boardShell.classList.remove('laser-hit-shake');
  }

  coachLaserVisual.angryColor = null;

  // Transitioned out of active firing -> dissipate beam & start 1.0s funny face hold (or lock on laser_king!)
  if (coachLaserVisual.firingColor !== null) {
    const firedBy = coachLaserVisual.firingColor;
    coachLaserVisual.firingColor = null;
    coachLaserVisual.firingTargetSq = null;
    coachLaserVisual.lastBeamKey = '';

    if (gameState.status === 'laser_king') {
      if (coachLaserVisual.holdTimer) {
        clearTimeout(coachLaserVisual.holdTimer);
        coachLaserVisual.holdTimer = null;
      }
      coachLaserVisual.permanentColor = ev?.moverColor || firedBy;
      coachLaserVisual.holdColor = coachLaserVisual.permanentColor;
      if (ev?.reason === 'missed_king_capture') {
        coachLaserVisual.speechColor = coachLaserVisual.permanentColor;
        coachLaserVisual.speechText = COACH_MISSED_KING_LINE;
      }
    } else {
      coachLaserVisual.speechColor = null;
      coachLaserVisual.speechText = '';
      if (coachLaserVisual.holdTimer) clearTimeout(coachLaserVisual.holdTimer);
      coachLaserVisual.holdColor = firedBy;
      coachLaserVisual.holdTimer = setTimeout(() => {
        coachLaserVisual.holdTimer = null;
        if (
          coachLaserVisual.holdColor === firedBy &&
          coachLaserVisual.firingColor === null &&
          coachLaserVisual.permanentColor !== firedBy
        ) {
          coachLaserVisual.holdColor = null;
          renderCoachAvatars(Boolean(getVariantDef(gameState).laserChess));
        }
      }, COACH_FUNNY_HOLD_MS);
    }
  } else if (gameState.status === 'laser_king' && ev?.lasered && ev.moverColor) {
    coachLaserVisual.permanentColor = ev.moverColor;
    coachLaserVisual.holdColor = ev.moverColor;
    if (ev.reason === 'missed_king_capture') {
      coachLaserVisual.speechColor = ev.moverColor;
      coachLaserVisual.speechText = COACH_MISSED_KING_LINE;
    }
  } else if (gameState.status === 'playing') {
    if (coachLaserVisual.permanentColor !== null) {
      coachLaserVisual.permanentColor = null;
      coachLaserVisual.holdColor = null;
    }
    if (coachLaserVisual.speechColor !== null) {
      coachLaserVisual.speechColor = null;
      coachLaserVisual.speechText = '';
    }
  }
}

function renderSingleCoachCard(cardEl, imgEl, nameEl, bubbleEl, sideColor, showHud) {
  if (!cardEl) return;
  cardEl.classList.toggle('hidden', !showHud);
  if (!showHud) {
    cardEl.classList.remove('is-triggered', 'is-angry', 'is-firing', 'is-charging', 'is-clashing', 'is-ko');
    if (bubbleEl) {
      bubbleEl.textContent = '';
      bubbleEl.classList.add('hidden');
    }
    return;
  }
  const coach = LASER_COACHES[sideColor] || LASER_COACHES.w;
  const state = getCoachAvatarStateForSide(sideColor);
  const isFiring = state === 'firing';
  const isAngry = state === 'angry';
  const isCharging = state === 'charging';
  const isClashing = state === 'clashing';
  const isKo = state === 'ko';
  const isTriggered = isFiring || isAngry || isCharging || isClashing || isKo || state === 'triggered';
  const wantSrc = isTriggered ? coach.laserSrc : coach.normalSrc;

  if (imgEl) {
    if (imgEl.dataset.coachSrc !== wantSrc) {
      imgEl.src = wantSrc;
      imgEl.dataset.coachSrc = wantSrc;
    }
    imgEl.alt = `${coach.name} (${sideColor === 'w' ? 'White' : 'Black'} Coach)`;
  }
  if (nameEl) {
    nameEl.textContent = coach.name;
  }
  if (bubbleEl) {
    const showSpeech = Boolean(
      isViewingLive() && coachLaserVisual.speechColor === sideColor && coachLaserVisual.speechText
    );
    bubbleEl.textContent = showSpeech ? coachLaserVisual.speechText : '';
    bubbleEl.classList.toggle('hidden', !showSpeech);
  }
  cardEl.dataset.coachColor = sideColor;
  cardEl.dataset.coachId = coach.id;
  cardEl.dataset.coachState = state;
  cardEl.classList.toggle('is-triggered', isTriggered && !isKo && !isAngry);
  cardEl.classList.toggle('is-angry', isAngry);
  cardEl.classList.toggle('is-firing', isFiring);
  cardEl.classList.toggle('is-charging', isCharging);
  cardEl.classList.toggle('is-clashing', isClashing);
  cardEl.classList.toggle('is-ko', isKo);
}

function renderCoachAvatars(showHud) {
  const bottomColor = boardFlipped ? 'b' : 'w';
  const topColor = bottomColor === 'w' ? 'b' : 'w';
  renderSingleCoachCard(dom.topCoachCard, dom.topCoachImg, dom.topCoachName, dom.topCoachBubble, topColor, showHud);
  renderSingleCoachCard(dom.bottomCoachCard, dom.bottomCoachImg, dom.bottomCoachName, dom.bottomCoachBubble, bottomColor, showHud);
}

function renderCoachLaserOverlay(showHud) {
  const overlay = dom.coachLaserOverlay;
  if (!overlay) return;

  // Never clobber the active Anime Draw Beam-Clash SVG loop!
  if (
    showHud &&
    (coachLaserVisual.drawClashPhase === 'charge' ||
      coachLaserVisual.drawClashPhase === 'clash' ||
      coachLaserVisual.drawClashPhase === 'explode')
  ) {
    return;
  }

  if (!showHud || !coachLaserVisual.firingColor || !coachLaserVisual.firingTargetSq || !dom.board) {
    overlay.replaceChildren();
    overlay.classList.remove('is-active');
    overlay.classList.add('hidden');
    return;
  }

  const firingColor = coachLaserVisual.firingColor;
  const targetSq = coachLaserVisual.firingTargetSq;
  const bottomColor = boardFlipped ? 'b' : 'w';
  const coachImg = bottomColor === firingColor ? dom.bottomCoachImg : dom.topCoachImg;
  const sqEl = dom.board.querySelector(`.square[data-r="${targetSq.r}"][data-c="${targetSq.c}"]`);

  if (
    !coachImg ||
    !sqEl ||
    typeof coachImg.getBoundingClientRect !== 'function' ||
    typeof sqEl.getBoundingClientRect !== 'function'
  ) {
    overlay.replaceChildren();
    overlay.classList.remove('is-active');
    overlay.classList.add('hidden');
    return;
  }

  const geom = computeCoachLaserGeometry(
    coachImg.getBoundingClientRect(),
    sqEl.getBoundingClientRect(),
    firingColor
  );
  if (!geom) {
    overlay.replaceChildren();
    overlay.classList.remove('is-active');
    overlay.classList.add('hidden');
    return;
  }

  const vw = (typeof window !== 'undefined' && window.innerWidth) || 1280;
  const vh = (typeof window !== 'undefined' && window.innerHeight) || 800;
  const svgNs = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs) => {
    const n = document.createElementNS(svgNs, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  };

  overlay.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  overlay.setAttribute('width', String(vw));
  overlay.setAttribute('height', String(vh));

  const frag = document.createDocumentFragment();
  const defs = mk('defs', {});

  const blurFilter = mk('filter', {
    id: 'coach-laser-blur',
    x: '-40%',
    y: '-40%',
    width: '180%',
    height: '180%'
  });
  blurFilter.appendChild(mk('feGaussianBlur', { stdDeviation: '5.5' }));
  defs.appendChild(blurFilter);

  const eyeGrad = mk('radialGradient', { id: 'coach-eye-grad' });
  eyeGrad.appendChild(mk('stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': '1' }));
  eyeGrad.appendChild(mk('stop', { offset: '42%', 'stop-color': '#ff3b3b', 'stop-opacity': '0.95' }));
  eyeGrad.appendChild(mk('stop', { offset: '100%', 'stop-color': '#ff0000', 'stop-opacity': '0' }));
  defs.appendChild(eyeGrad);

  const impactGrad = mk('radialGradient', { id: 'coach-impact-grad' });
  impactGrad.appendChild(mk('stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': '1' }));
  impactGrad.appendChild(mk('stop', { offset: '26%', 'stop-color': '#ffe8e8', 'stop-opacity': '0.98' }));
  impactGrad.appendChild(mk('stop', { offset: '52%', 'stop-color': '#ff1a1a', 'stop-opacity': '0.88' }));
  impactGrad.appendChild(mk('stop', { offset: '82%', 'stop-color': '#ff0000', 'stop-opacity': '0.32' }));
  impactGrad.appendChild(mk('stop', { offset: '100%', 'stop-color': '#ff0000', 'stop-opacity': '0' }));
  defs.appendChild(impactGrad);

  frag.appendChild(defs);

  const { eye1, eye2, target, sqSize } = geom;

  // 1. Wide crimson outer glow beams (blurred)
  for (const eye of [eye1, eye2]) {
    frag.appendChild(
      mk('line', {
        x1: eye.x.toFixed(1),
        y1: eye.y.toFixed(1),
        x2: target.x.toFixed(1),
        y2: target.y.toFixed(1),
        stroke: '#ff1a1a',
        'stroke-width': '14',
        'stroke-linecap': 'round',
        opacity: '0.92',
        filter: 'url(#coach-laser-blur)'
      })
    );
  }

  // 2. Crisp vivid crimson inner halo
  for (const eye of [eye1, eye2]) {
    frag.appendChild(
      mk('line', {
        x1: eye.x.toFixed(1),
        y1: eye.y.toFixed(1),
        x2: target.x.toFixed(1),
        y2: target.y.toFixed(1),
        stroke: '#ff2424',
        'stroke-width': '7.6',
        'stroke-linecap': 'round',
        opacity: '0.96'
      })
    );
  }

  // 3. Blazing pure-white laser cores
  for (const eye of [eye1, eye2]) {
    frag.appendChild(
      mk('line', {
        x1: eye.x.toFixed(1),
        y1: eye.y.toFixed(1),
        x2: target.x.toFixed(1),
        y2: target.y.toFixed(1),
        stroke: '#ffffff',
        'stroke-width': '3.6',
        'stroke-linecap': 'round'
      })
    );
  }

  // 4. Eye-origin red/white flares
  for (const eye of [eye1, eye2]) {
    frag.appendChild(
      mk('circle', {
        cx: eye.x.toFixed(1),
        cy: eye.y.toFixed(1),
        r: '9.5',
        fill: 'url(#coach-eye-grad)'
      })
    );
    frag.appendChild(
      mk('circle', {
        cx: eye.x.toFixed(1),
        cy: eye.y.toFixed(1),
        r: '3.2',
        fill: '#ffffff'
      })
    );
  }

  // 5. White-hot / crimson radial impact blast centered on the target square
  const blastR = Math.max(24, sqSize * 0.68);
  const coreR = Math.max(8, sqSize * 0.22);
  frag.appendChild(
    mk('circle', {
      cx: target.x.toFixed(1),
      cy: target.y.toFixed(1),
      r: blastR.toFixed(1),
      fill: 'url(#coach-impact-grad)'
    })
  );
  frag.appendChild(
    mk('circle', {
      cx: target.x.toFixed(1),
      cy: target.y.toFixed(1),
      r: coreR.toFixed(1),
      fill: '#ffffff',
      opacity: '0.96'
    })
  );

  overlay.replaceChildren(frag);
  overlay.classList.remove('hidden');

  const beamKey = `${firingColor}:${targetSq.r},${targetSq.c}:${gameState.moveHistory.length}`;
  if (coachLaserVisual.lastBeamKey !== beamKey) {
    coachLaserVisual.lastBeamKey = beamKey;
    overlay.classList.remove('is-active');
    if (typeof overlay.getBoundingClientRect === 'function') {
      overlay.getBoundingClientRect();
    }
    overlay.classList.add('is-active');
  }
}

function updateCoachLaserOverlayOnViewportChange() {
  if (
    coachLaserVisual.drawClashPhase === 'charge' ||
    coachLaserVisual.drawClashPhase === 'clash' ||
    coachLaserVisual.drawClashPhase === 'explode'
  ) {
    renderCoachDrawClashFrame(Math.max(0, getNowPerf() - coachLaserVisual.drawClashStartMs));
    return;
  }
  if (!coachLaserVisual.firingColor || !coachLaserVisual.firingTargetSq) return;
  renderCoachLaserOverlay(true);
}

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

function inferLaseredPieceCode(activeEvent, displayFrame, activePly) {
  if (activeEvent?.laseredPieceCode) return activeEvent.laseredPieceCode;
  if (!activeEvent?.lasered) return null;
  const mover =
    activeEvent.moverColor ||
    displayFrame?.meta?.moverColor ||
    (activePly > 0 ? ((activePly - 1) % 2 === 0 ? 'w' : 'b') : null);
  if (activeEvent.reason === 'missed_king_capture' && mover) {
    return mover + 'k';
  }
  if (displayFrame?.meta?.castleSide && mover) {
    return mover + 'r';
  }
  if (displayFrame?.meta?.promotion && mover) {
    return mover + displayFrame.meta.promotion;
  }
  if (activePly > 0 && displayFrame?.lastMove?.from && typeof getFrameForPly === 'function') {
    const prevFrame = getFrameForPly(activePly - 1);
    const fromCode = prevFrame?.board?.[displayFrame.lastMove.from.r]?.[displayFrame.lastMove.from.c];
    if (fromCode) return fromCode;
  }
  return null;
}

function buildLaserScorchOverlayEl(targetSq, victimCode, isFresh) {
  const tPos = laserSquareToBoardPct(targetSq);
  const wrap = document.createElement('div');
  wrap.className = 'laser-scorch-sq' + (isFresh ? ' is-fresh' : '');
  wrap.style.left = `${tPos.leftPct}%`;
  wrap.style.top = `${tPos.topPct}%`;

  const crater = document.createElement('div');
  crater.className = 'laser-scorch-mark';
  wrap.appendChild(crater);

  if (victimCode && typeof getPieceSvgDataUri === 'function') {
    const ghost = document.createElement('img');
    ghost.className = 'laser-ghost-piece';
    ghost.src = getPieceSvgDataUri(victimCode);
    ghost.alt = '';
    ghost.draggable = false;
    wrap.appendChild(ghost);
  }

  const svgNs = 'http://www.w3.org/2000/svg';
  const slash = document.createElementNS(svgNs, 'svg');
  slash.setAttribute('viewBox', '0 0 100 100');
  slash.setAttribute('class', 'laser-slash-svg');
  slash.setAttribute('aria-hidden', 'true');

  const mkLine = (x1, y1, x2, y2, stroke, width, op) => {
    const ln = document.createElementNS(svgNs, 'line');
    ln.setAttribute('x1', String(x1));
    ln.setAttribute('y1', String(y1));
    ln.setAttribute('x2', String(x2));
    ln.setAttribute('y2', String(y2));
    ln.setAttribute('stroke', stroke);
    ln.setAttribute('stroke-width', String(width));
    ln.setAttribute('stroke-linecap', 'round');
    if (op !== undefined) ln.setAttribute('opacity', String(op));
    return ln;
  };
  slash.appendChild(mkLine(24, 24, 76, 76, '#ff264d', 9, 0.72));
  slash.appendChild(mkLine(76, 24, 24, 76, '#ff264d', 9, 0.72));
  slash.appendChild(mkLine(24, 24, 76, 76, '#ffe5ea', 3, 0.85));
  slash.appendChild(mkLine(76, 24, 24, 76, '#ffe5ea', 3, 0.85));
  wrap.appendChild(slash);

  const tag = document.createElement('span');
  tag.className = 'laser-scorch-tag';
  tag.textContent = 'LASERED';
  wrap.appendChild(tag);

  return wrap;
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

    // Show public grade label callout during revealing & lasering beats (skip for missed King capture so the coach speech bubble owns the beat!)
    if (viewingLive && (phase === 'revealing' || phase === 'lasering') && activeEvent.reason !== 'missed_king_capture') {
      const info = getLaserClassificationInfo(activeEvent.classification);
      const pill = document.createElement('div');
      pill.className = 'laser-grade-pill' + (activeEvent.lasered ? ' is-danger' : activeEvent.shieldUsed ? ' is-shielded' : '');
      pill.style.left = `${Math.max(14, Math.min(86, pos.centerXPct))}%`;
      pill.style.top = `${Math.max(6, pos.topPct)}%`;
      pill.style.borderColor = info.bg;

      let pillText = activeEvent.label || info.label;
      if (activeEvent.shieldUsed) {
        pillText += ' — Shielded';
      } else if (activeEvent.shieldEarned > 0) {
        pillText += ` (+${activeEvent.shieldEarned} Shield)`;
      } else if (activeEvent.lasered) {
        pillText += ' — Lasered';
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

  // 3. Piece Vaporization Impact VFX during 'lasering' (or Guest catch-up) phase!
  const isActiveBeamHit = Boolean(
    viewingLive &&
      activeEvent?.lasered &&
      activeEvent.laserTargetSq &&
      (phase === 'lasering' || coachLaserVisual.catchupActive)
  );
  if (isActiveBeamHit) {
    const tPos = laserSquareToBoardPct(activeEvent.laserTargetSq);

    const shock = document.createElement('div');
    shock.className = 'laser-shockwave-ring';
    shock.style.left = `${tPos.leftPct}%`;
    shock.style.top = `${tPos.topPct}%`;
    frag.appendChild(shock);

    const impact = document.createElement('div');
    impact.className = 'laser-impact-burst';
    impact.style.left = `${tPos.leftPct}%`;
    impact.style.top = `${tPos.topPct}%`;
    frag.appendChild(impact);

    // Tag the victim piece DOM node on the board so it shakes & vaporizes right as the dual beams peak!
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

  // 3B. Persisted Scorched Crater + Vaporized Ghost Piece Silhouette after settlement AND during Replay (< / >)!
  const activePly = viewingLive ? gameState.moveHistory.length : viewPly;
  const showSettledScorch = Boolean(
    activeEvent?.lasered &&
      activeEvent.laserTargetSq &&
      (!viewingLive || phase === 'idle') &&
      !(viewingLive && coachLaserVisual.annihilated && isLaserDrawStatus(gameState.status))
  );
  if (showSettledScorch) {
    const victimCode = inferLaseredPieceCode(activeEvent, displayFrame, activePly);
    const isFreshReplayHit = !viewingLive && coachLaserVisual.replayFlashPly === activePly;
    if (isFreshReplayHit) {
      coachLaserVisual.replayFlashPly = null;
    }
    frag.appendChild(
      buildLaserScorchOverlayEl(activeEvent.laserTargetSq, victimCode, isFreshReplayHit || coachLaserVisual.catchupActive)
    );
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

  // 5. Clean Draw Aftermath (Scorched empty board + understated site-native draw card)
  if (viewingLive && coachLaserVisual.annihilated && isLaserDrawStatus(gameState.status)) {
    const crater = document.createElement('div');
    crater.className = 'laser-scorch-crater';
    frag.appendChild(crater);

    const drawReasonMap = {
      stalemate: 'Stalemate',
      draw_repetition: 'Threefold repetition',
      draw_50: '50-move rule',
      draw_material: 'Insufficient material',
      draw_agreement: 'By agreement'
    };
    const card = document.createElement('div');
    card.className = 'laser-draw-card';
    const title = document.createElement('span');
    title.className = 'laser-draw-title';
    title.textContent = 'Draw';
    const sub = document.createElement('span');
    sub.className = 'laser-draw-sub';
    sub.textContent = drawReasonMap[gameState.status] || '1/2 - 1/2';
    card.append(title, sub);
    frag.appendChild(card);
    hasElements = true;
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
  benchLbl.textContent = 'Last';

  const benchVal = document.createElement('span');
  benchVal.className = 'laser-bench-val';

  if (side.benchmarkTier === null) {
    benchVal.textContent = 'First move safe';
    benchVal.classList.add('is-safe');
  } else {
    const info = getLaserClassificationInfo(side.benchmarkLabel || 'good');
    benchVal.appendChild(buildLaserBadgeSvg(info.key, 15));
    const txt = document.createElement('span');
    txt.textContent = info.label;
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

  syncCoachLaserStateFromGame(showHud);
  renderCoachAvatars(showHud);
  renderLaserBoardOverlays();
  renderCoachLaserOverlay(showHud);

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
      dom.laserPhaseBadge.textContent = 'Lasered!';
      dom.laserPhaseBadge.classList.add('is-danger');
    } else if (phase === 'revealing' && lastEvent?.shieldUsed) {
      dom.laserPhaseBadge.textContent = 'Shielded';
      dom.laserPhaseBadge.classList.add('is-shield');
    } else if (phase === 'revealing' && lastEvent) {
      dom.laserPhaseBadge.textContent = lastEvent.label;
      dom.laserPhaseBadge.classList.add(lastEvent.lasered ? 'is-danger' : 'is-ok');
    } else {
      dom.laserPhaseBadge.textContent = '';
      dom.laserPhaseBadge.classList.add('hidden');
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
      dom.laserEventBanner.textContent = 'King exposed! Capture it or lose your King.';
      dom.laserEventBanner.classList.add('is-danger');
    } else if (phase === 'grading') {
      dom.laserEventBanner.textContent = 'Grading move...';
      dom.laserEventBanner.classList.add('is-grading');
    } else if (lastEvent) {
      const who = lastEvent.moverColor === 'w' ? 'White' : 'Black';
      if (lastEvent.reason === 'missed_king_capture') {
        dom.laserEventBanner.textContent = `${who} missed the King capture — King lasered!`;
        dom.laserEventBanner.classList.add('is-danger');
      } else if (lastEvent.reason === 'king_capture') {
        dom.laserEventBanner.textContent = `${who} captured the exposed King!`;
        dom.laserEventBanner.classList.add('is-ok');
      } else if (lastEvent.reason === 'checkmate') {
        dom.laserEventBanner.textContent = `${who} delivered Checkmate!`;
        dom.laserEventBanner.classList.add('is-ok');
      } else if (lastEvent.lasered) {
        dom.laserEventBanner.textContent = `${who}: ${lastEvent.label} — lasered!`;
        dom.laserEventBanner.classList.add('is-danger');
      } else if (lastEvent.shieldUsed) {
        dom.laserEventBanner.textContent = `${who}: ${lastEvent.label} — saved by shield`;
        dom.laserEventBanner.classList.add('is-shield');
      } else if (lastEvent.shieldEarned > 0) {
        dom.laserEventBanner.textContent = `${who}: ${lastEvent.label}! +${lastEvent.shieldEarned} Shield`;
        dom.laserEventBanner.classList.add('is-shield');
      } else if (lastEvent.reason === 'move_1') {
        dom.laserEventBanner.textContent = `${who}'s first move: ${lastEvent.label}`;
      } else {
        dom.laserEventBanner.textContent = `${who}: ${lastEvent.label} — safe`;
      }
    } else {
      dom.laserEventBanner.textContent = 'Match or beat your last move to stay safe.';
    }
  }
}
