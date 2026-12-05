/* Dedicated Web Worker for Tier-2 Variant Search Engine */
'use strict';

const querySuffix =
  typeof self !== 'undefined' && self.location && self.location.search
    ? self.location.search
    : '';

importScripts(
  'variants.js' + querySuffix,
  'schrodinger.js' + querySuffix,
  'premove-chess.js' + querySuffix,
  'engine.js' + querySuffix,
  'bot-search.js' + querySuffix
);

self.onmessage = function (e) {
  const data = e && e.data ? e.data : {};
  if (data.type !== 'search') return;
  try {
    const result = findBestTier2BotMove(data.state, data.botColor, {
      elo: data.elo,
      timeBudgetMs: data.timeBudgetMs
    });
    self.postMessage({
      type: 'result',
      reqId: data.reqId,
      move: result && result.move ? result.move : null,
      evalCp: result ? result.evalCp || 0 : 0,
      depth: result ? result.depth || 0 : 0,
      nodes: result ? result.nodes || 0 : 0
    });
  } catch (err) {
    self.postMessage({
      type: 'error',
      reqId: data.reqId,
      message: err && err.message ? err.message : String(err)
    });
  }
};
