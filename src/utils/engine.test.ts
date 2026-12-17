import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { mergeLightningFiles, mergeParsedCsvFiles, parseLightningCsv, parseLightningXlsx } from './csvParser.ts';
import {
  analyzeSpatialDataset,
  classifyActivityLevel,
  prepareGeoRegions,
  type RawGeoJsonCollection,
} from './spatialAnalysis.ts';
import { buildCameraTimeline, evaluateCameraAtTime } from './cameraTimeline.ts';

test('classifyActivityLevel uses fixed thresholds: 0-200 Rendah, 201-4000 Sedang, >=4001 Tinggi', () => {
  assert.equal(classifyActivityLevel(0), 'Rendah');
  assert.equal(classifyActivityLevel(200), 'Rendah');
  assert.equal(classifyActivityLevel(201), 'Sedang');
  assert.equal(classifyActivityLevel(4000), 'Sedang');
  assert.equal(classifyActivityLevel(4001), 'Tinggi');
  assert.equal(classifyActivityLevel(12500), 'Tinggi');
});

test('parseLightningCsv parses semicolon-delimited sample rows and handles polarity/jenis', () => {
  const sample = [
    'ID;Waktu Sambaran;Latitude;Longitude;Arus (A);Koreksi Error (m);Polarity;Jenis;Detector',
    '101;27-Oct-2026 23:43:59 WIB;1.489417;100.745511;21405;99;(-);(CG);CLPLD, KDRLD',
    '102;28-Oct-2026 01:12:00 WIB;2.132652;101.133216;39089;276;(+);(CG);GTOLD',
    '103;28-Oct-2026 04:05:10 WIB;bad-lat;101.13;1000;10;(-);(IC);MKSLD',
  ].join('\n');

  const res = parseLightningCsv(sample);
  assert.equal(res.delimiter, ';');
  assert.equal(res.strikes.length, 2);
  assert.equal(res.skippedRows, 1);
  assert.equal(res.strikes[0].jenis, 'CG');
  assert.equal(res.strikes[0].currentA, 21405);
  assert.equal(res.strikes[0].dateKey, '2026-10-27');
});

test('mergeParsedCsvFiles merges multiple CSV files, deduplicates, and sorts chronologically', () => {
  const file1 = [
    'id,waktu sambaran,lat,long,arus,koreksi error,polarity,jenis,detektor',
    'A1,2025-02-14 14:20:00,3.00,99.60,-18500,120,-,CG,KDRLD',
    'A2,2025-02-14 15:20:00,3.55,98.65,42000,80,+,CG,SMGLD',
  ].join('\n');

  const file2 = [
    'id,waktu sambaran,lat,long,arus,koreksi error,polarity,jenis,detektor',
    'A2,2025-02-14 15:20:00,3.55,98.65,42000,80,+,CG,SMGLD', // duplicate across overlapping files
    'A3,2025-02-16 09:10:00,2.95,99.55,25000,55,-,CG,CLPLD',
  ].join('\n');

  const merged = mergeParsedCsvFiles([
    { name: 'day2.csv', text: file2 },
    { name: 'day1.csv', text: file1 },
  ]);

  assert.equal(merged.fileNames.length, 2);
  assert.equal(merged.duplicatesRemoved, 1);
  assert.equal(merged.strikes.length, 3);
  assert.equal(merged.strikes[0].id, 'A1');
  assert.equal(merged.strikes[2].id, 'A3');
});

test('spatialAnalysis restricts scope strictly to 33 Sumatera Utara Kab/Kota and Total CG', () => {
  const geoRaw = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/data/indonesia-kabkota.geojson'), 'utf8')
  ) as RawGeoJsonCollection;
  const regions = prepareGeoRegions(geoRaw);

  const csvText = fs.readFileSync(
    path.resolve(process.cwd(), 'public/assets/aistudio/27_Oktober_2465dbc5.csv'),
    'utf8'
  );
  const parsed = parseLightningCsv(csvText);
  assert.equal(parsed.strikes.length, 5145);

  const { summary } = analyzeSpatialDataset(parsed.strikes, regions);
  // Must always list all 33 Kab/Kota in Sumatera Utara (25 Kab + 8 Kota)
  assert.equal(summary.tableRegions.length, 33);
  assert.ok(summary.tableRegions.some((r) => r.displayName === 'Medan'));
  assert.ok(summary.tableRegions.some((r) => r.displayName === 'Deli Serdang'));
  assert.ok(summary.tableRegions.some((r) => r.displayName === 'Gunungsitoli'));
  // Non-Sumut regions (like Bengkalis / Rokan Hulu in Riau) must NOT be in tableRegions
  assert.equal(summary.tableRegions.some((r) => r.displayName === 'Bengkalis'), false);
  assert.equal(summary.tableRegions.some((r) => r.displayName === 'Rokan Hulu'), false);
  // Total CG equals sum of strikes inside Sumut only
  const sumOfRegions = summary.tableRegions.reduce((acc, r) => acc + r.totalCount, 0);
  assert.equal(summary.totalCount, sumOfRegions);
  assert.ok(summary.totalCount > 0 && summary.totalCount < 5145);
  assert.equal(summary.periodLabel, 'TANGGAL 27 OKTOBER 2026');
});

