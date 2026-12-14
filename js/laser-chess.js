/* Laser Chess Rules Engine, Chess.com Game Review Classifier & ECO Opening Book */
'use strict';

/* ============================================================================
 * 1. CHESS.COM MOVE CLASSIFICATIONS & 6-TIER LASER RANKING
 * ============================================================================ */

const LASER_CLASSIFICATIONS = Object.freeze({
  brilliant: {
    key: 'brilliant',
    label: 'Brilliant',
    symbol: '!!',
    tier: 1,
    shieldGrant: 2,
    bg: '#1baca6',
    ring: '#14847f',
    color: '#ffffff'
  },
  great: {
    key: 'great',
    label: 'Great',
    symbol: '!',
    tier: 1,
    shieldGrant: 1,
    bg: '#5c8bb0',
    ring: '#446a89',
    color: '#ffffff'
  },
  best: {
    key: 'best',
    label: 'Best',
    symbol: '*',
    tier: 1,
    shieldGrant: 0,
    bg: '#81b64c',
    ring: '#618f34',
    color: '#ffffff'
  },
  book: {
    key: 'book',
    label: 'Book',
    symbol: 'Bk',
    tier: 2,
    shieldGrant: 0,
    bg: '#a88865',
    ring: '#816547',
    color: '#ffffff'
  },
  forced: {
    key: 'forced',
    label: 'Forced',
    symbol: '->',
    tier: 1,
    shieldGrant: 0,
    bg: '#7d9b6f',
    ring: '#5d7751',
    color: '#ffffff'
  },
  excellent: {
    key: 'excellent',
    label: 'Excellent',
    symbol: '+',
    tier: 1,
    shieldGrant: 0,
    bg: '#96bc4b',
    ring: '#719232',
    color: '#ffffff'
  },
  good: {
    key: 'good',
    label: 'Good',
    symbol: 'ok',
    tier: 2,
    shieldGrant: 0,
    bg: '#86a666',
    ring: '#65804b',
    color: '#ffffff'
  },
  inaccuracy: {
    key: 'inaccuracy',
    label: 'Inaccuracy',
    symbol: '?!',
    tier: 3,
    shieldGrant: 0,
    bg: '#f0c15c',
    ring: '#bf9433',
    color: '#1e1d1a'
  },
  mistake: {
    key: 'mistake',
    label: 'Mistake',
    symbol: '?',
    tier: 4,
    shieldGrant: 0,
    bg: '#e58f2a',
    ring: '#b36b17',
    color: '#ffffff'
  },
  miss: {
    key: 'miss',
    label: 'Miss',
    symbol: 'X',
    tier: 4,
    shieldGrant: 0,
    bg: '#ee6b55',
    ring: '#c14935',
    color: '#ffffff'
  },
  blunder: {
    key: 'blunder',
    label: 'Blunder',
    symbol: '??',
    tier: 5,
    shieldGrant: 0,
    bg: '#ca3431',
    ring: '#99221f',
    color: '#ffffff'
  }
});

const LASER_TIER_NAMES = Object.freeze({
  1: 'Tier 1 (Top)',
  2: 'Tier 2 (Good / Book)',
  3: 'Tier 3 (Inaccuracy)',
  4: 'Tier 4 (Mistake / Miss)',
  5: 'Tier 5 (Blunder)'
});

function getLaserClassificationInfo(key) {
  return Object.prototype.hasOwnProperty.call(LASER_CLASSIFICATIONS, key)
    ? LASER_CLASSIFICATIONS[key]
    : LASER_CLASSIFICATIONS.good;
}

function getLaserTier(classification) {
  return getLaserClassificationInfo(classification).tier;
}

function isLaserChessState(state) {
  return Boolean(state && getVariantDef(state).laserChess);
}

function isLaserResolvingState(state) {
  return Boolean(
    isLaserChessState(state) &&
      state.laser &&
      state.laser.phase &&
      state.laser.phase !== 'idle'
  );
}

function createInitialLaserSideMeta() {
  return {
    benchmarkTier: null,
    benchmarkLabel: null,
    shield: 0,
    movesPlayed: 0
  };
}

function createInitialLaserMeta() {
  return {
    w: createInitialLaserSideMeta(),
    b: createInitialLaserSideMeta(),
    phase: 'idle', // 'idle' | 'grading' | 'revealing' | 'lasering'
    bookBroken: false,
    lastEvent: null
  };
}

