import assert from 'node:assert/strict';
import 'dotenv/config';
import { assertDisposableDatabase } from './helpers/disposable-database.js';

assertDisposableDatabase();

if (!process.env.DATABASE_URL || !process.env.REDIS_URL) {
  throw new Error('Set DATABASE_URL and REDIS_URL before running the vehicle state gap pin integration test');
}

// Characterization pins for the rows test_t16_vehicle_state_pins.js does not
// reach. Every expected value is what the code publishes today, including
// results that look wrong. Whole published objects are compared; only the
// wall-clock fields (timing.receivedAt, timing.selectedAt, freshness.ageMs,
// stateEpoch) are masked, and each case also pins the publish count and the
// stateVersion delta. Time is controlled only by backdating stored inputs.
// sweepSourceHealth acts on every row in the database, so each scenario builds
// its own vehicle, asserts only on that vehicle, and purges its rows afterwards.

const { prisma } = await import('../dist/config/prisma.js');
const { connectRedis, redisClient } = await import('../dist/config/redis.js');
const {
  evaluateCanonicalLocation,
  processObservation,
  sweepSourceHealth,
} = await import('../dist/services/tracking.service.js');
const {
  configureCanonicalStatePublisher,
  getCanonicalStateForVehicle,
  refreshCanonicalState,
} = await import('../dist/services/canonical-state.service.js');
const { startOperationalTrip } = await import('../dist/services/operations.service.js');
const { assignTrackingSource } = await import('../dist/services/tracking-assignment.service.js');

const SEC = 1000;
const MIN = 60 * SEC;
const suffix = Date.now().toString(36);
const routeId = `T44_ROUTE_${suffix}`;
const createdVehicles = new Set();
const createdSources = new Set();
const published = [];
const events = [];
let seq = 0;
let passed = 0;
const failures = [];

configureCanonicalStatePublisher((state) => {
  published.push(state);
  events.push({ published: state });
});

// The vehicle-level operational signal is only observable on the log line it
// writes, so the sink is wrapped to keep one ordered list with the publisher.
const originalLog = console.log;
console.log = (...args) => {
  if (args.length === 1 && typeof args[0] === 'string' && args[0].startsWith('{"event":"tracking.source_stale"')) {
    try {
      const { occurredAt: _occurredAt, correlationId: _correlationId, ...signal } = JSON.parse(args[0]);
      events.push({ signal });
    } catch {
      // Not a signal line.
    }
  }
  originalLog(...args);
};

const publishedFor = (vehicleId) => published.filter((state) => state.vehicleId === vehicleId);

const NUM = '<number>';
const ISO = '<iso>';
const EPOCH = '<epoch>';
const maskIso = (value) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? ISO : value);
const stable = (state) => ({
  ...state,
  stateEpoch: typeof state.stateEpoch === 'string' && state.stateEpoch.length > 0 ? EPOCH : state.stateEpoch,
  timing: { ...state.timing, receivedAt: maskIso(state.timing.receivedAt), selectedAt: maskIso(state.timing.selectedAt) },
  freshness: { ...state.freshness, ageMs: typeof state.freshness.ageMs === 'number' ? NUM : state.freshness.ageMs },
});
// Same as stable() but keeps timing.receivedAt, for the case that pins it.
const stableKeepingReceivedAt = (state) => ({
  ...stable(state),
  timing: { ...stable(state).timing, receivedAt: state.timing.receivedAt },
});

const loc = (lat, lng) => ({ lat, lng, speed: 0, heading: null, accuracy: null, station: null });
const frame = (world, stateVersion, over) => ({
  schemaVersion: 1,
  eventType: 'canonical_vehicle_state',
  stateEpoch: EPOCH,
  stateVersion,
  vehicleId: world.vehicleId,
  tripId: world.tripId,
  routeId,
  routeAuthority: 'active_trip',
  timing: { observedAt: null, receivedAt: ISO, selectedAt: ISO, freshnessClock: 'server_receive' },
  ...over,
});
const liveState = (world, stateVersion, reasonCode, source, location, sourceType = source.type) => frame(world, stateVersion, {
  serviceState: 'live',
  reasonCode,
  liveLocation: location,
  lastKnownLocation: location,
  freshness: { ageMs: NUM, thresholdMs: 30000, bucket: 'fresh' },
  sourceType,
  sourceId: source.id,
});
const transitionState = (world, stateVersion, serviceState, reasonCode, { source = null, lastKnown = null, ...over } = {}) =>
  frame(world, stateVersion, {
    serviceState,
    reasonCode,
    liveLocation: null,
    lastKnownLocation: lastKnown,
    freshness: serviceState === 'stale'
      ? { ageMs: NUM, thresholdMs: 30000, bucket: 'stale' }
      : { ageMs: null, thresholdMs: 30000, bucket: 'none' },
    sourceType: source ? source.type : null,
    ...(source ? { sourceId: source.id } : {}),
    ...over,
  });
