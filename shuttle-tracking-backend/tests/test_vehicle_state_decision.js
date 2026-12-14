import assert from 'node:assert/strict';
import {
  compareSourcesForSelection,
  decideVehicleState,
  selectFreshSource,
} from '../dist/services/canonical-state.service.js';

const T0 = 1_700_000_000_000;

const obs = (over = {}) => ({
  lat: 13.9, lng: 100.5, speed: 0, bearing: 90, accuracy: 5, station: 'Stop A',
  timestamp: T0, assignmentId: 'A1', sourceType: 'mobile', ...over,
});
const sel = (over = {}, rank = 0, id = 'S1', type = 'mobile') => ({
  selected: { id, type, rank, observation: obs(over) }, sawSnapshot: true,
});
const none = (sawSnapshot) => ({ selected: null, sawSnapshot });
const ingest = (selection, extra = {}) => ({
  trigger: 'ingest', stage: 'scanned', sourceCount: 2, top: { id: 'S1', type: 'mobile' },
  selection, current: null, ...extra,
});
const refresh = (selection) => ({ trigger: 'refresh', stage: 'scanned', sourceCount: 2, selection });
const sweep = (healths, previousStale, hasActiveTrip = true) =>
  ({ trigger: 'sweep', hasActiveTrip, healths, previousStale });
const liveState = (sourceId) => ({ serviceState: 'live', sourceId });
const loc = (over = {}) => ({
  lat: 13.9, lng: 100.5, speed: 0, heading: 90, accuracy: 5, station: 'Stop A', ...over,
});
const stale = (reasonCode, signal) => ({
  kind: 'transition', serviceState: 'stale', reasonCode, lastKnown: 'carry', signal,
});

const cases = [];
const t = (name, fn) => cases.push([name, fn]);

