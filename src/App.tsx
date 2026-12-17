import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';
import { ControlSidebar } from './components/ControlSidebar';
import { MapStageCanvas } from './components/MapStageCanvas';
import type { GeoRegion, LightningStrike, MapStyleConfig } from './types/lightning';
import { buildCameraTimeline, evaluateCameraAtTime } from './utils/cameraTimeline';
import { mergeLightningFiles, type InputDataFile } from './utils/csvParser';
import { exportAnimationToMp4 } from './utils/mp4Exporter';
import { analyzeSpatialDataset, prepareGeoRegions, type RawGeoJsonCollection } from './utils/spatialAnalysis';

const SAMPLE_CSV_URL = '/assets/aistudio/27_Oktober_2465dbc5.csv';
const GEOJSON_URL = '/data/indonesia-kabkota.geojson';
const BMKG_LOGO_URL = '/assets/aistudio/logo-bmkg_18e138cc.png?v=white-text';

const DEFAULT_STYLE: MapStyleConfig = {
  stationTitle: 'STASIUN GEOFISIKA KELAS I|DELI SERDANG',
  mainTitle: 'INFORMASI AKTIVITAS PETIR',
  periodText: '',
  areaSubtitle: 'WILAYAH SUMATERA UTARA & SEKITARNYA',
  footerStationName: 'STASIUN GEOFISIKA KELAS I DELI SERDANG',
  footerAddress: 'JL. GEOFISIKA NO.1 TUNTUNGAN I, KEC. PANCURBATU, KAB. DELI SERDANG, SUMATERA UTARA',
  footerEmail: 'stageof.deliserdang@bmkg.go.id / geofisikatuntungan@gmail.com',
  footerCopyright: 'Copyright © 2026 Stasiun Geofisika Kelas I Deli Serdang',
  cameraMode: 'fly-to',
  aspectMode: '1:1',
  showHudOverlay: true,
  hudOpacity: 0.48,
  dwellSec: 1.0,
  flySec: 1.0,
};

function LightningStationAppIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className="h-9 w-9 shrink-0"
    >
      <rect width="64" height="64" rx="10" fill="#0F172A" />
      <path d="M22 54L30 22H34L42 54" stroke="#94A3B8" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M25.5 42H38.5M27.5 34H36.5" stroke="#64748B" strokeWidth="2" strokeLinecap="round" />
      <line x1="20" y1="54" x2="44" y2="54" stroke="#CBD5E1" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M21 20C18.5 16.5 18.5 11.5 21 8" stroke="#38BDF8" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M43 20C45.5 16.5 45.5 11.5 43 8" stroke="#38BDF8" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M16 23C12 17.5 12 10.5 16 5" stroke="#0284C7" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M48 23C52 17.5 52 10.5 48 5" stroke="#0284C7" strokeWidth="1.8" strokeLinecap="round" />
      <path
        d="M35 6L25 21H32L29 33L40 17H33L35 6Z"
        fill="#FACC15"
        stroke="#FEF08A"
        strokeWidth="1"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function App() {
  const [baseRegions, setBaseRegions] = useState<GeoRegion[]>([]);
  const [bmkgLogoImg, setBmkgLogoImg] = useState<HTMLImageElement | null>(null);
  const [strikes, setStrikes] = useState<LightningStrike[]>([]);
  const [fileNames, setFileNames] = useState<string[]>(['27_Oktober_2465dbc5.csv']);
  const [csvWarnings, setCsvWarnings] = useState<string[]>([]);
  const [isLoadingBoot, setIsLoadingBoot] = useState<boolean>(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [style, setStyle] = useState<MapStyleConfig>(DEFAULT_STYLE);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);

  const [exportState, setExportState] = useState<{
    active: boolean;
    percent: number;
    stage: string;
    error: string | null;
    lastSuccessName: string | null;
  }>({
    active: false,
    percent: 0,
    stage: '',
    error: null,
    lastSuccessName: null,
  });

  const exportAbortRef = useRef<AbortController | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameTsRef = useRef<number | null>(null);

  const applyDataPayload = useCallback((files: InputDataFile[]) => {
    const merged = mergeLightningFiles(files);
    setStrikes(merged.strikes);
    setFileNames(merged.fileNames);
    setCsvWarnings(merged.warnings);
    setCurrentTimeSec(0);
    setIsPlaying(false);
    setStyle((prev) => ({ ...prev, periodText: '' }));
    setExportState((prev) => ({ ...prev, error: null, lastSuccessName: null }));
  }, []);

  useEffect(() => {
    let cancelled = false;

    const img = new Image();
    img.src = BMKG_LOGO_URL;
    img.onload = () => {
      if (!cancelled) setBmkgLogoImg(img);
    };

    async function boot() {
      try {
        setIsLoadingBoot(true);
        const [geoRes, csvRes] = await Promise.all([fetch(GEOJSON_URL), fetch(SAMPLE_CSV_URL)]);
        if (!geoRes.ok) throw new Error('Gagal memuat peta batas administrasi.');
        if (!csvRes.ok) throw new Error('Gagal memuat dataset sampel CSV.');

        const [geoJson, csvText] = await Promise.all([
          geoRes.json() as Promise<RawGeoJsonCollection>,
          csvRes.text(),
        ]);

        if (cancelled) return;
        const prepared = prepareGeoRegions(geoJson);
        setBaseRegions(prepared);
        applyDataPayload([{ name: '27_Oktober_2465dbc5.csv', text: csvText }]);
        setBootError(null);
      } catch (err) {
        if (!cancelled) {
          setBootError((err as Error).message);
        }
      } finally {
        if (!cancelled) setIsLoadingBoot(false);
      }
    }
    boot();
    return () => {
      cancelled = true;
    };
  }, [applyDataPayload]);

  const { summary, effectiveRegions } = useMemo(
    () => analyzeSpatialDataset(strikes, baseRegions),
    [strikes, baseRegions]
  );

  const { segments, totalDurationSec } = useMemo(
    () =>
      buildCameraTimeline(summary, effectiveRegions, {
        dwellSec: style.dwellSec,
        flySec: style.flySec,
      }),
    [summary, effectiveRegions, style.dwellSec, style.flySec]
  );

  useEffect(() => {
    setCurrentTimeSec((prev) => Math.min(prev, totalDurationSec));
  }, [totalDurationSec]);

  const camera = useMemo(
    () => evaluateCameraAtTime(segments, currentTimeSec, style.cameraMode, style.flySec),
    [segments, currentTimeSec, style.cameraMode, style.flySec]
  );

  useEffect(() => {
    if (!isPlaying) {
      lastFrameTsRef.current = null;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      return;
    }

    const tick = (now: number) => {
      if (lastFrameTsRef.current === null) {
        lastFrameTsRef.current = now;
      }
      const dt = Math.min(0.1, (now - lastFrameTsRef.current) / 1000);
      lastFrameTsRef.current = now;

      setCurrentTimeSec((prev) => {
        const next = prev + dt;
        if (next >= totalDurationSec) {
          setIsPlaying(false);
          return totalDurationSec;
        }
        return next;
      });

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, totalDurationSec]);

  const handleTogglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
    } else {
      if (currentTimeSec >= totalDurationSec - 0.05) {
        setCurrentTimeSec(0);
      }
      setIsPlaying(true);
    }
  };

  const handleStepSegment = (delta: -1 | 1) => {
    if (segments.length === 0) return;
    setIsPlaying(false);
    const nextIdx = Math.max(0, Math.min(segments.length - 1, camera.segmentIndex + delta));
    const seg = segments[nextIdx];
    const targetSec = seg.kind === 'region' ? Math.min(seg.endSec - 0.1, seg.startSec + style.flySec) : seg.startSec;
    setCurrentTimeSec(targetSec);
  };

  const handleJumpToRegion = (regionCode: string) => {
    const seg = segments.find((s) => s.regionCode === regionCode);
    setIsPlaying(false);
    if (seg) {
      setCurrentTimeSec(Math.min(seg.endSec - 0.05, seg.startSec + style.flySec));
    }
  };

  const handleUploadDataFiles = async (files: File[]) => {
    try {
      const contents = await Promise.all(
        files.map(async (file): Promise<InputDataFile> => {
          const isExcel = /\.(xlsx|xls|xlsm)$/i.test(file.name);
          if (isExcel) {
            const buffer = await file.arrayBuffer();
            return { name: file.name, buffer };
          }
          const text = await file.text();
          return { name: file.name, text };
        })
      );
      applyDataPayload(contents);
    } catch (err) {
      setCsvWarnings([(err as Error).message]);
    }
  };

  const handleExportMp4 = async () => {
    if (exportState.active || summary.rawCsvCount === 0) return;
    setIsPlaying(false);

    const controller = new AbortController();
    exportAbortRef.current = controller;

    setExportState({
      active: true,
      percent: 1,
      stage: 'Menyiapkan kanvas render...',
      error: null,
      lastSuccessName: null,
    });

    try {
      const blob = await exportAnimationToMp4({
        summary,
        regions: effectiveRegions,
        segments,
        totalDurationSec,
        style,
        bmkgLogoImg,
        fps: 30,
        signal: controller.signal,
        onProgress: (p) => {
          setExportState((prev) => ({
            ...prev,
            percent: p.percent,
            stage: p.stage,
          }));
        },
      });

      const baseLabel = (fileNames[0] || 'aktivitas_petir')
        .replace(/\.(csv|xlsx|xls|xlsm)$/i, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '_');
      const ext = blob.type.includes('webm') ? 'webm' : 'mp4';
      const outName =
        fileNames.length > 1 ? `${baseLabel}_gabungan_animasi.${ext}` : `${baseLabel}_animasi.${ext}`;
      const sizeMb = (blob.size / (1024 * 1024)).toFixed(1);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = outName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      setExportState({
        active: false,
        percent: 100,
        stage: 'Ekspor selesai',
        error: null,
        lastSuccessName: `${outName} (${sizeMb} MB)`,
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        setExportState({
          active: false,
          percent: 0,
          stage: '',
          error: null,
          lastSuccessName: null,
        });
      } else {
        setExportState({
          active: false,
          percent: 0,
          stage: '',
          error: (err as Error).message || 'Terjadi kesalahan saat ekspor MP4.',
          lastSuccessName: null,
        });
      }
    } finally {
      exportAbortRef.current = null;
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 lg:h-screen lg:overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="flex items-center gap-3">
          <LightningStationAppIcon />
          <div>
            <h1 className="text-sm font-bold tracking-tight text-slate-900">
              Stasiun Geofisika Kelas I Deli Serdang — Peta Aktivitas Petir
            </h1>
            <p className="text-[11px] text-slate-500">
              Aplikasi pemetaan sambaran petir
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {exportState.active ? (
            <div
              data-testid="export-status"
              className="flex items-center gap-2.5 border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs text-blue-900"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
              <span className="font-medium">{exportState.stage}</span>
              <span className="font-mono-tabular font-bold">{exportState.percent}%</span>
              <button
                type="button"
                onClick={() => exportAbortRef.current?.abort()}
                title="Batalkan Ekspor"
                className="ml-1 text-slate-500 hover:text-slate-900"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <>
              {exportState.lastSuccessName && (
                <span data-testid="export-success-note" className="text-xs font-medium text-emerald-700">
                  Berhasil: {exportState.lastSuccessName}
                </span>
              )}
              {exportState.error && (
                <span data-testid="export-error-note" className="text-xs font-medium text-red-700">
                  {exportState.error}
                </span>
              )}
            </>
          )}

          <button
            type="button"
            data-testid="export-mp4-button"
            disabled={exportState.active || isLoadingBoot || summary.rawCsvCount === 0}
            onClick={handleExportMp4}
            className="flex items-center gap-1.5 bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export ke MP4</span>
          </button>
        </div>
      </header>

      {isLoadingBoot ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <div className="flex items-center gap-3 border border-slate-200 bg-white px-5 py-4 text-sm text-slate-700">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
            <span>Memuat batas Sumatera Utara &amp; dataset sampel petir...</span>
          </div>
        </div>
      ) : bootError ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <div className="max-w-md border border-red-300 bg-red-50 p-5 text-sm text-red-900">
            <div className="font-bold">Gagal Memuat Data Awal</div>
            <p className="mt-1 text-xs">{bootError}</p>
          </div>
        </div>
      ) : (
        <main className="flex flex-1 flex-col lg:flex-row lg:overflow-hidden">
          <ControlSidebar
            fileNames={fileNames}
            csvWarnings={csvWarnings}
            summary={summary}
            segments={segments}
            activeRegionCode={camera.activeRegionCode}
            style={style}
            onUploadDataFiles={handleUploadDataFiles}
            onChangeStyle={(patch) => setStyle((prev) => ({ ...prev, ...patch }))}
            onJumpToRegion={handleJumpToRegion}
          />

          <MapStageCanvas
            summary={summary}
            regions={effectiveRegions}
            segments={segments}
            camera={camera}
            style={style}
            bmkgLogoImg={bmkgLogoImg}
            currentTimeSec={currentTimeSec}
            totalDurationSec={totalDurationSec}
            isPlaying={isPlaying}
            onTogglePlay={handleTogglePlay}
            onSeekTime={(sec) => {
              setIsPlaying(false);
              setCurrentTimeSec(sec);
            }}
            onStepSegment={handleStepSegment}
            onJumpToRegion={handleJumpToRegion}
          />
        </main>
      )}
    </div>
  );
}
