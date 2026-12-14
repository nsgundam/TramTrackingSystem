import { randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { redisClient } from '../config/redis.js';
import { asTrackingSourceType, type TrackingSourceType } from '../types/tracking-source.js';
import {
  resolveCanonicalRouteAuthority,
  type CanonicalRouteAuthority,
} from './operations.service.js';
import type { CachedObservation, SourceHealth } from './tracking.service.js';

export const CANONICAL_SCHEMA_VERSION = 1 as const;
export const CANONICAL_EVENT_TYPE = 'canonical_vehicle_state' as const;
export const SOURCE_FRESHNESS_WINDOW_MS = 30_000;

export const CANONICAL_REASON_CODES = [
  'CANONICAL_SELECTED',
  'FALLBACK_SOURCE_SELECTED',
  'ALL_SOURCES_STALE',
  'SOURCE_NEVER_SEEN',
  'NO_ACTIVE_SOURCE',
  'NO_ACTIVE_TRIP',
  'SOURCE_OFFLINE',
  'DEPENDENCY_UNAVAILABLE',
  'RECOVERED',
] as const;

export type CanonicalReasonCode = typeof CANONICAL_REASON_CODES[number];
export type CanonicalServiceState = 'live' | 'stale' | 'no_service' | 'unknown';
export type CanonicalFreshnessBucket = 'fresh' | 'stale' | 'none';

export interface CanonicalLocation {
  lat: number;
  lng: number;
  speed: number | null;
  heading: number | null;
  accuracy: number | null;
  station: string | null;
}

export interface CanonicalVehicleStateV1 {
  schemaVersion: typeof CANONICAL_SCHEMA_VERSION;
  eventType: typeof CANONICAL_EVENT_TYPE;
  stateEpoch: string;
  stateVersion: number;
  vehicleId: string;
  tripId: string | null;
  routeId: string | null;
  routeAuthority: CanonicalRouteAuthority['routeAuthority'];
  serviceState: CanonicalServiceState;
  reasonCode: CanonicalReasonCode;
  liveLocation: CanonicalLocation | null;
  lastKnownLocation: CanonicalLocation | null;
  timing: {
    observedAt: string | null;
    receivedAt: string;
    selectedAt: string;
    freshnessClock: 'server_receive';
  };
  freshness: {
    ageMs: number | null;
    thresholdMs: number;
    bucket: CanonicalFreshnessBucket;
  };
  sourceType: TrackingSourceType | null;
  sourceId?: string | null;
}

export type CanonicalVehicleStatePublic = Omit<CanonicalVehicleStateV1, 'sourceId'>;

export interface CanonicalLocationInput extends CanonicalLocation {
  vehicleId: string;
  sourceId: string;
  sourceType: TrackingSourceType;
  recordedAt: Date;
  tripId?: string | null;
  selection: 'canonical' | 'fallback';
}

export interface CanonicalStateTransitionInput {
  vehicleId: string;
  serviceState: Exclude<CanonicalServiceState, 'live'> | 'live';
  reasonCode: CanonicalReasonCode;
  sourceType?: TrackingSourceType | null;
  sourceId?: string | null;
  lastKnown: 'carry' | 'none';
  receivedAt?: Date;
}

type CanonicalStatePublisher = (state: CanonicalVehicleStateV1) => void | Promise<void>;

const CANONICAL_EPOCH_KEY = 'canonical:state:epoch';
const CANONICAL_VERSION_PREFIX = 'canonical:state:version:';
const CANONICAL_STATE_PREFIX = 'canonical:state:vehicle:';

const ATOMIC_STORE_SCRIPT = `
local current = redis.call('GET', KEYS[2])
local currentVersion = 0
if current then
  local currentState = cjson.decode(current)
  currentVersion = tonumber(currentState.stateVersion) or 0
end

local nextVersion = redis.call('INCR', KEYS[1])
if nextVersion <= currentVersion then
  nextVersion = currentVersion + 1
  redis.call('SET', KEYS[1], nextVersion)
end

local state = cjson.decode(ARGV[2])
state.stateEpoch = ARGV[1]
state.stateVersion = nextVersion
local encoded = cjson.encode(state)
redis.call('SET', KEYS[2], encoded)
return { ARGV[1], tostring(nextVersion), encoded }
`;

let statePublisher: CanonicalStatePublisher | null = null;

export const configureCanonicalStatePublisher = (publisher: CanonicalStatePublisher): void => {
  statePublisher = publisher;
};

export const createSocketCanonicalPublisher = (socketServer: {
  emit: (event: string, state: CanonicalVehicleStatePublic) => void;
}): CanonicalStatePublisher => (state) => {
  socketServer.emit('location-update', toPublicCanonicalState(state));
};

export const toPublicCanonicalState = (
  state: CanonicalVehicleStateV1,
): CanonicalVehicleStatePublic => {
  const { sourceId: _sourceId, ...publicState } = state;
  return publicState;
};

export const compareCanonicalStateVersion = (
  left: Pick<CanonicalVehicleStateV1, 'stateEpoch' | 'stateVersion'>,
  right: Pick<CanonicalVehicleStateV1, 'stateEpoch' | 'stateVersion'>,
): number => {
  if (left.stateEpoch !== right.stateEpoch) return 1;
  return Math.sign(left.stateVersion - right.stateVersion);
};

const stateKey = (vehicleId: string): string => `${CANONICAL_STATE_PREFIX}${vehicleId}`;
const versionKey = (vehicleId: string): string => `${CANONICAL_VERSION_PREFIX}${vehicleId}`;

const parseState = (value: string | null): CanonicalVehicleStateV1 | null => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<CanonicalVehicleStateV1>;
    if (
      parsed.schemaVersion !== CANONICAL_SCHEMA_VERSION ||
      parsed.eventType !== CANONICAL_EVENT_TYPE ||
      typeof parsed.vehicleId !== 'string' ||
      typeof parsed.stateEpoch !== 'string' ||
      typeof parsed.stateVersion !== 'number'
    ) {
      return null;
    }
    return parsed as CanonicalVehicleStateV1;
  } catch {
    return null;
  }
};

