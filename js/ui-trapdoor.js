/* Trapdoor Chess Live Countdown HUD, Outer-Ring Warning, 6x6 Abyss Void & Drop Animation */
'use strict';

let lastTrapdoorDropSig = '';
let trapdoorDropVfxTimer = null;
let trapdoorReplayBurstPly = -1;
let trapdoorPlayedLiveBurst = false;

function markTrapdoorReplayBurst(ply) {
  trapdoorReplayBurstPly = Number(ply);
}

function isTrapdoorModeVisibleNow() {
  return Boolean(
    typeof isTrapdoorChessState === 'function' &&
      isTrapdoorChessState(gameState) &&
      net.mode !== 'editor' &&
      net.mode !== 'setup' &&
      net.mode !== 'bot_setup' &&
      net.mode !== 'waiting' &&
      net.mode !== 'joining'
  );
}

function clearTrapdoorDropVfxTimer() {
  if (trapdoorDropVfxTimer) {
    clearTimeout(trapdoorDropVfxTimer);
    trapdoorDropVfxTimer = null;
  }
}

function resetTrapdoorRuntimeVisuals() {
  clearTrapdoorDropVfxTimer();
  lastTrapdoorDropSig = '';
  trapdoorReplayBurstPly = -1;
  trapdoorPlayedLiveBurst = false;
  if (dom.trapdoorVfxLayer) {
    dom.trapdoorVfxLayer.replaceChildren();
  }
}

function trapdoorCoordToVisualPercent(sq) {
  const visCol = boardFlipped ? 7 - sq.c : sq.c;
  const visRow = boardFlipped ? 7 - sq.r : sq.r;
  return {
    leftPct: visCol * 12.5,
    topPct: visRow * 12.5
  };
}

function renderTrapdoorBoardOverlay(frame) {
  if (!dom.trapdoorVfxLayer) return;
  if (!isTrapdoorModeVisibleNow()) {
    dom.trapdoorVfxLayer.replaceChildren();
    return;
  }

  const td = frame?.trapdoor || gameState.trapdoor;
  if (!td) {
    dom.trapdoorVfxLayer.replaceChildren();
    return;
  }

  // Keep active drop falling-piece VFX alive if already animating on this exact ply!
  const dropSig = td.justCollapsed
    ? `${viewPly}|${td.droppedPieces?.length || 0}|${td.autoPromoted?.length || 0}`
    : '';

  // Rebuild static arena frame cleanly
  const frag = document.createDocumentFragment();

  if (td.collapsed) {
    const arenaFrame = document.createElement('div');
    arenaFrame.className = 'trapdoor-inner-arena-frame';
    frag.appendChild(arenaFrame);
  } else {
    const warnFrame = document.createElement('div');
    const isUrgent = td.pliesLeft <= 6;
    warnFrame.className = 'trapdoor-safe-zone-outline' + (isUrgent ? ' is-urgent' : '');
    frag.appendChild(warnFrame);
  }

  // Trigger dramatic falling pieces + shockwave burst ONLY when Move-12 collapse just occurred live
  // OR when explicitly stepping FORWARD onto the collapse ply during replay (never when stepping backward!).
  const isLiveFreshDrop =
    Boolean(td.justCollapsed) &&
    typeof isViewingLive === 'function' &&
    isViewingLive() &&
    !trapdoorPlayedLiveBurst;
  const isForwardReplayDrop = Boolean(td.justCollapsed) && trapdoorReplayBurstPly === viewPly;
  const shouldPlayDropBurst = Boolean(dropSig && (isLiveFreshDrop || isForwardReplayDrop));

  if (shouldPlayDropBurst) {
    if (isLiveFreshDrop) trapdoorPlayedLiveBurst = true;
    trapdoorReplayBurstPly = -1;
    lastTrapdoorDropSig = dropSig;
    clearTrapdoorDropVfxTimer();

    const wave = document.createElement('div');
    wave.className = 'trapdoor-drop-shockwave';
    frag.appendChild(wave);

    const dropped = Array.isArray(td.droppedPieces) ? td.droppedPieces : [];
    for (let i = 0; i < dropped.length; i++) {
      const d = dropped[i];
      const pos = trapdoorCoordToVisualPercent(d);
      const ghost = document.createElement('div');
      ghost.className = 'trapdoor-falling-piece';
      ghost.style.left = `${pos.leftPct}%`;
      ghost.style.top = `${pos.topPct}%`;
      ghost.style.animationDelay = `${Math.min(180, (i % 7) * 24)}ms`;

      const img = document.createElement('img');
      img.className = 'piece';
      img.src = getPieceSvgDataUri(d.code);
      img.alt = '';
      img.draggable = false;
      ghost.appendChild(img);
      frag.appendChild(ghost);
    }

    const autoPromos = Array.isArray(td.autoPromoted) ? td.autoPromoted : [];
    for (const ap of autoPromos) {
      const pos = trapdoorCoordToVisualPercent(ap);
      const flare = document.createElement('div');
      flare.className = 'trapdoor-autopromo-flare';
      flare.style.left = `${pos.leftPct}%`;
      flare.style.top = `${pos.topPct}%`;
      frag.appendChild(flare);
    }

    dom.trapdoorVfxLayer.replaceChildren(frag);
    trapdoorDropVfxTimer = setTimeout(() => {
      trapdoorDropVfxTimer = null;
      if (dom.trapdoorVfxLayer) {
        const fxs = dom.trapdoorVfxLayer.querySelectorAll(
          '.trapdoor-falling-piece, .trapdoor-drop-shockwave, .trapdoor-autopromo-flare'
        );
        for (const el of fxs) el.remove();
      }
    }, 950);
    return;
  }

  // Don't interrupt an active drop burst with plain redraws on the same ply
  if (trapdoorDropVfxTimer && td.justCollapsed && dropSig === lastTrapdoorDropSig) {
    return;
  }

  if (!td.justCollapsed) {
    lastTrapdoorDropSig = '';
  }

  dom.trapdoorVfxLayer.replaceChildren(frag);
}

