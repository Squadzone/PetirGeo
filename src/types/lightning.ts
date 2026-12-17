export type PolarityKind = 'neg' | 'pos';
export type ActivityLevel = 'Rendah' | 'Sedang' | 'Tinggi';
export type CameraMode = 'fly-to' | 'broadcast-static';
export type AspectMode = '1:1' | '16:9';

export interface LightningStrike {
  id: string;
  timestampRaw: string;
  timestampMs: number;
  dateKey: string;
  dateLabel: string;
  hourBucketKey: string;
  hourBucketLabel: string;
  lat: number;
  lon: number;
  currentA: number;
  errorM: number;
  polarity: PolarityKind;
  polarityRaw: string;
  jenis: 'CG' | 'IC' | string;
  jenisRaw: string;
  detector: string;
  regionCode?: string;
  regionName?: string;
}

export interface GeoRegion {
  code: string;
  name: string;
  displayName: string;
  polygons: number[][][][];
  bbox: [number, number, number, number];
  centroid: [number, number];
  areaProxy: number;
}

export interface TimeBucket {
  key: string;
  label: string;
  totalCount: number;
}

export interface RegionStats {
  code: string;
  name: string;
  displayName: string;
  totalCount: number;
  peakBucketLabel: string;
  peakBucketCount: number;
  maxCurrentA: number;
  avgErrorM: number;
  activity: ActivityLevel;
  buckets: TimeBucket[];
}

export interface SpatialDatasetSummary {
  strikes: LightningStrike[];
  activeRegions: RegionStats[];
  tableRegions: RegionStats[];
  totalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  globalBuckets: TimeBucket[];
  bucketMode: 'daily' | 'hourly';
  periodLabel: string;
  areaLabel: string;
  overviewBounds: [number, number, number, number];
  matchedStrikesCount: number;
  rawCsvCount: number;
}

export interface CameraSegment {
  id: string;
  kind: 'overview-intro' | 'region' | 'overview-outro';
  regionCode: string | null;
  regionDisplayName: string | null;
  startSec: number;
  endSec: number;
  targetLon: number;
  targetLat: number;
  targetZoom: number;
}

export interface CameraEvaluation {
  centerLon: number;
  centerLat: number;
  zoomFactor: number;
  activeRegionCode: string | null;
  phase: 'overview-intro' | 'fly' | 'focus' | 'overview-outro';
  labelOpacity: number;
  highlightStrength: number;
  pulsePhase: number;
  segmentIndex: number;
}

export interface MapStyleConfig {
  stationTitle: string;
  mainTitle: string;
  periodText: string;
  areaSubtitle: string;
  footerStationName: string;
  footerAddress: string;
  footerEmail: string;
  footerCopyright: string;
  cameraMode: CameraMode;
  aspectMode: AspectMode;
  showHudOverlay: boolean;
  hudOpacity: number;
  dwellSec: number;
  flySec: number;
}