const readCurrentState = async (vehicleId: string): Promise<CanonicalVehicleStateV1 | null> =>
  parseState(await redisClient.get(stateKey(vehicleId)));

export const getCurrentCanonicalState = async (
  vehicleId: string,
): Promise<CanonicalVehicleStateV1 | null> => readCurrentState(vehicleId);

const ensureEpoch = async (): Promise<string> => {
  const existing = await redisClient.get(CANONICAL_EPOCH_KEY);
  if (existing) return existing;

  const proposed = randomUUID();
  await redisClient.set(CANONICAL_EPOCH_KEY, proposed, { NX: true });
  return (await redisClient.get(CANONICAL_EPOCH_KEY)) ?? proposed;
};

const allocateAndStore = async (
  state: Omit<CanonicalVehicleStateV1, 'stateEpoch' | 'stateVersion'>,
): Promise<CanonicalVehicleStateV1> => {
  const current = await readCurrentState(state.vehicleId);
  let epoch = await ensureEpoch();
  const versionNamespaceExists = await redisClient.exists(versionKey(state.vehicleId));
  if (current && !versionNamespaceExists) {
    // A lost per-vehicle version namespace must not reuse the old comparator.
    epoch = randomUUID();
    await redisClient.set(CANONICAL_EPOCH_KEY, epoch);
  }
  const baseState = JSON.stringify({ ...state, stateEpoch: epoch, stateVersion: 0 });
  const result = await redisClient.eval(ATOMIC_STORE_SCRIPT, {
    keys: [versionKey(state.vehicleId), stateKey(state.vehicleId)],
    arguments: [epoch, baseState],
  });

  if (!Array.isArray(result) || typeof result[2] !== 'string') {
    throw new Error('Canonical state version allocation returned an invalid result');
  }

  return JSON.parse(result[2]) as CanonicalVehicleStateV1;
};

