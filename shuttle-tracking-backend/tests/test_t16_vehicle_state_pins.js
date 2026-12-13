import assert from 'node:assert/strict';
import 'dotenv/config';
import { assertDisposableDatabase } from './helpers/disposable-database.js';

assertDisposableDatabase();

if (!process.env.DATABASE_URL || !process.env.REDIS_URL) {
  throw new Error('Set DATABASE_URL and REDIS_URL before running the vehicle state pin integration test');
}

// Characterization pins: every expected value below is what the code publishes
// today, including results that look wrong. Time is controlled only by
// backdating stored inputs (Redis snapshot timestamps, source lastTelemetryAt,
// trip lastTripActivityAt). Expected durations are literals on purpose: the
// suite must turn red when a production timeout constant changes.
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
  refreshCanonicalState,
} = await import('../dist/services/canonical-state.service.js');
const { startOperationalTrip } = await import('../dist/services/operations.service.js');
const { assignTrackingSource } = await import('../dist/services/tracking-assignment.service.js');

const SEC = 1000;
const MIN = 60 * SEC;
const suffix = Date.now().toString(36);
const routeId = `T16_ROUTE_${suffix}`;
const createdVehicles = new Set();
const createdSources = new Set();
const published = [];
let seq = 0;
let passed = 0;
const failures = [];

configureCanonicalStatePublisher((state) => {
  published.push(state);
});
const publishedFor = (vehicleId) => published.filter((state) => state.vehicleId === vehicleId);

const loc = (lat, lng) => ({ lat, lng, speed: 0, heading: null, accuracy: null, station: null });
const view = (state) => ({
  serviceState: state.serviceState,
  reasonCode: state.reasonCode,
  sourceId: state.sourceId ?? null,
  sourceType: state.sourceType ?? null,
  liveLocation: state.liveLocation,
  lastKnownLocation: state.lastKnownLocation,
  freshness: { thresholdMs: state.freshness.thresholdMs, bucket: state.freshness.bucket },
});
const kind = (state) => `${state.serviceState}/${state.reasonCode}`;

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

