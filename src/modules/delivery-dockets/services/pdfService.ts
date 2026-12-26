import { jsPDF } from 'jspdf';
import { downloadCSV, exportKwikStopPDF } from '../../../shared/exportUtils';
import type { BusinessConfig } from '../../../types';
import type { BotgDocket, BotgSettings } from '../types';
import {
  formatDateAU,
  formatTime12AU,
  formatTimestampAest,
  getCurrentAestDateISO,
  summarizeLineItems,
} from '../utils/docketFormatters';

export interface GeneratedDocketPdf {
  blob: Blob;
  base64: string;
  filename: string;
}

async function loadImageAsDataUrl(
  src: string
): Promise<{ dataUrl: string; format: 'PNG' | 'JPEG' } | null> {
  if (!src) return null;
  if (src.startsWith('data:image/')) {
    const isJpeg = src.startsWith('data:image/jpeg') || src.startsWith('data:image/jpg');
    return { dataUrl: src, format: isJpeg ? 'JPEG' : 'PNG' };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width || 240;
        canvas.height = img.naturalHeight || img.height || 120;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve({ dataUrl: canvas.toDataURL('image/png'), format: 'PNG' });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function generateDocketA4Pdf(
  docket: BotgDocket,
  settings: BotgSettings,
  timeZone?: string
): Promise<GeneratedDocketPdf> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  let y = 16;

  // Header left: Logo + Business Details
  const logoImg = settings.logo_url ? await loadImageAsDataUrl(settings.logo_url) : null;
  let businessTextX = margin;

  if (logoImg) {
    try {
      doc.addImage(logoImg.dataUrl, logoImg.format, margin, y, 24, 24, undefined, 'FAST');
      businessTextX = margin + 28;
    } catch {
      businessTextX = margin;
    }
  }

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(settings.business_name || 'Boba On The Go', businessTextX, y + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  let headerLeftY = y + 11.5;

  if (settings.address) {
    const addrLines = doc.splitTextToSize(settings.address, 82) as string[];
    doc.text(addrLines, businessTextX, headerLeftY);
    headerLeftY += addrLines.length * 4.2;
  }
  if (settings.phone) {
    doc.text(`Phone: ${settings.phone}`, businessTextX, headerLeftY);
    headerLeftY += 4.2;
  }
  if (settings.email) {
    doc.text(`Email: ${settings.email}`, businessTextX, headerLeftY);
    headerLeftY += 4.2;
  }

  // Header right: Document Title + Docket Metadata
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(180, 83, 9);
  doc.text('DELIVERY DOCKET', pageWidth - margin, y + 6, { align: 'right' });

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(12);
  doc.text(docket.docket_number, pageWidth - margin, y + 13, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Date: ${formatDateAU(docket.docket_date, timeZone)}`,
    pageWidth - margin,
    y + 18.5,
    { align: 'right' }
  );
  doc.text(
    `Time (AEST): ${formatTime12AU(docket.docket_time, timeZone)}`,
    pageWidth - margin,
    y + 23,
    { align: 'right' }
  );
  if (docket.delivered_at) {
    doc.text(
      `Delivered: ${formatTimestampAest(docket.delivered_at, timeZone)}`,
      pageWidth - margin,
      y + 27.5,
      { align: 'right' }
    );
  }

  y = Math.max(headerLeftY + 4, y + 33);

  // Divider
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.line(margin, y, pageWidth - margin, y);
  y += 7;

  // Customer Block
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  const custBoxStartY = y;

  let custY = y + 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('DELIVER TO (CUSTOMER)', margin + 4, custY);

  if (docket.customer_account_number) {
    doc.text(
      `ACCOUNT #: ${docket.customer_account_number}`,
      pageWidth - margin - 4,
      custY,
      { align: 'right' }
    );
  }

  custY += 5.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(docket.customer_name || 'Customer', margin + 4, custY);

  custY += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);

  if (docket.customer_address) {
    const custAddrLines = doc.splitTextToSize(docket.customer_address, contentWidth - 8) as string[];
    doc.text(custAddrLines, margin + 4, custY);
    custY += custAddrLines.length * 4.2;
  }

  const contactBits: string[] = [];
  if (docket.customer_phone) contactBits.push(`Phone: ${docket.customer_phone}`);
  if (docket.customer_email) contactBits.push(`Email: ${docket.customer_email}`);
  if (contactBits.length > 0) {
    doc.text(contactBits.join('   |   '), margin + 4, custY);
    custY += 4.5;
  }

  const custBoxHeight = Math.max(22, custY - custBoxStartY + 2);
  doc.roundedRect(margin, custBoxStartY, contentWidth, custBoxHeight, 2, 2, 'S');
  y = custBoxStartY + custBoxHeight + 8;

  // Table Header
  const colIdxW = 12;
  const colUnitW = 32;
  const colQtyW = 32;
  const colProdW = contentWidth - colIdxW - colUnitW - colQtyW;

  const drawTableHeader = (topY: number) => {
    doc.setFillColor(15, 23, 42);
    doc.rect(margin, topY, contentWidth, 8.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(255, 255, 255);
    doc.text('#', margin + 4, topY + 5.7);
    doc.text('Product Description', margin + colIdxW + 2, topY + 5.7);
    doc.text('Unit', margin + colIdxW + colProdW + 2, topY + 5.7);
    doc.text('Qty Supplied', pageWidth - margin - 4, topY + 5.7, { align: 'right' });
    return topY + 8.5;
  };

  y = drawTableHeader(y);

  // Table Rows
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);

  for (let i = 0; i < docket.items.length; i++) {
    const item = docket.items[i];
    const isSor = item.lineType === 'sor' || item.quantity < 0;
    const signedQty = isSor ? -Math.abs(item.quantity) : Math.abs(item.quantity);
    const labelText = isSor
      ? `${item.product_name || 'Item'}  [SOR / Return${item.sorReason ? `: ${item.sorReason}` : ''}]`
      : item.product_name || 'Item';

    const prodLines = doc.splitTextToSize(labelText, colProdW - 4) as string[];
    const rowHeight = Math.max(8, prodLines.length * 4.5 + 3.5);

    if (y + rowHeight > pageHeight - 72) {
      doc.addPage();
      y = 16;
      y = drawTableHeader(y);
    }

    if (isSor) {
      doc.setFillColor(255, 241, 242);
      doc.rect(margin, y, contentWidth, rowHeight, 'F');
    } else if (i % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentWidth, rowHeight, 'F');
    }

    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y + rowHeight, pageWidth - margin, y + rowHeight);

    doc.setTextColor(100, 116, 139);
    doc.text(String(i + 1), margin + 4, y + 5.5);

    doc.setTextColor(isSor ? 159 : 15, isSor ? 18 : 23, isSor ? 57 : 42);
    doc.setFont('helvetica', 'bold');
    doc.text(prodLines, margin + colIdxW + 2, y + 5.5);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(item.unit || 'Unit', margin + colIdxW + colProdW + 2, y + 5.5);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(isSor ? 190 : 15, isSor ? 18 : 23, isSor ? 60 : 42);
    doc.text(String(signedQty), pageWidth - margin - 4, y + 5.5, { align: 'right' });
    doc.setFont('helvetica', 'normal');

    y += rowHeight;
  }

  // Table Footer 3-Line Totals Summary
  const summary = summarizeLineItems(docket.items);
  const footerHeight = 23;
  if (y + footerHeight > pageHeight - 54) {
    doc.addPage();
    y = 20;
  }

  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, contentWidth, footerHeight, 'F');
  doc.setDrawColor(148, 163, 184);
  doc.line(margin, y, pageWidth - margin, y);
  doc.line(margin, y + footerHeight, pageWidth - margin, y + footerHeight);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text('Total Supplied:', margin + 4, y + 5.8);
  doc.text(String(summary.totalSupplied), pageWidth - margin - 4, y + 5.8, { align: 'right' });

  doc.setTextColor(
    summary.totalSor < 0 ? 190 : 71,
    summary.totalSor < 0 ? 18 : 85,
    summary.totalSor < 0 ? 60 : 105
  );
  doc.text('Total SOR / Returns:', margin + 4, y + 11.8);
  doc.text(String(summary.totalSor), pageWidth - margin - 4, y + 11.8, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Net Docket Total:', margin + 4, y + 18.8);
  doc.text(summary.formattedNetTotal, pageWidth - margin - 4, y + 18.8, { align: 'right' });

  y += footerHeight + 8;
  if (y > pageHeight - 54) {
    doc.addPage();
    y = 20;
  }

  // Proof of Delivery & Signature
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentWidth, 42, 2, 2, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('PROOF OF DELIVERY', margin + 4, y + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Received By:', margin + 4, y + 14);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(docket.receiver_name || '—', margin + 4, y + 20.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    docket.delivered_at
      ? `Signed: ${formatTimestampAest(docket.delivered_at, timeZone)} AEST`
      : 'Awaiting Signature',
    margin + 4,
    y + 34
  );

  // Signature Image Box on right half
  const sigBoxX = pageWidth - margin - 76;
  const sigBoxY = y + 6;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(sigBoxX, sigBoxY, 72, 28, 1.5, 1.5, 'FD');

  if (docket.signature_data_url) {
    try {
      doc.addImage(
        docket.signature_data_url,
        'PNG',
        sigBoxX + 2,
        sigBoxY + 2,
        68,
        24,
        undefined,
        'FAST'
      );
    } catch {
      // Ignore invalid signature data URL
    }
  }
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Customer Signature', sigBoxX + 36, sigBoxY + 32.5, { align: 'center' });

  // Footer
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `${settings.business_name || 'Boba On The Go'} · Docket ${docket.docket_number} · Generated ${formatTimestampAest(new Date().toISOString(), timeZone)} AEST`,
    pageWidth / 2,
    pageHeight - 8,
    { align: 'center' }
  );

  const blob = doc.output('blob');
  const dataUri = doc.output('datauristring');
  const base64 = dataUri.includes(',') ? dataUri.split(',')[1] : dataUri;
  const safeNum = (docket.docket_number || 'docket').replace(/[^a-zA-Z0-9_-]/g, '');

  return {
    blob,
    base64,
    filename: `BobaOnTheGo-Docket-${safeNum}.pdf`,
  };
}