const emitPublishedState = async (state: CanonicalVehicleStateV1): Promise<void> => {
  if (!statePublisher) return;
  const latest = await readCurrentState(state.vehicleId);
  if (
    !latest ||
    compareCanonicalStateVersion(latest, state) !== 0
  ) {
    return;
  }
  await statePublisher(state);
};

const iso = (date: Date): string => date.toISOString();

const ageFor = (receivedAt: Date, now = Date.now()): number =>
  Math.max(0, now - receivedAt.getTime());

const freshnessFor = (
  serviceState: CanonicalServiceState,
  receivedAt: Date | null,
  now = Date.now(),
): CanonicalVehicleStateV1['freshness'] => {
  if (!receivedAt || serviceState !== 'live') {
    return {
      ageMs: receivedAt ? ageFor(receivedAt, now) : null,
      thresholdMs: SOURCE_FRESHNESS_WINDOW_MS,
      bucket: serviceState === 'unknown' || serviceState === 'no_service' ? 'none' : 'stale',
    };
  }

  const ageMs = ageFor(receivedAt, now);
  return {
    ageMs,
    thresholdMs: SOURCE_FRESHNESS_WINDOW_MS,
    bucket: ageMs <= SOURCE_FRESHNESS_WINDOW_MS ? 'fresh' : 'stale',
  };
};

const refreshFreshness = (state: CanonicalVehicleStateV1): CanonicalVehicleStateV1 => {
  const receivedAt = new Date(state.timing.receivedAt);
  return {
    ...state,
    freshness: freshnessFor(state.serviceState, Number.isNaN(receivedAt.getTime()) ? null : receivedAt),
  };
};

const routeOrUnknown = async (vehicleId: string): Promise<CanonicalRouteAuthority> =>
  resolveCanonicalRouteAuthority(vehicleId);

const makeState = async (
  input: CanonicalLocationInput,
  current: CanonicalVehicleStateV1 | null,
): Promise<Omit<CanonicalVehicleStateV1, 'stateEpoch' | 'stateVersion'>> => {
  const selectedAt = new Date();
  const receivedAt = input.recordedAt;
  const route = await routeOrUnknown(input.vehicleId);
  const reasonCode: CanonicalReasonCode = current && current.serviceState !== 'live'
    ? 'RECOVERED'
    : input.selection === 'fallback'
      ? 'FALLBACK_SOURCE_SELECTED'
      : 'CANONICAL_SELECTED';
  const liveLocation: CanonicalLocation = {
    lat: input.lat,
    lng: input.lng,
    speed: input.speed,
    heading: input.heading,
    accuracy: input.accuracy,
    station: input.station,
  };

  return {
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    eventType: CANONICAL_EVENT_TYPE,
    vehicleId: input.vehicleId,
    tripId: route.tripId ?? input.tripId ?? null,
    routeId: route.routeId,
    routeAuthority: route.routeAuthority,
    serviceState: 'live',
    reasonCode,
    liveLocation,
    lastKnownLocation: liveLocation,
    timing: {
      observedAt: null,
      receivedAt: iso(receivedAt),
      selectedAt: iso(selectedAt),
      freshnessClock: 'server_receive',
    },
    freshness: freshnessFor('live', receivedAt, selectedAt.getTime()),
    sourceType: input.sourceType,
    sourceId: input.sourceId,
  };
};