const staleSignal = (world, reasonCode, outcome, extra) => ({
  event: 'tracking.source_stale',
  schemaVersion: 1,
  level: outcome === 'recovered' ? 'info' : 'warn',
  outcome,
  transport: 'system',
  vehicleId: world.vehicleId,
  reasonCode,
  ...extra,
});

const redisKeysFor = (vehicleIds, sourceIds) => [
  ...vehicleIds.flatMap((id) => [
    `canonical:state:vehicle:${id}`,
    `canonical:state:version:${id}`,
    `analytics:vehicle:${id}:source_selection`,
    `trip:last_saved:vehicle:${id}`,
  ]),
  ...sourceIds.flatMap((id) => [
    `source:last_location:${id}`,
    `source:last_telemetry_time:${id}`,
    `analytics:source:${id}:source_selection`,
  ]),
];

const purge = async (vehicleIds, sourceIds) => {
  try {
    await prisma.gPSTrack.deleteMany({ where: { vehicleId: { in: vehicleIds } } });
    await prisma.trip.deleteMany({ where: { vehicleId: { in: vehicleIds } } });
    await prisma.trackingAssignment.deleteMany({
      where: { OR: [{ trackingSourceId: { in: sourceIds } }, { vehicleId: { in: vehicleIds } }] },
    });
    await prisma.trackingSource.deleteMany({ where: { id: { in: sourceIds } } });
    await prisma.vehicle.deleteMany({ where: { id: { in: vehicleIds } } });
  } finally {
    const keys = redisKeysFor(vehicleIds, sourceIds);
    if (keys.length > 0) await redisClient.del(keys);
  }
};

// spec: [{ key, type, priority }]. Source ids are `<vehicleId>_<key>`.
const createWorld = async (specs, { trip = true } = {}) => {
  seq += 1;
  const vehicleId = `T44_${suffix}_V${seq}`;
  createdVehicles.add(vehicleId);
  await prisma.vehicle.create({
    data: { id: vehicleId, name: 'T44 vehicle', type: 'test', assignedRouteId: routeId },
  });
  const src = {};
  for (const spec of specs) {
    const id = `${vehicleId}_${spec.key}`;
    createdSources.add(id);
    await prisma.trackingSource.create({
      data: { id, name: 'T44 source', type: spec.type, priority: spec.priority, status: 'active', secretHash: 'test' },
    });
    const { assignment } = await assignTrackingSource({ sourceId: id, vehicleId, method: 'admin' });
    src[spec.key] = { id, type: spec.type, assignmentId: assignment.id };
  }
  const tripId = trip ? (await startOperationalTrip(vehicleId)).trip.id : null;
  const sourceIds = Object.values(src).map((source) => source.id);
  return {
    vehicleId,
    src,
    tripId,
    purge: async () => {
      await purge([vehicleId], sourceIds);
      createdVehicles.delete(vehicleId);
      sourceIds.forEach((id) => createdSources.delete(id));
    },
  };
};

const snapshotKey = (source) => `source:last_location:${source.id}`;

// Returns the timestamp it stored. `omit` drops keys the way a foreign writer would.
const putSnapshot = async (source, {
  ageMs,
  at,
  speed = 0,
  station = null,
  assignmentId = source.assignmentId,
  sourceType = source.type,
  omit = [],
}) => {
  const timestamp = Date.now() - ageMs;
  const snapshot = {
    lat: at.lat,
    lng: at.lng,
    speed,
    bearing: null,
    accuracy: null,
    station,
    timestamp,
    assignmentId,
    sourceType,
  };
  for (const key of omit) delete snapshot[key];
  await redisClient.set(snapshotKey(source), JSON.stringify(snapshot));
  return timestamp;
};

