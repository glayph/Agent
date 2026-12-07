'use strict';

const assert = require('assert');
const path = require('path');
const fs = require('fs').promises;
const TemporalKnowledgeGraph = require('../temporal-knowledge-graph');
const WorkingMemoryAnchor = require('../working-memory-anchor');
const SpecialEventHighlighter = require('../special-event-highlighter');
const MemoryConsolidationDaemon = require('../memory-consolidation-daemon');
const AgentMemoryIntegration = require('../agent-memory-integration');

const TEST_DB = path.join(__dirname, '..', '..', 'data_test', 'test-tkg.db');

async function cleanTestDb() {
  try { await fs.unlink(TEST_DB); } catch {}
  try { await fs.unlink(TEST_DB + '-wal'); } catch {}
  try { await fs.unlink(TEST_DB + '-shm'); } catch {}
}

async function runTests() {
  console.log('\u{1F9EA} Starting Temporal Knowledge Graph Integration Tests...\n');
  let failures = 0;
  const startTime = Date.now();

  const test = async (name, fn) => {
    try {
      await fn();
      console.log(`\u2705 [PASS] ${name}`);
    } catch (err) {
      console.error(`\u274C [FAIL] ${name}`);
      console.error(`  ${err.message}`);
      failures++;
    }
  };

  // ═══════════════════════════════════════
  // TKG: INITIALIZATION
  // ═══════════════════════════════════════
  await test('TKG: Initialize SQLite database with schema', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();
    assert(tkg.initialized === true);
    assert(tkg.db !== null);

    const tables = tkg.db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
    const tableNames = tables.map(t => t.name);
    assert(tableNames.includes('hourly_chunks'), 'hourly_chunks table missing');
    assert(tableNames.includes('events'), 'events table missing');
    assert(tableNames.includes('entities'), 'entities table missing');
    assert(tableNames.includes('entity_edges'), 'entity_edges table missing');
    assert(tableNames.includes('working_anchor'), 'working_anchor table missing');
    assert(tableNames.includes('daily_summaries'), 'daily_summaries table missing');
    assert(tableNames.includes('special_events_index'), 'special_events_index table missing');

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: HOURLY CHUNKS
  // ═══════════════════════════════════════
  await test('TKG: Create and retrieve current hourly chunk', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const chunk = tkg.getOrCreateCurrentChunk();
    assert(chunk !== null, 'Chunk should exist');
    assert(chunk.status === 'ACTIVE', `Expected ACTIVE got ${chunk.status}`);
    assert(chunk.hour_key.length > 0, 'hour_key should be set');
    assert(chunk.event_count === 0, 'New chunk should have 0 events');

    const sameChunk = tkg.getOrCreateCurrentChunk();
    assert(sameChunk.id === chunk.id, 'Re-getting should return same chunk');

    tkg.close();
  });

  await test('TKG: Hours with no activity produce no chunk (empty hours are skipped)', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    // Write one event now, which creates a chunk only for the current hour.
    tkg.writeEvent({ content: 'Test event', source: 'test', event_type: 'test' });

    const currentHourKey = tkg._getHourKey();
    const hoursInRange = tkg.getHoursInRange('2020-01-01T00', '2099-01-01T00');

    // Only the current (active) hour should exist - no placeholder chunks
    // for any other hour should ever be created.
    assert(hoursInRange.length === 1, `Expected exactly 1 chunk (the active hour), got ${hoursInRange.length}`);
    assert(hoursInRange[0].hour_key === currentHourKey, 'The only chunk should be the current active hour');
    assert(typeof tkg.writeEmptyChunk !== 'function', 'writeEmptyChunk should no longer exist');
    assert(typeof tkg.fillMissingEmptyChunks !== 'function', 'fillMissingEmptyChunks should no longer exist');

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: EVENTS
  // ═══════════════════════════════════════
  await test('TKG: Write events and track in hourly chunk', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const result1 = tkg.writeEvent({ content: 'User asked about weather', source: 'user', event_type: 'message' });
    assert(result1.eventId.length > 0);
    assert(result1.isSpecial === false);

    const result2 = tkg.writeEvent({ content: 'URGENT: System security breach detected', source: 'system', event_type: 'alert' });
    assert(result2.isSpecial === true, 'Urgent event should be flagged as special');
    assert(result2.specialEventName.startsWith('HighlightSpecialEvent_'), 'Should generate special event name');

    const chunk = tkg.getOrCreateCurrentChunk();
    assert(chunk.event_count >= 2, `Expected >=2 events, got ${chunk.event_count}`);

    const events = tkg.getEventsInChunk(chunk.id);
    assert(events.length >= 2);

    tkg.close();
  });

  await test('TKG: Recent events retrieval', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg.writeEvent({ content: 'Event 1', source: 'user', event_type: 'message' });
    tkg.writeEvent({ content: 'Event 2', source: 'agent', event_type: 'message' });

    const recent = tkg.getRecentEvents(24);
    assert(recent.length >= 2, `Expected >=2 recent events, got ${recent.length}`);

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: ENTITIES & RELATIONS
  // ═══════════════════════════════════════
  await test('TKG: Entity extraction and creation', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg.writeEvent({
      content: 'Rahim went to Mama House and met Sara',
      source: 'user',
      event_type: 'message',
      entities: [{ name: 'Rahim', type: 'person' }, { name: 'Mama House', type: 'place' }, { name: 'Sara', type: 'person' }]
    });

    const entities = tkg.db.prepare('SELECT * FROM entities').all();
    assert(entities.length >= 3, `Expected >=3 entities, got ${entities.length}`);
    const rahim = entities.find(e => e.name === 'Rahim');
    assert(rahim !== null, 'Rahim entity should exist');
    assert(rahim.is_active === 1);

    tkg.writeEvent({
      content: 'Rahim is returning tomorrow',
      source: 'user',
      event_type: 'message',
      entities: [{ name: 'Rahim', type: 'person' }]
    });

    const rahimUpdated = tkg.db.prepare('SELECT * FROM entities WHERE name = ?').get('Rahim');
    assert(rahimUpdated.access_count >= 2, `Expected >=2 access_count, got ${rahimUpdated.access_count}`);

    tkg.close();
  });

  await test('TKG: Entity relationships with temporal metadata', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg._ensureEntity({ name: 'Rahim', type: 'person' });
    tkg._ensureEntity({ name: 'Mama House', type: 'place' });

    const rahimId = 'rahim';
    const mamaId = 'mama-house';

    const relationResult = tkg.addEntityRelation(rahimId, mamaId, 'went_to', {
      weight: 0.9,
      validFrom: new Date().toISOString()
    });
    assert(relationResult && typeof relationResult.id === 'string');
    const edgeId = relationResult.id;
    assert(edgeId.length > 0);

    const edges = tkg.db.prepare('SELECT * FROM entity_edges').all();
    assert(edges.length === 1);
    assert(edges[0].relation_type === 'went_to');
    assert(edges[0].source_id === 'rahim');

    tkg.deprecateEntityRelation(edgeId);
    const deprecatedEdge = tkg.db.prepare('SELECT * FROM entity_edges WHERE id = ?').get(edgeId);
    assert(deprecatedEdge.valid_until !== null, 'Deprecated edge should have valid_until set');

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: WORKING ANCHOR
  // ═══════════════════════════════════════
  await test('TKG: Working memory anchor CRUD', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const anchor = tkg.getWorkingAnchor();
    assert(anchor.id === 'current', 'Anchor id should be current');

    const updated = tkg.getOrSetWorkingAnchor({
      situation: 'Debugging login issue',
      entities: ['AuthModule', 'UserSession'],
      context: 'Working on authentication flow'
    });

    assert(updated.current_situation.includes('Debugging'), `Expected situation match, got ${updated.current_situation}`);

    let keyEntities = [];
    try { keyEntities = JSON.parse(updated.key_entities); } catch {}
    assert(keyEntities.length >= 2, `Expected >=2 entities, got ${keyEntities.length}`);

    const queriedAnchor = tkg.getWorkingAnchor();
    assert(queriedAnchor.current_situation === updated.current_situation);

    tkg.close();
  });

  await test('TKG: Auto-update anchor on event write', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg.writeEvent({
      content: 'Working on fixing the database connection pool',
      source: 'user',
      event_type: 'message'
    });

    const anchor = tkg.getWorkingAnchor();
    assert(anchor.current_situation.length > 0, 'Situation should be auto-populated');

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: SPECIAL EVENTS
  // ═══════════════════════════════════════
  await test('TKG: Special event classification and retrieval', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg.writeEvent({ content: 'Normal conversation about the weather', source: 'user', event_type: 'message' });
    tkg.writeEvent({ content: 'URGENT: Critical production issue needs immediate attention', source: 'user', event_type: 'message' });
    tkg.writeEvent({ content: 'The team is excited about the breakthrough in quantum optimization', source: 'user', event_type: 'message' });
    tkg.writeEvent({ content: 'Approved the new architecture proposal for Q3', source: 'agent', event_type: 'decision' });

    const specials = tkg.getSpecialEvents(10, false);
    const unresolved = tkg.getSpecialEvents(10, true);

    assert(specials.length >= 2, `Expected >=2 special events, got ${specials.length}`);

    if (unresolved.length > 0) {
      tkg.resolveSpecialEvent(unresolved[0].id);
      const afterResolve = tkg.getSpecialEvents(10, true);
      assert(afterResolve.length < unresolved.length, 'Resolving should reduce unresolved count');
    }

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: CONTEXT WINDOW
  // ═══════════════════════════════════════
  await test('TKG: Context window assembly', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg.writeEvent({ content: 'User asked about the project timeline', source: 'user', event_type: 'message' });
    tkg.writeEvent({ content: 'Rahim is working on the frontend module', source: 'user', event_type: 'message', entities: [{ name: 'Rahim', type: 'person' }] });

    tkg.getOrSetWorkingAnchor({
      situation: 'Software development project',
      entities: ['Rahim', 'Frontend'],
      context: 'Active sprint'
    });

    const context = tkg.getContextWindow('Rahim timeline');
    assert(context.includes('Rahim'), 'Context should contain queried entity');
    assert(context.includes('Working Memory Anchor'), 'Context should include anchor header');
    assert(context.length > 100, 'Context should be substantial');

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: CONSOLIDATION
  // ═══════════════════════════════════════
  await test('TKG: Memory consolidation (hourly -> daily)', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const oldHour = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const oldHourKey = tkg._getHourKey(oldHour);

    const chunk = tkg.getOrCreateCurrentChunk();
    tkg.db.prepare('UPDATE hourly_chunks SET hour_key = ?, hour_start = ?, hour_end = ?, created_at = ?, updated_at = ? WHERE id = ?')
      .run(oldHourKey, tkg._getHourStart(oldHourKey), tkg._getHourEnd(oldHourKey), oldHour.toISOString(), oldHour.toISOString(), chunk.id);

    for (let i = 0; i < 3; i++) {
      tkg.writeEvent({ content: `Historical event ${i}`, source: 'test', event_type: 'test' });
    }

    const report = tkg.runConsolidation();
    assert(report.hoursConsolidated >= 1, `Expected >=1 hour consolidated, got ${report.hoursConsolidated}`);
    assert(report.daysSummarized >= 1, `Expected >=1 day summarized, got ${report.daysSummarized}`);

    const consolidated = tkg.db.prepare('SELECT * FROM hourly_chunks WHERE id = ?').get(chunk.id);
    assert(consolidated.status === 'CONSOLIDATED',
      `Expected CONSOLIDATED status, got ${consolidated.status}`);
    assert(consolidated.consolidated_into !== null,
      'Consolidated chunk should reference daily summary');

    const dailyCount = tkg.db.prepare('SELECT COUNT(*) as count FROM daily_summaries').get().count;
    assert(dailyCount >= 1, `Expected >=1 daily summary, got ${dailyCount}`);

    tkg.close();
  });

  await test('TKG: runConsolidation archives an edge nobody has touched in 30+ days', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg._ensureEntity({ name: 'Alice', type: 'person' }, 'long_term');
    tkg._ensureEntity({ name: 'Acme Corp', type: 'org' }, 'long_term');
    const { id: edgeId } = tkg.addEntityRelation('alice', 'acme-corp', 'works_at', { factText: 'Alice works at Acme Corp' });

    // Backdate both created_at and updated_at to simulate a fact that was
    // written 40 days ago and never restated, reinforced, or contradicted
    // since.
    const oldTimestamp = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    tkg.db.prepare('UPDATE entity_edges SET created_at = ?, updated_at = ? WHERE id = ?').run(oldTimestamp, oldTimestamp, edgeId);

    const report = tkg.runConsolidation();
    assert(report.edgesDeprecated >= 1, `Expected >=1 edge deprecated, got ${report.edgesDeprecated}`);

    const edge = tkg.db.prepare('SELECT * FROM entity_edges WHERE id = ?').get(edgeId);
    assert(edge.valid_until !== null, 'Genuinely stale edge should be archived (valid_until set)');

    tkg.close();
  });

  await test('TKG: runConsolidation does NOT archive an edge reinforced within 30 days, even if originally created long ago', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg._ensureEntity({ name: 'Bob', type: 'person' }, 'long_term');
    tkg._ensureEntity({ name: 'Beta Inc', type: 'org' }, 'long_term');
    const { id: edgeId } = tkg.addEntityRelation('bob', 'beta-inc', 'works_at', { factText: 'Bob works at Beta Inc' });

    // The edge was first created 40 days ago...
    const oldTimestamp = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    tkg.db.prepare('UPDATE entity_edges SET created_at = ? WHERE id = ?').run(oldTimestamp, edgeId);

    // ...but the same fact was restated (reinforced) yesterday, which should
    // bump updated_at and exempt it from archival even though created_at
    // is still 40 days old.
    tkg.addEntityRelation('bob', 'beta-inc', 'works_at', { factText: 'Bob works at Beta Inc' });

    tkg.runConsolidation();

    const edge = tkg.db.prepare('SELECT * FROM entity_edges WHERE id = ?').get(edgeId);
    assert.strictEqual(edge.valid_until, null, 'Recently-reinforced edge must not be archived despite an old created_at');

    tkg.close();
  });

  await test('TKG: entity_edges migration backfills updated_at from created_at on a pre-migration DB', async () => {
    await cleanTestDb();

    // Simulate a legacy DB written before the updated_at column existed:
    // create the table by hand without it, insert a row, then open with
    // the real class and confirm the migration adds and backfills it.
    const Database = require('@miki/sqlite');
    const legacyDb = new Database(TEST_DB);
    legacyDb.exec(`
      CREATE TABLE entity_edges (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        relation_type TEXT NOT NULL,
        weight REAL DEFAULT 1.0,
        valid_from TEXT,
        valid_until TEXT,
        metadata TEXT,
        created_at TEXT NOT NULL
      );
    `);
    const legacyCreatedAt = '2020-01-01T00:00:00.000Z';
    legacyDb.prepare(`
      INSERT INTO entity_edges (id, source_id, target_id, relation_type, weight, valid_from, valid_until, metadata, created_at)
      VALUES ('e1', 'src', 'tgt', 'related_to', 1.0, NULL, NULL, '{}', ?)
    `).run(legacyCreatedAt);
    legacyDb.close();

    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const columns = tkg.db.prepare('PRAGMA table_info(entity_edges)').all();
    assert(columns.some(c => c.name === 'updated_at'), 'entity_edges table should gain updated_at column');

    const row = tkg.db.prepare('SELECT * FROM entity_edges WHERE id = ?').get('e1');
    assert.strictEqual(row.updated_at, legacyCreatedAt, 'Pre-existing edge should be backfilled with updated_at = created_at');

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: QUERY
  // ═══════════════════════════════════════
  await test('TKG: Temporal graph query with time range', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg.writeEvent({ content: 'Discussed machine learning models', source: 'user', event_type: 'message' });
    tkg.writeEvent({ content: 'Python dependency issue with numpy', source: 'user', event_type: 'message' });
    tkg._ensureEntity({ name: 'Python', type: 'technology' });

    const results = tkg.queryTemporalGraph('Python', {
      start: new Date(Date.now() - 3600000).toISOString(),
      end: new Date().toISOString()
    });

    assert(results.entities.length >= 1 || results.events.length >= 1, 'Should find Python-related content');
    assert(Array.isArray(results.events));
    assert(Array.isArray(results.edges));

    tkg.close();
  });

  // ═══════════════════════════════════════
  // WORKING MEMORY ANCHOR
  // ═══════════════════════════════════════
  await test('WorkingMemoryAnchor: Format anchor string with Bengali script', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    try {
      await tkg.initialize();
      const anchor = new WorkingMemoryAnchor(tkg);

      anchor.updateSituation('বাংলা ভাষায় পরীক্ষা', ['EntityA', 'EntityB'], 'Test context');
      const formatted = anchor.formatAnchorString();
      assert(formatted.includes('\u0986\u09ae\u09bf'), 'Should contain Bengali script');
      assert(formatted.includes('EntityA'), 'Should contain entity names');
      assert(formatted.includes('বাংলা ভাষায় পরীক্ষা'), 'Should contain situation');

      anchor.removeActiveEntity('EntityA');
      const updated = anchor.getAnchor();
      let entities = [];
      try { entities = JSON.parse(updated.key_entities); } catch {}
      assert(!entities.includes('EntityA'), 'Removed entity should not be present');

      anchor.clearContext();
      const cleared = anchor.getAnchor();
      assert(cleared.current_situation === '', 'Situation should be empty after clear');
    } finally {
      tkg.close();
    }
  });

  // ═══════════════════════════════════════
  // SPECIAL EVENT HIGHLIGHTER
  // ═══════════════════════════════════════
  await test('SpecialEventHighlighter: Importance classification', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();
    const highlighter = new SpecialEventHighlighter(tkg);

    const criticalResult = highlighter.classify('URGENT: Security breach in production', 'system', 'alert');
    assert(criticalResult.importance >= 0.8, `Expected >=0.8 importance, got ${criticalResult.importance}`);
    assert(criticalResult.isSpecial === true);

    const normalResult = highlighter.classify('The weather is nice today', 'user', 'message');
    assert(normalResult.importance < 0.7, `Expected <0.7 importance, got ${normalResult.importance}`);

    const decisionResult = highlighter.classify('The committee approved the new budget allocation', 'agent', 'decision');
    assert(decisionResult.importance >= 0.7, `Decision events should be >=0.7, got ${decisionResult.importance}`);

    tkg.close();
  });

  // ═══════════════════════════════════════
  // AGENT MEMORY INTEGRATION
  // ═══════════════════════════════════════
  await test('AgentMemoryIntegration: Pre/post execution hooks', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    try {
      await tkg.initialize();
      const integration = new AgentMemoryIntegration(tkg);

      const preHook = integration.preExecutionHook('What is the project status?');
      assert(typeof preHook.contextWindow === 'string', 'Pre-hook should provide contextWindow string');
      assert(preHook.anchor !== undefined, 'Pre-hook should include anchor field');

      const postHook = integration.postExecutionHook('The project is on track for Q3 delivery', 'What is the project status?', { sessionId: 'test-123' });
      assert(postHook.eventId.length > 0, 'Post-hook should return event ID');

      const logResult = integration.logInteraction('Hello', 'Hi there!', { sessionId: 'test-456' });
      assert(logResult.userEvent !== null, 'User event should be logged');
      assert(logResult.agentEvent !== null, 'Agent event should be logged');

      const toolResult = integration.logToolCall('search_web', { query: 'test' }, 'search results here');
      assert(toolResult.eventId.length > 0, 'Tool call should be logged');

      const systemResult = integration.logSystemEvent('startup', 'System initialized');
      assert(systemResult.eventId.length > 0, 'System event should be logged');

      const enhancedPrompt = integration.getEnhancedSystemPrompt('What is the project status?');
      assert(typeof enhancedPrompt === 'string', 'Enhanced prompt should return a string');
    } finally {
      tkg.close();
    }
  });

  // ═══════════════════════════════════════
  // MEMORY CONSOLIDATION DAEMON
  // ═══════════════════════════════════════
  await test('MemoryConsolidationDaemon: Run-once operation', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();
    const daemon = new MemoryConsolidationDaemon(tkg, {
      checkIntervalMs: 60000,
      fillEmptyChunksIntervalMs: 60000,
      consolidationIntervalMs: 60000,
      maxEmptyChunkLookbackHours: 6
    });

    const result = await daemon.runOnce();
    assert(result !== null);
    assert(typeof result.emptyChunksFilled === 'number');
    assert(result.consolidation !== null);

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: STATS
  // ═══════════════════════════════════════
  await test('TKG: System statistics', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg.writeEvent({ content: 'Test event 1', source: 'user', event_type: 'message' });
    tkg.writeEvent({ content: 'URGENT: Critical alert!', source: 'system', event_type: 'alert' });
    tkg._ensureEntity({ name: 'TestEntity', type: 'concept' });

    const stats = tkg.getStats();
    assert(stats.entities.total >= 1, `Expected >=1 entity, got ${stats.entities.total}`);
    assert(stats.events >= 2, `Expected >=2 events, got ${stats.events}`);
    assert(stats.specialEvents.total >= 1, `Expected >=1 special event, got ${stats.specialEvents.total}`);
    assert(stats.timestamp !== undefined, 'Should have timestamp');

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: MEMORY GATEWAY — CATEGORY CLASSIFICATION
  // ═══════════════════════════════════════
  await test('TKG: writeEvent classifies tool activity as skill', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const result = tkg.writeEvent({ content: 'Ran shell_execute successfully', source: 'tool', event_type: 'tool_call' });
    assert.strictEqual(result.memoryCategory, 'skill', `Expected 'skill', got '${result.memoryCategory}'`);

    tkg.close();
  });

  await test('TKG: writeEvent classifies durable facts as long_term', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const result = tkg.writeEvent({ content: 'My name is Rahim and I work at Anthropic', source: 'user', event_type: 'message' });
    assert.strictEqual(result.memoryCategory, 'long_term', `Expected 'long_term', got '${result.memoryCategory}'`);

    tkg.close();
  });

  await test('TKG: writeEvent classifies scheduling chatter as daily', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const result = tkg.writeEvent({ content: 'Reminder: deploy the fix tomorrow before the meeting', source: 'user', event_type: 'message' });
    assert.strictEqual(result.memoryCategory, 'daily', `Expected 'daily', got '${result.memoryCategory}'`);

    tkg.close();
  });

  await test('TKG: writeEvent classifies behavioral instructions as rule_emotion', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const result = tkg.writeEvent({ content: 'Rule: never delete files without asking first, please always confirm', source: 'user', event_type: 'message' });
    assert.strictEqual(result.memoryCategory, 'rule_emotion', `Expected 'rule_emotion', got '${result.memoryCategory}'`);

    tkg.close();
  });

  await test('TKG: writeEvent respects explicit metadata.memory_category override', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const result = tkg.writeEvent({ content: 'Deploy tomorrow', source: 'user', event_type: 'message', metadata: { memory_category: 'long_term' } });
    assert.strictEqual(result.memoryCategory, 'long_term', `Expected override 'long_term', got '${result.memoryCategory}'`);

    tkg.close();
  });

  await test('TKG: getEventsByCategory returns only matching category', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg.writeEvent({ content: 'My name is Karim, I live in Dhaka', source: 'user', event_type: 'message' });
    tkg.writeEvent({ content: 'Reminder: submit the report today', source: 'user', event_type: 'message' });
    tkg.writeEvent({ content: 'Rule: always be polite, never raise your voice', source: 'user', event_type: 'message' });

    const longTerm = tkg.getEventsByCategory('long_term', 10);
    const daily = tkg.getEventsByCategory('daily', 10);
    const ruleEmotion = tkg.getEventsByCategory('rule_emotion', 10);

    assert(longTerm.every(e => e.memory_category === 'long_term'), 'long_term results must all be long_term');
    assert(daily.every(e => e.memory_category === 'daily'), 'daily results must all be daily');
    assert(ruleEmotion.every(e => e.memory_category === 'rule_emotion'), 'rule_emotion results must all be rule_emotion');
    assert(longTerm.length >= 1 && daily.length >= 1 && ruleEmotion.length >= 1, 'each category should have at least one event');

    tkg.close();
  });

  await test('TKG: getEventsByCategory returns empty array for invalid category', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const result = tkg.getEventsByCategory('not_a_real_category', 10);
    assert.deepStrictEqual(result, [], 'Invalid category should return empty array');

    tkg.close();
  });

  await test('TKG: getContextWindow tags recent events with their category', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    tkg.writeEvent({ content: 'Reminder: deploy tomorrow before the meeting', source: 'user', event_type: 'message' });
    const context = tkg.getContextWindow('deploy', 20);
    assert(context.includes('[daily]'), 'Context window should tag events with [category]');

    tkg.close();
  });

  await test('TKG: getContextWindow surfaces long_term facts beyond the 24h window', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const result = tkg.writeEvent({ content: 'My name is Salma and I work at a hospital', source: 'user', event_type: 'message' });
    assert.strictEqual(result.memoryCategory, 'long_term');

    // Simulate the fact being older than the 24h recent-events window, so
    // it must come from the dedicated Long-Term Knowledge section rather
    // than the Recent Events list (which only looks back 24h).
    const oldTimestamp = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
    tkg.db.prepare('UPDATE events SET created_at = ? WHERE id = ?').run(oldTimestamp, result.eventId);

    const context = tkg.getContextWindow('', 20);
    assert(context.includes('Long-Term Knowledge'), 'Context window should include a Long-Term Knowledge section');
    assert(context.includes('Salma'), 'The long_term fact content should appear in the context');

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: MEMORY GATEWAY — NOISE FILTER
  // ═══════════════════════════════════════
  await test('TKG: writeEvent rejects empty content', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const result = tkg.writeEvent({ content: '', source: 'user', event_type: 'message' });
    assert.strictEqual(result.filtered, true, 'Empty content should be filtered');

    const count = tkg.db.prepare('SELECT COUNT(*) as c FROM events').get().c;
    assert.strictEqual(count, 0, 'Filtered content should not be written to the events table');

    tkg.close();
  });

  await test('TKG: writeEvent rejects whitespace-only and punctuation-only content', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    assert.strictEqual(tkg.writeEvent({ content: '   \n\t  ', source: 'user' }).filtered, true, 'Whitespace should be filtered');
    assert.strictEqual(tkg.writeEvent({ content: '.....!!!???', source: 'user' }).filtered, true, 'Punctuation-only should be filtered');
    assert.strictEqual(tkg.writeEvent({ content: '------', source: 'user' }).filtered, true, 'Repeated-char-only should be filtered');

    tkg.close();
  });

  await test('TKG: writeEvent preserves normal short conversational turns (not over-filtered)', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const greeting = tkg.writeEvent({ content: 'Hello', source: 'user', event_type: 'message' });
    const thanks = tkg.writeEvent({ content: 'Thank you', source: 'user', event_type: 'message' });
    assert.notStrictEqual(greeting.filtered, true, 'A plain greeting is real conversation, must not be filtered');
    assert.notStrictEqual(thanks.filtered, true, 'A plain thanks is real conversation, must not be filtered');

    const count = tkg.db.prepare('SELECT COUNT(*) as c FROM events').get().c;
    assert.strictEqual(count, 2, 'Both conversational turns should be written');

    tkg.close();
  });

  await test('TKG: writeEvent skipNoiseFilter bypasses the filter', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const result = tkg.writeEvent({ content: '...', source: 'user', skipNoiseFilter: true });
    assert.notStrictEqual(result.filtered, true, 'skipNoiseFilter should bypass the noise filter');

    tkg.close();
  });

  await test('TKG: writeEvent importance scoring is delegated to SpecialEventHighlighter (context-boost applies)', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    // Same content, same base pattern score (0.65, from the "completed"
    // milestone pattern) either way. The highlighter applies an extra
    // boost specifically for tool_result events whose content matches an
    // error indicator ("exception" here) — the old plain-substring
    // _classifyImportance had no equivalent context-aware boost. This is
    // a regression check that writeEvent is actually calling the
    // highlighter (with source/event_type passed through), not just base
    // keyword scoring: the tool_result case should cross the 0.7 special
    // threshold, the otherwise-identical non-tool case should not.
    const toolResult = tkg.writeEvent({
      content: 'Task completed with an exception noted',
      source: 'tool',
      event_type: 'tool_result',
    });
    assert(toolResult.isSpecial === true, 'tool_result content with an error indicator should be boosted to special');

    const nonToolSame = tkg.writeEvent({
      content: 'Task completed with an exception noted',
      source: 'agent',
      event_type: 'note',
    });
    assert(nonToolSame.isSpecial === false, 'identical content from a non-tool source should NOT get the tool-error boost');

    tkg.close();
  });

  // ═══════════════════════════════════════
  // TKG: MEMORY GATEWAY — SCHEMA MIGRATION
  // ═══════════════════════════════════════
  await test('TKG: memory_category migration backfills existing pre-migration DB', async () => {
    await cleanTestDb();

    // Simulate a pre-migration DB: create the events/entities tables WITHOUT
    // the memory_category column (the schema as it existed before this
    // feature), write a row, then open it with the current TemporalKnowledgeGraph
    // and confirm the migration adds the column non-destructively.
    const Database = require('@miki/sqlite');
    const legacyDb = new Database(TEST_DB);
    legacyDb.pragma('journal_mode = WAL');
    legacyDb.exec(`
      CREATE TABLE hourly_chunks (
        id TEXT PRIMARY KEY, hour_key TEXT NOT NULL, hour_start TEXT NOT NULL,
        hour_end TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ACTIVE',
        event_count INTEGER DEFAULT 0, summary TEXT, consolidated_into TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE events (
        id TEXT PRIMARY KEY, chunk_id TEXT NOT NULL, event_type TEXT NOT NULL,
        content TEXT, source TEXT, importance REAL DEFAULT 0.0,
        is_special INTEGER DEFAULT 0, special_event_name TEXT, metadata TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE entities (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'entity',
        attributes TEXT, first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL,
        access_count INTEGER DEFAULT 1, is_active INTEGER DEFAULT 1
      );
    `);
    const now = new Date().toISOString();
    legacyDb.prepare(`INSERT INTO hourly_chunks (id, hour_key, hour_start, hour_end, created_at, updated_at) VALUES ('c1','2026-01-01T00','2026-01-01T00:00:00.000Z','2026-01-01T01:00:00.000Z',?,?)`).run(now, now);
    legacyDb.prepare(`INSERT INTO events (id, chunk_id, event_type, content, source, created_at) VALUES ('e1','c1','message','Pre-migration event','user',?)`).run(now);
    legacyDb.close();

    // Now open with the real class — should migrate additively, not crash.
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();

    const columns = tkg.db.prepare('PRAGMA table_info(events)').all();
    assert(columns.some(c => c.name === 'memory_category'), 'events table should gain memory_category column');

    const oldRow = tkg.db.prepare('SELECT * FROM events WHERE id = ?').get('e1');
    assert.strictEqual(oldRow.content, 'Pre-migration event', 'Pre-existing row must survive migration untouched');
    assert.strictEqual(oldRow.memory_category, 'daily', 'Pre-existing row should get the default category');

    // New writes after migration should work normally.
    const result = tkg.writeEvent({ content: 'Post-migration event', source: 'user', event_type: 'message' });
    assert(result.eventId, 'Writes after migration should succeed');

    tkg.close();
  });

  // ═══════════════════════════════════════
  // SECRET REDACTION
  // ═══════════════════════════════════════
  await test('_redactSecrets: redacts a labeled GitHub token', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();
    const out = tkg._redactSecrets('Token : "' + ['ghp', 'TESTTOKENXXXXXXXXXXXXXXXXXXXXXXXXXXXX'].join('_') + '"');
    // Caught by the generic "token: <value>" pass before the GitHub-specific
    // pattern gets a chance — either is acceptable, the raw value must not survive.
    assert(!out.includes(['ghp', 'TESTTOKENXXXXXXXXXXXXXXXXXXXXXXXXXXXX'].join('_')), 'raw token must not survive redaction');
    assert(out.includes('[REDACTED'), 'should mark what was redacted');
    tkg.close();
  });

  await test('_redactSecrets: redacts a bare (unlabeled) GitHub token', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();
    const out = tkg._redactSecrets('just a bare ' + ['ghp', 'TESTTOKENXXXXXXXXXXXXXXXXXXXXXXXXXXXX'].join('_') + ' in text');
    assert(!out.includes(['ghp', 'TESTTOKENXXXXXXXXXXXXXXXXXXXXXXXXXXXX'].join('_')), 'raw token must not survive redaction');
    assert(out.includes('[REDACTED_GITHUB_TOKEN]'), 'unlabeled GitHub token shape should get the specific marker');
    tkg.close();
  });

  await test('_redactSecrets: redacts key=value style secrets', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();
    const out = tkg._redactSecrets('api_key: ' + ['sk', 'proj-abcdefghijklmnopqrstuvwxyz123456'].join('-'));
    assert(!out.includes('abcdefghijklmnopqrstuvwxyz123456'), 'raw key value must not survive redaction');
    tkg.close();
  });

  await test('_redactSecrets: leaves ordinary mentions of "password"/"token" untouched', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();
    const out = tkg._redactSecrets('Remind me to rotate my password next week, and check the token expiry policy.');
    assert.strictEqual(out, 'Remind me to rotate my password next week, and check the token expiry policy.', 'prose that only discusses credentials, without a value, must be left alone');
    tkg.close();
  });

  await test('writeEvent: persisted content has secrets redacted, not the raw value', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();
    const raw = 'Repo token : "' + ['ghp', 'TESTTOKENXXXXXXXXXXXXXXXXXXXXXXXXXXXX'].join('_') + '"';
    const result = tkg.writeEvent({ content: raw, source: 'user', event_type: 'message' });
    const row = tkg.db.prepare('SELECT * FROM events WHERE id = ?').get(result.eventId);
    assert(!row.content.includes(['ghp', 'TESTTOKENXXXXXXXXXXXXXXXXXXXXXXXXXXXX'].join('_')), 'stored event content must not contain the raw secret');
    assert(row.content.includes('[REDACTED'), 'stored event content should show a redaction marker');
    tkg.close();
  });

  await test('writeEvent: a bare secret is no longer force-classified as long_term', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();
    // Plain "my api key is X" used to score long_term purely from the words
    // "api key"/"token"/"password"; now that those keywords are removed,
    // this should fall through to the daily default rather than being
    // treated as durable long-term knowledge.
    const result = tkg.writeEvent({ content: 'my api key is ' + ['ghp', 'TESTTOKENXXXXXXXXXXXXXXXXXXXXXXXXXXXX'].join('_'), source: 'user', event_type: 'message' });
    assert.strictEqual(result.memoryCategory, 'daily', 'a bare credential mention should not be auto-filed as long_term');
    tkg.close();
  });

  await test('writeEvent: redaction also protects the working anchor and special-event summary', async () => {
    await cleanTestDb();
    const tkg = new TemporalKnowledgeGraph(TEST_DB);
    await tkg.initialize();
    const raw = 'URGENT: rotate password: SuperSecretValue123 immediately';
    tkg.writeEvent({ content: raw, source: 'user', event_type: 'message' });

    const anchor = tkg.getWorkingAnchor();
    assert(!anchor.active_context.includes('SuperSecretValue123'), 'working anchor must not retain the raw secret');

    const special = tkg.db.prepare('SELECT * FROM special_events_index ORDER BY created_at DESC LIMIT 1').get();
    if (special) {
      assert(!special.summary.includes('SuperSecretValue123'), 'special-event summary must not retain the raw secret');
    }
    tkg.close();
  });

  // ═══════════════════════════════════════
  // SUMMARY
  // ═══════════════════════════════════════
  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\n\u{1F3C1} Test Run Summary: ${failures === 0 ? 'ALL PASSED!' : `${failures} FAILED`} (${elapsed}s)`);

  await cleanTestDb().catch(() => {});
  if (failures > 0) process.exit(1);
}

runTests().catch(err => {
  console.error('[CRITICAL] Unhandled test exception:', err);
  process.exit(1);
});