const makeTransitionState = async (
  input: CanonicalStateTransitionInput,
  current: CanonicalVehicleStateV1 | null,
): Promise<Omit<CanonicalVehicleStateV1, 'stateEpoch' | 'stateVersion'>> => {
  const selectedAt = new Date();
  let route: CanonicalRouteAuthority = {
    tripId: null,
    routeId: null,
    routeAuthority: 'unknown',
  };

  try {
    route = await routeOrUnknown(input.vehicleId);
  } catch {
    input.serviceState = 'unknown';
    input.reasonCode = 'DEPENDENCY_UNAVAILABLE';
  }

  const serviceState = input.serviceState;
  const receivedAt = input.receivedAt ?? selectedAt;
  const lastKnownLocation = input.lastKnown === 'carry' && serviceState === 'stale'
    ? current?.liveLocation ?? current?.lastKnownLocation ?? null
    : null;

  return {
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    eventType: CANONICAL_EVENT_TYPE,
    vehicleId: input.vehicleId,
    tripId: route.tripId,
    routeId: route.routeId,
    routeAuthority: route.routeAuthority,
    serviceState,
    reasonCode: input.reasonCode,
    liveLocation: null,
    lastKnownLocation,
    timing: {
      observedAt: current?.timing.observedAt ?? null,
      receivedAt: iso(receivedAt),
      selectedAt: iso(selectedAt),
      freshnessClock: 'server_receive',
    },
    freshness: freshnessFor(serviceState, serviceState === 'stale' ? receivedAt : null, selectedAt.getTime()),
    sourceType: input.sourceType ?? current?.sourceType ?? null,
    ...(input.sourceId === undefined
      ? (current?.sourceId === undefined ? {} : { sourceId: current.sourceId })
      : { sourceId: input.sourceId }),
  };
};

export const publishCanonicalState = async (
  input: CanonicalLocationInput,
): Promise<CanonicalVehicleStateV1> => {
  const current = await readCurrentState(input.vehicleId);
  let state: Omit<CanonicalVehicleStateV1, 'stateEpoch' | 'stateVersion'>;

  try {
    state = await makeState(input, current);
  } catch {
    state = await makeTransitionState({
      vehicleId: input.vehicleId,
      serviceState: 'unknown',
      reasonCode: 'DEPENDENCY_UNAVAILABLE',
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      lastKnown: 'none',
      receivedAt: input.recordedAt,
    }, current);
  }

  const published = await allocateAndStore(state);
  await emitPublishedState(published);
  return published;
};

export const publishVehicleStateTransition = async (
  input: CanonicalStateTransitionInput,
): Promise<CanonicalVehicleStateV1> => {
  const current = await readCurrentState(input.vehicleId);
  if (current && current.serviceState === input.serviceState && current.reasonCode === input.reasonCode) {
    return refreshFreshness(current);
  }

  const state = await makeTransitionState(input, current);
  const published = await allocateAndStore(state);
  await emitPublishedState(published);
  return published;
};

export const publishTransition = (
  vehicleId: string,
  decision: TransitionDecision,
): Promise<CanonicalVehicleStateV1> =>
  publishVehicleStateTransition({
    vehicleId,
    serviceState: decision.serviceState,
    reasonCode: decision.reasonCode,
    lastKnown: decision.lastKnown,
    ...(decision.source ? { sourceId: decision.source.id, sourceType: decision.source.type } : {}),
  });

export interface RankedSource { id: string; type: string; assignmentId: string }
export interface SnapshotFields { assignmentId?: string | null; timestamp: number }
export type SnapshotRead<O> = { observation: O | null } | null;

export interface SourceSelection<O> {
  selected: { id: string; type: string; rank: number; observation: O } | null;
  sawSnapshot: boolean;
}

export const compareSourcesForSelection = (
  left: { id: string; priority: number },
  right: { id: string; priority: number },
): number => {
  if (left.priority !== right.priority) return left.priority - right.priority;
  if (left.id < right.id) return -1;
  return left.id > right.id ? 1 : 0;
};

