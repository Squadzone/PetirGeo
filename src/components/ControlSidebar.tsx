import React, { useRef, useState } from 'react';
import { FileSpreadsheet, Layers, SlidersHorizontal, Upload } from 'lucide-react';
import type {
  CameraSegment,
  MapStyleConfig,
  RegionStats,
  SpatialDatasetSummary,
} from '../types/lightning';

interface ControlSidebarProps {
  fileNames: string[];
  csvWarnings: string[];
  summary: SpatialDatasetSummary;
  segments: CameraSegment[];
  activeRegionCode: string | null;
  style: MapStyleConfig;
  onUploadDataFiles: (files: File[]) => void;
  onChangeStyle: (patch: Partial<MapStyleConfig>) => void;
  onJumpToRegion: (regionCode: string) => void;
}

export const ControlSidebar: React.FC<ControlSidebarProps> = ({
  fileNames,
  csvWarnings,
  summary,
  activeRegionCode,
  style,
  onUploadDataFiles,
  onChangeStyle,
  onJumpToRegion,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    onUploadDataFiles(Array.from(files));
  };

  const getSeverityClass = (act: RegionStats['activity']) => {
    if (act === 'Tinggi') return 'text-red-700 font-semibold';
    if (act === 'Sedang') return 'text-amber-700 font-semibold';
    return 'text-emerald-700 font-semibold';
  };

  const fileSummaryTitle =
    fileNames.length === 0
      ? 'Belum ada file'
      : fileNames.length === 1
        ? fileNames[0]
        : `${fileNames.length} file CSV/XLSX digabung`;

  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-slate-200 bg-white lg:w-[340px] lg:border-b-0 lg:border-r lg:overflow-y-auto">
      {/* Section 1: Upload Multiple CSV / XLSX */}
      <section className="border-b border-slate-200 p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
            <FileSpreadsheet className="h-3.5 w-3.5 text-blue-600" />
            <span>Sumber Data CSV / XLSX</span>
          </h2>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          className={`border border-dashed p-3 transition-colors ${
            isDragging ? 'border-blue-600 bg-blue-50/70' : 'border-slate-300 bg-slate-50/70'
          }`}
        >
          <input
            ref={fileInputRef}
            data-testid="csv-file-input"
            type="file"
            multiple
            accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            className="sr-only"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div
                data-testid="loaded-files-label"
                className="truncate text-xs font-semibold text-slate-900"
                title={fileNames.join(', ')}
              >
                {fileSummaryTitle}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                Pilih atau seret banyak file CSV / XLSX sekaligus
              </div>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex shrink-0 items-center gap-1.5 border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Pilih File</span>
            </button>
          </div>

          {fileNames.length > 1 && (
            <div className="mt-2 max-h-16 overflow-y-auto border-t border-slate-200 pt-1.5 text-[10px] text-slate-600">
              {fileNames.map((fn, idx) => (
                <div key={idx} className="truncate">
                  • {fn}
                </div>
              ))}
            </div>
          )}
        </div>

        {csvWarnings.length > 0 && (
          <div className="mt-2 border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
            {csvWarnings.map((w, i) => (
              <div key={i}>{w}</div>
            ))}
          </div>
        )}

        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Total CG Sumut</div>
            <div data-testid="stat-total-strikes" className="font-mono-tabular text-sm font-bold text-slate-900">
              {summary.totalCount.toLocaleString('id-ID')}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Baris Data</div>
            <div data-testid="stat-raw-csv" className="font-mono-tabular text-sm font-bold text-slate-700">
              {summary.rawCsvCount.toLocaleString('id-ID')}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Kab/Kota Aktif</div>
            <div className="font-mono-tabular text-sm font-bold text-slate-900">
              {summary.activeRegions.length}/{summary.tableRegions.length}
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Kamera & Gaya Video */}
      <section className="border-b border-slate-200 p-4">
        <h2 className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
          <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600" />
          <span>Kamera &amp; Gaya Video</span>
        </h2>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Gerak Kamera</label>
              <select
                value={style.cameraMode}
                onChange={(e) =>
                  onChangeStyle({ cameraMode: e.target.value as MapStyleConfig['cameraMode'] })
                }
                className="w-full border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-800"
              >
                <option value="fly-to">Fly-To Pan &amp; Zoom</option>
                <option value="broadcast-static">Frame Statis Video</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Rasio Video MP4</label>
              <select
                value={style.aspectMode}
                onChange={(e) =>
                  onChangeStyle({ aspectMode: e.target.value as MapStyleConfig['aspectMode'] })
                }
                className="w-full border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-800"
              >
                <option value="1:1">1:1 (1080x1080)</option>
                <option value="16:9">16:9 (1280x720)</option>
              </select>
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
            <input
              type="checkbox"
              checked={style.showHudOverlay}
              onChange={(e) => onChangeStyle({ showHudOverlay: e.target.checked })}
              className="accent-blue-600"
            />
            <span className="font-medium text-slate-800">Tampilkan Overlay Infografis BMKG</span>
          </label>

          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-600">Opasitas Background HUD</span>
              <span data-testid="hud-opacity-value" className="font-mono-tabular font-semibold text-slate-900">
                {Math.round(style.hudOpacity * 100)}%
              </span>
            </div>
            <input
              data-testid="hud-opacity-slider"
              type="range"
              min={15}
              max={95}
              step={5}
              value={Math.round(style.hudOpacity * 100)}
              onChange={(e) => onChangeStyle({ hudOpacity: Number(e.target.value) / 100 })}
              className="h-1.5 w-full cursor-pointer accent-blue-600"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-600">Durasi Fokus Wilayah</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {style.dwellSec.toFixed(1)} dtk
              </span>
            </div>
            <input
              type="range"
              min={0.6}
              max={4.0}
              step={0.1}
              value={style.dwellSec}
              onChange={(e) => onChangeStyle({ dwellSec: Number(e.target.value) })}
              className="h-1.5 w-full cursor-pointer accent-blue-600"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-600">Durasi Transisi Kamera</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {style.flySec.toFixed(1)} dtk
              </span>
            </div>
            <input
              type="range"
              min={0.3}
              max={2.0}
              step={0.1}
              value={style.flySec}
              onChange={(e) => onChangeStyle({ flySec: Number(e.target.value) })}
              className="h-1.5 w-full cursor-pointer accent-blue-600"
            />
          </div>
        </div>
      </section>

      {/* Section 3: Judul & Metadata HUD */}
      <section className="border-b border-slate-200 p-4">
        <h2 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
          <Layers className="h-3.5 w-3.5 text-blue-600" />
          <span>Label Infografis</span>
        </h2>
        <div className="space-y-2 text-xs">
          <div>
            <label className="mb-0.5 block text-[11px] text-slate-600">Judul Utama</label>
            <input
              type="text"
              value={style.mainTitle}
              onChange={(e) => onChangeStyle({ mainTitle: e.target.value })}
              className="w-full border border-slate-300 px-2 py-1 text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[11px] text-slate-600">Periode (Otomatis)</label>
            <input
              type="text"
              placeholder={summary.periodLabel}
              value={style.periodText}
              onChange={(e) => onChangeStyle({ periodText: e.target.value })}
              className="w-full border border-slate-300 px-2 py-1 text-xs text-slate-900"
            />
          </div>
        </div>
      </section>

      {/* Section 4: 33 Kab/Kota Sumatera Utara */}
      <section className="flex flex-1 flex-col p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Kab/Kota Sumatera Utara
          </h2>
          <span className="font-mono-tabular text-[11px] text-slate-500">
            {summary.tableRegions.length} Wilayah
          </span>
        </div>

        <div className="max-h-64 overflow-y-auto border border-slate-200 lg:max-h-none lg:flex-1">
          {summary.tableRegions.length === 0 ? (
            <div className="p-3 text-xs text-slate-500">Memuat daftar wilayah Sumatera Utara...</div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-slate-100 text-[11px] uppercase text-slate-600">
                <tr>
                  <th className="border-b border-slate-200 px-2.5 py-1.5 font-semibold">Kab/Kota</th>
                  <th className="border-b border-slate-200 px-2 py-1.5 text-right font-semibold">Total CG</th>
                  <th className="border-b border-slate-200 px-2.5 py-1.5 text-right font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {summary.tableRegions.map((r) => {
                  const isActive = activeRegionCode === r.code;
                  return (
                    <tr
                      key={r.code}
                      onClick={() => onJumpToRegion(r.code)}
                      className={`cursor-pointer border-b border-slate-100 transition-colors ${
                        isActive ? 'bg-blue-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-2.5 py-1.5 font-medium text-slate-900">
                        <span>{r.displayName}</span>
                      </td>
                      <td className="font-mono-tabular px-2 py-1.5 text-right text-slate-700">
                        {r.totalCount.toLocaleString('id-ID')}
                      </td>
                      <td className={`px-2.5 py-1.5 text-right ${getSeverityClass(r.activity)}`}>
                        {r.activity}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </aside>
  );
};
