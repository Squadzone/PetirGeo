import * as XLSX from 'xlsx';
import type { LightningStrike, PolarityKind } from '../types/lightning';

export interface ParsedCsvResult {
  strikes: LightningStrike[];
  delimiter: ';' | ',' | 'xlsx';
  totalRows: number;
  skippedRows: number;
  warnings: string[];
  detectedColumns: string[];
}

export interface MergedCsvResult {
  strikes: LightningStrike[];
  fileNames: string[];
  totalRows: number;
  skippedRows: number;
  duplicatesRemoved: number;
  warnings: string[];
}

export interface InputDataFile {
  name: string;
  text?: string;
  buffer?: ArrayBuffer | Uint8Array;
}

const MONTHS_MAP: Record<string, number> = {
  jan: 0, januari: 0, january: 0,
  feb: 1, februari: 1, february: 1,
  mar: 2, maret: 2, march: 2,
  apr: 3, april: 3,
  may: 4, mei: 4,
  jun: 5, juni: 5, june: 5,
  jul: 6, juli: 6, july: 6,
  aug: 7, ags: 7, agu: 7, agustus: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, okt: 9, oktober: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, des: 11, desember: 11, december: 11,
};

const ID_SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export const ID_FULL_MONTHS = [
  'JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI',
  'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER',
];

function splitCsvLine(line: string, delimiter: ';' | ','): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function detectCsvDelimiter(headerLine: string): ';' | ',' {
  const semiCount = (headerLine.match(/;/g) || []).length;
  const commaCount = (headerLine.match(/,/g) || []).length;
  return semiCount >= commaCount ? ';' : ',';
}

function normalizeHeader(h: string): string {
  return h
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  const normalized = headers.map(normalizeHeader);
  for (const alias of aliases) {
    const exact = normalized.indexOf(alias);
    if (exact !== -1) return exact;
  }
  for (const alias of aliases) {
    const partial = normalized.findIndex((h) => h.includes(alias));
    if (partial !== -1) return partial;
  }
  return -1;
}