export const selectFreshSource = async <O extends SnapshotFields>(
  ordered: RankedSource[],
  read: (id: string) => Promise<SnapshotRead<O>>,
  now: number,
  stopAtFirst: boolean,
): Promise<SourceSelection<O>> => {
  let selected: SourceSelection<O>['selected'] = null;
  let sawSnapshot = false;

  for (const [rank, source] of ordered.entries()) {
    const snapshot = await read(source.id);
    if (!snapshot) continue;
    sawSnapshot = true;
    const { observation } = snapshot;
    let eligible = false;
    try {
      eligible = !selected && observation !== null
        && observation.assignmentId === source.assignmentId
        && now - observation.timestamp <= SOURCE_FRESHNESS_WINDOW_MS;
    } catch {
      // A throwing snapshot counts as present and not eligible; the scan continues.
    }
    if (eligible && observation !== null) {
      selected = { id: source.id, type: source.type, rank, observation };
      if (stopAtFirst) break;
    }
  }

  return { selected, sawSnapshot };
};

export interface RefreshObservation {
  lat: number;
  lng: number;
  speed: number | null;
  bearing: number | null;
  accuracy: number | null;
  station: string | null;
  timestamp: number;
  assignmentId?: string | null;
  sourceType: string;
}

type TopSource = { id: string; type: string };
type IngestScanned = {
  trigger: 'ingest';
  stage: 'scanned';
  sourceCount: number;
  top: TopSource;
  selection: SourceSelection<CachedObservation>;
  current: CanonicalVehicleStateV1 | null;
  triggeringSourceId?: string;
};
type RefreshScanned = {
  trigger: 'refresh';
  stage: 'scanned';
  sourceCount: number;
  selection: SourceSelection<RefreshObservation>;
};

export type IngestInputs =
  | { trigger: 'ingest'; stage: 'no_trip' }
  | { trigger: 'ingest'; stage: 'no_source' }
  | IngestScanned;
export type RefreshInputs =
  | { trigger: 'refresh'; stage: 'no_trip' }
  | { trigger: 'refresh'; stage: 'no_source' }
  | RefreshScanned;
export type SweepInputs = {
  trigger: 'sweep';
  hasActiveTrip: boolean;
  healths: Array<SourceHealth | undefined>;
  previousStale: boolean | undefined;
};
export type VehicleStateInputs = IngestInputs | RefreshInputs | SweepInputs;

export type VehicleSignal = {
  level: 'info' | 'warn';
  outcome: 'stale' | 'recovered';
  reasonCode: 'NO_ACTIVE_SOURCE' | 'ALL_SOURCES_STALE' | 'SOURCE_OFFLINE' | 'SOURCE_RECOVERED';
  activeSourceCount?: number;
  staleSourceCount?: number;
};

type DecisionExtras = { signal: VehicleSignal | null; nextStale?: boolean };

export type LiveDecision<T extends string = string> = DecisionExtras & {
  kind: 'live';
  selection: 'canonical' | 'fallback';
  sourceId: string;
  sourceType: T;
  location: CanonicalLocation;
  recordedAt: Date;
};
export type TransitionDecision = DecisionExtras & {
  kind: 'transition';
  serviceState: Exclude<CanonicalServiceState, 'live'>;
  reasonCode: CanonicalReasonCode;
  source?: { id: string; type: TrackingSourceType | null };
  lastKnown: 'carry' | 'none';
};
export type KeepCurrentDecision = DecisionExtras & { kind: 'keep_current'; current: CanonicalVehicleStateV1 };
export type NoneDecision = DecisionExtras & { kind: 'none' };
export type RefreshDecision = DecisionExtras & { kind: 'refresh' };
export type VehicleStateDecision =
  | LiveDecision
  | TransitionDecision
  | KeepCurrentDecision
  | NoneDecision
  | RefreshDecision;

const transitionTo = (
  serviceState: TransitionDecision['serviceState'],
  reasonCode: CanonicalReasonCode,
  lastKnown: TransitionDecision['lastKnown'],
  extras: Partial<DecisionExtras & Pick<TransitionDecision, 'source'>> = {},
): TransitionDecision => ({
  kind: 'transition',
  serviceState,
  reasonCode,
  lastKnown,
  signal: null,
  ...extras,
});

