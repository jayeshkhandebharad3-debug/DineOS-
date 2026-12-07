import { formatInr, formatIstDateTime } from './domainLogic';
import type { BillRecord, Restaurant } from '../types/domain';

export type BillPrintFormat = '58mm' | '80mm' | 'a4';

function escapeHtml(value: string | number | undefined | null): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function padRight(text: string, width: number): string {
  const s = text.slice(0, width);
  return s + ' '.repeat(Math.max(0, width - s.length));
}

function padLeft(text: string, width: number): string {
  const s = text.slice(0, width);
  return ' '.repeat(Math.max(0, width - s.length)) + s;
}

function centerLine(text: string, width: number): string {
  const s = text.trim().slice(0, width);
  const leftPad = Math.max(0, Math.floor((width - s.length) / 2));
  return ' '.repeat(leftPad) + s;
}

function twoColLine(left: string, right: string, width: number): string {
  const r = right.slice(0, Math.floor(width * 0.45));
  const maxLeft = Math.max(4, width - r.length - 1);
  return `${padRight(left, maxLeft)} ${padLeft(r, width - maxLeft - 1)}`;
}

/**
 * Generates a clearly marked, non-persisted sample bill for printer alignment testing.
 * Printing a test receipt never creates or duplicates any real bill in the database.
 */
