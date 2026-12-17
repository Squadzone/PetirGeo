import type {
  ActivityLevel,
  GeoRegion,
  LightningStrike,
  RegionStats,
  SpatialDatasetSummary,
  TimeBucket,
} from '../types/lightning';
import { ID_FULL_MONTHS } from './csvParser';

export interface RawGeoJsonFeature {
  type: 'Feature';
  properties: {
    code?: string;
    name?: string;
  };
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: number[][][] | number[][][][];
  };
}

export interface RawGeoJsonCollection {
  type: 'FeatureCollection';
  features: RawGeoJsonFeature[];
}

export function cleanRegionDisplayName(name: string): string {
  return name
    .replace(/^Kabupaten\s+/i, '')
    .replace(/^Kota\s+/i, '')
    .replace(/^Administrasi\s+/i, '')
    .trim();
}

export function isSumutRegionCode(code: string): boolean {
  return code.startsWith('12.');
}

function computePolygonAreaProxy(rings: number[][][]): { area: number; cx: number; cy: number } {
  const outer = rings[0];
  if (!outer || outer.length < 3) return { area: 0, cx: 0, cy: 0 };
  let twiceArea = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
    const [x0, y0] = outer[j];
    const [x1, y1] = outer[i];
    const cross = x0 * y1 - x1 * y0;
    twiceArea += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  const absArea = Math.abs(twiceArea) / 2;
  if (Math.abs(twiceArea) < 1e-10) {
    let sx = 0;
    let sy = 0;
    for (const [x, y] of outer) {
      sx += x;
      sy += y;
    }
    return { area: 0, cx: sx / outer.length, cy: sy / outer.length };
  }
  return {
    area: absArea,
    cx: cx / (3 * twiceArea),
    cy: cy / (3 * twiceArea),
  };
}