const decideSweep = (inputs: SweepInputs): TransitionDecision | NoneDecision | RefreshDecision => {
  const { healths, previousStale } = inputs;
  if (!inputs.hasActiveTrip) {
    return transitionTo('no_service', 'NO_ACTIVE_TRIP', 'none', {
      ...(healths.length > 0 ? { nextStale: false } : {}),
    });
  }
  if (healths.length === 0) return transitionTo('no_service', 'NO_ACTIVE_SOURCE', 'none');

  const count = healths.length;
  const allStale = healths.every((health) => health !== 'online');
  const allOffline = healths.every((health) => health === 'offline');
  if (allStale && previousStale !== true) {
    const reasonCode = allOffline ? 'SOURCE_OFFLINE' : 'ALL_SOURCES_STALE';
    return transitionTo(allOffline ? 'no_service' : 'stale', reasonCode, allOffline ? 'none' : 'carry', {
      signal: { level: 'warn', outcome: 'stale', reasonCode, activeSourceCount: count, staleSourceCount: count },
      nextStale: true,
    });
  }
  if (!allStale && previousStale === true) {
    return {
      kind: 'refresh',
      signal: { level: 'info', outcome: 'recovered', reasonCode: 'SOURCE_RECOVERED', activeSourceCount: count },
      nextStale: false,
    };
  }
  return { kind: 'none', signal: null, nextStale: allStale };
};

const decideIngest = (
  inputs: IngestInputs,
): LiveDecision | TransitionDecision | KeepCurrentDecision => {
  if (inputs.stage === 'no_trip') return transitionTo('no_service', 'NO_ACTIVE_TRIP', 'none');
  if (inputs.stage === 'no_source') {
    return transitionTo('no_service', 'NO_ACTIVE_SOURCE', 'none', {
      signal: { level: 'warn', outcome: 'stale', reasonCode: 'NO_ACTIVE_SOURCE' },
    });
  }

  const { selected } = inputs.selection;
  const { top } = inputs;
  if (!selected) {
    return transitionTo('stale', 'ALL_SOURCES_STALE', 'carry', {
      source: { id: top.id, type: asTrackingSourceType(top.type) },
      signal: {
        level: 'warn',
        outcome: 'stale',
        reasonCode: 'ALL_SOURCES_STALE',
        activeSourceCount: inputs.sourceCount,
        staleSourceCount: inputs.sourceCount,
      },
    });
  }

  const { triggeringSourceId, current } = inputs;
  if (
    triggeringSourceId !== undefined
    && triggeringSourceId !== selected.id
    && current?.serviceState === 'live'
    && current.sourceId === selected.id
  ) {
    return { kind: 'keep_current', current, signal: null };
  }

  const { observation } = selected;
  const enRoute = observation.speed !== null && observation.speed >= 2 && observation.station !== 'En Route';
  return {
    kind: 'live',
    selection: selected.rank === 0 ? 'canonical' : 'fallback',
    sourceId: selected.id,
    sourceType: observation.sourceType,
    location: {
      lat: observation.lat,
      lng: observation.lng,
      speed: observation.speed,
      heading: observation.bearing,
      accuracy: observation.accuracy,
      station: enRoute ? 'En Route' : observation.station,
    },
    recordedAt: new Date(observation.timestamp),
    signal: null,
  };
};

