/* Web Audio Synthesizer & Move/Dice/Chat Sound Cues */
'use strict';

/* ============================================================================
 * SECTION 3: SOUND ENGINE (Chess.com-style Wooden Audio via Web Audio API)
 * ============================================================================ */

let audioCtx = null;
let soundEnabled = true;

function getAudioContext() {
  if (!soundEnabled || typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

// Synthesizes a realistic damped wooden chess-piece tap (filtered impulse + wood body)
function playWoodTap(ctx, startTime, bodyFreq, clickFreq, gainLevel = 0.28, duration = 0.065) {
  // 1. Short filtered noise click (wood contact transient)
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * 0.028));
  const noiseBuf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.22));
  }

  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuf;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(clickFreq, startTime);
  filter.Q.setValueAtTime(2.4, startTime);

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(gainLevel * 0.9, startTime);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.028);

  noise.connect(filter);
  filter.connect(noiseGain);
  noiseGain.connect(ctx.destination);
  noise.start(startTime);

  // 2. Resonant low-mid wood body thump
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(bodyFreq * 1.35, startTime);
  osc.frequency.exponentialRampToValueAtTime(bodyFreq * 0.68, startTime + duration);

  const oscGain = ctx.createGain();
  oscGain.gain.setValueAtTime(gainLevel, startTime);
  oscGain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

  osc.connect(oscGain);
  oscGain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.01);
}

function playToneNote(ctx, startTime, freq, gainLevel = 0.12, duration = 0.16, type = 'sine') {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, startTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, startTime);
  gain.gain.linearRampToValueAtTime(gainLevel, startTime + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.01);
}

