import type {
  CameraEvaluation,
  CameraMode,
  CameraSegment,
  GeoRegion,
  SpatialDatasetSummary,
} from '../types/lightning';

export function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function buildCameraTimeline(
  summary: SpatialDatasetSummary,
  regions: GeoRegion[],
  options: {
    introSec?: number;
    outroSec?: number;
    dwellSec?: number;
    flySec?: number;
  } = {}
): { segments: CameraSegment[]; totalDurationSec: number } {
  const introSec = options.introSec ?? 2.4;
  const outroSec = options.outroSec ?? 3.6;
  const dwellSec = options.dwellSec ?? 1.0;
  const flySec = options.flySec ?? 1.0;

  const [oMinLon, oMinLat, oMaxLon, oMaxLat] = summary.overviewBounds;
  const overviewLon = (oMinLon + oMaxLon) / 2;
  const overviewLat = (oMinLat + oMaxLat) / 2;
  const overviewSpanLon = Math.max(0.5, oMaxLon - oMinLon);
  const overviewSpanLat = Math.max(0.5, oMaxLat - oMinLat);

  const regionLookup = new Map(regions.map((r) => [r.code, r]));

  // Tour ALL 33 Kabupaten & Kotamadya in Sumatera Utara alphabetically
  const chosenStops = [...summary.tableRegions].sort((a, b) =>
    a.displayName.localeCompare(b.displayName, 'id')
  );

  const segments: CameraSegment[] = [];
  let cursor = 0;

  segments.push({
    id: 'overview-intro',
    kind: 'overview-intro',
    regionCode: null,
    regionDisplayName: null,
    startSec: cursor,
    endSec: cursor + introSec,
    targetLon: overviewLon,
    targetLat: overviewLat,
    targetZoom: 1,
  });
  cursor += introSec;

  const stepDuration = flySec + dwellSec;
  for (const rStats of chosenStops) {
    const geo = regionLookup.get(rStats.code);
    if (!geo) continue;

    const rSpanLon = Math.max(0.25, geo.bbox[2] - geo.bbox[0]);
    const rSpanLat = Math.max(0.25, geo.bbox[3] - geo.bbox[1]);
    // Zoom in comfortably so the active region fills ~38% of the visible map gap between HUD panels
    const zoomLon = (overviewSpanLon * 0.36) / rSpanLon;
    const zoomLat = (overviewSpanLat * 0.42) / rSpanLat;
    const targetZoom = Math.max(1.45, Math.min(3.4, Math.min(zoomLon, zoomLat)));

    segments.push({
      id: `region-${rStats.code}`,
      kind: 'region',
      regionCode: rStats.code,
      regionDisplayName: rStats.displayName,
      startSec: cursor,
      endSec: cursor + stepDuration,
      targetLon: geo.centroid[0],
      targetLat: geo.centroid[1],
      targetZoom,
    });
    cursor += stepDuration;
  }

  segments.push({
    id: 'overview-outro',
    kind: 'overview-outro',
    regionCode: null,
    regionDisplayName: null,
    startSec: cursor,
    endSec: cursor + outroSec,
    targetLon: overviewLon,
    targetLat: overviewLat,
    targetZoom: 1,
  });
  cursor += outroSec;

  return { segments, totalDurationSec: cursor };
}

export function evaluateCameraAtTime(
  segments: CameraSegment[],
  timeSec: number,
  mode: CameraMode,
  flySec = 0.9
): CameraEvaluation {
  if (segments.length === 0) {
    return {
      centerLon: 99,
      centerLat: 2.5,
      zoomFactor: 1,
      activeRegionCode: null,
      phase: 'overview-intro',
      labelOpacity: 0,
      highlightStrength: 0,
      pulsePhase: 0,
      segmentIndex: 0,
    };
  }

  const clampedTime = Math.max(0, Math.min(timeSec, segments[segments.length - 1].endSec));
  let segIdx = segments.findIndex((s) => clampedTime >= s.startSec && clampedTime <= s.endSec);
  if (segIdx === -1) segIdx = segments.length - 1;

  const seg = segments[segIdx];
  const prevSeg = segIdx > 0 ? segments[segIdx - 1] : seg;
  const elapsedInSeg = clampedTime - seg.startSec;
  const pulsePhase = 0.5 + 0.5 * Math.sin(clampedTime * Math.PI * 2.2);

  if (seg.kind === 'overview-intro') {
    return {
      centerLon: seg.targetLon,
      centerLat: seg.targetLat,
      zoomFactor: 1,
      activeRegionCode: null,
      phase: 'overview-intro',
      labelOpacity: 0,
      highlightStrength: 1,
      pulsePhase: 0,
      segmentIndex: segIdx,
    };
  }

  if (seg.kind === 'overview-outro') {
    const tFly = Math.min(1, elapsedInSeg / Math.max(0.25, flySec));
    const eased = easeInOutCubic(tFly);
    const overviewLon = seg.targetLon;
    const overviewLat = seg.targetLat;

    return {
      centerLon: mode === 'fly-to' ? prevSeg.targetLon + (overviewLon - prevSeg.targetLon) * eased : overviewLon,
      centerLat: mode === 'fly-to' ? prevSeg.targetLat + (overviewLat - prevSeg.targetLat) * eased : overviewLat,
      zoomFactor: mode === 'fly-to' ? prevSeg.targetZoom + (1 - prevSeg.targetZoom) * eased : 1,
      activeRegionCode: null,
      phase: 'overview-outro',
      labelOpacity: Math.min(1, Math.max(0, (tFly - 0.25) / 0.55)),
      highlightStrength: eased,
      pulsePhase,
      segmentIndex: segIdx,
    };
  }

  // Region stop segment: fly transition at start, then focus dwell
  const effectiveFly = Math.min(flySec, (seg.endSec - seg.startSec) * 0.5);
  const tFly = effectiveFly > 0 ? Math.min(1, elapsedInSeg / effectiveFly) : 1;
  const eased = easeInOutCubic(tFly);

  const centerLon =
    mode === 'fly-to' ? prevSeg.targetLon + (seg.targetLon - prevSeg.targetLon) * eased : segments[0].targetLon;
  const centerLat =
    mode === 'fly-to' ? prevSeg.targetLat + (seg.targetLat - prevSeg.targetLat) * eased : segments[0].targetLat;
  const zoomFactor =
    mode === 'fly-to' ? prevSeg.targetZoom + (seg.targetZoom - prevSeg.targetZoom) * eased : 1;

  // Label & highlight smoothly lock in as camera arrives
  const labelOpacity = tFly < 0.35 ? 0 : Math.min(1, (tFly - 0.35) / 0.45);
  const highlightStrength = Math.min(1, tFly * 1.15);

  return {
    centerLon,
    centerLat,
    zoomFactor,
    activeRegionCode: seg.regionCode,
    phase: tFly < 1 ? 'fly' : 'focus',
    labelOpacity,
    highlightStrength,
    pulsePhase,
    segmentIndex: segIdx,
  };
}