const decideRefresh = (
  inputs: RefreshInputs,
): LiveDecision<TrackingSourceType> | TransitionDecision => {
  if (inputs.stage === 'no_trip') return transitionTo('no_service', 'NO_ACTIVE_TRIP', 'none');
  if (inputs.stage === 'no_source') return transitionTo('no_service', 'NO_ACTIVE_SOURCE', 'none');

  const { selected, sawSnapshot } = inputs.selection;
  if (!selected) {
    return sawSnapshot
      ? transitionTo('stale', 'ALL_SOURCES_STALE', 'carry')
      : transitionTo('no_service', 'SOURCE_OFFLINE', 'none');
  }

  const { observation } = selected;
  const sourceType = asTrackingSourceType(observation.sourceType) ?? asTrackingSourceType(selected.type);
  if (!sourceType) return transitionTo('unknown', 'DEPENDENCY_UNAVAILABLE', 'none');
  return {
    kind: 'live',
    selection: selected.rank === 0 ? 'canonical' : 'fallback',
    sourceId: selected.id,
    sourceType,
    location: {
      lat: observation.lat,
      lng: observation.lng,
      speed: observation.speed,
      heading: observation.bearing,
      accuracy: observation.accuracy,
      station: observation.station,
    },
    recordedAt: new Date(observation.timestamp),
    signal: null,
  };
};

export function decideVehicleState(inputs: { trigger: 'ingest' | 'refresh'; stage: 'no_trip' | 'no_source' }): TransitionDecision;
export function decideVehicleState(inputs: IngestInputs): LiveDecision | TransitionDecision | KeepCurrentDecision;
export function decideVehicleState(inputs: RefreshInputs): LiveDecision<TrackingSourceType> | TransitionDecision;
export function decideVehicleState(inputs: SweepInputs): TransitionDecision | NoneDecision | RefreshDecision;
export function decideVehicleState(inputs: VehicleStateInputs): VehicleStateDecision {
  if (inputs.trigger === 'sweep') return decideSweep(inputs);
  return inputs.trigger === 'ingest' ? decideIngest(inputs) : decideRefresh(inputs);
}

const readRefreshSnapshot = async (id: string): Promise<SnapshotRead<RefreshObservation>> => {
  const raw = await redisClient.get(`source:last_location:${id}`);
  if (!raw) return null;
  try {
    return { observation: JSON.parse(raw) as RefreshObservation | null };
  } catch {
    return { observation: null };
  }
};

export const refreshCanonicalState = async (
  vehicleId: string,
): Promise<CanonicalVehicleStateV1> => {
  const route = await routeOrUnknown(vehicleId);
  if (!route.tripId) {
    return publishTransition(vehicleId, decideVehicleState({ trigger: 'refresh', stage: 'no_trip' }));
  }

  const assignments = await prisma.trackingAssignment.findMany({
    where: {
      vehicleId,
      unassignedAt: null,
      source: { status: 'active' },
    },
    select: {
      id: true,
      source: { select: { id: true, type: true, priority: true } },
    },
  });
  const sources = assignments
    .map(({ id, source }) => ({ ...source, assignmentId: id }))
    .sort(compareSourcesForSelection);
  const now = Date.now();
  if (sources.length === 0) {
    return publishTransition(vehicleId, decideVehicleState({ trigger: 'refresh', stage: 'no_source' }));
  }

  const selection = await selectFreshSource(sources, readRefreshSnapshot, now, false);
  const decision = decideVehicleState({
    trigger: 'refresh',
    stage: 'scanned',
    sourceCount: sources.length,
    selection,
  });
  if (decision.kind === 'transition') return publishTransition(vehicleId, decision);
  return publishCanonicalState({
    vehicleId,
    sourceId: decision.sourceId,
    sourceType: decision.sourceType,
    ...decision.location,
    recordedAt: decision.recordedAt,
    selection: decision.selection,
  });
};

export const getCanonicalStateForVehicle = async (
  vehicleId: string,
): Promise<CanonicalVehicleStateV1> => {
  const current = await readCurrentState(vehicleId);
  const activeTrip = await prisma.trip.findFirst({
    where: { vehicleId, status: 'in_progress' },
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (!activeTrip || current?.tripId !== activeTrip.id) {
    return refreshCanonicalState(vehicleId);
  }
  if (current) {
    const refreshed = refreshFreshness(current);
    if (refreshed.serviceState === 'live' && refreshed.freshness.bucket === 'stale') {
      return refreshCanonicalState(vehicleId);
    }
    return refreshed;
  }
  return refreshCanonicalState(vehicleId);
};