function playSound(kind) {
  const ctx = getAudioContext();
  if (!ctx) return;

  const t = ctx.currentTime;
  switch (kind) {
    case 'moveSelf':
      playWoodTap(ctx, t, 155, 680, 0.3, 0.062);
      break;
    case 'moveOpponent':
      playWoodTap(ctx, t, 182, 820, 0.28, 0.058);
      break;
    case 'capture':
      playWoodTap(ctx, t, 122, 1150, 0.38, 0.082);
      playWoodTap(ctx, t + 0.012, 210, 1650, 0.22, 0.045);
      break;
    case 'castle':
      playWoodTap(ctx, t, 155, 680, 0.28, 0.058);
      playWoodTap(ctx, t + 0.075, 178, 790, 0.25, 0.055);
      break;
    case 'promote':
      playWoodTap(ctx, t, 160, 760, 0.28, 0.06);
      playToneNote(ctx, t + 0.02, 523.25, 0.11, 0.14, 'triangle');
      playToneNote(ctx, t + 0.09, 659.25, 0.12, 0.18, 'triangle');
      break;
    case 'check':
      playWoodTap(ctx, t, 150, 950, 0.32, 0.065);
      playToneNote(ctx, t + 0.005, 880, 0.13, 0.13, 'triangle');
      break;
    case 'premove':
      playWoodTap(ctx, t, 240, 1200, 0.14, 0.032);
      break;
    case 'gameStart':
      playWoodTap(ctx, t, 175, 760, 0.2, 0.05);
      playToneNote(ctx, t, 392.0, 0.1, 0.14, 'triangle');
      playToneNote(ctx, t + 0.085, 523.25, 0.12, 0.2, 'triangle');
      break;
    case 'gameEnd':
      playWoodTap(ctx, t, 135, 620, 0.28, 0.07);
      playToneNote(ctx, t + 0.01, 440, 0.1, 0.26, 'triangle');
      playToneNote(ctx, t + 0.07, 554.37, 0.1, 0.28, 'triangle');
      playToneNote(ctx, t + 0.13, 659.25, 0.11, 0.34, 'triangle');
      break;
    case 'lowTime':
      playToneNote(ctx, t, 784, 0.11, 0.07, 'sine');
      playToneNote(ctx, t + 0.09, 784, 0.11, 0.07, 'sine');
      break;
    case 'diceRoll':
      playWoodTap(ctx, t, 210, 1280, 0.16, 0.032);
      playWoodTap(ctx, t + 0.044, 245, 1460, 0.18, 0.032);
      playWoodTap(ctx, t + 0.095, 230, 1340, 0.19, 0.035);
      playWoodTap(ctx, t + 0.152, 272, 1520, 0.17, 0.036);
      break;
    case 'diceDoubles':
      playToneNote(ctx, t, 523.25, 0.11, 0.13, 'triangle');
      playToneNote(ctx, t + 0.055, 659.25, 0.12, 0.15, 'triangle');
      playToneNote(ctx, t + 0.11, 783.99, 0.13, 0.18, 'triangle');
      playToneNote(ctx, t + 0.165, 1046.5, 0.11, 0.24, 'sine');
      break;
    case 'diceBlocked':
    case 'dicePass':
      playWoodTap(ctx, t, 118, 560, 0.24, 0.055);
      playToneNote(ctx, t + 0.015, 246.94, 0.11, 0.14, 'triangle');
      playToneNote(ctx, t + 0.105, 185.0, 0.11, 0.18, 'triangle');
      break;
    case 'turnPass':
      playWoodTap(ctx, t, 200, 920, 0.14, 0.03);
      break;
    case 'fizzle':
      playWoodTap(ctx, t, 112, 480, 0.2, 0.055);
      playToneNote(ctx, t + 0.015, 220, 0.09, 0.12, 'triangle');
      playToneNote(ctx, t + 0.09, 174.61, 0.08, 0.14, 'triangle');
      break;
    case 'illegal':
      playWoodTap(ctx, t, 102, 420, 0.22, 0.05);
      playToneNote(ctx, t + 0.01, 185, 0.1, 0.09, 'sawtooth');
      playToneNote(ctx, t + 0.085, 146.83, 0.1, 0.11, 'sawtooth');
      break;
    case 'chat':
      playToneNote(ctx, t, 587.33, 0.08, 0.09, 'sine');
      playToneNote(ctx, t + 0.06, 783.99, 0.09, 0.13, 'triangle');
      break;
    case 'laserFire': {
      // Snappy sci-fi dual eye-laser ZAP + crisp plasma crackle + vaporize thump
      const zap = ctx.createOscillator();
      zap.type = 'sawtooth';
      zap.frequency.setValueAtTime(2400, t);
      zap.frequency.exponentialRampToValueAtTime(240, t + 0.16);
      zap.frequency.exponentialRampToValueAtTime(115, t + 0.3);
      const zapFilter = ctx.createBiquadFilter();
      zapFilter.type = 'bandpass';
      zapFilter.frequency.setValueAtTime(2600, t);
      zapFilter.frequency.exponentialRampToValueAtTime(520, t + 0.28);
      zapFilter.Q.setValueAtTime(2.2, t);
      const zapGain = ctx.createGain();
      zapGain.gain.setValueAtTime(0.001, t);
      zapGain.gain.linearRampToValueAtTime(0.24, t + 0.012);
      zapGain.gain.exponentialRampToValueAtTime(0.001, t + 0.31);
      zap.connect(zapFilter);
      zapFilter.connect(zapGain);
      zapGain.connect(ctx.destination);
      zap.start(t);
      zap.stop(t + 0.33);

      // High crisp laser zing harmonic
      const zing = ctx.createOscillator();
      zing.type = 'triangle';
      zing.frequency.setValueAtTime(3200, t);
      zing.frequency.exponentialRampToValueAtTime(420, t + 0.14);
      const zingGain = ctx.createGain();
      zingGain.gain.setValueAtTime(0.001, t);
      zingGain.gain.linearRampToValueAtTime(0.14, t + 0.008);
      zingGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      zing.connect(zingGain);
      zingGain.connect(ctx.destination);
      zing.start(t);
      zing.stop(t + 0.17);

      // Sub impact punch on piece vaporization
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(210, t + 0.04);
      sub.frequency.exponentialRampToValueAtTime(46, t + 0.28);
      const subGain = ctx.createGain();
      subGain.gain.setValueAtTime(0.001, t + 0.04);
      subGain.gain.linearRampToValueAtTime(0.24, t + 0.055);
      subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      sub.connect(subGain);
      subGain.connect(ctx.destination);
      sub.start(t + 0.04);
      sub.stop(t + 0.32);
      break;
    }
    case 'laserShield':
      playToneNote(ctx, t, 587.33, 0.11, 0.16, 'sine');
      playToneNote(ctx, t + 0.06, 880.0, 0.12, 0.22, 'triangle');
      playToneNote(ctx, t + 0.12, 1174.66, 0.09, 0.26, 'sine');
      break;
    case 'laserBrilliant':
      playToneNote(ctx, t, 523.25, 0.1, 0.14, 'triangle');
      playToneNote(ctx, t + 0.055, 659.25, 0.11, 0.16, 'triangle');
      playToneNote(ctx, t + 0.11, 783.99, 0.12, 0.18, 'triangle');
      playToneNote(ctx, t + 0.165, 1046.5, 0.11, 0.26, 'sine');
      break;
    case 'laserWarn':
      playToneNote(ctx, t, 261.63, 0.09, 0.11, 'triangle');
      playToneNote(ctx, t + 0.09, 207.65, 0.1, 0.16, 'triangle');
      break;
    case 'laserClash': {
      // Anime dual-beam power-up + 2.2s straining beam-clash roar + rising critical whine
      const dur = 2.65;
      const droneA = ctx.createOscillator();
      droneA.type = 'sawtooth';
      droneA.frequency.setValueAtTime(110, t);
      droneA.frequency.exponentialRampToValueAtTime(175, t + 0.45);
      droneA.frequency.linearRampToValueAtTime(240, t + dur);

      const droneB = ctx.createOscillator();
      droneB.type = 'sawtooth';
      droneB.frequency.setValueAtTime(116, t);
      droneB.frequency.exponentialRampToValueAtTime(188, t + 0.45);
      droneB.frequency.linearRampToValueAtTime(268, t + dur);

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(420, t);
      filter.frequency.exponentialRampToValueAtTime(1800, t + 0.5);
      filter.frequency.exponentialRampToValueAtTime(3400, t + dur);
      filter.Q.setValueAtTime(2.6, t);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.35);
      gain.gain.linearRampToValueAtTime(0.17, t + 0.55);
      gain.gain.linearRampToValueAtTime(0.22, t + dur - 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.04);

      droneA.connect(filter);
      droneB.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      droneA.start(t);
      droneB.start(t);
      droneA.stop(t + dur + 0.06);
      droneB.stop(t + dur + 0.06);

      // Rising high-pitched critical overload whine right before explosion
      const whine = ctx.createOscillator();
      whine.type = 'sine';
      whine.frequency.setValueAtTime(520, t + 0.45);
      whine.frequency.exponentialRampToValueAtTime(2400, t + dur);
      const whineGain = ctx.createGain();
      whineGain.gain.setValueAtTime(0.001, t + 0.45);
      whineGain.gain.linearRampToValueAtTime(0.08, t + dur - 0.12);
      whineGain.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.04);
      whine.connect(whineGain);
      whineGain.connect(ctx.destination);
      whine.start(t + 0.45);
      whine.stop(t + dur + 0.06);
      break;
    }
    case 'laserExplosion': {
      // Deep seismic shockwave boom + high-energy white-noise detonation burst
      const boom = ctx.createOscillator();
      boom.type = 'sine';
      boom.frequency.setValueAtTime(155, t);
      boom.frequency.exponentialRampToValueAtTime(28, t + 0.72);
      const boomGain = ctx.createGain();
      boomGain.gain.setValueAtTime(0.001, t);
      boomGain.gain.linearRampToValueAtTime(0.38, t + 0.015);
      boomGain.gain.exponentialRampToValueAtTime(0.001, t + 0.78);
      boom.connect(boomGain);
      boomGain.connect(ctx.destination);
      boom.start(t);
      boom.stop(t + 0.8);

      const sampleCount = Math.floor(ctx.sampleRate * 0.75);
      const noiseBuf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / sampleCount, 1.35);
      }
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3600, t);
      lp.frequency.exponentialRampToValueAtTime(220, t + 0.7);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.32, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.74);
      noise.connect(lp);
      lp.connect(nGain);
      nGain.connect(ctx.destination);
      noise.start(t);
      break;
    }
    case 'teleport': {
      // Crisp spatial warp sweep + shimmering harmonic portal chime
      const warp = ctx.createOscillator();
      warp.type = 'sine';
      warp.frequency.setValueAtTime(240, t);
      warp.frequency.exponentialRampToValueAtTime(980, t + 0.14);
      warp.frequency.exponentialRampToValueAtTime(660, t + 0.25);
      const warpGain = ctx.createGain();
      warpGain.gain.setValueAtTime(0.001, t);
      warpGain.gain.linearRampToValueAtTime(0.18, t + 0.025);
      warpGain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      warp.connect(warpGain);
      warpGain.connect(ctx.destination);
      warp.start(t);
      warp.stop(t + 0.28);

      const shimmer = ctx.createOscillator();
      shimmer.type = 'triangle';
      shimmer.frequency.setValueAtTime(1180, t + 0.03);
      shimmer.frequency.exponentialRampToValueAtTime(1760, t + 0.19);
      const shimGain = ctx.createGain();
      shimGain.gain.setValueAtTime(0.001, t + 0.03);
      shimGain.gain.linearRampToValueAtTime(0.1, t + 0.055);
      shimGain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      shimmer.connect(shimGain);
      shimGain.connect(ctx.destination);
      shimmer.start(t + 0.03);
      shimmer.stop(t + 0.26);

      playWoodTap(ctx, t + 0.06, 130, 920, 0.16, 0.055);
      break;
    }
    case 'rewind': {
      // Crisp reverse-time tape sweep (high-to-low-to-snap crystalline chime + wooden thock)
      const rev = ctx.createOscillator();
      rev.type = 'triangle';
      rev.frequency.setValueAtTime(1120, t);
      rev.frequency.exponentialRampToValueAtTime(340, t + 0.12);
      rev.frequency.exponentialRampToValueAtTime(760, t + 0.22);
      const revGain = ctx.createGain();
      revGain.gain.setValueAtTime(0.001, t);
      revGain.gain.linearRampToValueAtTime(0.18, t + 0.02);
      revGain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      rev.connect(revGain);
      revGain.connect(ctx.destination);
      rev.start(t);
      rev.stop(t + 0.26);

      const chime = ctx.createOscillator();
      chime.type = 'sine';
      chime.frequency.setValueAtTime(1560, t + 0.02);
      chime.frequency.exponentialRampToValueAtTime(880, t + 0.18);
      const chimeGain = ctx.createGain();
      chimeGain.gain.setValueAtTime(0.001, t + 0.02);
      chimeGain.gain.linearRampToValueAtTime(0.09, t + 0.05);
      chimeGain.gain.exponentialRampToValueAtTime(0.001, t + 0.21);
      chime.connect(chimeGain);
      chimeGain.connect(ctx.destination);
      chime.start(t + 0.02);
      chime.stop(t + 0.23);

      playWoodTap(ctx, t + 0.07, 150, 980, 0.15, 0.05);
      break;
    }
    case 'trapdoorDrop': {
      // Mechanical trapdoor latch click -> heavy collapsing abyss rumble -> echoing floor slam
      playWoodTap(ctx, t, 260, 1850, 0.26, 0.04);

      const rumble = ctx.createOscillator();
      rumble.type = 'sawtooth';
      rumble.frequency.setValueAtTime(145, t + 0.04);
      rumble.frequency.exponentialRampToValueAtTime(36, t + 0.56);
      const rFilter = ctx.createBiquadFilter();
      rFilter.type = 'lowpass';
      rFilter.frequency.setValueAtTime(420, t + 0.04);
      rFilter.frequency.exponentialRampToValueAtTime(110, t + 0.56);
      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.001, t + 0.04);
      rGain.gain.linearRampToValueAtTime(0.28, t + 0.09);
      rGain.gain.exponentialRampToValueAtTime(0.001, t + 0.58);
      rumble.connect(rFilter);
      rFilter.connect(rGain);
      rGain.connect(ctx.destination);
      rumble.start(t + 0.04);
      rumble.stop(t + 0.6);

      // Falling whoosh + metallic latch clank
      const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * 0.42));
      const nBuf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const nData = nBuf.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        const u = i / sampleCount;
        nData[i] = (Math.random() * 2 - 1) * Math.sin(u * Math.PI) * 0.85;
      }
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = nBuf;
      const nFilt = ctx.createBiquadFilter();
      nFilt.type = 'bandpass';
      nFilt.frequency.setValueAtTime(980, t + 0.05);
      nFilt.frequency.exponentialRampToValueAtTime(220, t + 0.46);
      nFilt.Q.setValueAtTime(1.4, t + 0.05);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.22, t + 0.05);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.47);
      nSrc.connect(nFilt);
      nFilt.connect(nGain);
      nGain.connect(ctx.destination);
      nSrc.start(t + 0.05);

      playToneNote(ctx, t + 0.12, 110, 0.18, 0.34, 'sine');
      break;
    }
    default:
      break;
  }
}