function cloneLaserEvent(ev) {
  if (!ev || typeof ev !== 'object') return null;
  return {
    ply: Number.isFinite(ev.ply) ? ev.ply : 0,
    moverColor: ev.moverColor === 'b' ? 'b' : 'w',
    classification: typeof ev.classification === 'string' ? ev.classification : 'good',
    label: typeof ev.label === 'string' ? ev.label : 'Good',
    tier: Number.isFinite(ev.tier) ? ev.tier : null,
    prevTier: Number.isFinite(ev.prevTier) ? ev.prevTier : null,
    shieldBefore: Number.isFinite(ev.shieldBefore) ? ev.shieldBefore : 0,
    shieldAfter: Number.isFinite(ev.shieldAfter) ? ev.shieldAfter : 0,
    shieldUsed: Boolean(ev.shieldUsed),
    shieldEarned: Number.isFinite(ev.shieldEarned) ? ev.shieldEarned : 0,
    lasered: Boolean(ev.lasered),
    laserTargetSq: ev.laserTargetSq ? { r: ev.laserTargetSq.r, c: ev.laserTargetSq.c } : null,
    laseredPieceCode: typeof ev.laseredPieceCode === 'string' ? ev.laseredPieceCode : null,
    badgeSq: ev.badgeSq ? { r: ev.badgeSq.r, c: ev.badgeSq.c } : null,
    reason: typeof ev.reason === 'string' ? ev.reason : 'safe',
    bestUci: typeof ev.bestUci === 'string' ? ev.bestUci : null,
    evalBeforeCp: Number.isFinite(ev.evalBeforeCp) ? ev.evalBeforeCp : null,
    evalAfterCp: Number.isFinite(ev.evalAfterCp) ? ev.evalAfterCp : null,
    epLoss: Number.isFinite(ev.epLoss) ? ev.epLoss : 0
  };
}

function cloneLaserMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const cloneSide = (s) => ({
    benchmarkTier:
      s && Number.isFinite(s.benchmarkTier) && s.benchmarkTier >= 1 && s.benchmarkTier <= 6
        ? Math.floor(s.benchmarkTier)
        : null,
    benchmarkLabel: s && typeof s.benchmarkLabel === 'string' ? s.benchmarkLabel : null,
    shield: s && Number.isFinite(s.shield) ? Math.max(0, Math.min(2, Math.floor(s.shield))) : 0,
    movesPlayed: s && Number.isFinite(s.movesPlayed) ? Math.max(0, Math.floor(s.movesPlayed)) : 0
  });
  const allowedPhases = ['idle', 'grading', 'revealing', 'lasering'];
  return {
    w: cloneSide(meta.w),
    b: cloneSide(meta.b),
    phase: allowedPhases.includes(meta.phase) ? meta.phase : 'idle',
    bookBroken: Boolean(meta.bookBroken),
    lastEvent: cloneLaserEvent(meta.lastEvent)
  };
}

/* ============================================================================
 * 2. COMPREHENSIVE ECO OPENING BOOK (for Authentic Chess.com "Book" Moves!)
 * ============================================================================ */