function renderTrapdoorHud() {
  const visible = isTrapdoorModeVisibleNow();
  if (typeof document !== 'undefined' && document.body) {
    document.body.classList.toggle('trapdoor-mode', visible);
  }
  if (!dom.trapdoorHud) return;
  dom.trapdoorHud.classList.toggle('hidden', !visible);
  if (!visible) {
    renderTrapdoorBoardOverlay(null);
    return;
  }

  const frame = getDisplayedFrame();
  const td = frame?.trapdoor || gameState.trapdoor || createInitialTrapdoorMeta();
  const board = frame?.board || gameState.board;
  const turn = frame?.turn || gameState.turn || 'w';
  const evalState = { variant: 'trapdoor', board, turn, trapdoor: td };

  renderTrapdoorBoardOverlay(frame);

  // Header countdown badge
  if (dom.trapdoorCountdownBadge) {
    dom.trapdoorCountdownBadge.classList.remove('is-urgent', 'is-collapsed');
    if (td.collapsed) {
      dom.trapdoorCountdownBadge.textContent = '6x6 ACTIVE';
      dom.trapdoorCountdownBadge.classList.add('is-collapsed');
    } else {
      const fullMovesLeft = Math.ceil(td.pliesLeft / 2);
      dom.trapdoorCountdownBadge.textContent =
        td.pliesLeft === 1
          ? 'LAST MOVE!'
          : fullMovesLeft === 1
            ? 'Drop in 1 move!'
            : `Drop in ${fullMovesLeft} moves`;
      if (td.pliesLeft <= 6) {
        dom.trapdoorCountdownBadge.classList.add('is-urgent');
      }
    }
  }

  // Progress bar fill (counts down 24 -> 0)
  if (dom.trapdoorProgressFill) {
    const pct = td.collapsed ? 100 : Math.round(((TRAPDOOR_DROP_PLY - td.pliesLeft) / TRAPDOOR_DROP_PLY) * 100);
    dom.trapdoorProgressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    dom.trapdoorProgressFill.classList.toggle('is-urgent', !td.collapsed && td.pliesLeft <= 6);
    dom.trapdoorProgressFill.classList.toggle('is-collapsed', td.collapsed);
  }

  // Per-side King safety & edge-piece cards
  if (dom.trapdoorSides) {
    const turns = getTrapdoorTurnsRemaining(evalState);
    const sides = boardFlipped ? ['w', 'b'] : ['b', 'w'];
    const frag = document.createDocumentFragment();

    for (const col of sides) {
      const card = document.createElement('div');
      card.className = 'trapdoor-side-card';
      if (gameState.status === 'playing' && turn === col) {
        card.classList.add('is-turn');
      }

      const rimInfo = countOuterRingPiecesForSide(evalState, col);
      const kingFell = col === 'w' ? td.kingFellW : td.kingFellB;

      const head = document.createElement('div');
      head.className = 'trapdoor-side-head';

      const nameWrap = document.createElement('span');
      nameWrap.className = 'trapdoor-side-name';
      const dot = document.createElement('span');
      dot.className = `trapdoor-side-dot side-${col}`;
      const label = document.createElement('span');
      label.textContent =
        net.mode === 'online' || net.mode === 'bot'
          ? col === net.myColor
            ? 'You'
            : net.peerName || (col === 'w' ? 'White' : 'Black')
          : col === 'w'
            ? 'White'
            : 'Black';
      nameWrap.append(dot, label);

      const pill = document.createElement('span');
      pill.className = 'trapdoor-king-pill';
      if (kingFell) {
        pill.textContent = 'KING FELL';
        pill.classList.add('is-fallen');
      } else if (td.collapsed) {
        pill.textContent = 'King SAFE';
        pill.classList.add('is-safe');
      } else if (rimInfo.kingOnRim) {
        pill.textContent = 'King ON EDGE';
        pill.classList.add('is-danger');
      } else {
        pill.textContent = 'King SAFE';
        pill.classList.add('is-safe');
      }

      head.append(nameWrap, pill);

      const detail = document.createElement('div');
      detail.className = 'trapdoor-side-detail';
      if (td.collapsed) {
        const droppedForSide = (td.droppedPieces || []).filter((p) => p.code[0] === col).length;
        detail.textContent =
          kingFell
            ? 'Eliminated when the outer ring fell'
            : droppedForSide > 0
              ? `Lost ${droppedForSide} piece${droppedForSide === 1 ? '' : 's'} to the drop`
              : 'All pieces survived the drop';
      } else {
        const sideTurns = col === 'w' ? turns.whiteTurnsLeft : turns.blackTurnsLeft;
        const otherOnRim = Math.max(0, rimInfo.total - (rimInfo.kingOnRim ? 1 : 0));
        if (rimInfo.total === 0) {
          detail.textContent = `All safe inside • ${sideTurns} turn${sideTurns === 1 ? '' : 's'} left`;
        } else {
          detail.textContent = `${rimInfo.total} on edge (${otherOnRim} + ${rimInfo.kingOnRim ? 'King' : 'safe K'}) • ${sideTurns}t left`;
        }
      }

      card.append(head, detail);
      frag.appendChild(card);
    }

    dom.trapdoorSides.replaceChildren(frag);
  }

  // Event / Rule Guidance Banner
  if (dom.trapdoorEventBanner) {
    let text = "Outer ring drops after Black's 12th move — move your King inside!";
    if (td.collapsed) {
      if (td.kingFellW && td.kingFellB) {
        text = 'Both Kings fell into the abyss — Draw!';
      } else if (td.kingFellW) {
        text = 'White King fell into the abyss — Black wins!';
      } else if (td.kingFellB) {
        text = 'Black King fell into the abyss — White wins!';
      } else {
        const cnt = td.droppedPieces?.length || 0;
        const promoCnt = td.autoPromoted?.length || 0;
        const promoPart = promoCnt > 0 ? ` • ${promoCnt} pawn${promoCnt === 1 ? '' : 's'} auto-queened!` : '';
        text = `6x6 Board Active (${cnt} piece${cnt === 1 ? '' : 's'} dropped)${promoPart} • Promote on ranks 7 & 2.`;
      }
    } else if (td.pliesLeft === 1) {
      text = 'FINAL MOVE BEFORE DROP! The outer ring collapses right after this turn!';
    } else if (td.pliesLeft <= 4) {
      text = `WARNING: Only ${td.pliesLeft} half-moves until the outer ring drops forever!`;
    } else if (td.pliesLeft <= 8) {
      const m = Math.ceil(td.pliesLeft / 2);
      text = `Outer ring drops in ${m} moves! Evacuate your King & key pieces into b2-g7.`;
    }
    dom.trapdoorEventBanner.textContent = text;
    dom.trapdoorEventBanner.classList.toggle('is-urgent', !td.collapsed && td.pliesLeft <= 6);
  }
}