// spec: [{ key, type, priority }]. Source ids are `<vehicleId>_<key>` so a test
// can make id order disagree with priority order.
const createWorld = async (specs, { trip = true } = {}) => {
  seq += 1;
  const vehicleId = `T16_${suffix}_V${seq}`;
  createdVehicles.add(vehicleId);
  await prisma.vehicle.create({
    data: { id: vehicleId, name: 'T16 vehicle', type: 'test', assignedRouteId: routeId },
  });
  const src = {};
  for (const spec of specs) {
    const id = `${vehicleId}_${spec.key}`;
    createdSources.add(id);
    await prisma.trackingSource.create({
      data: { id, name: 'T16 source', type: spec.type, priority: spec.priority, status: 'active', secretHash: 'test' },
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

const putSnapshot = (source, { ageMs, at, assignmentId = source.assignmentId, sourceType = source.type }) =>
  redisClient.set(`source:last_location:${source.id}`, JSON.stringify({
    lat: at.lat,
    lng: at.lng,
    speed: 0,
    bearing: null,
    accuracy: null,
    station: null,
    timestamp: Date.now() - ageMs,
    assignmentId,
    sourceType,
  }));

const observe = (world, key, at) => processObservation({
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
});

// Moves the stored inputs of the one-source timeline vehicle `ageMs` into the past.
const goSilent = async (world, ageMs) => {
  const source = world.src.S;
  const raw = JSON.parse(await redisClient.get(`source:last_location:${source.id}`));
  await redisClient.set(`source:last_location:${source.id}`, JSON.stringify({ ...raw, timestamp: Date.now() - ageMs }));
  await prisma.trackingSource.update({
    where: { id: source.id },
    data: { lastTelemetryAt: new Date(Date.now() - ageMs) },
  });
  const lastTripActivityAt = new Date(Date.now() - ageMs);
  await prisma.trip.update({
    where: { id: world.tripId },
    data: { startTime: new Date(lastTripActivityAt.getTime() - 1000), lastTripActivityAt },
  });
  return lastTripActivityAt;
};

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

const P1_B = { key: 'B', type: 'esp32', priority: 1 };
const P2_A = { key: 'A', type: 'mobile', priority: 2 };
// P1_B has the larger id on purpose: only priority, not id order, puts it first.
const TWO_SOURCES = [P1_B, P2_A];
const ONE_SOURCE = [{ key: 'S', type: 'esp32', priority: 1 }];
const L1 = loc(13.901, 100.501);
const L2 = loc(13.902, 100.502);
const L3 = loc(13.903, 100.503);

const NO_SERVICE_NO_SOURCE = {
  serviceState: 'no_service',
  reasonCode: 'NO_ACTIVE_SOURCE',
  sourceId: null,
  sourceType: null,
  liveLocation: null,
  lastKnownLocation: null,
  freshness: { thresholdMs: 30000, bucket: 'none' },
};
const liveOf = (reasonCode, source, at) => ({
  serviceState: 'live',
  reasonCode,
  sourceId: source.id,
  sourceType: source.type,
  liveLocation: at,
  lastKnownLocation: at,
  freshness: { thresholdMs: 30000, bucket: 'fresh' },
});
const staleOf = (sourceId, sourceType, lastKnownLocation) => ({
  serviceState: 'stale',
  reasonCode: 'ALL_SOURCES_STALE',
  sourceId,
  sourceType,
  liveLocation: null,
  lastKnownLocation,
  freshness: { thresholdMs: 30000, bucket: 'stale' },
});

const evaluate = (world) => evaluateCanonicalLocation(world.vehicleId);
const refresh = (world) => refreshCanonicalState(world.vehicleId);

const tableCases = [
  {
    name: '0 sources',
    sources: [],
    ingest: { run: evaluate, expect: () => NO_SERVICE_NO_SOURCE },
    refresh: { run: refresh, expect: () => NO_SERVICE_NO_SOURCE },
  },
  {
    name: '1 fresh source',
    sources: ONE_SOURCE,
    ingest: {
      run: (world) => observe(world, 'S', L1),
      expect: (world) => liveOf('CANONICAL_SELECTED', world.src.S, L1),
    },
    refresh: {
      arrange: (world) => putSnapshot(world.src.S, { ageMs: 10 * SEC, at: L1 }),
      run: refresh,
      expect: (world) => liveOf('CANONICAL_SELECTED', world.src.S, L1),
    },
  },
  {
    name: '2 sources, priority wins over id order',
    sources: TWO_SOURCES,
    ingest: {
      run: async (world) => {
        const first = await observe(world, 'A', L2);
        // current behaviour: the only fresh source is selected as a fallback
        assert.equal(kind(first), 'live/FALLBACK_SOURCE_SELECTED');
        assert.equal(first.sourceId, world.src.A.id);
        const second = await observe(world, 'B', L1);
        assert.equal(kind(second), 'live/CANONICAL_SELECTED');
        // a lower-priority report while the top source is live must not replace it
        const third = await observe(world, 'A', L2);
        assert.equal(third.sourceId, world.src.B.id);
        assert.equal(publishedFor(world.vehicleId).length, 2);
        return third;
      },
      expect: (world) => liveOf('CANONICAL_SELECTED', world.src.B, L1),
    },
    refresh: {
      arrange: async (world) => {
        await putSnapshot(world.src.A, { ageMs: 5 * SEC, at: L2 });
        await putSnapshot(world.src.B, { ageMs: 15 * SEC, at: L1 });
      },
      run: refresh,
      expect: (world) => liveOf('CANONICAL_SELECTED', world.src.B, L1),
    },
  },
  {
    name: 'top source stale, fresh fallback selected',
    sources: TWO_SOURCES,
    arrange: async (world) => {
      await putSnapshot(world.src.B, { ageMs: 45 * SEC, at: L1 });
      await putSnapshot(world.src.A, { ageMs: 10 * SEC, at: L2 });
    },
    ingest: { run: evaluate, expect: (world) => liveOf('FALLBACK_SOURCE_SELECTED', world.src.A, L2) },
    refresh: { run: refresh, expect: (world) => liveOf('FALLBACK_SOURCE_SELECTED', world.src.A, L2) },
  },
  {
    name: 'all sources stale, snapshots exist',
    sources: TWO_SOURCES,
    arrange: async (world) => {
      await putSnapshot(world.src.B, { ageMs: 45 * SEC, at: L1 });
      await putSnapshot(world.src.A, { ageMs: 90 * SEC, at: L2 });
    },
    ingest: {
      run: evaluate,
      // current behaviour, see TT-10: ingest names sources[0]; refresh names no source
      expect: (world) => staleOf(world.src.B.id, 'esp32', null),
    },
    refresh: { run: refresh, expect: () => staleOf(null, null, null) },
  },
  {
    name: 'all sources stale after being live keeps the last known location',
    sources: ONE_SOURCE,
    ingest: {
      run: async (world) => {
        await observe(world, 'S', L3);
        await putSnapshot(world.src.S, { ageMs: 45 * SEC, at: L3 });
        return evaluate(world);
      },
      expect: (world) => staleOf(world.src.S.id, 'esp32', L3),
    },
    refresh: {
      run: async (world) => {
        await putSnapshot(world.src.S, { ageMs: 10 * SEC, at: L3 });
        assert.equal(kind(await refresh(world)), 'live/CANONICAL_SELECTED');
        await putSnapshot(world.src.S, { ageMs: 45 * SEC, at: L3 });
        return refresh(world);
      },
      expect: (world) => staleOf(world.src.S.id, 'esp32', L3),
    },
  },
  {
    name: 'all sources stale, no snapshot',
    sources: ONE_SOURCE,
    ingest: {
      run: evaluate,
      // current behaviour, see TT-10: ingest reports stale, refresh reports no_service
      expect: (world) => staleOf(world.src.S.id, 'esp32', null),
    },
    refresh: {
      run: refresh,
      expect: () => ({
        serviceState: 'no_service',
        reasonCode: 'SOURCE_OFFLINE',
        sourceId: null,
        sourceType: null,
        liveLocation: null,
        lastKnownLocation: null,
        freshness: { thresholdMs: 30000, bucket: 'none' },
      }),
    },
  },
  {
    name: 'assignment mismatch: fresh snapshot of an old assignment is ignored',
    sources: ONE_SOURCE,
    arrange: (world) => putSnapshot(world.src.S, {
      ageMs: 10 * SEC,
      at: L1,
      assignmentId: 'T16_OLD_ASSIGNMENT',
    }),
    ingest: { run: evaluate, expect: (world) => staleOf(world.src.S.id, 'esp32', null) },
    refresh: { run: refresh, expect: () => staleOf(null, null, null) },
  },
  {
    name: 'assignment mismatch on the top source, valid fallback selected',
    sources: TWO_SOURCES,
    arrange: async (world) => {
      await putSnapshot(world.src.B, { ageMs: 10 * SEC, at: L1, assignmentId: 'T16_OLD_ASSIGNMENT' });
      await putSnapshot(world.src.A, { ageMs: 10 * SEC, at: L2 });
    },
    ingest: { run: evaluate, expect: (world) => liveOf('FALLBACK_SOURCE_SELECTED', world.src.A, L2) },
    refresh: { run: refresh, expect: (world) => liveOf('FALLBACK_SOURCE_SELECTED', world.src.A, L2) },
  },
  {
    name: 'unknown source type in the snapshot',
    // The database only allows the four known source types, so the unknown value can only arrive in the cached snapshot.
    sources: ONE_SOURCE,
    arrange: (world) => putSnapshot(world.src.S, { ageMs: 10 * SEC, at: L1, sourceType: 'legacy' }),
    ingest: {
      run: evaluate,
      // current behaviour, see TT-10: ingest publishes the unknown type as live; refresh falls back to the registered type
      expect: (world) => ({ ...liveOf('CANONICAL_SELECTED', world.src.S, L1), sourceType: 'legacy' }),
    },
    refresh: { run: refresh, expect: (world) => liveOf('CANONICAL_SELECTED', world.src.S, L1) },
  },
];

const noServiceOf = (reasonCode, source) => ({
  serviceState: 'no_service',
  reasonCode,
  sourceId: source.id,
  sourceType: source.type,
  liveLocation: null,
  lastKnownLocation: null,
  freshness: { thresholdMs: 30000, bucket: 'none' },
});
const assertSequence = (world, expected) =>
  assert.deepEqual(publishedFor(world.vehicleId).map(view), expected);

const timelineCases = [
  {
    name: '+10 s: source still online, sweep publishes nothing',
    run: async (world) => {
      await goSilent(world, 10 * SEC);
      await sweepSourceHealth();
      assertSequence(world, [liveOf('CANONICAL_SELECTED', world.src.S, L1)]);
      assert.equal((await prisma.trip.findUnique({ where: { id: world.tripId } }))?.status, 'in_progress');
    },
  },
  {
    name: '+31 s: sweep marks the vehicle stale and keeps the last known location',
    run: async (world) => {
      await goSilent(world, 31 * SEC);
      await sweepSourceHealth();
      assertSequence(world, [
        liveOf('CANONICAL_SELECTED', world.src.S, L1),
        staleOf(world.src.S.id, 'esp32', L1),
      ]);
      assert.equal((await prisma.trip.findUnique({ where: { id: world.tripId } }))?.status, 'in_progress');
    },
  },
  {
    name: '+5 min, sweep before the stale mark: no_service/SOURCE_OFFLINE',
    run: async (world) => {
      await goSilent(world, 5 * MIN + 5 * SEC);
      await sweepSourceHealth();
      // current behaviour, see TT-10: the first sweep at +5 min skips stale and drops the last known location
      assertSequence(world, [
        liveOf('CANONICAL_SELECTED', world.src.S, L1),
        noServiceOf('SOURCE_OFFLINE', world.src.S),
      ]);
      // current behaviour, see TT-10: the tram is still in service while the state says no_service
      const trip = await prisma.trip.findUnique({ where: { id: world.tripId } });
      assert.equal(trip?.status, 'in_progress');
      assert.equal((await prisma.vehicle.findUnique({ where: { id: world.vehicleId } }))?.status, 'active');
    },
  },
  {
    name: '+5 min, sweep after the stale mark: stays stale/ALL_SOURCES_STALE',
    run: async (world) => {
      await goSilent(world, 31 * SEC);
      await sweepSourceHealth();
      await goSilent(world, 5 * MIN + 5 * SEC);
      await sweepSourceHealth();
      // current behaviour, see TT-10: same silence as the previous case, different result, because the stale mark is already set
      assertSequence(world, [
        liveOf('CANONICAL_SELECTED', world.src.S, L1),
        staleOf(world.src.S.id, 'esp32', L1),
      ]);
      assert.equal((await prisma.trip.findUnique({ where: { id: world.tripId } }))?.status, 'in_progress');
    },
  },
  {
    name: '+14 min: trip still open',
    run: async (world) => {
      await goSilent(world, 14 * MIN);
      await sweepSourceHealth();
      assertSequence(world, [
        liveOf('CANONICAL_SELECTED', world.src.S, L1),
        noServiceOf('SOURCE_OFFLINE', world.src.S),
      ]);
      assert.equal((await prisma.trip.findUnique({ where: { id: world.tripId } }))?.status, 'in_progress');
      assert.equal((await prisma.vehicle.findUnique({ where: { id: world.vehicleId } }))?.status, 'active');
    },
  },
  {
    name: '+15 min: trip auto-closed, vehicle inactive, no_service/NO_ACTIVE_TRIP',
    run: async (world) => {
      const lastTripActivityAt = await goSilent(world, 15 * MIN + 5 * SEC);
      await sweepSourceHealth();
      const trip = await prisma.trip.findUnique({ where: { id: world.tripId } });
      assert.equal(trip?.status, 'aborted');
      assert.equal(trip?.endReason, 'inactivity_timeout');
      assert.ok(trip?.closedAt);
      assert.equal(trip?.endTime?.getTime(), lastTripActivityAt.getTime());
      assert.equal((await prisma.vehicle.findUnique({ where: { id: world.vehicleId } }))?.status, 'inactive');
      // current behaviour, see TT-10: the sweep publishes no_service/SOURCE_OFFLINE first, then the auto-close refresh publishes NO_ACTIVE_TRIP
      assertSequence(world, [
        liveOf('CANONICAL_SELECTED', world.src.S, L1),
        noServiceOf('SOURCE_OFFLINE', world.src.S),
        noServiceOf('NO_ACTIVE_TRIP', world.src.S),
      ]);
    },
  },
];

try {
  await connectRedis();
  assert.equal(await redisClient.ping(), 'PONG');
  await prisma.route.create({
    data: { id: routeId, name: 'T16 vehicle state route', color: '#123456', status: 'active' },
  });

  for (const tableCase of tableCases) {
    for (const path of ['ingest', 'refresh']) {
      await runCase(`table: ${tableCase.name} (${path})`, async () => {
        const world = await createWorld(tableCase.sources);
        try {
          await tableCase.arrange?.(world);
          await tableCase[path].arrange?.(world);
          const state = await tableCase[path].run(world);
          assert.deepEqual(view(state), tableCase[path].expect(world));
          const last = publishedFor(world.vehicleId).at(-1);
          assert.ok(last, 'the state must reach the publisher');
          assert.deepEqual(view(last), view(state));
        } finally {
          await world.purge();
        }
      });
    }
  }

  for (const timelineCase of timelineCases) {
    await runCase(`timeline: ${timelineCase.name}`, async () => {
      const world = await createWorld(ONE_SOURCE);
      try {
        const seeded = await observe(world, 'S', L1);
        assert.equal(kind(seeded), 'live/CANONICAL_SELECTED');
        await timelineCase.run(world);
      } finally {
        await world.purge();
      }
    });
  }
} finally {
  try {
    try {
      await purge([...createdVehicles], [...createdSources]);
      await prisma.route.deleteMany({ where: { id: routeId } });
    } finally {
      const leftovers = await redisClient.keys(`*T16_${suffix}*`);
      if (leftovers.length > 0) {
        failures.push(`leftover redis keys: ${leftovers.join(', ')}`);
        await redisClient.del(leftovers);
      }
    }
  } finally {
    await prisma.$disconnect();
    if (redisClient.isOpen) await redisClient.quit();
  }
}

if (failures.length > 0) {
  console.error(`T16 vehicle state pins FAILED: ${failures.length} failed, ${passed} passed.`);
  console.error(failures.map((name) => `  - ${name}`).join('\n'));
  process.exitCode = 1;
} else {
  console.log(`T16 vehicle state pins passed (${passed} cases).`);
}
