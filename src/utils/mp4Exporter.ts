import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import type {
  CameraSegment,
  GeoRegion,
  MapStyleConfig,
  SpatialDatasetSummary,
} from '../types/lightning';
import { evaluateCameraAtTime } from './cameraTimeline';
import { renderMapFrame } from './mapRenderer';

export interface ExportMp4Options {
  summary: SpatialDatasetSummary;
  regions: GeoRegion[];
  segments: CameraSegment[];
  totalDurationSec: number;
  style: MapStyleConfig;
  bmkgLogoImg?: HTMLImageElement | null;
  fps?: number;
  onProgress?: (progress: { percent: number; stage: string; currentFrame: number; totalFrames: number }) => void;
  signal?: AbortSignal;
}

const TARGET_BITRATE_BPS = 440_000;

function getExportDimensions(): { width: number; height: number } {
  return { width: 1080, height: 1080 };
}

async function canUseWebCodecsH264(width: number, height: number, fps: number): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return false;
  try {
    const check = await VideoEncoder.isConfigSupported({
      codec: 'avc1.420028',
      width,
      height,
      bitrate: TARGET_BITRATE_BPS,
      framerate: fps,
    });
    return Boolean(check.supported);
  } catch {
    return false;
  }
}

async function exportViaWebCodecs(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fps: number,
  totalFrames: number,
  opts: ExportMp4Options
): Promise<Blob> {
  const { summary, regions, segments, style, onProgress, signal } = opts;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
    },
    fastStart: 'in-memory',
  });

  let encodeErr: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encodeErr = err;
    },
  });

  encoder.configure({
    codec: 'avc1.420028',
    width,
    height,
    bitrate: TARGET_BITRATE_BPS,
    bitrateMode: 'constant',
    framerate: fps,
    latencyMode: 'quality',
  });

  const frameDurationUs = Math.round(1_000_000 / fps);

  for (let i = 0; i < totalFrames; i++) {
    if (signal?.aborted) {
      encoder.close();
      throw new DOMException('Ekspor dibatalkan', 'AbortError');
    }
    if (encodeErr) throw encodeErr;

    let queueWaitMs = 0;
    while (encoder.encodeQueueSize > 6) {
      await new Promise((r) => setTimeout(r, 15));
      queueWaitMs += 15;
      if (signal?.aborted) {
        encoder.close();
        throw new DOMException('Ekspor dibatalkan', 'AbortError');
      }
      if (queueWaitMs > 1500) {
        try {
          encoder.close();
        } catch {
          // ignore
        }
        throw new Error('WebCodecs encoder stalled');
      }
    }

    const timeSec = i / fps;
    const camera = evaluateCameraAtTime(segments, timeSec, style.cameraMode, style.flySec);
    renderMapFrame(ctx, width, height, {
      summary,
      regions,
      camera,
      style,
      bmkgLogoImg: opts.bmkgLogoImg,
    });

    const frame = new VideoFrame(canvas, {
      timestamp: i * frameDurationUs,
      duration: frameDurationUs,
    });
    encoder.encode(frame, { keyFrame: i % (fps * 3) === 0 });
    frame.close();

    if (i % 3 === 0) {
      onProgress?.({
        percent: Math.round(((i + 1) / totalFrames) * 95),
        stage: 'Merender & mengenkode frame H.264...',
        currentFrame: i + 1,
        totalFrames,
      });
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  onProgress?.({
    percent: 97,
    stage: 'Menyusun container MP4...',
    currentFrame: totalFrames,
    totalFrames,
  });

  try {
    await Promise.race([
      encoder.flush(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('WebCodecs flush timeout')), 3500)
      ),
    ]);
    encoder.close();
    muxer.finalize();
    const rawVideoBlob = new Blob([target.buffer], { type: 'video/mp4' });

    // Compress & mux in the requested AAC audio stream (22050Hz stereo 73kbps) via server
    if (await isServerFfmpegAvailable(signal)) {
      try {
        onProgress?.({
          percent: 96,
          stage: 'Mengompresi H.264 (297kbps) & audio AAC...',
          currentFrame: totalFrames,
          totalFrames,
        });
        const res = await fetch(`/api/export-mp4?format=mp4&fps=${fps}`, {
          method: 'POST',
          headers: { 'Content-Type': 'video/mp4' },
          body: rawVideoBlob,
          signal,
        });
        if (res.ok && res.headers.get('content-type')?.includes('video/')) {
          return await res.blob();
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
      }
    }
    return rawVideoBlob;
  } catch (err) {
    try {
      encoder.close();
    } catch {
      // ignore close error
    }
    throw err;
  }
}

