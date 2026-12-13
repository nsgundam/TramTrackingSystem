import assert from 'node:assert/strict';
import 'dotenv/config';
import { assertDisposableDatabase } from './helpers/disposable-database.js';

assertDisposableDatabase();

if (!process.env.DATABASE_URL || !process.env.REDIS_URL) {
  throw new Error('Set DATABASE_URL and REDIS_URL before running the tracking lifecycle integration test');
}

const { prisma } = await import('../dist/config/prisma.js');
const { connectRedis, redisClient } = await import('../dist/config/redis.js');
const { processObservation } = await import('../dist/services/tracking.service.js');
const {
  autoCloseInactiveTrips,
  endOperationalTrip,
  startOperationalTrip,
} = await import('../dist/services/operations.service.js');
const {
  assignMobileSourceToVehicle,
  assignTrackingSource,
} = await import('../dist/services/tracking-assignment.service.js');
const {
  configureCanonicalStatePublisher,
  getCanonicalStateForVehicle,
} = await import('../dist/services/canonical-state.service.js');
const { endTrip, heartbeatTrip } = await import('../dist/controllers/trips.controller.js');
const { TRIP_INACTIVITY_TIMEOUT_MS } = await import('../dist/services/trip-activity.service.js');

const suffix = Date.now().toString(36);
const routeId = `T15_ROUTE_${suffix}`;
const vehicleA = `T15_VEH_A_${suffix}`;
const vehicleB = `T15_VEH_B_${suffix}`;
const mobileSource = `T15_MOB_${suffix}`;
const movingSource = `T15_IOT_${suffix}`;
const stationarySource = `T15_STA_${suffix}`;
const vehicleC = `T15_VEH_C_${suffix}`;
const endStateSource = `T15_END_${suffix}`;
const assignmentIds = new Map();
const senderFor = (sourceId, vehicleId) => ({
  sourceId,
  vehicleId,
  credentialVersion: 1,
  assignmentId: assignmentIds.get(sourceId) ?? null,
});
const deleteSourceCache = async (sourceId) => {
  await redisClient.del(`source:last_location:${sourceId}`);
  await redisClient.del(`source:last_telemetry_time:${sourceId}`);
};

const publishedStates = [];
const storedState = async (vehicleId) => {
  const raw = await redisClient.get(`canonical:state:vehicle:${vehicleId}`);
  return raw ? JSON.parse(raw) : null;
};
const callHandler = async (handler, tripId, vehicleId, sourceId) => {
  const res = {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ params: { id: tripId }, sender: senderFor(sourceId, vehicleId), body: {} }, res);
  return res;
};

let activeTripA;
let activeTripB;
let tripC1;
let tripC2;
let tripC3;
let tripC4;
let tripC5;

