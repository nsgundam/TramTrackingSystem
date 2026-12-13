export const TRACKING_SOURCE_TYPES = ['mobile', 'lorawan', 'esp32', 'simulator'] as const;
export type TrackingSourceType = typeof TRACKING_SOURCE_TYPES[number];
export const asTrackingSourceType = (value: unknown): TrackingSourceType | null =>
  TRACKING_SOURCE_TYPES.find((type) => type === value) ?? null;
