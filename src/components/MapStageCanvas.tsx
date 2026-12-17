import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  CameraEvaluation,
  CameraSegment,
  GeoRegion,
  MapStyleConfig,
  SpatialDatasetSummary,
} from '../types/lightning';
import { isSumutRegionCode, pointInRegion } from '../utils/spatialAnalysis';
import { createMapProjection, renderMapFrame } from '../utils/mapRenderer';

interface MapStageCanvasProps {
  summary: SpatialDatasetSummary;
  regions: GeoRegion[];
  segments: CameraSegment[];
  camera: CameraEvaluation;
  style: MapStyleConfig;
  bmkgLogoImg: HTMLImageElement | null;
  currentTimeSec: number;
  totalDurationSec: number;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSeekTime: (sec: number) => void;
  onStepSegment: (delta: -1 | 1) => void;
  onJumpToRegion: (regionCode: string) => void;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const MapStageCanvas: React.FC<MapStageCanvasProps> = ({
  summary,
  regions,
  segments,
  camera,
  style,
  bmkgLogoImg,
  currentTimeSec,
  totalDurationSec,
  isPlaying,
  onTogglePlay,
  onSeekTime,
  onStepSegment,
  onJumpToRegion,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [canvasBox, setCanvasBox] = useState({ width: 720, height: 720 });
  const [manualOffset, setManualOffset] = useState({ dLon: 0, dLat: 0, zoomMul: 1 });
  const [hoveredCoord, setHoveredCoord] = useState<{ lon: number; lat: number } | null>(null);
  const [hoveredRegion, setHoveredRegion] = useState<GeoRegion | null>(null);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startLon: number;
    startLat: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    startLon: 0,
    startLat: 0,
    moved: false,
  });