t('R1 no trip, every trigger', () => {
  const expected = { kind: 'transition', serviceState: 'no_service', reasonCode: 'NO_ACTIVE_TRIP', lastKnown: 'none', signal: null };
  assert.deepEqual(decideVehicleState({ trigger: 'ingest', stage: 'no_trip' }), expected);
  assert.deepEqual(decideVehicleState({ trigger: 'refresh', stage: 'no_trip' }), expected);
  assert.deepEqual(decideVehicleState(sweep(['online'], true, false)), { ...expected, nextStale: false });
});
t('R1/R21 sweep no trip with no sources leaves the stale flag unset', () => {
  const decision = decideVehicleState(sweep([], undefined, false));
  assert.equal(decision.reasonCode, 'NO_ACTIVE_TRIP');
  assert.equal('nextStale' in decision, false);
});
t('R2 no source: ingest signals, refresh does not', () => {
  assert.deepEqual(decideVehicleState({ trigger: 'ingest', stage: 'no_source' }), {
    kind: 'transition', serviceState: 'no_service', reasonCode: 'NO_ACTIVE_SOURCE', lastKnown: 'none',
    signal: { level: 'warn', outcome: 'stale', reasonCode: 'NO_ACTIVE_SOURCE' },
  });
  assert.deepEqual(decideVehicleState({ trigger: 'refresh', stage: 'no_source' }), {
    kind: 'transition', serviceState: 'no_service', reasonCode: 'NO_ACTIVE_SOURCE', lastKnown: 'none', signal: null,
  });
});
t('R3 sweep open trip, no sources', () => {
  assert.deepEqual(decideVehicleState(sweep([], undefined)), {
    kind: 'transition', serviceState: 'no_service', reasonCode: 'NO_ACTIVE_SOURCE', lastKnown: 'none', signal: null,
  });
});
t('R4 one fresh source is canonical (ingest and refresh)', () => {
  const expectedIngest = {
    kind: 'live', selection: 'canonical', sourceId: 'S1', sourceType: 'mobile', location: loc(),
    recordedAt: new Date(T0), signal: null,
  };
  assert.deepEqual(decideVehicleState(ingest(sel())), expectedIngest);
  assert.deepEqual(decideVehicleState(refresh(sel())), expectedIngest);
});
t('R5 rank 0 is canonical, rank 1 is fallback', () => {
  assert.equal(decideVehicleState(ingest(sel({}, 1, 'S2'))).selection, 'fallback');
  assert.equal(decideVehicleState(refresh(sel({}, 1, 'S2'))).selection, 'fallback');
  assert.equal(decideVehicleState(refresh(sel({}, 0, 'S2'))).selection, 'canonical');
});
t('R6 fallback source is the one reported', () => {
  const decision = decideVehicleState(refresh(sel({ sourceType: 'esp32' }, 1, 'S2', 'esp32')));
  assert.equal(decision.sourceId, 'S2');
  assert.equal(decision.sourceType, 'esp32');
});
t('R7/R10 ingest nothing selected reports the top source and signals', () => {
  for (const sawSnapshot of [true, false]) {
    assert.deepEqual(decideVehicleState(ingest(none(sawSnapshot))), {
      kind: 'transition', serviceState: 'stale', reasonCode: 'ALL_SOURCES_STALE', lastKnown: 'carry',
      source: { id: 'S1', type: 'mobile' },
      signal: { level: 'warn', outcome: 'stale', reasonCode: 'ALL_SOURCES_STALE', activeSourceCount: 2, staleSourceCount: 2 },
    });
  }
});
t('R7 ingest top source with an unregistered type gives a null type', () => {
  const decision = decideVehicleState(ingest(none(true), { top: { id: 'S9', type: 'bogus' } }));
  assert.deepEqual(decision.source, { id: 'S9', type: null });
});
t('R8/R9/R12/R26 refresh stale when a snapshot was seen, carrying the last known location', () => {
  assert.deepEqual(decideVehicleState(refresh(none(true))), stale('ALL_SOURCES_STALE', null));
});
t('R11 refresh no snapshot is offline', () => {
  assert.deepEqual(decideVehicleState(refresh(none(false))), {
    kind: 'transition', serviceState: 'no_service', reasonCode: 'SOURCE_OFFLINE', lastKnown: 'none', signal: null,
  });
});
t('R13 ingest keeps the snapshot type, refresh falls back to the registered type', () => {
  assert.equal(decideVehicleState(ingest(sel({ sourceType: 'legacy' }))).sourceType, 'legacy');
  assert.equal(decideVehicleState(refresh(sel({ sourceType: 'legacy' }))).sourceType, 'mobile');
  assert.equal(decideVehicleState(refresh(sel({ sourceType: 'esp32' }))).sourceType, 'esp32');
});
t('R14 refresh with both types outside the four is unknown, a valid registered type is live', () => {
  assert.deepEqual(decideVehicleState(refresh(sel({ sourceType: 'legacy' }, 0, 'S1', 'bogus'))), {
    kind: 'transition', serviceState: 'unknown', reasonCode: 'DEPENDENCY_UNAVAILABLE', lastKnown: 'none', signal: null,
  });
  assert.equal(decideVehicleState(refresh(sel({ sourceType: 'legacy' }, 0, 'S1', 'lorawan'))).sourceType, 'lorawan');
});
t('R15 keep current only when every guard term holds', () => {
  const current = liveState('S1');
  const kept = decideVehicleState(ingest(sel(), { current, triggeringSourceId: 'S2' }));
  assert.deepEqual(kept, { kind: 'keep_current', current, signal: null });
  assert.equal(decideVehicleState(ingest(sel(), { current })).kind, 'live');
  assert.equal(decideVehicleState(ingest(sel(), { current, triggeringSourceId: 'S1' })).kind, 'live');
  assert.equal(decideVehicleState(ingest(sel(), { current: { serviceState: 'stale', sourceId: 'S1' }, triggeringSourceId: 'S2' })).kind, 'live');
  assert.equal(decideVehicleState(ingest(sel(), { current: liveState('S3'), triggeringSourceId: 'S2' })).kind, 'live');
  assert.equal(decideVehicleState(ingest(sel(), { current: null, triggeringSourceId: 'S2' })).kind, 'live');
});
t('R16 sweep with a source online and the flag clear or unset does nothing', () => {
  for (const previousStale of [false, undefined]) {
    assert.deepEqual(decideVehicleState(sweep(['online', 'stale'], previousStale)), { kind: 'none', signal: null, nextStale: false });
  }
});
t('R17 sweep none online, not all offline, not yet marked', () => {
  const signal = { level: 'warn', outcome: 'stale', reasonCode: 'ALL_SOURCES_STALE', activeSourceCount: 2, staleSourceCount: 2 };
  for (const previousStale of [false, undefined]) {
    assert.deepEqual(decideVehicleState(sweep(['stale', 'offline'], previousStale)), { ...stale('ALL_SOURCES_STALE', signal), nextStale: true });
  }
});
t('R18 sweep all offline, not yet marked', () => {
  assert.deepEqual(decideVehicleState(sweep(['offline'], false)), {
    kind: 'transition', serviceState: 'no_service', reasonCode: 'SOURCE_OFFLINE', lastKnown: 'none',
    signal: { level: 'warn', outcome: 'stale', reasonCode: 'SOURCE_OFFLINE', activeSourceCount: 1, staleSourceCount: 1 },
    nextStale: true,
  });
});
t('R19 sweep marked stale and still no source online does nothing', () => {
  assert.deepEqual(decideVehicleState(sweep(['offline'], true)), { kind: 'none', signal: null, nextStale: true });
  assert.deepEqual(decideVehicleState(sweep(['stale', undefined], true)), { kind: 'none', signal: null, nextStale: true });
});
t('R20 sweep marked stale, a source online: refresh with the recovered signal', () => {
  assert.deepEqual(decideVehicleState(sweep(['stale', 'online'], true)), {
    kind: 'refresh',
    signal: { level: 'info', outcome: 'recovered', reasonCode: 'SOURCE_RECOVERED', activeSourceCount: 2 },
    nextStale: false,
  });
});
t('R21 sweep after the trip auto-closed gives NO_ACTIVE_TRIP', () => {
  assert.equal(decideVehicleState(sweep([], undefined, false)).reasonCode, 'NO_ACTIVE_TRIP');
});
t('R24 ingest speed >= 2 publishes En Route, refresh keeps the station (R25)', () => {
  assert.equal(decideVehicleState(ingest(sel({ speed: 5 }))).location.station, 'En Route');
  assert.equal(decideVehicleState(ingest(sel({ speed: 2 }))).location.station, 'En Route');
  assert.equal(decideVehicleState(ingest(sel({ speed: 1.9 }))).location.station, 'Stop A');
  assert.equal(decideVehicleState(ingest(sel({ speed: null }))).location.station, 'Stop A');
  assert.equal(decideVehicleState(ingest(sel({ speed: 5, station: null }))).location.station, 'En Route');
  assert.equal(decideVehicleState(refresh(sel({ speed: 5 }))).location.station, 'Stop A');
});
t('R28 rank order is taken as given', () => {
  assert.equal(decideVehicleState(ingest(sel({}, 0, 'S_b'))).selection, 'canonical');
  assert.equal(decideVehicleState(ingest(sel({}, 1, 'S_a'))).selection, 'fallback');
});
t('R29 ingest snapshot type unknown stays unknown, refresh uses the registered type', () => {
  assert.equal(decideVehicleState(ingest(sel({ sourceType: 'unknown' }))).sourceType, 'unknown');
  assert.equal(decideVehicleState(refresh(sel({ sourceType: 'unknown' }, 0, 'S1', 'esp32'))).sourceType, 'esp32');
});