const LASER_ECO_LINES = [
  // Open Games (1.e4 e5)
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8',
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f6e4 d2d4 b7b5 a4b3 d7d5 d4e5 c8e6',
  'e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6e4 d2d4 f8e7 d1e2 e4d6 b5c6 b7c6 d4e5 d6b7',
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6 d7c6 e1g1 f7f6 d2d4 e5d4 f3d4 c6c5 d4b3 d8d1',
  'e2e4 e7e5 g1f3 b8c6 f1b5 f7f5 b1c3 f5e4 c3e4 d7d5 f3e5 d5e4 e5c6',
  'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1 a7a6 b2b4 c5a7',
  'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4 c5b4 c2c3 b4a5 d2d4 e5d4 e1g1',
  'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8c5 c2c3 d7d6 e1g1 e8g8',
  'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 c6a5 c4b5 c7c6 d5c6 b7c6',
  'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 f6d5 g5f7 e8f7 d1f3 f7e6 b1c3',
  'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 d4c6 b7c6 e4e5 d8e7 d1e2 f6d5',
  'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 f8c5 c1e3 d8f6 c2c3 g8e7 f1c4',
  'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f1c4 f8c5 c2c3 g8f6',
  'e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5 f8b4 e1g1 e8g8 d2d3 d7d6 c1g5',
  'e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d2d4 d6d5 f1d3 f8e7 e1g1 b8c6',
  'e2e4 e7e5 g1f3 g8f6 b1c3 f8b4 f3e5 e8g8',
  'e2e4 e7e5 g1f3 d7d6 d2d4 e5d4 f3d4 g8f6 b1c3 f8e7 f1e2 e8g8',
  'e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 f1c4 f8g7 e1g1 d7d6 d2d4',
  'e2e4 e7e5 f2f4 d7d5 e4d5 e5e4 d2d3 g8f6',
  'e2e4 e7e5 b1c3 g8f6 f2f4 d7d5 f4e5 f6e4 g1f3 f8e7 d2d4',
  'e2e4 e7e5 b1c3 b8c6 f1c4 g8f6 d2d3 f8c5',
  'e2e4 e7e5 f1c4 g8f6 d2d3 c7c6 g1f3 d7d5',
  'e2e4 e7e5 d2d4 e5d4 d1d4 b8c6 d4e3 g8f6',
  // Sicilian Defense (1.e4 c5)
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 f1e3 e7e5 d4b3 c8e6 f2f3',
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 c1g5 e7e6 f2f4 f8e7 d1f3',
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 f1e2 e7e5 d4b3 f8e7 e1g1',
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6 c1e3 f8g7 f2f3 e8g8 d1d2 b8c6',
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 b8c6 c1g5 e7e6 d1d2 f8e7 e1c1',
  'e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5 d4b5 d7d6 c1g5 a7a6 b5a3 b7b5',
  'e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g7g6 c2c4 f8g7 c1e3 g8f6 b1c3',
  'e2e4 c7c5 g1f3 b8c6 f1b5 g7g6 e1g1 f8g7 f1e1 e7e5',
  'e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6 b1c3 d8c7 c1e3 a7a6',
  'e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 a7a6 f1d3 g8f6 e1g1 d8c7',
  'e2e4 c7c5 c2c3 g8f6 e4e5 f6d5 d2d4 c5d4 g1f3 b8c6 f1c4',
  'e2e4 c7c5 c2c3 d7d5 e4d5 d8d5 d2d4 g8f6 g1f3 e7e6',
  'e2e4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7 d2d3 d7d6',
  'e2e4 c7c5 b1c3 d7d6 f2f4 g7g6 g1f3 f8g7',
  'e2e4 c7c5 d2d4 c5d4 c2c3 d4c3 b1c3 b8c6 g1f3 d7d6 f1c4',
  'e2e4 c7c5 g1f3 d7d6 f1b5 c8d7 b5d7 d8d7 e1g1 b8c6',
  // French Defense (1.e4 e6)
  'e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5 c7c5 a2a3 b4c3 b2c3 g8e7 d1g4',
  'e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 c1g5 f8e7 e4e5 f6d7 g5e7 d8e7 f2f4',
  'e2e4 e7e6 d2d4 d7d5 b1d2 g8f6 e4e5 f6d7 f1d3 c7c5 c2c3 b8c6',
  'e2e4 e7e6 d2d4 d7d5 b1d2 c7c5 e4d5 e6d5 g1f3 b8c6 f1b5',
  'e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3 d8b6 a2a3',
  'e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3 g8f6 f1d3 f8d6 e1g1 e8g8',
  // Caro-Kann Defense (1.e4 c6)
  'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6 h2h4 h7h6 g1f3 b8d7',
  'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 g8f6 e4f6 e7f6 c2c3 f8d6 f1d3',
  'e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6 f1e2 c6c5 e1g1 b8c6',
  'e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 f1d3 b8c6 c2c3 g8f6 c1f4 c8g4',
  'e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 c2c4 g8f6 b1c3 e7e6 g1f3',
  'e2e4 c7c6 d2d4 d7d5 f2f3 d5e4 f3e4 e7e5 g1f3',
  'e2e4 c7c6 g1f3 d7d5 b1c3 c8g4 h2h3 g4f3 d1f3 e7e6',
  // Other 1.e4 Defenses
  'e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3 c8f5 f1c4 e7e6',
  'e2e4 d7d5 e4d5 g8f6 d2d4 f6d5 g1f3 g7g6 f1e2 f8g7',
  'e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 g1f3 f8g7 f1e2 e8g8 e1g1',
  'e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 f2f4 f8g7 g1f3 e8g8',
  'e2e4 g7g6 d2d4 f8g7 b1c3 d7d6 g1f3',
  'e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 g1f3 c8g4 f1e2',
  'e2e4 b8c6 d2d4 d7d5 e4e5 c8f5',
  'e2e4 b7b6 d2d4 c8b7 f1d3 e7e6',
  // Queen's Gambit & 1.d4 d5
  'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3 h7h6 g5h4',
  'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5 e6d5 c1g5 c7c6 e2e3 f8e7 f1d3',
  'd2d4 d7d5 c2c4 e7e6 g1f3 g8f6 g2g3 f8e7 f1g2 e8g8 e1g1 d5c4',
  'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4 c8f5 e2e3 e7e6 f1c4',
  'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 e7e6 e2e3 b8d7 f1d3 d5c4 d3c4 b7b5',
  'd2d4 d7d5 c2c4 c7c6 c4d5 c6d5 b1c3 g8f6 c1f4 b8c6 e2e3',
  'd2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 c7c5 e1g1 a7a6',
  'd2d4 d7d5 c2c4 e7e6 b1c3 c7c5 c4d5 e6d5 g1f3 b8c6 g2g3',
  'd2d4 d7d5 c1f4 g8f6 e2e3 c7c5 c2c3 b8c6 b1d2 e7e6 g1f3 f8d6',
  'd2d4 d7d5 g1f3 g8f6 c1f4 e7e6 e2e3 f8d6 f4g3 e8g8 b1d2',
  'd2d4 d7d5 g1f3 g8f6 e2e3 e7e6 f1d3 c7c5 c2c3 b8c6 b1d2',
  // Indian Defenses (1.d4 Nf6)
  'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8 f1d3 d7d5 g1f3 c7c5 e1g1',
  'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4 d1c2 e8g8 a2a3 b4c3 c2c3 b7b6',
  'd2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3 c8a6 b2b3 f8b4 c1d2',
  'd2d4 g8f6 c2c4 e7e6 g1f3 f8b4 c1d2 d8e7 g2g3',
  'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5 e1g1 b8c6',
  'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 f2f3 e8g8 c1e3 e7e5',
  'd2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5 e2e4 d5c3 b2c3 f8g7 g1f3 c7c5',
  'd2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3 e6d5 c4d5 d7d6 e2e4 g7g6 g1f3 f8g7',
  'd2d4 g8f6 c2c4 c7c5 d4d5 b7b5 c4b5 a7a6 b5a6 g7g6 b1c3 c8a6',
  'd2d4 g8f6 c1g5 f6e4 g5f4 d7d5 e2e3 c7c5',
  'd2d4 g8f6 g1f3 e7e6 c1g5 c7c5 e2e3',
  'd2d4 g8f6 c1f4 d7d5 e2e3 e7e6 g1f3 c7c5 c2c3',
  'd2d4 f7f5 g2g3 g8f6 f1g2 e7e6 g1f3 f8e7 e1g1 e8g8 c2c4 d7d6',
  'd2d4 f7f5 c2c4 g8f6 g2g3 g7g6 f1g2 f8g7 g1f3',
  // Flank Openings (English, Reti, Bird, KIA)
  'c2c4 e7e5 b1c3 g8f6 g1f3 b8c6 g2g3 d7d5 c4d5 f6d5 f1g2 d5b6',
  'c2c4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7 g1f3 g8f6 e1g1 e8g8',
  'c2c4 g8f6 b1c3 e7e6 g1f3 d7d5 d2d4 f8e7',
  'c2c4 e7e6 g1f3 d7d5 g2g3 g8f6 f1g2 f8e7 e1g1 e8g8',
  'g1f3 d7d5 g2g3 g8f6 f1g2 e7e6 e1g1 f8e7 c2c4 e8g8 d2d4',
  'g1f3 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 d2d4 e8g8',
  'g1f3 d7d5 c2c4 d5d4 b2b4 f7f6',
  'f2f4 d7d5 g1f3 g8f6 e2e3 g7g6 f1e2 f8g7',
  'b2b3 e7e5 c1b2 b8c6 e2e3 g8f6 f1b5',
  'g2g3 d7d5 f1g2 g8f6 g1f3 c7c6 e1g1 c8f5'
];