function formatDateParts(year: number, month: number, day: number, hour: number, min: number, sec: number) {
  const ms = Date.UTC(year, month, day, hour, min, sec);
  const mm = String(month + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  const dateKey = `${year}-${mm}-${dd}`;
  const dateLabel = `${day} ${ID_SHORT_MONTHS[month] ?? 'Jan'}`;

  const blockStart = Math.floor(hour / 3) * 3;
  const hourBucketKey = `${String(blockStart).padStart(2, '0')}`;
  const hourBucketLabel = `${String(blockStart).padStart(2, '0')}:00`;

  return { ms, dateKey, dateLabel, hourBucketKey, hourBucketLabel };
}

export function parseTimestampCell(rawVal: unknown): {
  rawString: string;
  ms: number;
  dateKey: string;
  dateLabel: string;
  hourBucketKey: string;
  hourBucketLabel: string;
} {
  const fallback = {
    rawString: '',
    ms: 0,
    dateKey: 'unknown',
    dateLabel: 'N/A',
    hourBucketKey: '00',
    hourBucketLabel: '00:00',
  };

  if (rawVal === null || rawVal === undefined || rawVal === '') return fallback;

  // Handle JS Date object from XLSX
  if (rawVal instanceof Date && !Number.isNaN(rawVal.getTime())) {
    const parts = formatDateParts(
      rawVal.getFullYear(),
      rawVal.getMonth(),
      rawVal.getDate(),
      rawVal.getHours(),
      rawVal.getMinutes(),
      rawVal.getSeconds()
    );
    return { rawString: rawVal.toISOString(), ...parts };
  }

  // Handle Excel numeric serial date
  if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 20000) {
    const ssfParse = (XLSX as unknown as { SSF?: { parse_date_code?: (v: number) => { y: number; m: number; d: number; H?: number; M?: number; S?: number } | null } }).SSF?.parse_date_code;
    const parsedExcel = ssfParse ? ssfParse(rawVal) : null;
    let y: number;
    let mIdx: number;
    let d: number;
    let hh: number;
    let mm: number;
    let ss: number;
    if (parsedExcel) {
      y = parsedExcel.y;
      mIdx = Math.max(0, parsedExcel.m - 1);
      d = parsedExcel.d;
      hh = parsedExcel.H || 0;
      mm = parsedExcel.M || 0;
      ss = parsedExcel.S || 0;
    } else {
      // 25569 = days between 1899-12-30 and 1970-01-01 (valid for all dates after Feb 1900)
      const utcMs = Math.round((rawVal - 25569) * 86400 * 1000);
      const dt = new Date(utcMs);
      y = dt.getUTCFullYear();
      mIdx = dt.getUTCMonth();
      d = dt.getUTCDate();
      hh = dt.getUTCHours();
      mm = dt.getUTCMinutes();
      ss = dt.getUTCSeconds();
    }
    const parts = formatDateParts(y, mIdx, d, hh, mm, ss);
    return {
      rawString: `${d}-${ID_SHORT_MONTHS[mIdx] ?? 'Jan'}-${y} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`,
      ...parts,
    };
  }

  const trimmed = String(rawVal).trim();
  if (!trimmed) return fallback;

  let year = 2026;
  let month = 0;
  let day = 1;
  let hour = 0;
  let min = 0;
  let sec = 0;

  const dmyAlpha = trimmed.match(/^(\d{1,2})[-/\s]([A-Za-z]+)[-/\s](\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  const ymdNum = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  const dmyNum = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  // Also handle US MM/DD/YY(YY) from SheetJS formatted strings if month > 12 isn't matched
  if (dmyAlpha) {
    day = Number(dmyAlpha[1]);
    month = MONTHS_MAP[dmyAlpha[2].toLowerCase()] ?? 0;
    year = Number(dmyAlpha[3]);
    hour = Number(dmyAlpha[4] ?? 0);
    min = Number(dmyAlpha[5] ?? 0);
    sec = Number(dmyAlpha[6] ?? 0);
  } else if (ymdNum) {
    year = Number(ymdNum[1]);
    month = Math.max(0, Math.min(11, Number(ymdNum[2]) - 1));
    day = Number(ymdNum[3]);
    hour = Number(ymdNum[4] ?? 0);
    min = Number(ymdNum[5] ?? 0);
    sec = Number(ymdNum[6] ?? 0);
  } else if (dmyNum) {
    const first = Number(dmyNum[1]);
    const second = Number(dmyNum[2]);
    if (second > 12 && first <= 12) {
      month = first - 1;
      day = second;
    } else {
      day = first;
      month = Math.max(0, Math.min(11, second - 1));
    }
    year = Number(dmyNum[3]);
    hour = Number(dmyNum[4] ?? 0);
    min = Number(dmyNum[5] ?? 0);
    sec = Number(dmyNum[6] ?? 0);
  } else {
    const cleaned = trimmed.replace(/\s+(WIB|WITA|WIT|UTC|GMT)$/i, '');
    const dt = new Date(cleaned);
    if (Number.isNaN(dt.getTime())) return { ...fallback, rawString: trimmed };
    year = dt.getFullYear();
    month = dt.getMonth();
    day = dt.getDate();
    hour = dt.getHours();
    min = dt.getMinutes();
    sec = dt.getSeconds();
  }

  return { rawString: trimmed, ...formatDateParts(year, month, day, hour, min, sec) };
}

export function parseTimestampString(raw: string) {
  return parseTimestampCell(raw);
}

function parsePolarity(raw: string, currentVal: number): PolarityKind {
  const s = raw.trim().toLowerCase();
  if (s.includes('+') || s.includes('pos')) return 'pos';
  if (s.includes('-') || s.includes('neg')) return 'neg';
  return currentVal >= 0 && raw.trim() === '' ? 'pos' : 'neg';
}

function parseJenis(raw: string): string {
  const cleaned = raw.replace(/[()]/g, '').trim().toUpperCase();
  return cleaned || 'CG';
}

function parseNumberFlexible(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  const s = String(raw ?? '').trim();
  if (!s) return Number.NaN;
  return Number(s.replace(/,/g, '.'));
}

function parseTabularRows(
  headers: string[],
  rows: unknown[][],
  sourceKind: ';' | ',' | 'xlsx'
): ParsedCsvResult {
  const idxId = findColumnIndex(headers, ['id']);
  const idxTime = findColumnIndex(headers, ['waktu sambaran', 'waktu', 'timestamp', 'time', 'tanggal']);
  const idxLat = findColumnIndex(headers, ['latitude', 'lat', 'lintang']);
  const idxLon = findColumnIndex(headers, ['longitude', 'long', 'lon', 'lng', 'bujur']);
  const idxArus = findColumnIndex(headers, ['arus', 'current', 'ampere', 'ka']);
  const idxError = findColumnIndex(headers, ['koreksi error', 'error', 'koreksi']);
  const idxPolarity = findColumnIndex(headers, ['polarity', 'polaritas', 'pol']);
  const idxJenis = findColumnIndex(headers, ['jenis', 'type', 'tipe']);
  const idxDetector = findColumnIndex(headers, ['detector', 'detektor', 'sensor']);

  const warnings: string[] = [];
  if (idxLat === -1 || idxLon === -1) {
    warnings.push('Kolom koordinat Latitude/Longitude tidak ditemukan.');
    return {
      strikes: [],
      delimiter: sourceKind,
      totalRows: rows.length,
      skippedRows: rows.length,
      warnings,
      detectedColumns: headers,
    };
  }

  const strikes: LightningStrike[] = [];
  let skippedRows = 0;

  for (let i = 0; i < rows.length; i++) {
    const cols = rows[i];
    if (!cols || cols.length === 0) continue;
    const lat = parseNumberFlexible(cols[idxLat]);
    const lon = parseNumberFlexible(cols[idxLon]);

    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      skippedRows++;
      continue;
    }

    const idVal = idxId !== -1 && cols[idxId] !== undefined && cols[idxId] !== null ? String(cols[idxId]).trim() : '';
    const id = idVal || `row-${i + 1}`;
    const parsedTime = parseTimestampCell(idxTime !== -1 ? cols[idxTime] : '');

    const rawCurrentVal =
      idxArus !== -1
        ? typeof cols[idxArus] === 'number'
          ? (cols[idxArus] as number)
          : Number(String(cols[idxArus] ?? '').replace(/[^\d.-]/g, ''))
        : 0;
    const currentA = Number.isFinite(rawCurrentVal) ? Math.abs(rawCurrentVal) : 0;

    const rawErrVal =
      idxError !== -1
        ? typeof cols[idxError] === 'number'
          ? (cols[idxError] as number)
          : Number(String(cols[idxError] ?? '').replace(/[^\d.-]/g, ''))
        : 0;
    const errorM = Number.isFinite(rawErrVal) ? Math.abs(rawErrVal) : 0;

    const polarityRaw = idxPolarity !== -1 ? String(cols[idxPolarity] ?? '').trim() : '';
    const polarity = parsePolarity(polarityRaw, rawCurrentVal);

    const jenisRaw = idxJenis !== -1 ? String(cols[idxJenis] ?? '').trim() : '(CG)';
    const jenis = parseJenis(jenisRaw);

    const detector = idxDetector !== -1 ? String(cols[idxDetector] ?? '').trim() : '';

    strikes.push({
      id,
      timestampRaw: parsedTime.rawString,
      timestampMs: parsedTime.ms,
      dateKey: parsedTime.dateKey,
      dateLabel: parsedTime.dateLabel,
      hourBucketKey: parsedTime.hourBucketKey,
      hourBucketLabel: parsedTime.hourBucketLabel,
      lat,
      lon,
      currentA,
      errorM,
      polarity,
      polarityRaw: polarityRaw || (polarity === 'pos' ? '(+)' : '(-)'),
      jenis,
      jenisRaw: jenisRaw || '(CG)',
      detector,
    });
  }

  if (skippedRows > 0) {
    warnings.push(`${skippedRows} baris dilewati karena koordinat tidak valid.`);
  }

  return {
    strikes,
    delimiter: sourceKind,
    totalRows: rows.length,
    skippedRows,
    warnings,
    detectedColumns: headers,
  };
}

export function parseLightningCsv(csvText: string): ParsedCsvResult {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    return {
      strikes: [],
      delimiter: ';',
      totalRows: 0,
      skippedRows: 0,
      warnings: ['File CSV kosong atau tidak memiliki baris data.'],
      detectedColumns: [],
    };
  }

  const delimiter = detectCsvDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter);
  const rows = lines.slice(1).map((line) => splitCsvLine(line, delimiter));
  return parseTabularRows(headers, rows, delimiter);
}