const recorder = (snapshots, rejectAt) => {
  const reads = [];
  const read = async (id) => {
    reads.push(id);
    if (id === rejectAt) throw new Error('redis down');
    return snapshots[id] ?? null;
  };
  return { reads, read };
};
const src = (id) => ({ id, type: 'mobile', assignmentId: `A_${id}` });
const snap = (id, over = {}) => ({ observation: { assignmentId: `A_${id}`, timestamp: T0, ...over } });

t('select: reads in order, stopAtFirst true stops at the first eligible', async () => {
  const { reads, read } = recorder({ a: snap('a'), b: snap('b'), c: snap('c') });
  const result = await selectFreshSource([src('a'), src('b'), src('c')], read, T0, true);
  assert.deepEqual(reads, ['a']);
  assert.equal(result.selected.id, 'a');
  assert.equal(result.selected.rank, 0);
});
t('select: stopAtFirst false reads every source and keeps the first eligible', async () => {
  const { reads, read } = recorder({ a: snap('a', { timestamp: T0 - 60_000 }), b: snap('b'), c: snap('c') });
  const result = await selectFreshSource([src('a'), src('b'), src('c')], read, T0, false);
  assert.deepEqual(reads, ['a', 'b', 'c']);
  assert.equal(result.selected.id, 'b');
  assert.equal(result.selected.rank, 1);
});
t('select: null observation is skipped but counted, null read is not counted', async () => {
  const { read } = recorder({ a: { observation: null } });
  assert.deepEqual(await selectFreshSource([src('a')], read, T0, false), { selected: null, sawSnapshot: true });
  const empty = recorder({});
  assert.deepEqual(await selectFreshSource([src('a'), src('b')], empty.read, T0, false), { selected: null, sawSnapshot: false });
  assert.deepEqual(empty.reads, ['a', 'b']);
});
t('select: a snapshot for another assignment is not eligible but counts', async () => {
  const { read } = recorder({ a: snap('a', { assignmentId: 'old' }) });
  assert.deepEqual(await selectFreshSource([src('a')], read, T0, true), { selected: null, sawSnapshot: true });
});
t('select: a rejection at index k propagates and nothing is read after it', async () => {
  const { reads, read } = recorder({ a: snap('a', { timestamp: T0 - 60_000 }), c: snap('c') }, 'b');
  await assert.rejects(selectFreshSource([src('a'), src('b'), src('c')], read, T0, false), /redis down/);
  assert.deepEqual(reads, ['a', 'b']);
});
t('select: now is used as given, fresh at 30000 ms, stale at 30001 ms', async () => {
  const { read } = recorder({ a: snap('a') });
  assert.equal((await selectFreshSource([src('a')], read, T0 + 30_000, true)).selected.id, 'a');
  assert.equal((await selectFreshSource([src('a')], read, T0 + 30_001, true)).selected, null);
});
t('select: a snapshot whose arithmetic throws counts as present and the scan continues', async () => {
  const { reads, read } = recorder({
    a: snap('a', { timestamp: { toString: null, valueOf: null } }),
    b: snap('b'),
  });
  const result = await selectFreshSource([src('a'), src('b')], read, T0, false);
  assert.deepEqual(reads, ['a', 'b']);
  assert.equal(result.selected.id, 'b');
});