let laserOpeningBookSet = null;

function computeLaserBookKey(board, turn, castling) {
  let out = '';
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    for (let c = 0; c < 8; c++) {
      const code = board[r][c];
      if (!code) {
        empty++;
      } else {
        if (empty > 0) {
          out += String(empty);
          empty = 0;
        }
        const ch = code[1];
        out += code[0] === 'w' ? ch.toUpperCase() : ch;
      }
    }
    if (empty > 0) out += String(empty);
    if (r < 7) out += '/';
  }
  const cr =
    (castling?.wK ? 'K' : '') +
    (castling?.wQ ? 'Q' : '') +
    (castling?.bK ? 'k' : '') +
    (castling?.bQ ? 'q' : '');
  return `${out} ${turn} ${cr || '-'}`;
}

function getLaserOpeningBookSet() {
  if (laserOpeningBookSet) return laserOpeningBookSet;
  const set = new Set();
  for (const line of LASER_ECO_LINES) {
    let st = createInitialState('standard');
    const tokens = line.split(' ');
    for (const uci of tokens) {
      if (uci.length < 4) break;
      const from = { r: 8 - Number(uci[1]), c: uci.charCodeAt(0) - 97 };
      const to = { r: 8 - Number(uci[3]), c: uci.charCodeAt(2) - 97 };
      const promo = uci.length > 4 ? uci[4] : null;
      const next = tryMakeMove(st, from, to, promo);
      if (!next) break;
      st = next;
      set.add(computeLaserBookKey(st.board, st.turn, st.castling));
    }
  }
  laserOpeningBookSet = set;
  return set;
}

function isLaserBookPosition(state) {
  if (!state || !state.board) return false;
  if ((state.moveHistory?.length || 0) > 20) return false;
  if (state.laser && state.laser.bookBroken) return false;
  const key = computeLaserBookKey(state.board, state.turn, state.castling);
  return getLaserOpeningBookSet().has(key);
}

/* ============================================================================
 * 3. MANDATORY KING CAPTURE DETECTION (EXPOSED KING AFTER LASER)
 * ============================================================================ */

function getLaserKingCaptureMoves(state, color = state?.turn) {
  if (!state || !isLaserChessState(state) || state.status !== 'playing') return [];
  const enemy = color === 'w' ? 'b' : 'w';
  const enemyKingCode = enemy + 'k';
  const all = getAllLegalMoves(state, color);
  return all.filter((m) => {
    if (!m.captureSq) return false;
    return state.board[m.captureSq.r]?.[m.captureSq.c] === enemyKingCode;
  });
}

function findKingSquareOnBoard(board, color) {
  const target = color + 'k';
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] === target) return { r, c };
    }
  }
  return null;
}

/* ============================================================================
 * 4. CHESS.COM-FAITHFUL GAME REVIEW CLASSIFIER
 * ============================================================================ */

// Chess.com expected points curve from mover's POV (0.0 = dead lost, 0.5 = equal, 1.0 = dead won)
function laserCpToExpectedPoints(cp, mateIn = null) {
  if (mateIn !== null && mateIn !== undefined) {
    if (mateIn > 0) return 1.0;
    if (mateIn < 0) return 0.0;
  }
  if (typeof cp !== 'number' || !Number.isFinite(cp)) return 0.5;
  if (cp >= 25000) return 1.0;
  if (cp <= -25000) return 0.0;
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

function getLaserPieceValue(type) {
  switch (type) {
    case 'p': return 1;
    case 'n': return 3;
    case 'b': return 3;
    case 'r': return 5;
    case 'q': return 9;
    case 'k': return 100;
    default: return 0;
  }
}

// Compute static material balance (mover minus enemy) on a board
function computeBoardMaterialForColor(board, color) {
  let diff = 0;
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const code = board[r][c];
      if (!code) continue;
      const val = getLaserPieceValue(code[1]);
      if (val >= 100) continue;
      diff += code[0] === color ? val : -val;
    }
  }
  return diff;
}

