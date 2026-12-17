import type {
  ActivityLevel,
  CameraEvaluation,
  GeoRegion,
  MapStyleConfig,
  RegionStats,
  SpatialDatasetSummary,
} from '../types/lightning';
import { isSumutRegionCode } from './spatialAnalysis';

export interface RenderFrameInput {
  summary: SpatialDatasetSummary;
  regions: GeoRegion[];
  camera: CameraEvaluation;
  style: MapStyleConfig;
  bmkgLogoImg?: HTMLImageElement | null;
  manualPanOffset?: { dLon: number; dLat: number; zoomMul: number };
  hoveredRegionCode?: string | null;
}

const ACTIVITY_FILL: Record<ActivityLevel, string> = {
  Rendah: '#4ade80',
  Sedang: '#facc15',
  Tinggi: '#ef6b5b',
};

const ACTIVITY_SOLID: Record<ActivityLevel, string> = {
  Rendah: '#22c55e',
  Sedang: '#eab308',
  Tinggi: '#ef4444',
};

const ACTIVITY_DARK_BG_TEXT: Record<ActivityLevel, string> = {
  Rendah: '#4ade80',
  Sedang: '#facc15',
  Tinggi: '#f87171',
};

interface StyledToken {
  text: string;
  color: string;
  bold?: boolean;
  width: number;
}

function drawCenteredWrappedText(
  ctx: CanvasRenderingContext2D,
  segments: { text: string; color: string; bold?: boolean }[],
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  padX: number,
  lineHeight: number,
  fontSize: number,
  fontFamily: string,
  enableShadow = true
) {
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  const maxLineW = Math.max(40, boxW - padX * 2);
  const lines: StyledToken[][] = [];
  let currentLine: StyledToken[] = [];
  let currentW = 0;

  for (const seg of segments) {
    const tokens = seg.text.split(/(\s+)/);
    ctx.font = `${seg.bold ? '800' : '700'} ${fontSize}px ${fontFamily}`;

    for (const token of tokens) {
      if (!token) continue;
      const isSpace = /^\s+$/.test(token);
      if (currentLine.length === 0 && isSpace) continue;

      const w = ctx.measureText(token).width;
      if (!isSpace && currentW + w > maxLineW && currentLine.length > 0) {
        // Trim trailing whitespace token before pushing
        while (currentLine.length > 0 && /^\s+$/.test(currentLine[currentLine.length - 1].text)) {
          currentLine.pop();
        }
        lines.push(currentLine);
        currentLine = [{ text: token, color: seg.color, bold: seg.bold, width: w }];
        currentW = w;
      } else {
        currentLine.push({ text: token, color: seg.color, bold: seg.bold, width: w });
        currentW += w;
      }
    }
  }

  if (currentLine.length > 0) {
    while (currentLine.length > 0 && /^\s+$/.test(currentLine[currentLine.length - 1].text)) {
      currentLine.pop();
    }
    if (currentLine.length > 0) lines.push(currentLine);
  }

  const totalTextH = lines.length * lineHeight - (lineHeight - fontSize);
  let y = boxY + Math.max(8, (boxH - totalTextH) / 2);

  if (enableShadow) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetX = 1;
    ctx.shadowOffsetY = 1;
  }

  for (const line of lines) {
    const lineW = line.reduce((acc, t) => acc + t.width, 0);
    let x = boxX + (boxW - lineW) / 2;
    for (const tok of line) {
      ctx.font = `${tok.bold ? '800' : '700'} ${fontSize}px ${fontFamily}`;
      ctx.fillStyle = tok.color;
      ctx.fillText(tok.text, x, y);
      x += tok.width;
    }
    y += lineHeight;
  }

  ctx.restore();
}

function drawRegionPaths(
  ctx: CanvasRenderingContext2D,
  region: GeoRegion,
  project: (lon: number, lat: number) => [number, number]
) {
  ctx.beginPath();
  for (const poly of region.polygons) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length; i++) {
        const [px, py] = project(ring[i][0], ring[i][1]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    }
  }
}

function drawBmkgLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  targetH: number,
  logoImg?: HTMLImageElement | null
) {
  ctx.save();
  if (logoImg && logoImg.complete && logoImg.naturalWidth > 0) {
    const aspect = logoImg.naturalWidth / logoImg.naturalHeight;
    const drawH = targetH;
    const drawW = drawH * aspect;
    const x = cx - drawW / 2;
    const y = cy - drawH / 2;

    // Keep white circular backing tightly behind the globe only; no white box behind the BMKG text
    ctx.beginPath();
    ctx.arc(cx, y + drawH * 0.388, drawW * 0.465, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.fill();

    ctx.drawImage(logoImg, x, y, drawW, drawH);
  } else {
    // Clean geometric fallback while image loads
    const r = targetH * 0.44;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#1d4ed8';
    ctx.stroke();
  }
  ctx.restore();
}

export function createMapProjection(
  width: number,
  height: number,
  summary: SpatialDatasetSummary,
  camera: CameraEvaluation,
  manualPanOffset?: { dLon: number; dLat: number; zoomMul: number }
) {
  const framePad = Math.max(16, Math.round(Math.min(width, height) * 0.02));
  const innerW = width - framePad * 2;
  const innerH = height - framePad * 2;

  const [oMinLon, oMinLat, oMaxLon, oMaxLat] = summary.overviewBounds;
  const spanLon = Math.max(0.5, oMaxLon - oMinLon);
  const spanLat = Math.max(0.5, oMaxLat - oMinLat);

  const cosLat = Math.max(0.35, Math.cos((camera.centerLat * Math.PI) / 180));
  const baseScaleLon = innerW / (spanLon * cosLat);
  const baseScaleLat = innerH / spanLat;
  const baseScale = Math.min(baseScaleLon, baseScaleLat);

  const zoom = camera.zoomFactor * (manualPanOffset?.zoomMul ?? 1);
  const scale = baseScale * zoom;
  const centerLon = camera.centerLon + (manualPanOffset?.dLon ?? 0);
  const centerLat = camera.centerLat + (manualPanOffset?.dLat ?? 0);

  const cx = width / 2;
  const cy = height / 2;

  const project = (lon: number, lat: number): [number, number] => {
    const x = cx + (lon - centerLon) * cosLat * scale;
    const y = cy - (lat - centerLat) * scale;
    return [x, y];
  };

  const unproject = (x: number, y: number): [number, number] => {
    const lon = centerLon + (x - cx) / (cosLat * scale);
    const lat = centerLat - (y - cy) / scale;
    return [lon, lat];
  };

  return { project, unproject, framePad, innerW, innerH, scale, cosLat, centerLon, centerLat };
}

export function renderMapFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  input: RenderFrameInput
) {
  const { summary, regions, camera, style, bmkgLogoImg, manualPanOffset, hoveredRegionCode } = input;
  const proj = createMapProjection(width, height, summary, camera, manualPanOffset);
  const { project, unproject, framePad, innerW, innerH } = proj;

  const unit = Math.min(width, height);
  const serifFont = '"Source Serif 4", Georgia, "Times New Roman", serif';
  const sansFont = '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  const monoFont = '"JetBrains Mono", ui-monospace, monospace';

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // Outer white/light coordinate border background
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.beginPath();
  ctx.rect(framePad, framePad, innerW, innerH);
  ctx.clip();

  // Ocean backdrop gradient
  const seaGrad = ctx.createLinearGradient(0, framePad, 0, framePad + innerH);
  seaGrad.addColorStop(0, '#d7ebf8');
  seaGrad.addColorStop(0.55, '#e8f3fb');
  seaGrad.addColorStop(1, '#dcecf7');
  ctx.fillStyle = seaGrad;
  ctx.fillRect(framePad, framePad, innerW, innerH);

  const [visMinLon, visMaxLat] = unproject(framePad, framePad);
  const [visMaxLon, visMinLat] = unproject(framePad + innerW, framePad + innerH);

  // Graticule grid lines inside map
  const lonStep = visMaxLon - visMinLon > 4 ? 3 : 1;
  const latStep = visMaxLat - visMinLat > 4 ? 3 : 1;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.08)';
  ctx.lineWidth = 1;
  for (let lon = Math.ceil(visMinLon / lonStep) * lonStep; lon <= visMaxLon; lon += lonStep) {
    const [gx] = project(lon, visMinLat);
    ctx.beginPath();
    ctx.moveTo(gx, framePad);
    ctx.lineTo(gx, framePad + innerH);
    ctx.stroke();
  }
  for (let lat = Math.ceil(visMinLat / latStep) * latStep; lat <= visMaxLat; lat += latStep) {
    const [, gy] = project(visMinLon, lat);
    ctx.beginPath();
    ctx.moveTo(framePad, gy);
    ctx.lineTo(framePad + innerW, gy);
    ctx.stroke();
  }

  const statsMap = new Map<string, RegionStats>(summary.tableRegions.map((r) => [r.code, r]));
  const focusCode = hoveredRegionCode || camera.activeRegionCode;
  const isOverviewIntro = !focusCode && camera.phase === 'overview-intro';
  const isOverviewOutro = !focusCode && camera.phase === 'overview-outro';

  const visibleRegions = regions.filter(
    (r) =>
      r.bbox[2] >= visMinLon - 0.5 &&
      r.bbox[0] <= visMaxLon + 0.5 &&
      r.bbox[3] >= visMinLat - 0.5 &&
      r.bbox[1] <= visMaxLat + 0.5
  );

  // 1) Draw all non-focused regions (neighboring provinces stay neutral cream; Sumut colors on overview, dimmed on focus)
  for (const reg of visibleRegions) {
    if (reg.code === focusCode) continue;
    const isSumut = isSumutRegionCode(reg.code);
    const rStats = isSumut ? statsMap.get(reg.code) : undefined;

    let fill = '#e8ede0';
    let stroke = isSumut ? 'rgba(30, 41, 59, 0.62)' : 'rgba(71, 85, 105, 0.36)';

    if (isSumut && isOverviewIntro && rStats) {
      fill = ACTIVITY_FILL[rStats.activity];
      stroke = 'rgba(15, 23, 42, 0.78)';
    } else if (isSumut && isOverviewOutro && rStats && rStats.activity === 'Tinggi') {
      fill = ACTIVITY_FILL.Tinggi;
      stroke = 'rgba(15, 23, 42, 0.85)';
    } else if (focusCode) {
      fill = isSumut ? '#e1e8d4' : '#eaefe3';
      stroke = isSumut ? 'rgba(51, 65, 85, 0.50)' : 'rgba(100, 116, 139, 0.30)';
    }

    drawRegionPaths(ctx, reg, project);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = Math.max(0.7, unit * (isSumut ? 0.0011 : 0.0008));
    ctx.strokeStyle = stroke;
    ctx.stroke();
    if (isSumut && isOverviewOutro && rStats && rStats.activity === 'Tinggi') {
      const pulse = camera.pulsePhase ?? 0.5;
      ctx.save();
      ctx.globalAlpha = 0.22 + 0.24 * pulse;
      ctx.lineWidth = Math.max(5, unit * (0.0065 + 0.0045 * pulse));
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#ef4444';
      ctx.stroke();
      ctx.restore();
    }
  }

  // Spotlight dimming veil over background map when focusing on a single Kab/Kota
  if (focusCode && camera.highlightStrength > 0.02) {
    ctx.save();
    ctx.fillStyle = `rgba(15, 23, 42, ${(0.22 * camera.highlightStrength).toFixed(3)})`;
    ctx.fillRect(framePad, framePad, innerW, innerH);
    ctx.restore();
  }

  // 2) Draw focused Sumatera Utara Kab/Kota boundary on top with pulsing glow & crisp border
  if (focusCode) {
    const activeGeo = visibleRegions.find((r) => r.code === focusCode) || regions.find((r) => r.code === focusCode);
    const activeStats = statsMap.get(focusCode);
    if (activeGeo) {
      const targetFill = activeStats ? ACTIVITY_FILL[activeStats.activity] : '#facc15';
      const pulse = camera.pulsePhase ?? 0.5;
      const glowColor = activeStats?.activity === 'Tinggi' ? '#ef4444' : '#facc15';
      const innerPulseColor = activeStats?.activity === 'Tinggi' ? '#fca5a5' : '#fef08a';
      ctx.save();
      drawRegionPaths(ctx, activeGeo, project);

      ctx.globalAlpha = 0.30 + 0.70 * camera.highlightStrength;
      ctx.fillStyle = targetFill;
      ctx.fill();

      // Outer pulsing boundary wave
      ctx.globalAlpha = (0.18 + 0.28 * pulse) * camera.highlightStrength;
      ctx.lineWidth = Math.max(7, unit * (0.0085 + 0.008 * pulse));
      ctx.lineJoin = 'round';
      ctx.strokeStyle = glowColor;
      ctx.stroke();

      // Secondary luminous ring
      ctx.globalAlpha = (0.42 + 0.30 * pulse) * camera.highlightStrength;
      ctx.lineWidth = Math.max(4, unit * (0.0045 + 0.003 * pulse));
      ctx.strokeStyle = innerPulseColor;
      ctx.stroke();

      ctx.globalAlpha = 1;
      ctx.lineWidth = Math.max(2, unit * 0.0028);
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();

      ctx.lineWidth = Math.max(1, unit * 0.0012);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3) Draw bold serif region label(s) with crisp white halo (single focus OR all Tinggi regions on outro)
  if (focusCode) {
    const activeGeo = regions.find((r) => r.code === focusCode);
    const activeStats = statsMap.get(focusCode);
    if (activeGeo && camera.labelOpacity > 0.02) {
      let [lx, ly] = project(activeGeo.centroid[0], activeGeo.centroid[1]);
      const labelText = activeStats?.displayName || activeGeo.displayName;
      const labelSize = Math.round(Math.max(18, unit * 0.03));

      if (style.showHudOverlay) {
        lx = Math.max(width * 0.30, Math.min(width * 0.66, lx));
        ly = Math.max(height * 0.18, Math.min(height * 0.82, ly));
      } else {
        lx = Math.max(framePad + 70, Math.min(width - framePad - 70, lx));
        ly = Math.max(framePad + 30, Math.min(height - framePad - 30, ly));
      }

      ctx.save();
      ctx.globalAlpha = camera.labelOpacity;
      ctx.font = `700 ${labelSize}px ${serifFont}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.lineWidth = Math.max(5, labelSize * 0.24);
      ctx.strokeStyle = '#ffffff';
      ctx.strokeText(labelText, lx, ly);
      ctx.fillStyle = '#0f172a';
      ctx.fillText(labelText, lx, ly);
      ctx.restore();
    }
  } else if (isOverviewOutro) {
    const highRegions = summary.tableRegions.filter((r) => r.activity === 'Tinggi');
    if (highRegions.length > 0) {
      const labelSize = Math.round(Math.max(13, unit * 0.019));
      const placedLabels: { text: string; x: number; y: number }[] = [];

      const tableLeftEdge = framePad + innerW - Math.min(unit * 0.26, innerW * 0.27) - unit * 0.024;
      const leftSafeEdge = framePad + unit * 0.024 + Math.min(unit * 0.30, innerW * 0.31);

      ctx.save();
      ctx.font = `700 ${labelSize}px ${serifFont}`;

      for (const rStats of highRegions) {
        const geo = regions.find((r) => r.code === rStats.code);
        if (!geo) continue;
        let [lx, ly] = project(geo.centroid[0], geo.centroid[1]);
        const halfW = ctx.measureText(rStats.displayName).width / 2;
        if (style.showHudOverlay) {
          const minCenterX = Math.min(width * 0.5, leftSafeEdge + halfW + 10);
          const maxCenterX = Math.max(minCenterX, tableLeftEdge - halfW - 10);
          lx = Math.max(minCenterX, Math.min(maxCenterX, lx));
          ly = Math.max(height * 0.16, Math.min(height * 0.84, ly));
        } else {
          lx = Math.max(framePad + halfW + 10, Math.min(width - framePad - halfW - 10, lx));
          ly = Math.max(framePad + 28, Math.min(height - framePad - 28, ly));
        }
        placedLabels.push({ text: rStats.displayName, x: lx, y: ly });
      }

      // Gentle vertical de-confliction when neighboring Tinggi regions sit close together
      placedLabels.sort((a, b) => a.y - b.y);
      const minGapY = labelSize * 1.25;
      const minGapX = unit * 0.14;
      for (let i = 1; i < placedLabels.length; i++) {
        for (let j = 0; j < i; j++) {
          const dx = Math.abs(placedLabels[i].x - placedLabels[j].x);
          const dy = placedLabels[i].y - placedLabels[j].y;
          if (dx < minGapX && dy >= 0 && dy < minGapY) {
            placedLabels[i].y = placedLabels[j].y + minGapY;
          }
        }
      }

      ctx.globalAlpha = Math.max(0.88, camera.labelOpacity);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.lineWidth = Math.max(4, labelSize * 0.25);

      for (const lbl of placedLabels) {
        ctx.strokeStyle = '#ffffff';
        ctx.strokeText(lbl.text, lbl.x, lbl.y);
        ctx.fillStyle = '#0f172a';
        ctx.fillText(lbl.text, lbl.x, lbl.y);
      }
      ctx.restore();
    }
  }

  // 4) Draw BMKG Broadcast Infographic HUD Overlay
  if (style.showHudOverlay) {
    drawBroadcastHud(ctx, width, height, framePad, unit, summary, camera, focusCode, style, bmkgLogoImg, {
      serifFont,
      sansFont,
      monoFont,
    });
  }

  ctx.restore(); // end map interior clip

  // Outer coordinate border & degree ticks
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(framePad, framePad, innerW, innerH);

  const tickFontSize = Math.max(9, Math.round(unit * 0.013));
  ctx.font = `600 ${tickFontSize}px ${serifFont}`;
  ctx.fillStyle = '#0f172a';

  for (let lon = Math.ceil(visMinLon / lonStep) * lonStep; lon <= visMaxLon; lon += lonStep) {
    const [tx] = project(lon, visMinLat);
    if (tx < framePad + 16 || tx > framePad + innerW - 16) continue;
    const degLabel = `${Math.round(lon)}°`;
    ctx.beginPath();
    ctx.moveTo(tx, framePad);
    ctx.lineTo(tx, framePad - 4);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(degLabel, tx, framePad - 4);

    ctx.beginPath();
    ctx.moveTo(tx, framePad + innerH);
    ctx.lineTo(tx, framePad + innerH + 4);
    ctx.stroke();
    ctx.textBaseline = 'top';
    ctx.fillText(degLabel, tx, framePad + innerH + 4);
  }

  for (let lat = Math.ceil(visMinLat / latStep) * latStep; lat <= visMaxLat; lat += latStep) {
    const [, ty] = project(visMinLon, lat);
    if (ty < framePad + 14 || ty > framePad + innerH - 14) continue;
    const degLabel = `${Math.round(lat)}°`;
    ctx.beginPath();
    ctx.moveTo(framePad, ty);
    ctx.lineTo(framePad - 4, ty);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(degLabel, framePad - 5, ty);

    ctx.beginPath();
    ctx.moveTo(framePad + innerW, ty);
    ctx.lineTo(framePad + innerW + 4, ty);
    ctx.stroke();
  }

  ctx.restore();
}

function drawFooterContactIcons(
  ctx: CanvasRenderingContext2D,
  startX: number,
  maxRightX: number,
  centerY: number,
  unit: number,
  serifFont: string
) {
  const items = [
    { kind: 'phone' as const, label: '08116041730' },
    { kind: 'whatsapp' as const, label: '08116041720' },
    { kind: 'instagram' as const, label: 'stageof.deli.serdang' },
    { kind: 'globe' as const, label: 'bit.ly/BmkgDeliSerdang' },
    { kind: 'facebook' as const, label: 'Stasiun Geofisika Kelas I Deli Serdang' },
  ];

  const availW = Math.max(120, maxRightX - startX);
  let iconR = Math.max(3.5, unit * 0.0046);
  let textFontSize = Math.round(unit * 0.0110);
  const minGap = Math.max(4.5, unit * 0.0068);

  ctx.font = `700 ${textFontSize}px ${serifFont}`;
  let iconBoxW = iconR * 2;
  let textGap = Math.max(3.2, iconR * 0.74);
  let totalContentW = items.reduce(
    (sum, item) => sum + iconBoxW + textGap + ctx.measureText(item.label).width,
    0
  );

  // Auto-scale slightly if needed so all icons and text fit strictly inside maxRightX without overlap
  const requiredMinW = totalContentW + minGap * (items.length - 1);
  if (requiredMinW > availW) {
    const scale = Math.max(0.64, (availW - minGap * (items.length - 1)) / Math.max(1, totalContentW));
    iconR = Math.max(3.0, iconR * scale);
    textFontSize = Math.max(7.5, Math.round(textFontSize * scale));
    ctx.font = `700 ${textFontSize}px ${serifFont}`;
    iconBoxW = iconR * 2;
    textGap = Math.max(2.8, iconR * 0.7);
    totalContentW = items.reduce(
      (sum, item) => sum + iconBoxW + textGap + ctx.measureText(item.label).width,
      0
    );
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const rawGap = (availW - totalContentW) / (items.length - 1);
  const itemGap = Math.max(4, Math.min(unit * 0.020, rawGap));

  let cursorX = startX;

  for (const item of items) {
    const icx = cursorX + iconR;
    ctx.save();

    if (item.kind === 'phone') {
      // Classic landline telephone icon (handset + cradle base)
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.roundRect(icx - iconR * 0.85, centerY - iconR * 0.1, iconR * 1.7, iconR * 0.85, 1.5);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(icx, centerY - iconR * 0.05, iconR * 0.92, Math.PI * 1.1, Math.PI * 1.9);
      ctx.lineWidth = Math.max(1.3, iconR * 0.34);
      ctx.strokeStyle = '#0f172a';
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(icx, centerY + iconR * 0.32, iconR * 0.25, 0, Math.PI * 2);
      ctx.fill();
    } else if (item.kind === 'whatsapp') {
      // Green WhatsApp speech bubble + white receiver
      ctx.beginPath();
      ctx.arc(icx, centerY, iconR, 0, Math.PI * 2);
      ctx.fillStyle = '#22c55e';
      ctx.fill();
      ctx.lineWidth = Math.max(0.8, iconR * 0.18);
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      // Speech tail
      ctx.beginPath();
      ctx.moveTo(icx - iconR * 0.65, centerY + iconR * 0.55);
      ctx.lineTo(icx - iconR * 0.98, centerY + iconR * 0.98);
      ctx.lineTo(icx - iconR * 0.25, centerY + iconR * 0.85);
      ctx.closePath();
      ctx.fillStyle = '#22c55e';
      ctx.fill();
      // White phone handset inside
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.1, iconR * 0.28);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(icx + iconR * 0.15, centerY - iconR * 0.15, iconR * 0.48, Math.PI * 0.65, Math.PI * 1.35);
      ctx.stroke();
    } else if (item.kind === 'instagram') {
      // Instagram gradient rounded square + camera glyph
      const igGrad = ctx.createLinearGradient(icx - iconR, centerY + iconR, icx + iconR, centerY - iconR);
      igGrad.addColorStop(0, '#f59e0b');
      igGrad.addColorStop(0.5, '#ec4899');
      igGrad.addColorStop(1, '#7c3aed');
      ctx.fillStyle = igGrad;
      ctx.beginPath();
      ctx.roundRect(icx - iconR, centerY - iconR, iconR * 2, iconR * 2, Math.max(1.8, iconR * 0.42));
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(0.8, iconR * 0.16);
      ctx.beginPath();
      ctx.roundRect(icx - iconR * 0.62, centerY - iconR * 0.62, iconR * 1.24, iconR * 1.24, Math.max(1.2, iconR * 0.28));
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(icx, centerY, iconR * 0.30, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(icx + iconR * 0.38, centerY - iconR * 0.38, Math.max(0.7, iconR * 0.11), 0, Math.PI * 2);
      ctx.fill();
    } else if (item.kind === 'globe') {
      // Globe meridian & latitude lines
      ctx.beginPath();
      ctx.arc(icx, centerY, iconR, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = Math.max(0.75, iconR * 0.14);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(icx, centerY, iconR * 0.46, iconR, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(icx - iconR, centerY);
      ctx.lineTo(icx + iconR, centerY);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(icx - iconR * 0.85, centerY - iconR * 0.45);
      ctx.lineTo(icx + iconR * 0.85, centerY - iconR * 0.45);
      ctx.moveTo(icx - iconR * 0.85, centerY + iconR * 0.45);
      ctx.lineTo(icx + iconR * 0.85, centerY + iconR * 0.45);
      ctx.stroke();
    } else if (item.kind === 'facebook') {
      // Facebook square + bold f
      ctx.fillStyle = '#1d4ed8';
      ctx.beginPath();
      ctx.roundRect(icx - iconR, centerY - iconR, iconR * 2, iconR * 2, Math.max(1.5, iconR * 0.3));
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = Math.max(0.7, iconR * 0.14);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${Math.round(iconR * 1.55)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('f', icx + iconR * 0.08, centerY + iconR * 0.1);
    }
    ctx.restore();

    cursorX += iconBoxW + textGap;
    ctx.font = `700 ${textFontSize}px ${serifFont}`;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.label, cursorX, centerY);
    cursorX += ctx.measureText(item.label).width + itemGap;
  }
}

function drawBroadcastHud(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  framePad: number,
  unit: number,
  summary: SpatialDatasetSummary,
  camera: CameraEvaluation,
  focusCode: string | null,
  style: MapStyleConfig,
  bmkgLogoImg: HTMLImageElement | null | undefined,
  fonts: { serifFont: string; sansFont: string; monoFont: string }
) {
  const { serifFont, monoFont } = fonts;
  const innerW = width - framePad * 2;
  const innerH = height - framePad * 2;
  const padX = framePad + unit * 0.022;
  const hudAlpha = Math.max(0.15, Math.min(0.95, style.hudOpacity ?? 0.48));
  const darkPanelBg = `rgba(30, 36, 44, ${hudAlpha})`;
  const lightPanelBg = `rgba(255, 255, 255, ${hudAlpha})`;

  const activeStats = focusCode ? summary.tableRegions.find((r) => r.code === focusCode) ?? null : null;

  // --- TOP COBALT BANNER ---
  const bannerH = Math.round(innerH * 0.11);
  const bannerGrad = ctx.createLinearGradient(framePad, framePad, framePad + innerW, framePad);
  bannerGrad.addColorStop(0, `rgba(22, 60, 158, ${hudAlpha})`);
  bannerGrad.addColorStop(0.5, `rgba(30, 74, 184, ${hudAlpha})`);
  bannerGrad.addColorStop(1, `rgba(42, 92, 206, ${Math.max(0.15, hudAlpha - 0.03)})`);
  ctx.fillStyle = bannerGrad;
  ctx.fillRect(framePad, framePad, innerW, bannerH);

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.lineWidth = 1;
  ctx.strokeRect(framePad, framePad, innerW, bannerH);

  // Real BMKG Logo on top-left
  const logoH = bannerH * 0.78;
  const logoCx = padX + logoH * 0.44;
  drawBmkgLogo(ctx, logoCx, framePad + bannerH * 0.5, logoH, bmkgLogoImg);

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.55)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 1;

  const stationTextX = logoCx + logoH * 0.62;
  const stationFontSize = Math.round(unit * 0.0155);
  ctx.font = `700 ${stationFontSize}px ${serifFont}`;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const stationLines = style.stationTitle.split('|').map((s) => s.trim()).filter(Boolean);
  if (stationLines.length >= 2) {
    ctx.fillText(stationLines[0], stationTextX, framePad + bannerH * 0.36);
    ctx.fillText(stationLines[1], stationTextX, framePad + bannerH * 0.66);
  } else {
    ctx.fillText(style.stationTitle, stationTextX, framePad + bannerH * 0.5);
  }

  // Main title + period + area on center-right
  const titleCenterX = framePad + innerW * 0.64;
  ctx.textAlign = 'center';
  ctx.font = `800 ${Math.round(unit * 0.0225)}px ${serifFont}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(style.mainTitle, titleCenterX, framePad + bannerH * 0.28);

  ctx.font = `700 ${Math.round(unit * 0.014)}px ${serifFont}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(style.periodText || summary.periodLabel, titleCenterX, framePad + bannerH * 0.56);
  ctx.fillText(style.areaSubtitle || summary.areaLabel, titleCenterX, framePad + bannerH * 0.80);
  ctx.restore();

  // --- LEFT COLUMN: Centered Narrative Box + Single TOTAL CG Card + Single-Series Chart ---
  const leftX = framePad + unit * 0.024;
  const narrativeW = Math.min(unit * 0.30, innerW * 0.31);
  const narrativeY = framePad + bannerH + unit * 0.024;
  const narrativeH = Math.round(unit * 0.168);

  const isLightNarrative = !activeStats;
  ctx.fillStyle = isLightNarrative ? lightPanelBg : darkPanelBg;
  ctx.fillRect(leftX, narrativeY, narrativeW, narrativeH);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(leftX, narrativeY, narrativeW, narrativeH);

  const narPadX = unit * 0.014;
  const narFontSize = Math.round(unit * 0.0124);
  const narLineH = Math.round(narFontSize * 1.40);
  const narPeriod = (style.periodText || summary.periodLabel).replace(/^PERIODE\s+/i, '');

  if (activeStats) {
    const sevWord = activeStats.activity.toLowerCase();
    const sevColor = ACTIVITY_DARK_BG_TEXT[activeStats.activity];
    const peakPrefix = summary.bucketMode === 'daily' ? 'Puncak sambaran tanggal ' : 'Puncak sambaran pukul ';
    drawCenteredWrappedText(
      ctx,
      [
        { text: `Selama ${narPeriod}, aktivitas petir di `, color: '#f8fafc' },
        { text: activeStats.displayName, color: sevColor, bold: true },
        { text: ' berada pada tingkat ', color: '#f8fafc' },
        { text: `${sevWord}. `, color: sevColor, bold: true },
        { text: peakPrefix, color: '#f8fafc' },
        { text: activeStats.peakBucketLabel, color: sevColor, bold: true },
        { text: ' sebanyak ', color: '#f8fafc' },
        { text: String(activeStats.peakBucketCount), color: sevColor, bold: true },
        { text: ' sambaran.', color: '#f8fafc' },
      ],
      leftX,
      narrativeY,
      narrativeW,
      narrativeH,
      narPadX,
      narLineH,
      narFontSize,
      serifFont
    );
  } else if (camera.phase === 'overview-outro') {
    drawCenteredWrappedText(
      ctx,
      [
        { text: 'Jumlah kabupaten / kota dengan aktivitas petir ', color: '#0f172a' },
        { text: 'tinggi ', color: '#dc2626', bold: true },
        { text: `di Sumatera Utara sebanyak `, color: '#0f172a' },
        { text: String(summary.highCount), color: '#dc2626', bold: true },
        { text: ' wilayah.', color: '#0f172a' },
      ],
      leftX,
      narrativeY,
      narrativeW,
      narrativeH,
      narPadX,
      narLineH,
      narFontSize,
      serifFont
    );
  } else {
    drawCenteredWrappedText(
      ctx,
      [
        { text: 'Himbauan untuk masyarakat di wilayah dengan tingkat aktivitas petir ', color: '#0f172a' },
        { text: 'tinggi ', color: '#dc2626', bold: true },
        { text: 'dan ', color: '#0f172a' },
        { text: 'sedang ', color: '#ca8a04', bold: true },
        { text: 'untuk meningkatkan kewaspadaan saat berada di luar ruangan atau dekat tower listrik.', color: '#0f172a' },
      ],
      leftX,
      narrativeY,
      narrativeW,
      narrativeH,
      narPadX,
      narLineH,
      narFontSize,
      serifFont
    );
  }

  // Single Dark Stat Card: TOTAL CG ONLY
  const cardW = Math.round(unit * 0.142);
  const cardH = Math.round(unit * 0.082);
  const cardY = narrativeY + narrativeH + unit * 0.024;
  const displayTotal = activeStats ? activeStats.totalCount : summary.totalCount;

  ctx.fillStyle = darkPanelBg;
  ctx.fillRect(leftX, cardY, cardW, cardH);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
  ctx.lineWidth = 1.3;
  ctx.strokeRect(leftX, cardY, cardW, cardH);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = `700 ${Math.round(unit * 0.0135)}px ${serifFont}`;
  ctx.fillStyle = '#f1f5f9';
  ctx.fillText('TOTAL CG', leftX + cardW / 2, cardY + cardH * 0.16);

  ctx.font = `700 ${Math.round(unit * 0.029)}px ${monoFont}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(displayTotal.toLocaleString('id-ID'), leftX + cardW / 2, cardY + cardH * 0.45);

  const footerTotalH = Math.round(unit * 0.108);
  const chartBottomY = framePad + innerH - footerTotalH - unit * 0.016;

  // --- RIGHT COLUMN: KETERANGAN Table + Gradient Legend ---
  const rightW = Math.min(unit * 0.26, innerW * 0.27);
  const rightX = framePad + innerW - rightW - unit * 0.024;
  const legendH = Math.round(unit * 0.086);
  const legendY = chartBottomY - legendH;
  const tableY = framePad + bannerH + unit * 0.018;
  const maxTableH = Math.max(unit * 0.28, legendY - tableY - unit * 0.012);

  const tableRows = summary.tableRegions;
  const headH = Math.round(unit * 0.042);
  const availBodyH = maxTableH - headH;
  const tRowH = tableRows.length > 0 ? Math.min(Math.round(unit * 0.020), availBodyH / tableRows.length) : 16;
  const actualTableH = headH + tableRows.length * tRowH;

  ctx.fillStyle = darkPanelBg;
  ctx.fillRect(rightX, tableY, rightW, actualTableH);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(rightX, tableY, rightW, actualTableH);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(unit * 0.013)}px ${serifFont}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText('KETERANGAN', rightX + rightW / 2, tableY + headH * 0.30);

  ctx.beginPath();
  ctx.moveTo(rightX, tableY + headH * 0.56);
  ctx.lineTo(rightX + rightW, tableY + headH * 0.56);
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 0.8;
  ctx.stroke();

  const splitX = rightX + rightW * 0.69;
  ctx.font = `700 ${Math.round(unit * 0.011)}px ${serifFont}`;
  ctx.fillText('Kab/Kota', rightX + (splitX - rightX) / 2, tableY + headH * 0.78);
  ctx.fillText('Aktivitas', splitX + (rightX + rightW - splitX) / 2, tableY + headH * 0.78);

  const rowFontSize = Math.max(8, Math.min(12.5, tRowH * 0.73));
  for (let i = 0; i < tableRows.length; i++) {
    const r = tableRows[i];
    const ry = tableY + headH + i * tRowH;
    const isFocusedRow = focusCode === r.code;
    const isOverviewMode = !focusCode;

    if (isFocusedRow) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.95, hudAlpha + 0.42);
      ctx.fillStyle = ACTIVITY_SOLID[r.activity];
      ctx.fillRect(rightX + 1, ry, rightW - 2, tRowH);
      ctx.restore();
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(rightX + 1, ry, rightW - 2, tRowH);
    } else if (isOverviewMode) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.88, hudAlpha + 0.30);
      ctx.fillStyle = ACTIVITY_SOLID[r.activity];
      ctx.fillRect(rightX + 1, ry, rightW - 2, tRowH);
      ctx.restore();
    }

    const darkText = isFocusedRow || isOverviewMode;
    ctx.font = `${isFocusedRow ? '800' : '600'} ${rowFontSize}px ${serifFont}`;
    ctx.fillStyle = darkText ? '#0f172a' : '#f8fafc';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    let nameStr = r.displayName;
    const maxNameW = splitX - rightX - 10;
    while (ctx.measureText(nameStr).width > maxNameW && nameStr.length > 4) {
      nameStr = `${nameStr.slice(0, -2)}…`;
    }
    ctx.fillText(nameStr, rightX + 6, ry + tRowH / 2);

    ctx.textAlign = 'center';
    ctx.fillText(r.activity, splitX + (rightX + rightW - splitX) / 2, ry + tRowH / 2);
  }

  // Gradient Legend Card
  ctx.fillStyle = darkPanelBg;
  ctx.fillRect(rightX, legendY, rightW, legendH);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
  ctx.lineWidth = 1.3;
  ctx.strokeRect(rightX, legendY, rightW, legendH);

  const barX = rightX + rightW * 0.08;
  const barW = rightW * 0.84;
  const barY = legendY + legendH * 0.16;
  const barH = legendH * 0.24;

  const legGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  legGrad.addColorStop(0, '#16a34a');
  legGrad.addColorStop(0.5, '#facc15');
  legGrad.addColorStop(1, '#dc2626');
  ctx.fillStyle = legGrad;
  ctx.fillRect(barX, barY, barW, barH);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1;
  ctx.strokeRect(barX, barY, barW, barH);

  ctx.font = `600 ${Math.round(unit * 0.0112)}px ${serifFont}`;
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('Rendah', barX + barW * 0.16, barY + barH + 4);
  ctx.fillText('Sedang', barX + barW * 0.5, barY + barH + 4);
  ctx.fillText('Tinggi', barX + barW * 0.84, barY + barH + 4);

  ctx.font = `700 ${Math.round(unit * 0.012)}px ${serifFont}`;
  ctx.fillText('Tingkat Aktivitas Petir', rightX + rightW / 2, legendY + legendH * 0.72);

  // --- BOTTOM FOOTER BANNER ---
  const footBoxX = framePad + unit * 0.024;
  const footBoxW = innerW - unit * 0.048;
  const copyH = Math.round(unit * 0.022);
  const footBoxH = footerTotalH - copyH - unit * 0.004;
  const footBoxY = framePad + innerH - copyH - footBoxH;
  const footTextX = footBoxX + unit * 0.014;

  const footGrad = ctx.createLinearGradient(footBoxX, footBoxY, footBoxX + footBoxW, footBoxY);
  footGrad.addColorStop(0, `rgba(22, 60, 158, ${hudAlpha})`);
  footGrad.addColorStop(0.5, `rgba(30, 74, 184, ${hudAlpha})`);
  footGrad.addColorStop(1, `rgba(42, 92, 206, ${Math.max(0.15, hudAlpha - 0.03)})`);
  ctx.fillStyle = footGrad;
  ctx.fillRect(footBoxX, footBoxY, footBoxW, footBoxH);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(footBoxX, footBoxY, footBoxW, footBoxH);

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.55)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 1;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `700 ${Math.round(unit * 0.0148)}px ${serifFont}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(style.footerStationName, footTextX, footBoxY + footBoxH * 0.10);

  ctx.font = `700 ${Math.round(unit * 0.0098)}px ${serifFont}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(style.footerAddress, footTextX, footBoxY + footBoxH * 0.34);

  ctx.font = `600 ${Math.round(unit * 0.0102)}px ${serifFont}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(style.footerEmail, footTextX, footBoxY + footBoxH * 0.51);

  drawFooterContactIcons(
    ctx,
    footTextX,
    footBoxX + footBoxW - unit * 0.014,
    footBoxY + footBoxH * 0.78,
    unit,
    serifFont
  );
  ctx.restore();

  // Copyright strip below blue box (2026)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(unit * 0.0108)}px ${serifFont}`;
  ctx.fillStyle = '#0f172a';
  ctx.fillText(style.footerCopyright, footBoxX + unit * 0.004, framePad + innerH - copyH * 0.45);
}