export function prepareGeoRegions(collection: RawGeoJsonCollection): GeoRegion[] {
  return collection.features
    .filter((f) => f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'))
    .map((f, idx) => {
      const polygons: number[][][][] =
        f.geometry.type === 'Polygon'
          ? [f.geometry.coordinates as number[][][]]
          : (f.geometry.coordinates as number[][][][]);

      let minLon = Infinity;
      let minLat = Infinity;
      let maxLon = -Infinity;
      let maxLat = -Infinity;
      let bestArea = -1;
      let bestCentroid: [number, number] = [0, 0];
      let totalArea = 0;

      for (const poly of polygons) {
        const outer = poly[0];
        if (!outer) continue;
        for (const [lon, lat] of outer) {
          if (lon < minLon) minLon = lon;
          if (lon > maxLon) maxLon = lon;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
        const info = computePolygonAreaProxy(poly);
        totalArea += info.area;
        if (info.area > bestArea) {
          bestArea = info.area;
          bestCentroid = [info.cx, info.cy];
        }
      }

      const rawName = f.properties?.name || `Wilayah ${idx + 1}`;
      const code = f.properties?.code || `reg-${idx + 1}`;

      return {
        code,
        name: rawName,
        displayName: cleanRegionDisplayName(rawName),
        polygons,
        bbox: [minLon, minLat, maxLon, maxLat] as [number, number, number, number],
        centroid: bestCentroid,
        areaProxy: totalArea,
      };
    });
}

function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = (yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInRegion(lon: number, lat: number, region: GeoRegion): boolean {
  const [minLon, minLat, maxLon, maxLat] = region.bbox;
  if (lon < minLon || lon > maxLon || lat < minLat || lat > maxLat) return false;
  for (const poly of region.polygons) {
    if (!poly[0] || !pointInRing(lon, lat, poly[0])) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) {
      if (pointInRing(lon, lat, poly[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

export function classifyActivityLevel(count: number, maxCount: number, q65: number, q30: number): ActivityLevel {
  if (maxCount <= 0 || count <= 0) return 'Rendah';
  if (count >= Math.max(q65, Math.ceil(maxCount * 0.45))) return 'Tinggi';
  if (count >= Math.max(q30, Math.ceil(maxCount * 0.12))) return 'Sedang';
  return 'Rendah';
}

function buildBuckets(
  strikes: LightningStrike[],
  mode: 'daily' | 'hourly',
  orderedKeys: { key: string; label: string }[]
): TimeBucket[] {
  const map = new Map<string, TimeBucket>();
  for (const item of orderedKeys) {
    map.set(item.key, { key: item.key, label: item.label, totalCount: 0 });
  }
  for (const s of strikes) {
    const key = mode === 'daily' ? s.dateKey : s.hourBucketKey;
    const label = mode === 'daily' ? s.dateLabel : s.hourBucketLabel;
    let bucket = map.get(key);
    if (!bucket) {
      bucket = { key, label, totalCount: 0 };
      map.set(key, bucket);
    }
    bucket.totalCount++;
  }
  return Array.from(map.values());
}

export function formatPeriodLabel(strikes: LightningStrike[]): string {
  const valid = strikes.filter((s) => s.timestampMs > 0);
  if (valid.length === 0) return 'PERIODE DATA SAMBARAN PETIR';
  let minMs = valid[0].timestampMs;
  let maxMs = valid[0].timestampMs;
  for (const s of valid) {
    if (s.timestampMs < minMs) minMs = s.timestampMs;
    if (s.timestampMs > maxMs) maxMs = s.timestampMs;
  }
  const d1 = new Date(minMs);
  const d2 = new Date(maxMs);
  const f1 = `${d1.getUTCDate()} ${ID_FULL_MONTHS[d1.getUTCMonth()]} ${d1.getUTCFullYear()}`;
  const f2 = `${d2.getUTCDate()} ${ID_FULL_MONTHS[d2.getUTCMonth()]} ${d2.getUTCFullYear()}`;
  return f1 === f2 ? `TANGGAL ${f1}` : `PERIODE ${f1} S/D ${f2}`;
}

function computeSumutOverviewBounds(sumutRegions: GeoRegion[]): [number, number, number, number] {
  if (sumutRegions.length === 0) {
    return [95.5, -0.5, 102.2, 5.2];
  }
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const r of sumutRegions) {
    if (r.bbox[0] < minLon) minLon = r.bbox[0];
    if (r.bbox[2] > maxLon) maxLon = r.bbox[2];
    if (r.bbox[1] < minLat) minLat = r.bbox[1];
    if (r.bbox[3] > maxLat) maxLat = r.bbox[3];
  }
  // Asymmetric padding leaves visual clearance on left (HUD boxes/chart) and right (KETERANGAN table)
  return [
    minLon - 1.55,
    minLat - 0.85,
    maxLon + 2.15,
    maxLat + 1.15,
  ];
}

export function analyzeSpatialDataset(
  rawStrikes: LightningStrike[],
  baseRegions: GeoRegion[]
): { summary: SpatialDatasetSummary; effectiveRegions: GeoRegion[] } {
  const sumutRegions = baseRegions.filter((r) => isSumutRegionCode(r.code));
  const overviewBounds = computeSumutOverviewBounds(sumutRegions);
  // Keep neighboring Sumatra regions (`11.*`, `13.*`, `14.*`, `15.*`, `21.*`) only for coastline backdrop
  const contextRegions = baseRegions.filter((r) => /^(11|12|13|14|15|21)\./.test(r.code));
  const effectiveRegions = contextRegions.length > 0 ? contextRegions : sumutRegions;

  // Period label reflects the imported CSV timestamps (even if some strikes lie in surrounding borders)
  const periodLabel = formatPeriodLabel(rawStrikes);

  // Filter CG strikes strictly within Sumatera Utara (25 Kabupaten + 8 Kota = 33 Kab/Kota)
  const cgOnlyStrikes = rawStrikes.filter((s) => s.jenis !== 'IC');
  const sumutStrikes: LightningStrike[] = [];

  for (const s of cgOnlyStrikes) {
    for (const r of sumutRegions) {
      if (pointInRegion(s.lon, s.lat, r)) {
        sumutStrikes.push({ ...s, regionCode: r.code, regionName: r.displayName });
        break;
      }
    }
  }

  // Decide daily vs hourly buckets from imported dataset timestamps (preferring Sumut strikes if any)
  const timeRefStrikes = sumutStrikes.length > 0 ? sumutStrikes : cgOnlyStrikes;
  const distinctDays = new Map<string, { key: string; label: string; ms: number }>();
  for (const s of timeRefStrikes) {
    if (s.dateKey !== 'unknown' && !distinctDays.has(s.dateKey)) {
      distinctDays.set(s.dateKey, { key: s.dateKey, label: s.dateLabel, ms: s.timestampMs });
    }
  }

  const bucketMode: 'daily' | 'hourly' = distinctDays.size > 1 ? 'daily' : 'hourly';
  const orderedKeys =
    bucketMode === 'daily'
      ? Array.from(distinctDays.values())
          .sort((a, b) => a.ms - b.ms)
          .slice(0, 8)
          .map(({ key, label }) => ({ key, label }))
      : [0, 3, 6, 9, 12, 15, 18, 21].map((h) => ({
          key: String(h).padStart(2, '0'),
          label: `${String(h).padStart(2, '0')}:00`,
        }));

  // Group matched Sumut CG strikes by regionCode
  const byRegion = new Map<string, LightningStrike[]>();
  for (const s of sumutStrikes) {
    if (!s.regionCode) continue;
    const arr = byRegion.get(s.regionCode);
    if (arr) arr.push(s);
    else byRegion.set(s.regionCode, [s]);
  }

  const activeCountsSorted = Array.from(byRegion.values())
    .map((arr) => arr.length)
    .sort((a, b) => a - b);
  const maxCount = activeCountsSorted[activeCountsSorted.length - 1] ?? 0;
  const q65 = activeCountsSorted[Math.floor(activeCountsSorted.length * 0.65)] ?? 0;
  const q30 = activeCountsSorted[Math.floor(activeCountsSorted.length * 0.30)] ?? 0;

  // Build stats for ALL 33 Kabupaten/Kota Sumatera Utara
  const allSumutStats: RegionStats[] = sumutRegions
    .map((reg) => {
      const rStrikes = byRegion.get(reg.code) ?? [];
      let maxCurrentA = 0;
      let errSum = 0;
      for (const s of rStrikes) {
        if (s.currentA > maxCurrentA) maxCurrentA = s.currentA;
        errSum += s.errorM;
      }

      const buckets = buildBuckets(rStrikes, bucketMode, orderedKeys);
      let peakBucketLabel = orderedKeys[0]?.label ?? '-';
      let peakBucketCount = 0;
      for (const b of buckets) {
        if (b.totalCount >= peakBucketCount) {
          peakBucketCount = b.totalCount;
          peakBucketLabel = b.label;
        }
      }

      return {
        code: reg.code,
        name: reg.name,
        displayName: reg.displayName,
        totalCount: rStrikes.length,
        peakBucketLabel,
        peakBucketCount,
        maxCurrentA,
        avgErrorM: rStrikes.length > 0 ? Math.round(errSum / rStrikes.length) : 0,
        activity: classifyActivityLevel(rStrikes.length, maxCount, q65, q30),
        buckets,
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'id'));

  const activeRegions = allSumutStats.filter((r) => r.totalCount > 0);
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  for (const r of allSumutStats) {
    if (r.activity === 'Tinggi') highCount++;
    else if (r.activity === 'Sedang') mediumCount++;
    else lowCount++;
  }

  return {
    effectiveRegions,
    summary: {
      strikes: sumutStrikes,
      activeRegions,
      tableRegions: allSumutStats, // Always lists all 33 Kab/Kota Sumatera Utara alphabetically
      totalCount: sumutStrikes.length,
      highCount,
      mediumCount,
      lowCount,
      globalBuckets: buildBuckets(sumutStrikes, bucketMode, orderedKeys),
      bucketMode,
      periodLabel,
      areaLabel: 'WILAYAH SUMATERA UTARA & SEKITARNYA',
      overviewBounds,
      matchedStrikesCount: sumutStrikes.length,
      rawCsvCount: rawStrikes.length,
    },
  };
}