export function parseLightningXlsx(buffer: ArrayBuffer | Uint8Array): ParsedCsvResult {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetNames = workbook.SheetNames;
  if (!sheetNames || sheetNames.length === 0) {
    return {
      strikes: [],
      delimiter: 'xlsx',
      totalRows: 0,
      skippedRows: 0,
      warnings: ['File Excel XLSX tidak memiliki lembar kerja (sheet).'],
      detectedColumns: [],
    };
  }

  for (const name of sheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
    const nonEmpty = matrix.filter(
      (row) => Array.isArray(row) && row.some((cell) => cell !== null && cell !== undefined && String(cell).trim() !== '')
    );
    if (nonEmpty.length < 2) continue;

    // Find header row within top 10 rows containing lat/latitude
    let headerIdx = 0;
    for (let i = 0; i < Math.min(10, nonEmpty.length); i++) {
      const candidateHeaders = nonEmpty[i].map((c) => String(c ?? '').trim());
      if (findColumnIndex(candidateHeaders, ['latitude', 'lat', 'lintang']) !== -1) {
        headerIdx = i;
        break;
      }
    }

    const headers = nonEmpty[headerIdx].map((c) => String(c ?? '').trim());
    const rows = nonEmpty.slice(headerIdx + 1);
    const parsed = parseTabularRows(headers, rows, 'xlsx');
    if (parsed.strikes.length > 0 || parsed.warnings.length > 0) {
      return parsed;
    }
  }

  return {
    strikes: [],
    delimiter: 'xlsx',
    totalRows: 0,
    skippedRows: 0,
    warnings: ['Data koordinat sambaran tidak ditemukan di dalam file XLSX.'],
    detectedColumns: [],
  };
}