// Estimates the best immediate capture gain (in piece points) for `attackerColor` on `sq`
function estimateStaticCaptureLossOnSquare(state, sq, victimColor) {
  const code = state.board[sq.r]?.[sq.c];
  if (!code || code[0] !== victimColor) return 0;
  const victimVal = getLaserPieceValue(code[1]);
  if (victimVal < 3 || victimVal >= 100) return 0;

  const oppColor = victimColor === 'w' ? 'b' : 'w';
  const oppMoves = getAllLegalMoves({ ...state, turn: oppColor, status: 'playing' }, oppColor);
  const attackers = oppMoves.filter((m) => m.to.r === sq.r && m.to.c === sq.c);
  if (attackers.length === 0) return 0;

  let lowestAttVal = Infinity;
  for (const am of attackers) {
    const ac = state.board[am.from.r]?.[am.from.c];
    if (!ac) continue;
    const av = getLaserPieceValue(ac[1]);
    if (av < lowestAttVal) lowestAttVal = av;
  }
  if (!Number.isFinite(lowestAttVal)) return 0;

  // Check if victimColor defends sq after lowest attacker captures
  const probeMove = attackers.find((am) => {
    const ac = state.board[am.from.r]?.[am.from.c];
    return ac && getLaserPieceValue(ac[1]) === lowestAttVal;
  });
  if (!probeMove) return 0;

  const afterCapBoard = executeMoveOnBoard(state, probeMove);
  const afterCapState = {
    ...state,
    board: afterCapBoard,
    turn: victimColor,
    enPassant: null,
    status: 'playing'
  };
  const recaptures = getAllLegalMoves(afterCapState, victimColor).filter(
    (m) => m.to.r === sq.r && m.to.c === sq.c
  );

  if (recaptures.length === 0) {
    // Completely hanging piece!
    return victimVal;
  }
  // Defended, but attacked by a significantly cheaper piece (e.g. Q attacked by B/N/P or R by B/N/P)
  return Math.max(0, victimVal - lowestAttVal);
}

// Authentic Chess.com Brilliant (!!) sacrifice detector:
// Checks whether the played move offers a genuine non-pawn material sacrifice (>= 2 points)
// that was not already a trivial losing trade, while Stockfish confirms it is top-tier.
function detectLaserBrilliantSacrifice(preState, postState, move, moverColor) {
  if (!preState || !postState || !move || !move.from || !move.to) return false;
  const movingCode = preState.board[move.from.r]?.[move.from.c];
  if (!movingCode || movingCode[0] !== moverColor) return false;

  const moverType = move.promotion || movingCode[1];
  const moverVal = getLaserPieceValue(moverType);
  const capCode = move.captureSq ? preState.board[move.captureSq.r]?.[move.captureSq.c] : null;
  const capVal = capCode ? getLaserPieceValue(capCode[1]) : 0;

  // Case 1: Moved non-pawn piece lands on a square where opponent wins >= 2 material net immediately
  if (moverVal >= 3 && moverVal < 100) {
    const destLoss = estimateStaticCaptureLossOnSquare(postState, move.to, moverColor);
    const netSac = destLoss - capVal;
    if (netSac >= 2) {
      return true;
    }
  }

  // Case 2: Left another friendly non-pawn piece (N/B/R/Q) newly en prise / sacrificial to launch a tactic
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (r === move.to.r && c === move.to.c) continue;
      const code = postState.board[r][c];
      if (!code || code[0] !== moverColor) continue;
      const val = getLaserPieceValue(code[1]);
      if (val < 3 || val >= 100) continue;

      const lossAfter = estimateStaticCaptureLossOnSquare(postState, { r, c }, moverColor);
      if (lossAfter - capVal >= 3) {
        // Confirm it wasn't simply an unavoidable piece that was already dead with no escape
        // AND the player actively ignored saving it (didn't move that piece)
        const lossBefore = estimateStaticCaptureLossOnSquare(preState, { r, c }, moverColor);
        if (lossAfter >= 3 && (lossBefore >= 3 || lossAfter > lossBefore)) {
          return true;
        }
      }
    }
  }

  return false;
}

// Filters out trivial automatic recaptures on the same square so Chess.com "Great" (!) feels authentic
function isTrivialObviousRecapture(preState, move, moverColor) {
  if (!preState || !move || !move.captureSq || !preState.lastMove?.to) return false;
  if (move.to.r !== preState.lastMove.to.r || move.to.c !== preState.lastMove.to.c) return false;
  const movingCode = preState.board[move.from.r]?.[move.from.c];
  const capCode = preState.board[move.captureSq.r]?.[move.captureSq.c];
  if (!movingCode || !capCode) return false;
  const moverVal = getLaserPieceValue(movingCode[1]);
  const capVal = getLaserPieceValue(capCode[1]);
  // Recapturing an equal or higher value piece on the exact square opponent just moved to
  return capVal >= moverVal;
}

/**
 * Classifies a move using Chess.com Game Review standards.
 * All evals passed in MUST be from the MOVER'S POV (+ = mover better, - = mover worse).
 */