try {
  await connectRedis();
  assert.equal(await redisClient.ping(), 'PONG');

  await prisma.route.create({
    data: { id: routeId, name: 'T15 lifecycle route', color: '#123456', status: 'active' },
  });
  await prisma.vehicle.createMany({
    data: [
      { id: vehicleA, name: 'T15 vehicle A', type: 'test', assignedRouteId: routeId },
      { id: vehicleB, name: 'T15 vehicle B', type: 'test', assignedRouteId: routeId },
      { id: vehicleC, name: 'T15 vehicle C', type: 'test', assignedRouteId: routeId },
    ],
  });
  await prisma.trackingSource.createMany({
    data: [
      { id: mobileSource, name: 'T15 mobile', type: 'mobile', status: 'active', secretHash: 'test' },
      { id: movingSource, name: 'T15 moving IoT', type: 'esp32', status: 'active', secretHash: 'test' },
      { id: stationarySource, name: 'T15 stationary IoT', type: 'esp32', status: 'active', secretHash: 'test' },
      { id: endStateSource, name: 'T15 trip-end IoT', type: 'esp32', status: 'active', secretHash: 'test' },
    ],
  });
  for (const [sourceId, vehicleId] of [[mobileSource, vehicleA], [movingSource, vehicleA], [stationarySource, vehicleB], [endStateSource, vehicleC]]) {
    const result = await assignTrackingSource({ sourceId, vehicleId, method: 'admin' });
    assignmentIds.set(sourceId, result.assignment.id);
  }
  await Promise.all([mobileSource, movingSource, stationarySource, endStateSource].map(deleteSourceCache));

  // Telemetry without an explicit Trip is diagnostic only.
  const noTripState = await processObservation({
    transport: 'socket',
    sourceId: mobileSource,
    sender: senderFor(mobileSource, vehicleA),
    lat: 13.964139,
    lng: 100.58752,
    speed: 0,
  });
  assert.equal(noTripState?.serviceState, 'no_service');
  assert.equal(await prisma.trip.count({ where: { vehicleId: vehicleA } }), 0);
  assert.equal((await prisma.vehicle.findUnique({ where: { id: vehicleA } }))?.status, 'inactive');

  activeTripA = (await startOperationalTrip(vehicleA)).trip;
  const startA = activeTripA.startTime;

  // A missing mobile source does not close the Trip while another source moves.
  const movingObservation = await processObservation({
    transport: 'socket',
    sourceId: movingSource,
    sender: senderFor(movingSource, vehicleA),
    lat: 13.965,
    lng: 100.588,
    speed: 3,
  });
  assert.equal(movingObservation?.serviceState, 'live');
  const activeAfterMovement = await prisma.trip.findUnique({ where: { id: activeTripA.id } });
  assert.ok(activeAfterMovement);
  assert.ok(activeAfterMovement.lastTripActivityAt.getTime() > startA.getTime());
  assert.deepEqual(
    await autoCloseInactiveTrips(new Date(activeAfterMovement.lastTripActivityAt.getTime() + TRIP_INACTIVITY_TIMEOUT_MS - 1)),
    [],
  );
  assert.equal((await prisma.trip.findUnique({ where: { id: activeTripA.id } }))?.status, 'in_progress');

  // Reassignment is independent of the Trip lifecycle.
  const movedAssignment = await assignTrackingSource({ sourceId: movingSource, vehicleId: vehicleB, method: 'admin' });
  assignmentIds.set(movingSource, movedAssignment.assignment.id);
  assert.equal((await prisma.trip.findUnique({ where: { id: activeTripA.id } }))?.status, 'in_progress');

  // A stationary IoT source can send continuously without keeping a Trip alive.
  activeTripB = (await startOperationalTrip(vehicleB)).trip;
  await processObservation({
    transport: 'socket',
    sourceId: stationarySource,
    sender: senderFor(stationarySource, vehicleB),
    lat: 13.97,
    lng: 100.59,
    speed: 0,
  });
  await processObservation({
    transport: 'socket',
    sourceId: stationarySource,
    sender: senderFor(stationarySource, vehicleB),
    lat: 13.970001,
    lng: 100.590001,
    speed: 0,
  });
  await processObservation({
    transport: 'socket',
    sourceId: stationarySource,
    sender: senderFor(stationarySource, vehicleB),
    lat: 13.97,
    lng: 100.59,
    speed: 0,
  });
  // autoCloseInactiveTrips is global and Trip A began earlier; keep A active at the simulated times
  // below so only Trip B's inactivity is under test.
  await prisma.trip.update({
    where: { id: activeTripA.id },
    data: { lastTripActivityAt: new Date(activeTripB.lastTripActivityAt.getTime() + 1000) },
  });
  const stationaryBeforeTimeout = new Date(activeTripB.lastTripActivityAt.getTime() + TRIP_INACTIVITY_TIMEOUT_MS - 1);
  assert.deepEqual(await autoCloseInactiveTrips(stationaryBeforeTimeout), []);
  const closedB = await autoCloseInactiveTrips(
    new Date(activeTripB.lastTripActivityAt.getTime() + TRIP_INACTIVITY_TIMEOUT_MS),
  );
  assert.deepEqual(closedB, [{ tripId: activeTripB.id, vehicleId: vehicleB }]);
  const closedTripB = await prisma.trip.findUnique({ where: { id: activeTripB.id } });
  assert.equal(closedTripB?.status, 'aborted');
  assert.equal(closedTripB?.endReason, 'inactivity_timeout');
  assert.ok(closedTripB?.closedAt);
  assert.equal((await prisma.vehicle.findUnique({ where: { id: vehicleB } }))?.status, 'inactive');

  // Telemetry after auto-close remains diagnostic and never reactivates the vehicle.
  const postCloseState = await processObservation({
    transport: 'socket',
    sourceId: stationarySource,
    sender: senderFor(stationarySource, vehicleB),
    lat: 13.971,
    lng: 100.591,
    speed: 4,
  });
  assert.equal(postCloseState?.serviceState, 'no_service');
  assert.equal(await prisma.trip.count({ where: { vehicleId: vehicleB, status: 'in_progress' } }), 0);
  assert.equal((await prisma.vehicle.findUnique({ where: { id: vehicleB } }))?.status, 'inactive');

  // A mobile QR switch is rejected until the old Vehicle explicitly ends service.
  await assert.rejects(
    () => assignMobileSourceToVehicle({ sourceId: mobileSource, vehicleId: vehicleB }),
    /End the active service before switching/,
  );
  await endOperationalTrip(activeTripA.id, vehicleA);
  const endedStateA = await getCanonicalStateForVehicle(vehicleA);
  assert.equal(endedStateA.serviceState, 'no_service');
  assert.equal(endedStateA.reasonCode, 'NO_ACTIVE_TRIP');
  activeTripA = undefined;
  const switched = await assignMobileSourceToVehicle({
    sourceId: mobileSource,
    vehicleId: vehicleB,
    expectedAssignmentId: assignmentIds.get(mobileSource),
  });
  assert.equal(switched.assignment.vehicleId, vehicleB);

  // Ending or timing out a Trip publishes the vehicle's current state, not a fixed no_service.
  configureCanonicalStatePublisher((state) => { publishedStates.push(state); });
  const observeC = (lat, lng) => processObservation({
    transport: 'socket',
    sourceId: endStateSource,
    sender: senderFor(endStateSource, vehicleC),
    lat,
    lng,
    speed: 3,
  });

  // D1: re-ending an old Trip must not hide the Vehicle's live newer Trip.
  tripC1 = (await startOperationalTrip(vehicleC)).trip;
  await endOperationalTrip(tripC1.id, vehicleC);
  tripC2 = (await startOperationalTrip(vehicleC)).trip;
  assert.notEqual(tripC2.id, tripC1.id);
  assert.equal((await observeC(13.98, 100.6))?.serviceState, 'live');
  const liveStoredC = await storedState(vehicleC);
  assert.equal(liveStoredC?.serviceState, 'live');
  assert.equal(liveStoredC?.tripId, tripC2.id);
  publishedStates.length = 0;
  const reEnd = await callHandler(endTrip, tripC1.id, vehicleC, endStateSource);
  assert.equal(reEnd.statusCode, 200);
  assert.equal(reEnd.body.message, 'Trip already ended');
  assert.equal(reEnd.body.idempotent, true);
  assert.equal(reEnd.body.trip.id, tripC1.id);
  const afterReEnd = await storedState(vehicleC);
  assert.equal(afterReEnd?.serviceState, 'live');
  assert.equal(afterReEnd?.tripId, tripC2.id);
  assert.equal(publishedStates.some((state) => state.serviceState === 'no_service'), false);

  // D2: ending the active Trip publishes no_service.
  publishedStates.length = 0;
  const endActive = await callHandler(endTrip, tripC2.id, vehicleC, endStateSource);
  assert.equal(endActive.statusCode, 200);
  assert.equal(endActive.body.message, 'Trip ended successfully');
  assert.equal(endActive.body.idempotent, false);
  assert.equal(endActive.body.trip.id, tripC2.id);
  const afterEnd = await storedState(vehicleC);
  assert.equal(afterEnd?.serviceState, 'no_service');
  assert.equal(afterEnd?.reasonCode, 'NO_ACTIVE_TRIP');
  assert.ok(publishedStates.some((state) => state.serviceState === 'no_service' && state.reasonCode === 'NO_ACTIVE_TRIP'));

  // D3: a heartbeat on a Trip past the inactivity timeout closes it and publishes no_service.
  tripC3 = (await startOperationalTrip(vehicleC)).trip;
  assert.equal((await observeC(13.99, 100.61))?.serviceState, 'live');
  assert.equal((await storedState(vehicleC))?.serviceState, 'live');
  const stale = new Date(Date.now() - TRIP_INACTIVITY_TIMEOUT_MS - 60_000);
  await prisma.trip.update({ where: { id: tripC3.id }, data: { startTime: stale, lastTripActivityAt: stale } });
  publishedStates.length = 0;
  const timedOut = await callHandler(heartbeatTrip, tripC3.id, vehicleC, endStateSource);
  assert.equal(timedOut.statusCode, 409);
  assert.deepEqual(timedOut.body, { code: 'CONFLICT', error: 'Trip exceeded the inactivity timeout' });
  const afterTimeout = await storedState(vehicleC);
  assert.equal(afterTimeout?.serviceState, 'no_service');
  assert.equal(afterTimeout?.reasonCode, 'NO_ACTIVE_TRIP');
  assert.ok(publishedStates.some((state) => state.serviceState === 'no_service'));

  // D4: if the post-close route lookup fails, the vehicle is published as unknown, not left live.
  tripC4 = (await startOperationalTrip(vehicleC)).trip;
  assert.equal((await observeC(13.995, 100.615))?.serviceState, 'live');
  assert.equal((await storedState(vehicleC))?.serviceState, 'live');
  const tripDelegate = prisma.trip;
  const realFindFirst = tripDelegate.findFirst;
  tripDelegate.findFirst = async () => { throw new Error('route lookup unavailable'); };
  publishedStates.length = 0;
  let endWithLookupFailure;
  try {
    endWithLookupFailure = await callHandler(endTrip, tripC4.id, vehicleC, endStateSource);
  } finally {
    tripDelegate.findFirst = realFindFirst;
  }
  assert.equal(endWithLookupFailure.statusCode, 200);
  assert.equal(endWithLookupFailure.body.idempotent, false);
  const afterLookupFailure = await storedState(vehicleC);
  assert.equal(afterLookupFailure?.serviceState, 'unknown');
  assert.equal(afterLookupFailure?.reasonCode, 'DEPENDENCY_UNAVAILABLE');
  assert.ok(publishedStates.some((state) => state.serviceState === 'unknown' && state.reasonCode === 'DEPENDENCY_UNAVAILABLE'));

  // D5: a failed route lookup on an old-Trip retry must not overwrite the live newer Trip.
  tripC5 = (await startOperationalTrip(vehicleC)).trip;
  assert.equal((await observeC(13.996, 100.616))?.serviceState, 'live');
  assert.equal((await storedState(vehicleC))?.tripId, tripC5.id);
  tripDelegate.findFirst = async () => { throw new Error('route lookup unavailable'); };
  publishedStates.length = 0;
  let retryWithLookupFailure;
  try {
    retryWithLookupFailure = await callHandler(endTrip, tripC4.id, vehicleC, endStateSource);
  } finally {
    tripDelegate.findFirst = realFindFirst;
  }
  assert.equal(retryWithLookupFailure.statusCode, 200);
  assert.equal(retryWithLookupFailure.body.idempotent, true);
  const afterRetryFailure = await storedState(vehicleC);
  assert.equal(afterRetryFailure?.serviceState, 'live');
  assert.equal(afterRetryFailure?.tripId, tripC5.id);
  assert.equal(publishedStates.some((state) => state.serviceState === 'unknown' || state.serviceState === 'no_service'), false);

  console.log('T15 tracking identity, assignment, and lifecycle integration tests passed.');
} finally {
  try {
    if (activeTripA) await endOperationalTrip(activeTripA.id, vehicleA).catch(() => undefined);
    if (activeTripB) await endOperationalTrip(activeTripB.id, vehicleB).catch(() => undefined);
    configureCanonicalStatePublisher(() => undefined);
    await redisClient.del([
      `canonical:state:vehicle:${vehicleC}`,
      `canonical:state:version:${vehicleC}`,
      `source:last_location:${endStateSource}`,
      `source:last_telemetry_time:${endStateSource}`,
      `trip:last_saved:vehicle:${vehicleC}`,
      `analytics:vehicle:${vehicleC}:source_selection`,
      `analytics:source:${endStateSource}:source_selection`,
      ...[tripC1, tripC2, tripC3, tripC4, tripC5].filter(Boolean).map((trip) => `trip:last_saved:${trip.id}`),
    ]);
    await prisma.gPSTrack.deleteMany({ where: { vehicleId: { in: [vehicleA, vehicleB, vehicleC] } } });
    await prisma.trip.deleteMany({ where: { vehicleId: { in: [vehicleA, vehicleB, vehicleC] } } });
    await prisma.trackingAssignment.deleteMany({
      where: { trackingSourceId: { in: [mobileSource, movingSource, stationarySource, endStateSource] } },
    });
    await prisma.trackingSource.deleteMany({ where: { id: { in: [mobileSource, movingSource, stationarySource, endStateSource] } } });
    await prisma.vehicle.deleteMany({ where: { id: { in: [vehicleA, vehicleB, vehicleC] } } });
    await prisma.route.deleteMany({ where: { id: routeId } });
  } finally {
    await prisma.$disconnect();
    if (redisClient.isOpen) await redisClient.quit();
  }
}
