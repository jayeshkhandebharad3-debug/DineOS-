import QRCode from 'qrcode';
import { printHtmlViaHiddenIframe } from './billPrint';

export type QrCardThemeId = 'classic_navy' | 'royal_burgundy' | 'warm_gold' | 'minimal_slate';

export interface QrCardTheme {
  id: QrCardThemeId;
  label: string;
  headerBg: string;
  headerText: string;
  accent: string;
  cardBg: string;
  border: string;
  badgeBg: string;
  badgeText: string;
  subtitleText: string;
}

export const QR_CARD_THEMES: Record<QrCardThemeId, QrCardTheme> = {
  classic_navy: {
    id: 'classic_navy',
    label: 'Classic Navy',
    headerBg: '#0B1933',
    headerText: '#FFFFFF',
    accent: '#C6A15B',
    cardBg: '#FFFFFF',
    border: '#CBD5E1',
    badgeBg: '#0B1933',
    badgeText: '#FFFFFF',
    subtitleText: '#475569',
  },
  royal_burgundy: {
    id: 'royal_burgundy',
    label: 'Royal Burgundy',
    headerBg: '#6B1D2A',
    headerText: '#FBF7F0',
    accent: '#E5C784',
    cardBg: '#FFFDFA',
    border: '#D9C5A3',
    badgeBg: '#6B1D2A',
    badgeText: '#FBF7F0',
    subtitleText: '#57534E',
  },
  warm_gold: {
    id: 'warm_gold',
    label: 'Warm Espresso Gold',
    headerBg: '#1C1715',
    headerText: '#FBF7F0',
    accent: '#C6A15B',
    cardBg: '#FFFFFF',
    border: '#D6CFC5',
    badgeBg: '#1C1715',
    badgeText: '#E5C784',
    subtitleText: '#57534E',
  },
  minimal_slate: {
    id: 'minimal_slate',
    label: 'Minimal Slate',
    headerBg: '#0F172A',
    headerText: '#FFFFFF',
    accent: '#0EA5E9',
    cardBg: '#FFFFFF',
    border: '#E2E8F0',
    badgeBg: '#0F172A',
    badgeText: '#FFFFFF',
    subtitleText: '#475569',
  },
};

export interface BrandedQrOptions {
  url: string;
  restaurantName: string;
  tableNumber: string;
  section?: string;
  themeId?: QrCardThemeId;
  logoUrl?: string;
  showCenterBadge?: boolean;
  tagline?: string;
}

function getHotelMonogram(name: string): string {
  const words = (name || 'DO')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return (words[0] || 'DO').slice(0, 2).toUpperCase();
}

function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Generates a high-contrast branded Table Standee QR canvas (900x1260px) using
 * QR Error Correction Level 'H' (30% recovery) and generous quiet-zone padding
 * so scanning stays fast and reliable across Android & iOS cameras.
 */