function playMoveFeedbackSound(prevState, nextState, isMyMove) {
  const lastFrame = nextState.historyFrames[nextState.historyFrames.length - 1];
  const meta = lastFrame?.meta;
  if (meta?.trapdoorDropped) {
    playSound('trapdoorDrop');
    if (nextState.status !== 'playing' && typeof setTimeout === 'function') {
      setTimeout(() => playSound('gameEnd'), 340);
    }
    return;
  }
  if (nextState.status !== 'playing') {
    playSound('gameEnd');
    return;
  }
  if (meta?.isPass) {
    playSound('turnPass');
    return;
  }
  if (meta?.isTeleport) {
    playSound('teleport');
    return;
  }
  if (meta?.isRewind) {
    playSound('rewind');
    return;
  }

  if (getVariantDef(nextState).premoveChess) {
    if (!isMyMove) {
      // Never leak capture/castle/promote/fizzle audio on an opponent's hidden move
      playSound('moveOpponent');
      return;
    }
    if (meta?.fizzled) {
      playSound('fizzle');
      return;
    }
    if (meta?.promotion) {
      playSound('promote');
    } else if (meta?.castleSide) {
      playSound('castle');
    } else if (meta?.isCapture) {
      playSound('capture');
    } else {
      playSound('moveSelf');
    }
    return;
  }

  if (getVariantDef(nextState).fogOfWar) {
    if (!isMyMove) {
      const viewer = net.mode === 'online' || net.mode === 'bot' ? net.myColor : nextState.turn;
      const vis = computeVisibleSquares(nextState, viewer);
      const to = nextState.lastMove?.to;
      if (to && vis.has(`${to.r},${to.c}`) && meta?.isCapture) {
        playSound('capture');
      } else {
        playSound('moveOpponent');
      }
      return;
    }
    if (meta?.promotion) {
      playSound('promote');
    } else if (meta?.castleSide) {
      playSound('castle');
    } else if (meta?.isCapture) {
      playSound('capture');
    } else {
      playSound('moveSelf');
    }
    return;
  }

  if (nextState.inCheck) {
    playSound('check');
  } else if (meta?.promotion) {
    playSound('promote');
  } else if (meta?.castleSide) {
    playSound('castle');
  } else if (meta?.isCapture) {
    playSound('capture');
  } else {
    playSound(isMyMove ? 'moveSelf' : 'moveOpponent');
  }
}