export async function downloadDocketA4Pdf(
  docket: BotgDocket,
  settings: BotgSettings,
  timeZone?: string
): Promise<GeneratedDocketPdf> {
  const result = await generateDocketA4Pdf(docket, settings, timeZone);
  const url = URL.createObjectURL(result.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = result.filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return result;
}

export function exportDeliveredDocketsCsv(
  dockets: BotgDocket[],
  timeZone?: string
): void {
  const dateStamp = getCurrentAestDateISO(timeZone);
  const headers = [
    'Docket #',
    'Date (AEST)',
    'Time (AEST)',
    'Customer',
    'Account #',
    'Receiver',
    'Supplied Qty',
    'SOR / Return Qty',
    'Net Qty',
    'Breakdown',
  ];

  const rows = dockets.map((d) => {
    const s = summarizeLineItems(d.items);
    return [
      d.docket_number,
      formatDateAU(d.docket_date, timeZone),
      formatTime12AU(d.docket_time, timeZone),
      d.customer_name,
      d.customer_account_number,
      d.receiver_name,
      s.totalSupplied,
      s.totalSor,
      s.netTotal,
      s.netBreakdownText,
    ];
  });

  downloadCSV(`botg-delivered-dockets-${dateStamp}.csv`, headers, rows);
}

export function exportDeliveredDocketsRegisterPdf(
  dockets: BotgDocket[],
  settings: BotgSettings,
  businessConfig: BusinessConfig,
  actorName: string
): void {
  const tz = businessConfig.timezone;
  const dateStamp = getCurrentAestDateISO(tz);
  const totalSuppliedAll = dockets.reduce(
    (sum, d) => sum + summarizeLineItems(d.items).totalSupplied,
    0
  );
  const totalSorAll = dockets.reduce(
    (sum, d) => sum + summarizeLineItems(d.items).totalSor,
    0
  );

  exportKwikStopPDF({
    filename: `botg-delivery-register-${dateStamp}.pdf`,
    title: `${settings.business_name || 'Boba On The Go'} — Delivery Dockets Register`,
    subtitle: 'Signed wholesale deliveries and Sale or Return (SOR) deductions register.',
    storeName: businessConfig.storeName,
    storeAddress: businessConfig.address,
    storeAbn: businessConfig.abn,
    storePhone: businessConfig.phone,
    generatedBy: actorName,
    summaryStats: [
      { label: 'Delivered Dockets', value: String(dockets.length) },
      { label: 'Total Supplied (+)', value: String(totalSuppliedAll) },
      { label: 'Total SOR / Returns (-)', value: String(totalSorAll) },
      { label: 'Net Quantity', value: String(totalSuppliedAll + totalSorAll) },
    ],
    columns: [
      { header: 'Docket #', widthRatio: 1.2 },
      { header: 'Date / Time', widthRatio: 1.5 },
      { header: 'Customer', widthRatio: 2.2 },
      { header: 'Receiver', widthRatio: 1.4 },
      { header: 'Supplied', align: 'right', widthRatio: 0.9 },
      { header: 'SOR', align: 'right', widthRatio: 0.8 },
      { header: 'Net', align: 'right', widthRatio: 0.8 },
    ],
    rows: dockets.map((d) => {
      const s = summarizeLineItems(d.items);
      return [
        d.docket_number,
        `${formatDateAU(d.docket_date, tz)} ${formatTime12AU(d.docket_time, tz)}`,
        d.customer_name,
        d.receiver_name || '—',
        s.totalSupplied,
        s.totalSor,
        s.netTotal,
      ];
    }),
  });
}