function classifyLaserMove(params) {
  const {
    preState,
    postState,
    move,
    moverColor,
    legalMoveCount,
    playedUci,
    bestUci,
    bestCp,
    bestMateIn = null,
    secondCp = null,
    secondMateIn = null,
    playedCp,
    playedMateIn = null,
    prevOppEpLoss = 0
  } = params;

  // 1. Forced: strictly 1 legal move
  if (legalMoveCount === 1) {
    return buildGradeOutput('forced', 0, bestCp, playedCp, bestUci);
  }

  const bestEp = laserCpToExpectedPoints(bestCp, bestMateIn);
  const isEngineBest = Boolean(playedUci && bestUci && playedUci === bestUci);
  const playedEp = isEngineBest ? bestEp : laserCpToExpectedPoints(playedCp, playedMateIn);
  const secondEp =
    secondCp !== null || (secondMateIn !== null && secondMateIn !== undefined)
      ? laserCpToExpectedPoints(secondCp, secondMateIn)
      : null;

  const rawEpLoss = Math.max(0, bestEp - playedEp);
  const bothNonMate =
    (bestMateIn === null || bestMateIn === undefined) &&
    (playedMateIn === null || playedMateIn === undefined);
  const cpLoss =
    isEngineBest || !bothNonMate
      ? 0
      : Math.max(
          0,
          (Number.isFinite(bestCp) ? bestCp : 0) - (Number.isFinite(playedCp) ? playedCp : 0)
        );
  // Prevent logistic Expected Points saturation above ±500cp from grading hung pieces as "Best":
  // In equal/normal games (-450..+450cp), rawEpLoss already dominates; in lopsided games (+15/-20),
  // cpLoss / 2200 ensures losing 300cp (a minor piece) is a Mistake and 500cp+ is a Blunder.
  const epLoss = isEngineBest ? 0 : Math.max(rawEpLoss, cpLoss / 2200);
  const secondGap = secondEp !== null ? Math.max(0, bestEp - secondEp) : 0;

  // 2. Book: established opening theory (before any laser disruption)
  if (isLaserBookPosition(postState) && epLoss <= 0.04) {
    return buildGradeOutput('book', epLoss, bestCp, playedCp, bestUci);
  }

  // 3. Brilliant (!!): genuine non-pawn sacrifice that is best/near-best,
  //    doesn't leave mover dead lost, and isn't already trivially winning with tons of moves
  if (
    (isEngineBest || (epLoss <= 0.02 && cpLoss <= 25)) &&
    playedEp >= 0.44 &&
    (bestEp <= 0.94 || secondGap >= 0.12) &&
    !isTrivialObviousRecapture(preState, move, moverColor) &&
    detectLaserBrilliantSacrifice(preState, postState, move, moverColor)
  ) {
    return buildGradeOutput('brilliant', epLoss, bestCp, playedCp, bestUci);
  }

  // 4. Great (!): the ONLY good move (decisive gap to 2nd best), critical tactic / defense / punishment
  const isOnlyGoodMove =
    (isEngineBest || (epLoss <= 0.015 && cpLoss <= 20)) &&
    secondEp !== null &&
    secondGap >= 0.16 &&
    secondEp < 0.86 &&
    playedEp >= 0.36 &&
    !isTrivialObviousRecapture(preState, move, moverColor);

  const isPunishingBlunder =
    (isEngineBest || (epLoss <= 0.012 && cpLoss <= 20)) &&
    prevOppEpLoss >= 0.15 &&
    secondEp !== null &&
    secondGap >= 0.13 &&
    bestEp >= 0.62 &&
    !isTrivialObviousRecapture(preState, move, moverColor);

  if (isOnlyGoodMove || isPunishingBlunder) {
    return buildGradeOutput('great', epLoss, bestCp, playedCp, bestUci);
  }

  // 5. Special check: allowing a forced mate when you weren't getting mated -> Blunder
  const allowedNewMate =
    playedMateIn !== null &&
    playedMateIn < 0 &&
    !(bestMateIn !== null && bestMateIn < 0);
  if (allowedNewMate) {
    return buildGradeOutput('blunder', Math.max(epLoss, 0.35), bestCp, playedCp, bestUci);
  }

  // 6. Special check: throwing away a forced mate
  const threwForcedMate =
    bestMateIn !== null &&
    bestMateIn > 0 &&
    !(playedMateIn !== null && playedMateIn > 0);
  if (threwForcedMate) {
    if (playedEp < 0.42) {
      return buildGradeOutput('blunder', Math.max(epLoss, 0.3), bestCp, playedCp, bestUci);
    }
    if (playedEp < 0.82) {
      return buildGradeOutput('miss', Math.max(epLoss, 0.16), bestCp, playedCp, bestUci);
    }
    return buildGradeOutput('mistake', Math.max(epLoss, 0.14), bestCp, playedCp, bestUci);
  }

  // 7. Best (*): top engine choice or a true near-zero tie (<= 15cp)
  if (isEngineBest || (epLoss <= 0.008 && cpLoss <= 15)) {
    return buildGradeOutput('best', epLoss, bestCp, playedCp, bestUci);
  }

  // 8. Standard Chess.com Expected Points Loss bands + Miss detection
  if (epLoss <= 0.025) {
    return buildGradeOutput('excellent', epLoss, bestCp, playedCp, bestUci);
  }
  if (epLoss <= 0.055) {
    return buildGradeOutput('good', epLoss, bestCp, playedCp, bestUci);
  }
  if (epLoss <= 0.105) {
    return buildGradeOutput('inaccuracy', epLoss, bestCp, playedCp, bestUci);
  }

  // Chess.com "Miss": failed to punish a big winning opportunity/blunder, landing in roughly equal/playable territory
  const hadClearWinningShot =
    bestEp >= 0.68 &&
    (secondGap >= 0.13 || prevOppEpLoss >= 0.14);
  if (hadClearWinningShot && epLoss >= 0.11 && playedEp >= 0.42) {
    return buildGradeOutput('miss', epLoss, bestCp, playedCp, bestUci);
  }

  if (epLoss <= 0.205) {
    return buildGradeOutput('mistake', epLoss, bestCp, playedCp, bestUci);
  }

  return buildGradeOutput('blunder', epLoss, bestCp, playedCp, bestUci);
}