const observe = (world, key, at, extra = {}) => processObservation({
  transport: 'socket',
  sourceId: world.src[key].id,
  sender: {
    sourceId: world.src[key].id,
    vehicleId: world.vehicleId,
    credentialVersion: 1,
    assignmentId: world.src[key].assignmentId,
  },
  lat: at.lat,
  lng: at.lng,
  speed: 0,
  ...extra,
});

// Moves the stored inputs of the one-source vehicle `ageMs` into the past.
const goSilent = async (world, ageMs) => {
  const source = world.src.S;
  const raw = JSON.parse(await redisClient.get(snapshotKey(source)));
  await redisClient.set(snapshotKey(source), JSON.stringify({ ...raw, timestamp: Date.now() - ageMs }));
  await prisma.trackingSource.update({
    where: { id: source.id },
    data: { lastTelemetryAt: new Date(Date.now() - ageMs) },
  });
  await ageTrip(world, ageMs);
};

const ageTrip = async (world, ageMs) => {
  const lastTripActivityAt = new Date(Date.now() - ageMs);
  await prisma.trip.update({
    where: { id: world.tripId },
    data: { startTime: new Date(lastTripActivityAt.getTime() - 1000), lastTripActivityAt },
  });
};

const storedState = async (world) => {
  const raw = await redisClient.get(`canonical:state:vehicle:${world.vehicleId}`);
  return raw === null ? null : JSON.parse(raw);
};
const versionOf = async (world) => (await storedState(world))?.stateVersion ?? 0;

const stubMethod = (delegate, method, impl) => {
  const real = delegate[method];
  delegate[method] = impl;
  return () => { delegate[method] = real; };
};

const assertPublished = (world, expected) =>
  assert.deepEqual(publishedFor(world.vehicleId).map(stable), expected);
const assertReturnedLastPublished = (world, state) => {
  const last = publishedFor(world.vehicleId).at(-1);
  assert.ok(last, 'the state must reach the publisher');
  assert.deepEqual(stable(state), stable(last));
};
const eventsFor = (world) => events
  .filter((event) => (event.published ? event.published.vehicleId : event.signal.vehicleId) === world.vehicleId)
  .map((event) => (event.published ? { published: stable(event.published) } : event));

