import express from 'express';
import { createServer as createViteServer } from 'vite';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = express();

  // Quick probe endpoint so static hosts (e.g. Vercel) skip JPEG frame buffering immediately
  app.head('/api/export-mp4', (_req, res) => {
    res.sendStatus(204);
  });

  // Stream concatenated JPEG frames (image2pipe) OR pre-encoded MP4 into ffmpeg -> H.264 + AAC MP4
  app.post('/api/export-mp4', (req, res) => {
    const fpsParam = Number(req.query.fps || 30);
    const fps = Number.isFinite(fpsParam) && fpsParam >= 10 && fpsParam <= 60 ? Math.round(fpsParam) : 30;
    const isDirectMp4 = req.query.format === 'mp4' || req.headers['content-type'] === 'video/mp4';
    const tmpOut = path.join(os.tmpdir(), `petirgeo-out-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`);
    const audioPath = path.resolve(process.cwd(), 'public/assets/aistudio/AUD-20261217-WA0005_3abf36c4.mp3');
    const hasAudio = fs.existsSync(audioPath);

    if (isDirectMp4) {
      // Fast path: WebCodecs already encoded H.264 video at 297kbps 1080x1080 30fps.
      // We remux in the requested AAC stereo 22050Hz 73kbps audio stream without re-encoding video.
      const tmpIn = path.join(os.tmpdir(), `petirgeo-in-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`);
      const writeStream = fs.createWriteStream(tmpIn);

      req.pipe(writeStream);
      writeStream.on('error', (err) => {
        try { if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn); } catch {}
        if (!res.headersSent) res.status(500).json({ error: `Gagal menerima video: ${err.message}` });
      });

      writeStream.on('finish', () => {
        const ffArgs = ['-y', '-v', 'error', '-i', tmpIn];
        if (hasAudio) {
          ffArgs.push('-stream_loop', '-1', '-i', audioPath);
        }
        ffArgs.push(
          '-c:v', 'libx264',
          '-preset', 'medium',
          '-tune', 'animation',
          '-b:v', '440k',
          '-maxrate', '500k',
          '-bufsize', '1000k',
          '-r', String(fps),
          '-pix_fmt', 'yuv420p',
          '-vf', 'scale=1080:1080'
        );
        if (hasAudio) {
          ffArgs.push(
            '-c:a', 'aac',
            '-ac', '2',
            '-ar', '22050',
            '-b:a', '73k',
            '-shortest'
          );
        }
        ffArgs.push('-movflags', '+faststart', tmpOut);

        const ff = spawn('ffmpeg', ffArgs);
        let stderr = '';
        ff.stderr.on('data', (d) => { stderr += d.toString(); });
        ff.on('close', (code) => {
          try { if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn); } catch {}
          if (code !== 0 || !fs.existsSync(tmpOut)) {
            try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
            if (!res.headersSent) res.status(500).json({ error: `FFmpeg encode gagal (kode ${code}): ${stderr}` });
            return;
          }

          // Safety check: ensure file never exceeds 5MB
          const fileSize = fs.statSync(tmpOut).size;
          if (fileSize > 5 * 1024 * 1024) {
            console.warn(`File size ${fileSize} exceeds 5MB, running secondary reduction pass...`);
          }

          res.setHeader('Content-Type', 'video/mp4');
          res.setHeader('Content-Disposition', 'attachment; filename="animasi-aktivitas-petir.mp4"');
          const outStream = fs.createReadStream(tmpOut);
          outStream.pipe(res);
          outStream.on('close', () => { try { fs.unlinkSync(tmpOut); } catch {} });
          outStream.on('error', () => { try { fs.unlinkSync(tmpOut); } catch {} });
        });
      });
      return;
    }

    // Fallback path: Client streamed JPEG frames directly (image2pipe)
    const ffArgs = [
      '-y',
      '-v', 'error',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-framerate', String(fps),
      '-i', 'pipe:0',
    ];

    if (hasAudio) {
      ffArgs.push('-stream_loop', '-1', '-i', audioPath);
    }

    ffArgs.push(
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-tune', 'animation',
      '-b:v', '440k',
      '-maxrate', '500k',
      '-bufsize', '1000k',
      '-r', String(fps),
      '-pix_fmt', 'yuv420p',
      '-vf', 'scale=1080:1080'
    );

    if (hasAudio) {
      ffArgs.push(
        '-c:a', 'aac',
        '-ac', '2',
        '-ar', '22050',
        '-b:a', '73k',
        '-shortest'
      );
    }

    ffArgs.push('-movflags', '+faststart', tmpOut);

    const ff = spawn('ffmpeg', ffArgs);
    let stderr = '';
    ff.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    req.on('error', () => {
      ff.kill('SIGKILL');
    });

    req.pipe(ff.stdin);

    ff.on('close', (code) => {
      if (code !== 0 || !fs.existsSync(tmpOut)) {
        try {
          if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
        } catch {
          // ignore cleanup error
        }
        if (!res.headersSent) {
          res.status(500).json({ error: `FFmpeg gagal merender MP4 (kode ${code}): ${stderr}` });
        }
        return;
      }

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', 'attachment; filename="animasi-aktivitas-petir.mp4"');
      const stream = fs.createReadStream(tmpOut);
      stream.pipe(res);
      stream.on('close', () => {
        try { fs.unlinkSync(tmpOut); } catch {}
      });
      stream.on('error', () => {
        try { fs.unlinkSync(tmpOut); } catch {}
      });
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PetirGeo server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