function buildGradeOutput(classification, epLoss, evalBeforeCp, evalAfterCp, bestUci) {
  const info = getLaserClassificationInfo(classification);
  return {
    classification: info.key,
    label: info.label,
    symbol: info.symbol,
    tier: info.tier,
    shieldEarned: info.shieldGrant,
    epLoss: Math.round(epLoss * 1000) / 1000,
    evalBeforeCp: Number.isFinite(evalBeforeCp) ? Math.round(evalBeforeCp) : 0,
    evalAfterCp: Number.isFinite(evalAfterCp) ? Math.round(evalAfterCp) : 0,
    bestUci: bestUci || null
  };
}

/* ============================================================================
 * 5. EXACT LASER TURN RESOLUTION, SHIELD MATH & BOARD SETTLEMENT (RULES 2-5, 7)
 * ============================================================================ */

function getLaserTargetSquareForMove(postMoveState, move, moverColor, missedKingCapture = false) {
  if (missedKingCapture) {
    return findKingSquareOnBoard(postMoveState.board, moverColor);
  }
  if (!move) return null;
  // Rule 5: Castling lasers the ROOK; the King stays safely on its castled square!
  if (move.castleSide && move.rookMove?.to) {
    return { r: move.rookMove.to.r, c: move.rookMove.to.c };
  }
  // Standard move, capture, pawn promotion, or King move -> destination square
  if (move.to) {
    return { r: move.to.r, c: move.to.c };
  }
  return null;
}

/**
 * Pure computation of the Laser outcome given a completed move + Stockfish grade.
 * Does not mutate inputs.
 */
function computeLaserResolutionEvent(prevState, postMoveState, move, moverColor, gradeResult, options = {}) {
  const ply = postMoveState.moveHistory.length;
  const prevLaser = cloneLaserMeta(prevState.laser) || createInitialLaserMeta();
  const sideMeta = prevLaser[moverColor];
  const prevTier = sideMeta.benchmarkTier; // null on Move 1!
  const shieldBefore = sideMeta.shield || 0;

  // Special Rule 4: Mandatory King Capture failure -> active player's own King is lasered immediately!
  // Shield Protection does NOT prevent this loss!
  if (options.missedKingCapture) {
    const kingSq = getLaserTargetSquareForMove(postMoveState, move, moverColor, true);
    return {
      ply,
      moverColor,
      classification: 'blunder',
      label: 'Missed King Capture',
      tier: 5,
      prevTier,
      shieldBefore,
      shieldAfter: shieldBefore,
      shieldUsed: false,
      shieldEarned: 0,
      lasered: true,
      laserTargetSq: kingSq,
      laseredPieceCode: kingSq ? postMoveState.board[kingSq.r]?.[kingSq.c] || (moverColor + 'k') : moverColor + 'k',
      badgeSq: move?.to ? { r: move.to.r, c: move.to.c } : kingSq,
      reason: 'missed_king_capture',
      bestUci: null,
      evalBeforeCp: null,
      evalAfterCp: null,
      epLoss: 1.0
    };
  }

  const classification = gradeResult?.classification || 'good';
  const info = getLaserClassificationInfo(classification);
  const tier = info.tier;
  const isMove1 = prevTier === null;
  const isBookImmune = info.key === 'book';
  const droppedTier = !isMove1 && !isBookImmune && tier > prevTier;

  let shieldUsed = false;
  let lasered = false;
  let reason = isMove1 ? 'move_1' : 'safe';

  if (droppedTier) {
    if (shieldBefore > 0) {
      shieldUsed = true;
      lasered = false;
      reason = 'shielded';
    } else {
      lasered = true;
      reason = 'tier_drop';
    }
  }

  // Rule 3: Shield countdown (subtract 1 if entered protected, even if safe) + refresh to highest
  const afterTick = shieldBefore > 0 ? shieldBefore - 1 : 0;
  const shieldEarned = info.shieldGrant || 0;
  const shieldAfter = Math.max(afterTick, shieldEarned);

  const laserTargetSq = lasered ? getLaserTargetSquareForMove(postMoveState, move, moverColor, false) : null;
  const laseredPieceCode =
    laserTargetSq ? postMoveState.board[laserTargetSq.r]?.[laserTargetSq.c] || null : null;
  const badgeSq = move?.to ? { r: move.to.r, c: move.to.c } : null;

  return {
    ply,
    moverColor,
    classification: info.key,
    label: info.label,
    tier,
    prevTier,
    shieldBefore,
    shieldAfter,
    shieldUsed,
    shieldEarned,
    lasered,
    laserTargetSq,
    laseredPieceCode,
    badgeSq,
    reason,
    bestUci: gradeResult?.bestUci || null,
    evalBeforeCp: Number.isFinite(gradeResult?.evalBeforeCp) ? gradeResult.evalBeforeCp : null,
    evalAfterCp: Number.isFinite(gradeResult?.evalAfterCp) ? gradeResult.evalAfterCp : null,
    epLoss: Number.isFinite(gradeResult?.epLoss) ? gradeResult.epLoss : 0
  };
}