export function mergeLightningFiles(files: InputDataFile[]): MergedCsvResult {
  const seenKeys = new Set<string>();
  const merged: LightningStrike[] = [];
  const fileNames: string[] = [];
  const warningsSet = new Set<string>();
  let totalRows = 0;
  let skippedRows = 0;
  let duplicatesRemoved = 0;

  for (const file of files) {
    fileNames.push(file.name);
    const isExcel = /\.(xlsx|xls|xlsm)$/i.test(file.name);
    const parsed =
      isExcel && file.buffer
        ? parseLightningXlsx(file.buffer)
        : parseLightningCsv(file.text ?? '');

    totalRows += parsed.totalRows;
    skippedRows += parsed.skippedRows;
    for (const w of parsed.warnings) {
      warningsSet.add(files.length > 1 ? `${file.name}: ${w}` : w);
    }
    for (const s of parsed.strikes) {
      const dedupKey = `${s.id}|${s.timestampMs}|${s.lat.toFixed(5)}|${s.lon.toFixed(5)}`;
      if (seenKeys.has(dedupKey)) {
        duplicatesRemoved++;
        continue;
      }
      seenKeys.add(dedupKey);
      merged.push(s);
    }
  }

  merged.sort((a, b) => a.timestampMs - b.timestampMs);

  return {
    strikes: merged,
    fileNames,
    totalRows,
    skippedRows,
    duplicatesRemoved,
    warnings: Array.from(warningsSet),
  };
}

export function mergeParsedCsvFiles(files: { name: string; text: string }[]): MergedCsvResult {
  return mergeLightningFiles(files);
}