t('source order: priority ascending, then id in byte order', () => {
  const src = (id, priority) => ({ id, priority });
  const ids = (list) => list.map((s) => s.id);
  assert.deepEqual(
    ids([src('b', 2), src('a', 2), src('z', 1), src('y', 1)].sort(compareSourcesForSelection)),
    ['y', 'z', 'a', 'b'],
  );
  for (const [first, second] of [['A', 'a'], ['TS_X', 'sensor_y'], ['esp32-01', 'esp32_01'], ['esp32-1', 'esp32_01']]) {
    assert.ok(compareSourcesForSelection(src(first, 1), src(second, 1)) < 0, `${first} before ${second}`);
    assert.ok(compareSourcesForSelection(src(second, 1), src(first, 1)) > 0, `${second} after ${first}`);
    assert.deepEqual(ids([src(second, 1), src(first, 1)].sort(compareSourcesForSelection)), [first, second]);
  }
  assert.equal(compareSourcesForSelection(src('A', 1), src('A', 1)), 0);
  assert.deepEqual(ids([src('A', 2), src('B', 1)].sort(compareSourcesForSelection)), ['B', 'A']);
});

let failed = 0;
for (const [name, fn] of cases) {
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`not ok - ${name}\n${error.stack}`);
  }
}
if (failed > 0) {
  console.log(`${failed} of ${cases.length} failed`);
  process.exit(1);
}
console.log(`vehicle state decision tests passed (${cases.length})`);
process.exit(0);