test('cameraTimeline builds segments and adapts period label for multi-day merged CSV', () => {
  const geoRaw = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/data/indonesia-kabkota.geojson'), 'utf8')
  ) as RawGeoJsonCollection;
  const regions = prepareGeoRegions(geoRaw);

  const day1 = [
    'ID;Waktu Sambaran;Latitude;Longitude;Arus (A);Koreksi Error (m);Polarity;Jenis;Detector',
    '1;14-Feb-2025 10:00:00 WIB;3.00;99.60;20000;50;(-);(CG);D1',
    '2;14-Feb-2025 11:00:00 WIB;3.02;99.62;25000;40;(+);(IC);D1', // IC excluded from Total CG
  ].join('\n');
  const day2 = [
    'ID;Waktu Sambaran;Latitude;Longitude;Arus (A);Koreksi Error (m);Polarity;Jenis;Detector',
    '3;20-Feb-2025 12:00:00 WIB;3.58;98.67;15000;30;(-);(CG);D1',
  ].join('\n');

  const merged = mergeParsedCsvFiles([
    { name: 'f1.csv', text: day1 },
    { name: 'f2.csv', text: day2 },
  ]);
  const { summary, effectiveRegions } = analyzeSpatialDataset(merged.strikes, regions);
  assert.equal(summary.periodLabel, 'PERIODE 14 FEBRUARI 2025 S/D 20 FEBRUARI 2025');
  assert.equal(summary.totalCount, 2); // Only the 2 CG strikes in Asahan & Medan
  assert.equal(summary.bucketMode, 'daily');

  const { segments, totalDurationSec } = buildCameraTimeline(summary, effectiveRegions);

  // intro + ALL 33 Kab/Kota Sumut + outro = 35 segments, ~72.0s total (1.0s dwell + 1.0s fly)
  assert.equal(segments.length, 35);
  assert.ok(totalDurationSec > 70 && totalDurationSec < 74);

  const asahanSeg = segments.find((s) => s.regionCode === '12.09');
  assert.ok(asahanSeg);
  const focusEval = evaluateCameraAtTime(segments, asahanSeg.startSec + 1.2, 'fly-to', 1.0);
  assert.equal(focusEval.phase, 'focus');
  assert.equal(focusEval.activeRegionCode, '12.09'); // Kabupaten Asahan
  assert.ok(focusEval.zoomFactor > 1.2);
  assert.ok(focusEval.pulsePhase >= 0 && focusEval.pulsePhase <= 1);
});

test('parseLightningXlsx & mergeLightningFiles support multiple XLSX files (including Excel serial dates)', () => {
  const geoRaw = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/data/indonesia-kabkota.geojson'), 'utf8')
  ) as RawGeoJsonCollection;
  const regions = prepareGeoRegions(geoRaw);

  // Build XLSX workbook #1 with a title banner row above headers and Excel serial date for 10 Mar 2026 08:30:00
  const wb1 = XLSX.utils.book_new();
  // Excel serial number for 2026-03-10 08:30:00 (UTC/1900 date system: 46091.3541666667)
  const ws1 = XLSX.utils.aoa_to_sheet([
    ['LAPORAN SAMBARAN PETIR DELI SERDANG'],
    ['ID', 'Waktu Sambaran', 'Latitude', 'Longitude', 'Arus (A)', 'Koreksi Error (m)', 'Polarity', 'Jenis', 'Detector'],
    ['X1', 46091.3541666667, 3.55, 98.65, -24500, 120, '(-)', '(CG)', 'DSD01'],
    ['X2', '10-Mar-2026 11:15:00 WIB', 3.45, 98.85, 31000, 90, '(+)', '(CG)', 'DSD01'],
  ]);
  XLSX.utils.book_append_sheet(wb1, ws1, 'Data');
  const buf1 = new Uint8Array(XLSX.write(wb1, { type: 'buffer', bookType: 'xlsx' }));

  // Build XLSX workbook #2 containing 1 overlapping duplicate of X2 and 1 later strike on 12 Mar 2026
  const wb2 = XLSX.utils.book_new();
  const ws2 = XLSX.utils.aoa_to_sheet([
    ['ID', 'Waktu Sambaran', 'Lat', 'Long', 'Arus', 'Koreksi Error', 'Polarity', 'Jenis', 'Detektor'],
    ['X2', '10-Mar-2026 11:15:00 WIB', 3.45, 98.85, 31000, 90, '(+)', '(CG)', 'DSD01'],
    ['X3', '12-Mar-2026 16:40:00 WIB', 2.95, 99.55, -19800, 75, '(-)', '(CG)', 'DSD02'],
  ]);
  XLSX.utils.book_append_sheet(wb2, ws2, 'Sambaran');
  const buf2 = new Uint8Array(XLSX.write(wb2, { type: 'buffer', bookType: 'xlsx' }));

  const singleParsed = parseLightningXlsx(buf1);
  assert.equal(singleParsed.delimiter, 'xlsx');
  assert.equal(singleParsed.strikes.length, 2);
  assert.equal(singleParsed.strikes[0].dateKey, '2026-03-10');

  const merged = mergeLightningFiles([
    { name: 'petir_12mar.xlsx', buffer: buf2 },
    { name: 'petir_10mar.xlsx', buffer: buf1 },
  ]);

  assert.equal(merged.fileNames.length, 2);
  assert.equal(merged.duplicatesRemoved, 1);
  assert.equal(merged.strikes.length, 3);
  assert.equal(merged.strikes[0].id, 'X1');
  assert.equal(merged.strikes[2].id, 'X3');

  const { summary } = analyzeSpatialDataset(merged.strikes, regions);
  assert.equal(summary.totalCount, 3);
  assert.equal(summary.periodLabel, 'PERIODE 10 MARET 2026 S/D 12 MARET 2026');
});