async function exportViaServerFfmpeg(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fps: number,
  totalFrames: number,
  opts: ExportMp4Options
): Promise<Blob> {
  const { summary, regions, segments, style, onProgress, signal } = opts;
  const chunks: Uint8Array[] = [];

  for (let i = 0; i < totalFrames; i++) {
    if (signal?.aborted) {
      throw new DOMException('Ekspor dibatalkan', 'AbortError');
    }

    const timeSec = i / fps;
    const camera = evaluateCameraAtTime(segments, timeSec, style.cameraMode, style.flySec);
    renderMapFrame(ctx, width, height, {
      summary,
      regions,
      camera,
      style,
      bmkgLogoImg: opts.bmkgLogoImg,
    });

    const jpegBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Gagal mengonversi frame canvas'))),
        'image/jpeg',
        0.78
      );
    });
    chunks.push(new Uint8Array(await jpegBlob.arrayBuffer()));

    if (i % 5 === 0) {
      onProgress?.({
        percent: Math.round(((i + 1) / totalFrames) * 75),
        stage: 'Menyiapkan frame video...',
        currentFrame: i + 1,
        totalFrames,
      });
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  onProgress?.({
    percent: 82,
    stage: 'Mengenkode MP4 di server...',
    currentFrame: totalFrames,
    totalFrames,
  });

  const payload = new Blob(chunks as BlobPart[], { type: 'application/octet-stream' });
  const res = await fetch(`/api/export-mp4?fps=${fps}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: payload,
    signal,
  });

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok || !contentType.includes('video/')) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || 'Server encoder tidak tersedia');
  }

  onProgress?.({
    percent: 100,
    stage: 'Selesai',
    currentFrame: totalFrames,
    totalFrames,
  });

  return await res.blob();
}

async function isServerFfmpegAvailable(signal?: AbortSignal): Promise<boolean> {
  try {
    const res = await fetch('/api/export-mp4', { method: 'HEAD', signal });
    return res.ok;
  } catch {
    return false;
  }
}

async function exportViaMediaRecorder(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fps: number,
  totalFrames: number,
  opts: ExportMp4Options
): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
    throw new Error('Browser tidak mendukung perekaman video otomatis.');
  }

  const candidates = [
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const stream = canvas.captureStream(fps);
  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: TARGET_BITRATE_BPS })
    : new MediaRecorder(stream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      const outType = mimeType.includes('mp4') ? 'video/mp4' : 'video/webm';
      resolve(new Blob(chunks, { type: outType }));
    };
    recorder.onerror = () => reject(new Error('Gagal merekam video di browser.'));
  });

  recorder.start();
  const { summary, regions, segments, style, onProgress, signal } = opts;
  const frameIntervalMs = 1000 / fps;
  const t0 = performance.now();

  for (let i = 0; i < totalFrames; i++) {
    if (signal?.aborted) {
      recorder.stop();
      throw new DOMException('Ekspor dibatalkan', 'AbortError');
    }
    const timeSec = i / fps;
    const camera = evaluateCameraAtTime(segments, timeSec, style.cameraMode, style.flySec);
    renderMapFrame(ctx, width, height, {
      summary,
      regions,
      camera,
      style,
      bmkgLogoImg: opts.bmkgLogoImg,
    });
    if (i % 5 === 0) {
      onProgress?.({
        percent: Math.round(((i + 1) / totalFrames) * 95),
        stage: 'Merekam video di browser...',
        currentFrame: i + 1,
        totalFrames,
      });
    }
    const targetElapsed = (i + 1) * frameIntervalMs;
    const waitMs = targetElapsed - (performance.now() - t0);
    if (waitMs > 1) {
      await new Promise((r) => setTimeout(r, waitMs));
    } else if (i % 4 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  recorder.stop();
  const rawBlob = await stopPromise;

  if (await isServerFfmpegAvailable(signal)) {
    try {
      onProgress?.({
        percent: 96,
        stage: 'Mengompresi H.264 (297kbps) & audio AAC...',
        currentFrame: totalFrames,
        totalFrames,
      });
      const res = await fetch(`/api/export-mp4?format=mp4&fps=${fps}`, {
        method: 'POST',
        headers: { 'Content-Type': rawBlob.type || 'video/mp4' },
        body: rawBlob,
        signal,
      });
      if (res.ok && res.headers.get('content-type')?.includes('video/')) {
        return await res.blob();
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
    }
  }

  onProgress?.({
    percent: 100,
    stage: 'Selesai',
    currentFrame: totalFrames,
    totalFrames,
  });
  return rawBlob;
}

export async function exportAnimationToMp4(opts: ExportMp4Options): Promise<Blob> {
  const fps = opts.fps ?? 30;
  const { width, height } = getExportDimensions();
  const totalFrames = Math.max(30, Math.ceil(opts.totalDurationSec * fps));

  // Pre-filter GeoJSON polygons once around overview bounds for fast frame rendering
  const [oMinLon, oMinLat, oMaxLon, oMaxLat] = opts.summary.overviewBounds;
  const scopedRegions = opts.regions.filter(
    (r) =>
      r.bbox[2] >= oMinLon - 2 &&
      r.bbox[0] <= oMaxLon + 2 &&
      r.bbox[3] >= oMinLat - 2 &&
      r.bbox[1] <= oMaxLat + 2
  );
  const scopedOpts: ExportMp4Options = { ...opts, regions: scopedRegions };

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context tidak tersedia.');

  // Wait for custom web fonts so region labels & HUD render sharply
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const useWebCodecs = await canUseWebCodecsH264(width, height, fps);
  if (useWebCodecs) {
    try {
      const blob = await exportViaWebCodecs(canvas, ctx, width, height, fps, totalFrames, scopedOpts);
      opts.onProgress?.({
        percent: 100,
        stage: 'Selesai',
        currentFrame: totalFrames,
        totalFrames,
      });
      return blob;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      // Fallback transparently to server FFmpeg encoder or MediaRecorder if WebCodecs stalls or fails
    }
  }

  if (await isServerFfmpegAvailable(opts.signal)) {
    try {
      return await exportViaServerFfmpeg(canvas, ctx, width, height, fps, totalFrames, scopedOpts);
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
    }
  }

  // Static hosts like Vercel have no /api/export-mp4 FFmpeg binary: fall back to browser MediaRecorder
  return await exportViaMediaRecorder(canvas, ctx, width, height, fps, totalFrames, scopedOpts);
}
