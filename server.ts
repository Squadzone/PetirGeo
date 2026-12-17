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

  // Stream concatenated JPEG frames (image2pipe) into ffmpeg -> H.264 MP4
  app.post('/api/export-mp4', (req, res) => {
    const fpsParam = Number(req.query.fps || 30);
    const fps = Number.isFinite(fpsParam) && fpsParam >= 10 && fpsParam <= 60 ? Math.round(fpsParam) : 30;
    const tmpOut = path.join(os.tmpdir(), `petirgeo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`);

    const ff = spawn('ffmpeg', [
      '-y',
      '-v', 'error',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-framerate', String(fps),
      '-i', 'pipe:0',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '28',
      '-maxrate', '750k',
      '-bufsize', '1500k',
      '-g', String(fps * 3),
      '-pix_fmt', 'yuv420p',
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-movflags', '+faststart',
      tmpOut,
    ]);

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
        fs.unlink(tmpOut, () => {});
      });
      stream.on('error', () => {
        fs.unlink(tmpOut, () => {});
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