export function buildTestPrintBill(restaurant: Pick<
  Restaurant,
  | 'tenantId'
  | 'name'
  | 'address'
  | 'city'
  | 'phone'
  | 'gstin'
  | 'cgstPct'
  | 'sgstPct'
  | 'serviceChargePct'
  | 'upiId'
>): BillRecord {
  const nowIso = new Date().toISOString();
  const subtotal = 420;
  const cgst = Math.round((subtotal * restaurant.cgstPct) / 100 * 100) / 100;
  const sgst = Math.round((subtotal * restaurant.sgstPct) / 100 * 100) / 100;
  const service = Math.round((subtotal * restaurant.serviceChargePct) / 100 * 100) / 100;
  const total = Math.round((subtotal + cgst + sgst + service) * 100) / 100;

  return {
    id: 'test_print_sample',
    billNumber: 'TEST-PRINT-0001',
    tenantId: restaurant.tenantId,
    ownerUid: 'test',
    memberUids: [],
    orderId: 'test_order',
    orderNumber: 'TEST-ORD',
    tableId: 'test_table',
    tableNumber: 'T1',
    restaurantName: restaurant.name,
    restaurantAddress: restaurant.address,
    restaurantCity: restaurant.city,
    restaurantPhone: restaurant.phone,
    restaurantGstin: restaurant.gstin,
    customerName: 'Printer Test Guest',
    items: [
      {
        menuItemId: 'sample_1',
        name: 'Paneer Butter Masala',
        dietaryType: 'veg',
        addonNames: [],
        quantity: 1,
        unitPriceInr: 280,
        lineTotalInr: 280,
        prepStatus: 'Served',
      },
      {
        menuItemId: 'sample_2',
        name: 'Butter Naan',
        dietaryType: 'veg',
        addonNames: [],
        quantity: 2,
        unitPriceInr: 70,
        lineTotalInr: 140,
        prepStatus: 'Served',
      },
    ],
    subtotalInr: subtotal,
    discountInr: 0,
    cgstPct: restaurant.cgstPct,
    sgstPct: restaurant.sgstPct,
    serviceChargePct: restaurant.serviceChargePct,
    cgstInr: cgst,
    sgstInr: sgst,
    serviceChargeInr: service,
    grandTotalInr: total,
    paymentStatus: 'Unpaid',
    upiIdSnapshot: restaurant.upiId,
    generatedAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

/**
 * Formats a clean column-aligned thermal text receipt (32 cols for 58mm, 48 cols for 80mm).
 */
export function buildEscPosReceiptText(
  bill: BillRecord,
  paperWidth: '58mm' | '80mm' = '80mm'
): string {
  const cols = paperWidth === '58mm' ? 32 : 48;
  const divider = '-'.repeat(cols);
  const doubleDivider = '='.repeat(cols);
  const lines: string[] = [];

  if (bill.id === 'test_print_sample') {
    lines.push(centerLine('*** TEST PRINT RECEIPT ***', cols));
  }
  lines.push(centerLine(bill.restaurantName.toUpperCase(), cols));
  if (bill.restaurantAddress) {
    lines.push(centerLine(`${bill.restaurantAddress}, ${bill.restaurantCity}`, cols));
  }
  if (bill.restaurantPhone) {
    lines.push(centerLine(`Tel: ${bill.restaurantPhone}`, cols));
  }
  if (bill.restaurantGstin) {
    lines.push(centerLine(`GSTIN: ${bill.restaurantGstin}`, cols));
  }
  lines.push(doubleDivider);
  lines.push(twoColLine(`Bill: ${bill.billNumber}`, `Table ${bill.tableNumber}`, cols));
  lines.push(twoColLine(`Order: ${bill.orderNumber}`, formatIstDateTime(bill.generatedAtIso), cols));
  lines.push(`Guest: ${bill.customerName}`);
  lines.push(divider);
  lines.push(twoColLine('ITEM (QTY x RATE)', 'AMOUNT', cols));
  lines.push(divider);

  for (const item of bill.items) {
    const title = item.variantName ? `${item.name} (${item.variantName})` : item.name;
    const priceLabel = `Rs.${item.lineTotalInr.toFixed(2)}`;
    lines.push(twoColLine(title, priceLabel, cols));
    lines.push(`  ${item.quantity} x Rs.${item.unitPriceInr.toFixed(2)}`);
  }

  lines.push(divider);
  lines.push(twoColLine('Subtotal', `Rs.${bill.subtotalInr.toFixed(2)}`, cols));
  if (bill.discountInr > 0) {
    lines.push(twoColLine('Discount', `-Rs.${bill.discountInr.toFixed(2)}`, cols));
  }
  if (bill.cgstInr > 0) {
    lines.push(twoColLine(`CGST (${bill.cgstPct}%)`, `Rs.${bill.cgstInr.toFixed(2)}`, cols));
  }
  if (bill.sgstInr > 0) {
    lines.push(twoColLine(`SGST (${bill.sgstPct}%)`, `Rs.${bill.sgstInr.toFixed(2)}`, cols));
  }
  if (bill.serviceChargeInr > 0) {
    lines.push(
      twoColLine(`Service (${bill.serviceChargePct}%)`, `Rs.${bill.serviceChargeInr.toFixed(2)}`, cols)
    );
  }
  lines.push(doubleDivider);
  lines.push(twoColLine('GRAND TOTAL', `Rs.${bill.grandTotalInr.toFixed(2)}`, cols));
  lines.push(doubleDivider);
  lines.push(twoColLine('Payment Status', bill.paymentStatus.toUpperCase(), cols));
  if (bill.paymentMethod && bill.paymentMethod !== 'Unassigned') {
    lines.push(twoColLine('Method', bill.paymentMethod, cols));
  }
  if (bill.paymentReference || bill.customerSubmittedUtr) {
    lines.push(`Ref/UTR: ${bill.paymentReference || bill.customerSubmittedUtr}`);
  }
  if (bill.upiIdSnapshot && bill.paymentStatus !== 'Paid') {
    lines.push(divider);
    lines.push(centerLine(`UPI ID: ${bill.upiIdSnapshot}`, cols));
  }
  lines.push(divider);
  lines.push(centerLine('Thank you for dining with us!', cols));
  lines.push(centerLine('Powered by DineOS', cols));
  lines.push('\n\n');

  return lines.join('\n');
}

/**
 * Wraps the thermal receipt text with standard ESC/POS init + paper-cut bytes
 * for restaurants using USB/Bluetooth ESC/POS bridges (e.g. RawBT on Android, QZ Tray on desktop).
 */
export function buildEscPosPayloadBytes(
  bill: BillRecord,
  paperWidth: '58mm' | '80mm' = '80mm'
): Uint8Array {
  const text = buildEscPosReceiptText(bill, paperWidth);
  const encoder = new TextEncoder();
  const initCmd = new Uint8Array([0x1b, 0x40]); // ESC @ Initialize
  const body = encoder.encode(text);
  const cutCmd = new Uint8Array([0x1d, 0x56, 0x41, 0x03]); // GS V A 3 Partial Cut

  const out = new Uint8Array(initCmd.length + body.length + cutCmd.length);
  out.set(initCmd, 0);
  out.set(body, initCmd.length);
  out.set(cutCmd, initCmd.length + body.length);
  return out;
}

/**
 * Builds clean, self-contained HTML for 58mm thermal, 80mm thermal, or A4 standard printing.
 * All dynamic fields are strictly HTML-escaped.
 */
export function buildPrintableBillHtml(
  bill: BillRecord,
  format: BillPrintFormat,
  options?: { qrDataUrl?: string }
): string {
  const isThermal = format === '58mm' || format === '80mm';
  const pageSizeCss =
    format === '58mm' ? '58mm auto' : format === '80mm' ? '80mm auto' : 'A4 portrait';
  const bodyWidthCss = format === '58mm' ? '54mm' : format === '80mm' ? '74mm' : '186mm';
  const baseFontPx = format === '58mm' ? '10px' : format === '80mm' ? '11.5px' : '13px';

  const itemsRows = bill.items
    .map(
      (line) => `
      <tr>
        <td class="item-col">
          <div class="item-name">${escapeHtml(line.name)}${
            line.variantName ? ` <span class="muted">(${escapeHtml(line.variantName)})</span>` : ''
          }</div>
          ${
            line.addonNames.length > 0
              ? `<div class="muted small">+ ${escapeHtml(line.addonNames.join(', '))}</div>`
              : ''
          }
          ${isThermal ? `<div class="muted small">${line.quantity} × ${escapeHtml(formatInr(line.unitPriceInr))}</div>` : ''}
        </td>
        ${!isThermal ? `<td class="num">${line.quantity}</td><td class="num">${escapeHtml(formatInr(line.unitPriceInr))}</td>` : `<td class="num">${line.quantity}</td>`}
        <td class="num bold">${escapeHtml(formatInr(line.lineTotalInr))}</td>
      </tr>`
    )
    .join('');

  const safeQrHtml =
    options?.qrDataUrl && options.qrDataUrl.startsWith('data:image/') && bill.paymentStatus !== 'Paid'
      ? `<div class="qr-box">
          <img src="${escapeHtml(options.qrDataUrl)}" alt="UPI Payment QR" />
          <div class="small muted">Scan &amp; Pay ${escapeHtml(formatInr(bill.grandTotalInr))} via UPI</div>
          ${bill.upiIdSnapshot ? `<div class="mono small">${escapeHtml(bill.upiIdSnapshot)}</div>` : ''}
        </div>`
      : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(bill.billNumber)} — ${escapeHtml(bill.restaurantName)}</title>
  <style>
    @page { size: ${pageSizeCss}; margin: ${isThermal ? '2mm' : '12mm'}; }
    * { box-sizing: border-box; }
    body {
      margin: 0 auto;
      padding: ${isThermal ? '2mm 1mm' : '4mm'};
      width: ${bodyWidthCss};
      color: #111827;
      background: #ffffff;
      font-family: ${isThermal ? "'Courier New', Courier, monospace" : "system-ui, -apple-system, 'Segoe UI', sans-serif"};
      font-size: ${baseFontPx};
      line-height: 1.4;
    }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .mono { font-family: 'Courier New', Courier, monospace; }
    .muted { color: #4b5563; }
    .small { font-size: ${format === '58mm' ? '8.5px' : '10px'}; }
    .title { font-size: ${format === '58mm' ? '13px' : format === '80mm' ? '15px' : '22px'}; font-weight: 800; letter-spacing: 0.02em; }
    .test-badge {
      border: 1px dashed #111827;
      padding: 3px 6px;
      margin-bottom: 6px;
      font-weight: 700;
      text-align: center;
      font-size: 10px;
    }
    .hr { border-top: 1px dashed #374151; margin: 8px 0; }
    .hr-solid { border-top: 1.5px solid #111827; margin: 8px 0; }
    .meta-grid { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; }
    th { text-align: left; border-bottom: 1px solid #111827; padding: 4px 2px; font-weight: 700; }
    td { padding: 4px 2px; vertical-align: top; border-bottom: 1px dotted #d1d5db; }
    th.num, td.num { text-align: right; white-space: nowrap; }
    .totals { margin-top: 6px; width: 100%; }
    .totals-row { display: flex; justify-content: space-between; padding: 2px 0; }
    .grand-row {
      display: flex;
      justify-content: space-between;
      font-weight: 800;
      font-size: ${format === '58mm' ? '12.5px' : format === '80mm' ? '14px' : '17px'};
      padding: 6px 0;
      border-top: 1.5px solid #111827;
      border-bottom: 1.5px solid #111827;
      margin-top: 4px;
    }
    .status-line {
      margin-top: 8px;
      padding: 5px 8px;
      border: 1px solid #111827;
      display: flex;
      justify-content: space-between;
      font-weight: 700;
    }
    .qr-box { text-align: center; margin-top: 10px; }
    .qr-box img { width: ${format === '58mm' ? '110px' : '135px'}; height: ${format === '58mm' ? '110px' : '135px'}; display: block; margin: 0 auto 4px; }
    .footer { text-align: center; margin-top: 10px; font-size: ${format === '58mm' ? '9px' : '10.5px'}; color: #4b5563; }
  </style>
</head>
<body>
  ${bill.id === 'test_print_sample' ? '<div class="test-badge">PRINTER ALIGNMENT TEST — NOT A TAX INVOICE</div>' : ''}
  <div class="center">
    <div class="title">${escapeHtml(bill.restaurantName)}</div>
    <div class="muted">${escapeHtml(bill.restaurantAddress)}${bill.restaurantCity ? `, ${escapeHtml(bill.restaurantCity)}` : ''}</div>
    <div class="muted">Phone: ${escapeHtml(bill.restaurantPhone)}${bill.restaurantGstin ? ` · GSTIN: ${escapeHtml(bill.restaurantGstin)}` : ''}</div>
  </div>
  <div class="hr-solid"></div>
  <div class="meta-grid">
    <div><span class="bold">Bill No:</span> <span class="mono">${escapeHtml(bill.billNumber)}</span></div>
    <div><span class="bold">Table:</span> ${escapeHtml(bill.tableNumber)}</div>
  </div>
  <div class="meta-grid">
    <div><span class="bold">Order:</span> <span class="mono">${escapeHtml(bill.orderNumber)}</span></div>
    <div>${escapeHtml(formatIstDateTime(bill.generatedAtIso))}</div>
  </div>
  <div><span class="bold">Guest:</span> ${escapeHtml(bill.customerName)}</div>
  <div class="hr"></div>
  <table>
    <thead>
      <tr>
        <th>Item</th>
        <th class="num">Qty</th>
        ${!isThermal ? '<th class="num">Rate</th>' : ''}
        <th class="num">Total</th>
      </tr>
    </thead>
    <tbody>
      ${itemsRows}
    </tbody>
  </table>
  <div class="totals">
    <div class="totals-row"><span>Subtotal</span><span>${escapeHtml(formatInr(bill.subtotalInr))}</span></div>
    ${bill.discountInr > 0 ? `<div class="totals-row"><span>Discount</span><span>-${escapeHtml(formatInr(bill.discountInr))}</span></div>` : ''}
    ${bill.cgstInr > 0 ? `<div class="totals-row"><span>CGST (${bill.cgstPct}%)</span><span>${escapeHtml(formatInr(bill.cgstInr))}</span></div>` : ''}
    ${bill.sgstInr > 0 ? `<div class="totals-row"><span>SGST (${bill.sgstPct}%)</span><span>${escapeHtml(formatInr(bill.sgstInr))}</span></div>` : ''}
    ${bill.serviceChargeInr > 0 ? `<div class="totals-row"><span>Service Charge (${bill.serviceChargePct}%)</span><span>${escapeHtml(formatInr(bill.serviceChargeInr))}</span></div>` : ''}
    <div class="grand-row"><span>GRAND TOTAL</span><span>${escapeHtml(formatInr(bill.grandTotalInr))}</span></div>
  </div>
  <div class="status-line">
    <span>Payment Status</span>
    <span>${escapeHtml(bill.paymentStatus.toUpperCase())}${bill.paymentMethod && bill.paymentMethod !== 'Unassigned' ? ` (${escapeHtml(bill.paymentMethod)})` : ''}</span>
  </div>
  ${bill.paymentReference || bill.customerSubmittedUtr ? `<div class="small mono" style="margin-top:4px;">Ref / UTR: ${escapeHtml(bill.paymentReference || bill.customerSubmittedUtr)}</div>` : ''}
  ${safeQrHtml}
  <div class="hr"></div>
  <div class="footer">
    <div>Thank you for dining with ${escapeHtml(bill.restaurantName)}!</div>
    <div class="small">Generated via DineOS Smart Restaurant Management</div>
  </div>
</body>
</html>`;
}

/**
 * Prints standalone HTML safely using an invisible iframe (avoids window.open popup blocks in iframes).
 */
export function printHtmlViaHiddenIframe(html: string): boolean {
  if (typeof document === 'undefined') return false;
  const existing = document.getElementById('dineos-hidden-print-frame');
  if (existing) {
    existing.remove();
  }
  const iframe = document.createElement('iframe');
  iframe.id = 'dineos-hidden-print-frame';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';

  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    iframe.remove();
    return false;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const triggerPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      // Fallback to top window print if iframe print is blocked
      window.print();
    } finally {
      window.setTimeout(() => {
        iframe.remove();
      }, 1500);
    }
  };

  // Allow any embedded data-URL QR image to decode before printing
  window.setTimeout(triggerPrint, 250);
  return true;
}

export function downloadEscPosFile(
  bill: BillRecord,
  paperWidth: '58mm' | '80mm' = '80mm',
  rawBinary = false
): void {
  if (typeof document === 'undefined') return;
  const content = rawBinary
    ? new Blob([buildEscPosPayloadBytes(bill, paperWidth).buffer as ArrayBuffer], {
        type: 'application/octet-stream',
      })
    : new Blob([buildEscPosReceiptText(bill, paperWidth)], {
        type: 'text/plain;charset=utf-8',
      });
  const url = URL.createObjectURL(content);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${bill.billNumber}-${paperWidth}.${rawBinary ? 'escpos.bin' : 'txt'}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