const runCase = async (name, fn) => {
  try {
    await fn();
    passed += 1;
    console.log(`ok - ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`not ok - ${name}`);
    console.error(error);
  }
};

const inWorld = (name, specs, options, fn) => runCase(name, async () => {
  const world = await createWorld(specs, options);
  try {
    await fn(world);
  } finally {
    await world.purge();
  }
});

const ONE_SOURCE = [{ key: 'S', type: 'esp32', priority: 1 }];
const NO_SOURCE = [];
// Equal priority; 'A' < 'a' in byte order, 'a' < 'A' in localeCompare.
const EQUAL_PRIORITY = [
  { key: 'A', type: 'esp32', priority: 1 },
  { key: 'a', type: 'esp32', priority: 1 },
];
// Equal priority; 'TS_X' < 'sensor_y' in byte order, 'sensor_y' < 'TS_X' in localeCompare.
const EQUAL_PRIORITY_BEYOND_CASE = [
  { key: 'sensor_y', type: 'esp32', priority: 1 },
  { key: 'TS_X', type: 'esp32', priority: 1 },
];
const L1 = loc(13.901, 100.501);
const L2 = loc(13.902, 100.502);
const MOVING = { speed: 5, station: 'Stop A' };
const HITS_R27B = 3;
const WINNER = 'A';

try {
  await connectRedis();
  assert.equal(await redisClient.ping(), 'PONG');
  await prisma.route.create({
    data: { id: routeId, name: 'T44 vehicle state gap route', color: '#123456', status: 'active' },
  });

  await inWorld('R3a: open trip, no assignment: sweep publishes no_service/NO_ACTIVE_SOURCE', NO_SOURCE, {}, async (world) => {
    await sweepSourceHealth();
    assertPublished(world, [transitionState(world, 1, 'no_service', 'NO_ACTIVE_SOURCE')]);
    assert.equal(await versionOf(world), 1);
    assert.equal((await prisma.trip.findUnique({ where: { id: world.tripId } }))?.status, 'in_progress');
  });

  await inWorld('R3b: no-source vehicle whose trip auto-closes: only NO_ACTIVE_TRIP', NO_SOURCE, {}, async (world) => {
    await ageTrip(world, 16 * MIN);
    await sweepSourceHealth();
    assert.equal((await prisma.trip.findUnique({ where: { id: world.tripId } }))?.status, 'aborted');
    assert.equal((await prisma.vehicle.findUnique({ where: { id: world.vehicleId } }))?.status, 'inactive');
    assertPublished(world, [transitionState(world, 1, 'no_service', 'NO_ACTIVE_TRIP', {
      tripId: null,
      routeAuthority: 'vehicle_assignment',
    })]);
    assert.equal(await versionOf(world), 1);
  });

  await inWorld('R20a: stale vehicle recovers: vehicle-level signal, then live/RECOVERED', ONE_SOURCE, {}, async (world) => {
    const S = world.src.S;
    assert.equal((await observe(world, 'S', L1))?.reasonCode, 'CANONICAL_SELECTED');
    await goSilent(world, 45 * SEC);
    await sweepSourceHealth();
    await putSnapshot(S, { ageMs: 10 * SEC, at: L2 });
    await prisma.trackingSource.update({ where: { id: S.id }, data: { lastTelemetryAt: new Date() } });
    await sweepSourceHealth();
    assert.deepEqual(eventsFor(world), [
      { published: liveState(world, 1, 'CANONICAL_SELECTED', S, L1) },
      { signal: staleSignal(world, 'ALL_SOURCES_STALE', 'stale', { activeSourceCount: 1, staleSourceCount: 1 }) },
      { published: transitionState(world, 2, 'stale', 'ALL_SOURCES_STALE', { source: S, lastKnown: L1 }) },
      { signal: staleSignal(world, 'SOURCE_RECOVERED', 'recovered', { activeSourceCount: 1 }) },
      { published: liveState(world, 3, 'RECOVERED', S, L2) },
    ]);
    assert.equal(await versionOf(world), 3);
  });

  await inWorld('R20b: recovery with a stale snapshot: signal, refresh dedups to no publish', ONE_SOURCE, {}, async (world) => {
    const S = world.src.S;
    await observe(world, 'S', L1);
    await goSilent(world, 45 * SEC);
    await sweepSourceHealth();
    await putSnapshot(S, { ageMs: 45 * SEC, at: L2 });
    await prisma.trackingSource.update({ where: { id: S.id }, data: { lastTelemetryAt: new Date() } });
    await sweepSourceHealth();
    assert.deepEqual(eventsFor(world), [
      { published: liveState(world, 1, 'CANONICAL_SELECTED', S, L1) },
      { signal: staleSignal(world, 'ALL_SOURCES_STALE', 'stale', { activeSourceCount: 1, staleSourceCount: 1 }) },
      { published: transitionState(world, 2, 'stale', 'ALL_SOURCES_STALE', { source: S, lastKnown: L1 }) },
      { signal: staleSignal(world, 'SOURCE_RECOVERED', 'recovered', { activeSourceCount: 1 }) },
    ]);
    assert.equal(await versionOf(world), 2);
    assert.deepEqual(stable(await storedState(world)), transitionState(world, 2, 'stale', 'ALL_SOURCES_STALE', { source: S, lastKnown: L1 }));
  });

  await inWorld('R22: same serviceState and reasonCode: no new version, freshness recomputed', NO_SOURCE, {}, async (world) => {
    const first = await refreshCanonicalState(world.vehicleId);
    const expectedFirst = transitionState(world, 1, 'no_service', 'NO_ACTIVE_SOURCE');
    assert.deepEqual(stable(first), expectedFirst);
    const second = await refreshCanonicalState(world.vehicleId);
    assert.deepEqual(stable(second), { ...expectedFirst, freshness: { ageMs: NUM, thresholdMs: 30000, bucket: 'none' } });
    assert.equal(typeof second.freshness.ageMs, 'number');
    assert.equal(second.stateVersion, first.stateVersion);
    assertPublished(world, [expectedFirst]);
    assert.equal(await versionOf(world), 1);
    assert.deepEqual(stable(await storedState(world)), expectedFirst);
  });

  await inWorld('R24: ingest with speed 5 publishes station En Route', ONE_SOURCE, {}, async (world) => {
    const S = world.src.S;
    const state = await observe(world, 'S', L1, MOVING);
    const expected = liveState(world, 1, 'CANONICAL_SELECTED', S, { ...L1, speed: 5, station: 'En Route' });
    assert.deepEqual(stable(state), expected);
    assertPublished(world, [expected]);
    assert.equal(JSON.parse(await redisClient.get(snapshotKey(S))).station, 'Stop A');
    assert.equal(await versionOf(world), 1);
  });

  await inWorld('R25: refresh with speed 5 publishes the station unchanged', ONE_SOURCE, {}, async (world) => {
    const S = world.src.S;
    await putSnapshot(S, { ageMs: 10 * SEC, at: L1, ...MOVING });
    const state = await refreshCanonicalState(world.vehicleId);
    const expected = liveState(world, 1, 'CANONICAL_SELECTED', S, { ...L1, speed: 5, station: 'Stop A' });
    assert.deepEqual(stable(state), expected);
    assertPublished(world, [expected]);
    assert.equal(await versionOf(world), 1);
  });

  await inWorld('R26: unparseable snapshot, ingest: stale with the top source', ONE_SOURCE, {}, async (world) => {
    const S = world.src.S;
    await redisClient.set(snapshotKey(S), 'not json');
    const state = await evaluateCanonicalLocation(world.vehicleId);
    const expected = transitionState(world, 1, 'stale', 'ALL_SOURCES_STALE', { source: S });
    assert.deepEqual(stable(state), expected);
    assertPublished(world, [expected]);
    assert.equal(await versionOf(world), 1);
  });

  await inWorld('R26: unparseable snapshot, refresh: counts as a snapshot, stale and no source', ONE_SOURCE, {}, async (world) => {
    await redisClient.set(snapshotKey(world.src.S), 'not json');
    const state = await refreshCanonicalState(world.vehicleId);
    const expected = transitionState(world, 1, 'stale', 'ALL_SOURCES_STALE');
    assert.deepEqual(stable(state), expected);
    assertPublished(world, [expected]);
    assert.equal(await versionOf(world), 1);
  });

  await inWorld('R26: empty-string snapshot, refresh: not a snapshot, no_service/SOURCE_OFFLINE', ONE_SOURCE, {}, async (world) => {
    await redisClient.set(snapshotKey(world.src.S), '');
    const state = await refreshCanonicalState(world.vehicleId);
    const expected = transitionState(world, 1, 'no_service', 'SOURCE_OFFLINE');
    assert.deepEqual(stable(state), expected);
    assertPublished(world, [expected]);
    assert.equal(await versionOf(world), 1);
  });

  await inWorld('R27a: route lookup throws with no trip: unknown/DEPENDENCY_UNAVAILABLE, no last known', ONE_SOURCE, { trip: false }, async (world) => {
    let hits = 0;
    const restore = stubMethod(prisma.vehicle, 'findUnique', async () => {
      hits += 1;
      throw new Error('vehicle lookup unavailable');
    });
    let state;
    try {
      state = await evaluateCanonicalLocation(world.vehicleId);
    } finally {
      restore();
    }
    const expected = transitionState(world, 1, 'unknown', 'DEPENDENCY_UNAVAILABLE', {
      tripId: null,
      routeId: null,
      routeAuthority: 'unknown',
    });
    assert.deepEqual(stable(state), expected);
    assertPublished(world, [expected]);
    assert.equal(hits, 1);
    assert.equal(await versionOf(world), 1);
  });

  await inWorld('R27b: route lookup throws while building a live state: unknown keeps the source and snapshot time', ONE_SOURCE, {}, async (world) => {
    const S = world.src.S;
    const snapshotAt = await putSnapshot(S, { ageMs: 10 * SEC, at: L1 });
    const realFindFirst = prisma.trip.findFirst;
    let hits = 0;
    const restore = stubMethod(prisma.trip, 'findFirst', (...args) => {
      hits += 1;
      if (hits >= 2) throw new Error('route lookup unavailable');
      return realFindFirst.apply(prisma.trip, args);
    });
    let state;
    try {
      state = await evaluateCanonicalLocation(world.vehicleId);
    } finally {
      restore();
    }
    const expected = {
      ...transitionState(world, 1, 'unknown', 'DEPENDENCY_UNAVAILABLE', {
        source: S,
        tripId: null,
        routeId: null,
        routeAuthority: 'unknown',
      }),
      timing: { observedAt: null, receivedAt: new Date(snapshotAt).toISOString(), selectedAt: ISO, freshnessClock: 'server_receive' },
    };
    assert.deepEqual(stableKeepingReceivedAt(state), expected);
    assert.deepEqual(publishedFor(world.vehicleId).map(stableKeepingReceivedAt), [expected]);
    assert.equal(hits, HITS_R27B);
    assert.equal(await versionOf(world), 1);
  });

  for (const [path, run] of [
    ['ingest', (world) => evaluateCanonicalLocation(world.vehicleId)],
    ['refresh', (world) => refreshCanonicalState(world.vehicleId)],
  ]) {
    await inWorld(`R28: equal priority, both fresh: the byte-order first id wins on both paths, see TT-49 (${path})`, EQUAL_PRIORITY, {}, async (world) => {
      await putSnapshot(world.src.A, { ageMs: 10 * SEC, at: L1 });
      await putSnapshot(world.src.a, { ageMs: 10 * SEC, at: L2 });
      const state = await run(world);
      const expected = liveState(world, 1, 'CANONICAL_SELECTED', world.src[WINNER], L1);
      assert.deepEqual(stable(state), expected);
      assertPublished(world, [expected]);
      assert.equal(await versionOf(world), 1);
    });

    await inWorld(`R28: equal priority, both stale: ingest names the byte-order first source, refresh names none, see TT-49 (${path})`, EQUAL_PRIORITY, {}, async (world) => {
      await putSnapshot(world.src.A, { ageMs: 45 * SEC, at: L1 });
      await putSnapshot(world.src.a, { ageMs: 45 * SEC, at: L2 });
      const state = await run(world);
      // Refresh does not name a source in a stale state; only ingest exposes the tie-break here.
      const expected = transitionState(world, 1, 'stale', 'ALL_SOURCES_STALE', path === 'ingest' ? { source: world.src[WINNER] } : {});
      assert.deepEqual(stable(state), expected);
      assertPublished(world, [expected]);
      assert.equal(await versionOf(world), 1);
    });

    await inWorld(`R28: equal priority, byte-order first source stale, other fresh: the fresh one is the fallback on both paths, see TT-49 (${path})`, EQUAL_PRIORITY, {}, async (world) => {
      await putSnapshot(world.src.A, { ageMs: 45 * SEC, at: L1 });
      await putSnapshot(world.src.a, { ageMs: 10 * SEC, at: L2 });
      const state = await run(world);
      const expected = liveState(world, 1, 'FALLBACK_SOURCE_SELECTED', world.src.a, L2);
      assert.deepEqual(stable(state), expected);
      assertPublished(world, [expected]);
      assert.equal(await versionOf(world), 1);
    });

    await inWorld(`R28: equal priority, ids differing beyond case, both fresh: byte order wins on both paths, see TT-49 (${path})`, EQUAL_PRIORITY_BEYOND_CASE, {}, async (world) => {
      await putSnapshot(world.src.TS_X, { ageMs: 10 * SEC, at: L1 });
      await putSnapshot(world.src.sensor_y, { ageMs: 10 * SEC, at: L2 });
      const state = await run(world);
      const expected = liveState(world, 1, 'CANONICAL_SELECTED', world.src.TS_X, L1);
      assert.deepEqual(stable(state), expected);
      assertPublished(world, [expected]);
      assert.equal(await versionOf(world), 1);
    });
  }

  await inWorld('R29: snapshot without sourceType, ingest publishes unknown', ONE_SOURCE, {}, async (world) => {
    const S = world.src.S;
    await putSnapshot(S, { ageMs: 10 * SEC, at: L1, omit: ['sourceType'] });
    const state = await evaluateCanonicalLocation(world.vehicleId);
    const expected = liveState(world, 1, 'CANONICAL_SELECTED', S, L1, 'unknown');
    assert.deepEqual(stable(state), expected);
    assertPublished(world, [expected]);
    assert.equal(await versionOf(world), 1);
  });

  await inWorld('R29: snapshot without sourceType, refresh falls back to the registered type', ONE_SOURCE, {}, async (world) => {
    const S = world.src.S;
    await putSnapshot(S, { ageMs: 10 * SEC, at: L1, omit: ['sourceType'] });
    const state = await refreshCanonicalState(world.vehicleId);
    const expected = liveState(world, 1, 'CANONICAL_SELECTED', S, L1);
    assert.deepEqual(stable(state), expected);
    assertPublished(world, [expected]);
    assert.equal(await versionOf(world), 1);
  });

  await inWorld('V0 P0-6: snapshot without speed, refresh publishes live with speed omitted', ONE_SOURCE, {}, async (world) => {
    const S = world.src.S;
    await putSnapshot(S, { ageMs: 10 * SEC, at: L1, omit: ['speed'] });
    const state = await refreshCanonicalState(world.vehicleId);
    const { speed: _speed, ...withoutSpeed } = L1;
    const expected = liveState(world, 1, 'CANONICAL_SELECTED', S, withoutSpeed);
    assert.deepEqual(stable(state), expected);
    assert.equal(Object.hasOwn(state.liveLocation, 'speed'), false);
    assertPublished(world, [expected]);
    assert.equal(await versionOf(world), 1);
  });

  await inWorld('R30a: stored live state on the open trip, fresh: returned as stored, nothing published', ONE_SOURCE, {}, async (world) => {
    const S = world.src.S;
    await observe(world, 'S', L1);
    const live = liveState(world, 1, 'CANONICAL_SELECTED', S, L1);
    assertPublished(world, [live]);
    const state = await getCanonicalStateForVehicle(world.vehicleId);
    assert.deepEqual(stable(state), live);
    assert.equal(typeof state.freshness.ageMs, 'number');
    assertPublished(world, [live]);
    assert.equal(await versionOf(world), 1);
  });

  await inWorld('R30b: stored live state past the freshness window: refresh publishes stale', ONE_SOURCE, {}, async (world) => {
    const S = world.src.S;
    await observe(world, 'S', L1);
    const stored = await storedState(world);
    await redisClient.set(
      `canonical:state:vehicle:${world.vehicleId}`,
      JSON.stringify({ ...stored, timing: { ...stored.timing, receivedAt: new Date(Date.now() - 45 * SEC).toISOString() } }),
    );
    await putSnapshot(S, { ageMs: 45 * SEC, at: L1 });
    const state = await getCanonicalStateForVehicle(world.vehicleId);
    const expectedStale = transitionState(world, 2, 'stale', 'ALL_SOURCES_STALE', { source: S, lastKnown: L1 });
    assert.deepEqual(stable(state), expectedStale);
    assert.deepEqual(publishedFor(world.vehicleId).map(stable), [
      liveState(world, 1, 'CANONICAL_SELECTED', S, L1),
      expectedStale,
    ]);
    assert.equal(await versionOf(world), 2);
  });
} finally {
  try {
    try {
      await purge([...createdVehicles], [...createdSources]);
      await prisma.route.deleteMany({ where: { id: routeId } });
    } finally {
      const leftovers = await redisClient.keys(`*T44_${suffix}*`);
      if (leftovers.length > 0) {
        failures.push(`leftover redis keys: ${leftovers.join(', ')}`);
        await redisClient.del(leftovers);
      }
    }
  } finally {
    console.log = originalLog;
    await prisma.$disconnect();
    if (redisClient.isOpen) await redisClient.quit();
  }
}

if (failures.length > 0) {
  console.error(`T44 vehicle state gap pins FAILED: ${failures.length} failed, ${passed} passed.`);
  console.error(failures.map((name) => `  - ${name}`).join('\n'));
  process.exitCode = 1;
} else {
  console.log(`T44 vehicle state gap pins passed (${passed} cases).`);
}