/**
 * Applies the settled Laser event onto `postMoveState`, removing any lasered piece,
 * updating benchmarks/shields, resetting 50-move clock on laser, and checking terminal conditions.
 */
function applyLaserSettlementToState(postMoveState, event) {
  const settled = cloneState(postMoveState);
  if (!settled.laser) settled.laser = createInitialLaserMeta();

  const moverColor = event.moverColor;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';

  // Update benchmark & shield
  const sideMeta = settled.laser[moverColor];
  if (event.reason !== 'missed_king_capture') {
    sideMeta.benchmarkTier = event.tier;
    sideMeta.benchmarkLabel = event.classification;
    sideMeta.shield = event.shieldAfter;
    sideMeta.movesPlayed = (sideMeta.movesPlayed || 0) + 1;
  }

  let kingWasLasered = false;

  if (event.lasered && event.laserTargetSq) {
    const { r, c } = event.laserTargetSq;
    const victim = settled.board[r]?.[c];
    if (victim === moverColor + 'k') {
      kingWasLasered = true;
    }
    settled.board[r][c] = null;
    settled.laser.bookBroken = true;

    // Rule 7: 50-move clock resets on any lasered piece!
    settled.halfMoveClock = 0;

    // Keep castling rights clean if a corner rook was lasered
    if (r === 7 && c === 7) settled.castling.wK = false;
    if (r === 7 && c === 0) settled.castling.wQ = false;
    if (r === 0 && c === 7) settled.castling.bK = false;
    if (r === 0 && c === 0) settled.castling.bQ = false;
  }

  // Recompute terminal status on the settled board!
  if (kingWasLasered || event.reason === 'missed_king_capture') {
    settled.status = 'laser_king';
    settled.winner = enemyColor;
    settled.inCheck = false;
  } else {
    // Replace pre-laser position count with the true settled board position count
    if (event.lasered) {
      const preLaserKey = computePositionKey(postMoveState);
      if (settled.positionCounts[preLaserKey] > 0) {
        settled.positionCounts[preLaserKey] -= 1;
      }
      const posKey = computePositionKey(settled);
      settled.positionCounts[posKey] = (settled.positionCounts[posKey] || 0) + 1;
    }

    const nextTurn = settled.turn;
    const nextEnemy = nextTurn === 'w' ? 'b' : 'w';
    const kingCaptures = getLaserKingCaptureMoves(settled, nextTurn);
    settled.inCheck = isInCheck(settled, nextTurn);

    if (kingCaptures.length > 0) {
      // Rule 4: Exposed King is capturable on opponent's turn -> stay 'playing' (Mandatory King Capture!)
      settled.status = 'playing';
      settled.winner = null;
    } else {
      const legalMoves = getAllLegalMoves(settled, nextTurn);
      const posKey = computePositionKey(settled);
      if (legalMoves.length === 0) {
        if (settled.inCheck) {
          settled.status = 'checkmate';
          settled.winner = nextEnemy;
        } else {
          settled.status = 'stalemate';
          settled.winner = null;
        }
      } else if ((settled.positionCounts[posKey] || 0) >= 3) {
        settled.status = 'draw_repetition';
        settled.winner = null;
      } else if (settled.halfMoveClock >= 100) {
        settled.status = 'draw_50';
        settled.winner = null;
      } else if (hasInsufficientMaterial(settled)) {
        settled.status = 'draw_material';
        settled.winner = null;
      } else {
        settled.status = 'playing';
        settled.winner = null;
      }
    }
  }

  settled.laser.phase = 'idle';
  settled.laser.lastEvent = cloneLaserEvent(event);

  // Update the latest historyFrame so replay (< / >) and move list reflect the final settled board & grade!
  if (settled.historyFrames && settled.historyFrames.length > 0) {
    const lastIdx = settled.historyFrames.length - 1;
    const prevFrame = settled.historyFrames[lastIdx];
    const nextMeta = {
      ...(prevFrame.meta || {}),
      laserGrade: {
        moverColor: event.moverColor || null,
        classification: event.classification,
        label: event.label,
        tier: event.tier,
        lasered: Boolean(event.lasered),
        laseredPieceCode: event.laseredPieceCode || null,
        shieldUsed: Boolean(event.shieldUsed),
        shieldEarned: event.shieldEarned || 0,
        reason: event.reason,
        laserTargetSq: event.laserTargetSq ? { ...event.laserTargetSq } : null,
        badgeSq: event.badgeSq ? { ...event.badgeSq } : null
      }
    };
    settled.historyFrames[lastIdx] = makeHistoryFrame(settled, nextMeta);
  }

  return settled;
}