export async function renderBrandedTableQrCanvas(
  options: BrandedQrOptions
): Promise<HTMLCanvasElement> {
  const theme = QR_CARD_THEMES[options.themeId || 'classic_navy'] || QR_CARD_THEMES.classic_navy;
  const width = 900;
  const height = 1260;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  // Card background & outer border
  ctx.fillStyle = theme.cardBg;
  ctx.fillRect(0, 0, width, height);

  drawRoundedRect(ctx, 24, 24, width - 48, height - 48, 36);
  ctx.fillStyle = theme.cardBg;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = theme.border;
  ctx.stroke();

  // Top Header Banner
  ctx.save();
  drawRoundedRect(ctx, 24, 24, width - 48, 224, 36);
  ctx.clip();
  ctx.fillStyle = theme.headerBg;
  ctx.fillRect(24, 24, width - 48, 224);
  // Accent stripe at bottom of header
  ctx.fillStyle = theme.accent;
  ctx.fillRect(24, 236, width - 48, 12);
  ctx.restore();

  // Restaurant Name in Header
  ctx.fillStyle = theme.accent;
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('DIGITAL MENU & TABLE ORDERING', width / 2, 92);

  ctx.fillStyle = theme.headerText;
  const nameText = (options.restaurantName || 'DineOS Restaurant').trim();
  const titleFontSize = nameText.length > 26 ? 38 : nameText.length > 18 ? 44 : 52;
  ctx.font = `800 ${titleFontSize}px Georgia, serif`;
  ctx.fillText(nameText.slice(0, 38), width / 2, 162);

  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.font = '500 24px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    options.tagline || 'Scan with your phone camera to browse menu & order',
    width / 2,
    208
  );

  // Pure white QR container with generous quiet zone
  const qrSize = 560;
  const qrBoxSize = 620;
  const qrBoxX = (width - qrBoxSize) / 2;
  const qrBoxY = 292;

  drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 28);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = theme.border;
  ctx.stroke();

  // Render high-contrast Level 'H' QR onto offscreen canvas
  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, options.url, {
    width: qrSize,
    margin: 4,
    errorCorrectionLevel: 'H',
    color: {
      dark: '#111827',
      light: '#FFFFFF',
    },
  });

  const qrX = (width - qrSize) / 2;
  const qrY = qrBoxY + (qrBoxSize - qrSize) / 2;
  ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);

  // Optional center hotel logo or monogram (strictly <= 16% of QR width with crisp white ring)
  if (options.showCenterBadge !== false) {
    const badgeSize = Math.round(qrSize * 0.16); // ~90px inside 560px QR (safe for H ECC)
    const centerX = qrX + qrSize / 2;
    const centerY = qrY + qrSize / 2;
    const outerRadius = badgeSize / 2 + 10;

    // White quiet ring around center badge
    ctx.beginPath();
    ctx.arc(centerX, centerY, outerRadius, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    const logoImg = options.logoUrl ? await loadImageSafe(options.logoUrl) : null;
    if (logoImg) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(centerX, centerY, badgeSize / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(logoImg, centerX - badgeSize / 2, centerY - badgeSize / 2, badgeSize, badgeSize);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(centerX, centerY, badgeSize / 2, 0, Math.PI * 2);
      ctx.fillStyle = theme.headerBg;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = theme.accent;
      ctx.stroke();

      ctx.fillStyle = theme.headerText;
      ctx.font = '800 32px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(getHotelMonogram(nameText), centerX, centerY + 2);
      ctx.textBaseline = 'alphabetic';
    }
  }

  // Bold Table Number Pill / Plate
  const badgeW = 420;
  const badgeH = 92;
  const badgeX = (width - badgeW) / 2;
  const badgeY = 958;
  drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 20);
  ctx.fillStyle = theme.badgeBg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = theme.accent;
  ctx.stroke();

  ctx.fillStyle = theme.badgeText;
  ctx.font = '800 44px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`TABLE ${options.tableNumber.toUpperCase()}`, width / 2, badgeY + 60);

  // Section & Instructions
  ctx.fillStyle = theme.subtitleText;
  ctx.font = '600 24px system-ui, -apple-system, sans-serif';
  const subline = options.section
    ? `${options.section} · Instant Ordering · No App Needed`
    : 'Instant Ordering · Call Waiter · Digital Bill';
  ctx.fillText(subline.slice(0, 56), width / 2, 1106);

  // Subtle divider & footer
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(140, 1146);
  ctx.lineTo(width - 140, 1146);
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = '600 20px system-ui, -apple-system, sans-serif';
  ctx.fillText('Powered by DineOS Smart Dining', width / 2, 1192);

  return canvas;
}

export async function generateBrandedQrPngDataUrl(options: BrandedQrOptions): Promise<string> {
  const canvas = await renderBrandedTableQrCanvas(options);
  return canvas.toDataURL('image/png');
}

function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Pure TypeScript PDF 1.4 builder that wraps a high-DPI JPEG data URL into a valid
 * standalone print-ready PDF (A6 portrait 297.6 x 419.5 pt, ~300 DPI) without extra npm packages.
 */