  useEffect(() => {
    if (isPlaying) {
      setManualOffset({ dLon: 0, dLat: 0, zoomMul: 1 });
    }
  }, [isPlaying]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const pad = 24;
      const availW = Math.max(280, rect.width - pad);
      const availH = Math.max(280, rect.height - pad);
      const ratio = style.aspectMode === '16:9' ? 16 / 9 : 1;

      let w = availW;
      let h = w / ratio;
      if (h > availH) {
        h = availH;
        w = h * ratio;
      }
      setCanvasBox({ width: Math.floor(w), height: Math.floor(h) });
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [style.aspectMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.max(1, Math.floor(canvasBox.width * dpr));
    const targetH = Math.max(1, Math.floor(canvasBox.height * dpr));

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    renderMapFrame(ctx, canvasBox.width, canvasBox.height, {
      summary,
      regions,
      camera,
      style,
      bmkgLogoImg,
      manualPanOffset: manualOffset,
      hoveredRegionCode: !isPlaying && hoveredRegion ? hoveredRegion.code : null,
    });
    ctx.restore();
  }, [canvasBox, summary, regions, camera, style, bmkgLogoImg, manualOffset, hoveredRegion, isPlaying]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const proj = createMapProjection(canvasBox.width, canvasBox.height, summary, camera, manualOffset);

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        dragRef.current.moved = true;
      }
      setManualOffset((prev) => ({
        ...prev,
        dLon: dragRef.current.startLon - dx / (proj.cosLat * proj.scale),
        dLat: dragRef.current.startLat + dy / proj.scale,
      }));
      return;
    }

    const [lon, lat] = proj.unproject(x, y);
    setHoveredCoord({ lon, lat });

    if (isPlaying) {
      if (hoveredRegion) setHoveredRegion(null);
      return;
    }

    const hitRegion =
      regions.find((r) => isSumutRegionCode(r.code) && pointInRegion(lon, lat, r)) ?? null;
    setHoveredRegion(hitRegion);
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      startLon: manualOffset.dLon,
      startLat: manualOffset.dLat,
      moved: false,
    };
  };

  const handleMouseUp = () => {
    const wasClick = dragRef.current.active && !dragRef.current.moved;
    dragRef.current.active = false;
    if (wasClick && hoveredRegion) {
      setManualOffset({ dLon: 0, dLat: 0, zoomMul: 1 });
      onJumpToRegion(hoveredRegion.code);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (isPlaying) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setManualOffset((prev) => ({
      ...prev,
      zoomMul: Math.max(0.6, Math.min(6, prev.zoomMul * factor)),
    }));
  };

  const activeSegment = segments[camera.segmentIndex];
  const activeFocusLabel =
    activeSegment?.regionDisplayName ??
    (camera.phase === 'overview-outro' ? 'Ringkasan Wilayah Tinggi' : 'Sumatera Utara (Overview)');

  const hoveredStats = hoveredRegion
    ? summary.tableRegions.find((r) => r.code === hoveredRegion.code)
    : null;

  return (
    <div className="flex flex-1 flex-col min-w-0 bg-slate-100">
      <div
        ref={containerRef}
        className="relative flex flex-1 items-center justify-center overflow-hidden p-3"
      >
        <div className="absolute right-4 top-4 z-10 flex items-center gap-1 border border-slate-300 bg-white/95 p-1 shadow-xs">
          <button
            type="button"
            onClick={() => setManualOffset((p) => ({ ...p, zoomMul: Math.min(6, p.zoomMul * 1.25) }))}
            title="Perbesar Peta"
            className="flex h-7 w-7 items-center justify-center text-slate-700 hover:bg-slate-100"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setManualOffset((p) => ({ ...p, zoomMul: Math.max(0.6, p.zoomMul / 1.25) }))}
            title="Perkecil Peta"
            className="flex h-7 w-7 items-center justify-center text-slate-700 hover:bg-slate-100"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setManualOffset({ dLon: 0, dLat: 0, zoomMul: 1 })}
            title="Reset Posisi Kamera"
            className="flex h-7 w-7 items-center justify-center text-slate-700 hover:bg-slate-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="relative border border-slate-300 bg-white shadow-sm">
          <canvas
            ref={canvasRef}
            data-testid="map-stage-canvas"
            style={{ width: `${canvasBox.width}px`, height: `${canvasBox.height}px` }}
            className="block cursor-crosshair select-none"
            onMouseMove={handleMouseMove}
            onMouseDown={handleMouseDown}
            onMouseUp={handleMouseUp}
            onMouseLeave={() => {
              dragRef.current.active = false;
              setHoveredCoord(null);
              setHoveredRegion(null);
            }}
            onWheel={handleWheel}
          />

          {hoveredCoord && (
            <div className="pointer-events-none absolute bottom-3 left-3 border border-slate-300 bg-white/95 px-2.5 py-1.5 text-[11px] text-slate-800">
              <div className="font-mono-tabular text-slate-700">
                {hoveredCoord.lat.toFixed(4)}°, {hoveredCoord.lon.toFixed(4)}°
                {hoveredStats ? ` • ${hoveredStats.displayName} (${hoveredStats.totalCount} CG)` : ''}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 bg-white px-4 py-2.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onStepSegment(-1)}
            title="Wilayah Sebelumnya"
            className="flex h-8 w-8 items-center justify-center border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-testid="play-pause-button"
            onClick={onTogglePlay}
            className="flex h-8 items-center gap-1.5 bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{isPlaying ? 'Jeda' : 'Putar Tur'}</span>
          </button>
          <button
            type="button"
            onClick={() => onStepSegment(1)}
            title="Wilayah Berikutnya"
            className="flex h-8 w-8 items-center justify-center border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 items-center gap-2.5 min-w-[200px]">
          <span className="font-mono-tabular text-xs font-medium text-slate-600">
            {formatClock(currentTimeSec)}
          </span>
          <input
            type="range"
            aria-label="Timeline Animasi Kamera"
            min={0}
            max={Math.max(1, totalDurationSec)}
            step={0.05}
            value={Math.min(currentTimeSec, totalDurationSec)}
            onChange={(e) => onSeekTime(Number(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer accent-blue-600"
          />
          <span className="font-mono-tabular text-xs font-medium text-slate-500">
            {formatClock(totalDurationSec)}
          </span>
        </div>

        <div className="flex items-center gap-2 border-l border-slate-200 pl-3 text-xs">
          <span className="text-slate-500">Fokus:</span>
          <span data-testid="active-focus-label" className="font-semibold text-slate-900">
            {activeFocusLabel}
          </span>
          <span className="font-mono-tabular text-slate-500">
            ({camera.segmentIndex + 1}/{Math.max(1, segments.length)})
          </span>
        </div>
      </div>
    </div>
  );
};
