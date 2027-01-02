'use strict';

const crypto = require('crypto');

// Importance is never guessed from words: a memory starts neutral and a model judges it later
// (see temporal-knowledge-graph.js pendingJudgements/applyJudgement), in whatever language it is written.
const NEUTRAL_IMPORTANCE = 0.5;

class SpecialEventHighlighter {
  constructor(tkg) {
    this.tkg = tkg;
  }

  classify(content, source, eventType, metadata = {}) {
    const given = Number(metadata.importance);
    const importance = metadata.importance != null && Number.isFinite(given)
      ? Math.max(0, Math.min(1, given))
      : NEUTRAL_IMPORTANCE;
    return { importance, isSpecial: importance >= 0.7, patterns: [] };
  }

  getUnresolved(limit = 20) {
    return this.tkg.getSpecialEvents(limit, true);
  }

  getAll(limit = 20) {
    return this.tkg.getSpecialEvents(limit, false);
  }

  resolve(specialEventId) {
    return this.tkg.resolveSpecialEvent(specialEventId);
  }

  formatSpecialEventsSummary(limit = 5) {
    const events = this.getUnresolved(limit);
    if (events.length === 0) return 'No unresolved special events.';

    const lines = events.map((e, i) => {
      return `${i + 1}. ${e.event_name} (importance: ${e.importance})${e.summary ? ` - ${e.summary.substring(0, 150)}` : ''}`;
    });

    return '=== UNRESOLVED SPECIAL EVENTS ===\n' + lines.join('\n');
  }
}

module.exports = SpecialEventHighlighter;
module.exports.NEUTRAL_IMPORTANCE = NEUTRAL_IMPORTANCE;