export function buildStandalonePdfFromJpegDataUrl(
  jpegDataUrl: string,
  pixelWidth: number,
  pixelHeight: number
): Uint8Array {
  const match = jpegDataUrl.match(/^data:image\/jpe?g;base64,(.+)$/i);
  if (!match) {
    throw new Error('Expected a valid JPEG data URL for PDF generation.');
  }
  const jpegBytes = base64ToUint8Array(match[1]);
  const encoder = new TextEncoder();

  // Print-ready A6 standee page (105mm x 148mm = 297.64pt x 419.53pt)
  const pageW = 297.64;
  const pageH = 419.53;
  const margin = 12;
  const availW = pageW - margin * 2;
  const availH = pageH - margin * 2;
  const scale = Math.min(availW / pixelWidth, availH / pixelHeight);
  const drawW = (pixelWidth * scale).toFixed(2);
  const drawH = (pixelHeight * scale).toFixed(2);
  const drawX = ((pageW - Number(drawW)) / 2).toFixed(2);
  const drawY = ((pageH - Number(drawH)) / 2).toFixed(2);

  const contentStream = `q\n${drawW} 0 0 ${drawH} ${drawX} ${drawY} cm\n/Im0 Do\nQ\n`;
  const contentBytes = encoder.encode(contentStream);

  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteLength = 0;

  const pushBytes = (arr: Uint8Array) => {
    chunks.push(arr);
    byteLength += arr.length;
  };
  const pushText = (str: string) => pushBytes(encoder.encode(str));

  pushText('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  // Obj 1: Catalog
  offsets.push(byteLength);
  pushText('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  offsets.push(byteLength);
  pushText('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // Obj 3: Page
  offsets.push(byteLength);
  pushText(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // Obj 4: JPEG Image XObject
  offsets.push(byteLength);
  pushText(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushText('\nendstream\nendobj\n');

  // Obj 5: Page Content Stream
  offsets.push(byteLength);
  pushText(`5 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
  pushBytes(contentBytes);
  pushText('endstream\nendobj\n');

  // Cross-reference table
  const xrefStart = byteLength;
  pushText(`xref\n0 ${offsets.length}\n`);
  pushText('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i++) {
    pushText(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  pushText(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  );

  const pdf = new Uint8Array(byteLength);
  let cursor = 0;
  for (const chunk of chunks) {
    pdf.set(chunk, cursor);
    cursor += chunk.length;
  }
  return pdf;
}

export async function downloadBrandedQrPng(options: BrandedQrOptions, fileName: string): Promise<void> {
  const dataUrl = await generateBrandedQrPngDataUrl(options);
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${fileName}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function downloadBrandedQrPdf(options: BrandedQrOptions, fileName: string): Promise<void> {
  const canvas = await renderBrandedTableQrCanvas(options);
  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.95);
  const pdfBytes = buildStandalonePdfFromJpegDataUrl(jpegDataUrl, canvas.width, canvas.height);
  const blob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${fileName}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function printBrandedQrStandees(
  cards: Array<BrandedQrOptions>
): Promise<boolean> {
  const images = await Promise.all(
    cards.map(async (c) => ({
      tableNumber: c.tableNumber,
      dataUrl: await generateBrandedQrPngDataUrl(c),
    }))
  );

  const cardsHtml = images
    .map(
      (img) => `
      <div class="standee-card">
        <img src="${img.dataUrl}" alt="Table ${img.tableNumber} QR Standee" />
      </div>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>DineOS Branded Table QR Standees</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; background: #fff; }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 8mm;
    }
    .standee-card {
      break-inside: avoid;
      page-break-inside: avoid;
      border: 1px dashed #cbd5e1;
      padding: 4mm;
      text-align: center;
    }
    .standee-card img {
      width: 100%;
      max-width: 88mm;
      height: auto;
      display: block;
      margin: 0 auto;
    }
  </style>
</head>
<body>
  <div class="grid">${cardsHtml}</div>
</body>
</html>`;

  return printHtmlViaHiddenIframe(html);
}
