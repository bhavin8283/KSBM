import { jsPDF } from 'jspdf';
import { formatDateTimeAU } from './formatters';

export const DEFAULT_STORE_HEADER = {
  storeName: 'Kwik Stop',
  storeAddress: '92 Queens Rd, Hermit Park QLD 4812',
} as const;

type CsvCell = string | number | boolean | null | undefined;

function escapeCsvCell(cell: CsvCell): string {
  if (cell === null || cell === undefined) return '';
  const str = String(cell);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvContent(headers: string[], rows: CsvCell[][]): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const rowLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return `\uFEFF${[headerLine, ...rowLines].join('\r\n')}`;
}

export function downloadCSV(
  filename: string,
  headers: string[],
  rows: CsvCell[][]
): void {
  const content = buildCsvContent(headers, rows);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const safeName = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  triggerBlobDownload(blob, safeName);
}

export function downloadJSON(filename: string, data: unknown): void {
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  const safeName = filename.endsWith('.json') ? filename : `${filename}.json`;
  triggerBlobDownload(blob, safeName);
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface PdfColumn {
  header: string;
  align?: 'left' | 'right' | 'center';
  widthRatio?: number;
}

export interface KwikStopPdfOptions {
  filename: string;
  title: string;
  subtitle?: string;
  storeName?: string;
  storeAddress?: string;
  storeAbn?: string;
  storePhone?: string;
  generatedBy?: string;
  summaryStats?: Array<{ label: string; value: string }>;
  columns: PdfColumn[];
  rows: Array<Array<string | number>>;
  notes?: string;
}

export function exportKwikStopPDF(options: KwikStopPdfOptions): void {
  const {
    filename,
    title,
    subtitle,
    storeName = DEFAULT_STORE_HEADER.storeName,
    storeAddress = DEFAULT_STORE_HEADER.storeAddress,
    storeAbn,
    storePhone,
    generatedBy,
    summaryStats,
    columns,
    rows,
    notes,
  } = options;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 16;

  // Header band
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setFillColor(234, 88, 12); // orange-600 accent bar
  doc.rect(0, 28, pageWidth, 1.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(`${storeName} — ${storeAddress}`, marginX, 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225); // slate-300
  const metaParts: string[] = [];
  if (storeAbn) metaParts.push(`ABN ${storeAbn}`);
  if (storePhone) metaParts.push(`Tel ${storePhone}`);
  metaParts.push(`Generated ${formatDateTimeAU(new Date())} AEST`);
  if (generatedBy) metaParts.push(`By ${generatedBy}`);
  doc.text(metaParts.join('  |  '), marginX, 20);

  // Report title
  let cursorY = 38;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(title, marginX, cursorY);
  cursorY += 6;

  if (subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    const subLines = doc.splitTextToSize(subtitle, contentWidth) as string[];
    doc.text(subLines, marginX, cursorY);
    cursorY += subLines.length * 4.5 + 2;
  }

  // Optional summary stats strip
  if (summaryStats && summaryStats.length > 0) {
    const statCount = Math.min(summaryStats.length, 4);
    const gap = 3;
    const cardWidth = (contentWidth - gap * (statCount - 1)) / statCount;

    summaryStats.slice(0, 4).forEach((stat, idx) => {
      const cardX = marginX + idx * (cardWidth + gap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(cardX, cursorY, cardWidth, 14, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(stat.label, cardX + 3, cursorY + 5);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text(stat.value, cardX + 3, cursorY + 11);
    });

    cursorY += 19;
  }

  // Compute column widths
  const totalRatio = columns.reduce((sum, col) => sum + (col.widthRatio ?? 1), 0) || 1;
  const colWidths = columns.map((col) => ((col.widthRatio ?? 1) / totalRatio) * contentWidth);

  const drawTableHeader = (y: number): number => {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.rect(marginX, y, contentWidth, 8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);

    let x = marginX;
    columns.forEach((col, i) => {
      const w = colWidths[i];
      const align = col.align ?? 'left';
      const textX = align === 'right' ? x + w - 2 : align === 'center' ? x + w / 2 : x + 2;
      doc.text(col.header, textX, y + 5.3, { align });
      x += w;
    });

    return y + 8;
  };

  cursorY = drawTableHeader(cursorY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  rows.forEach((row, rowIndex) => {
    const wrappedCells = columns.map((_, i) => {
      const cellText = String(row[i] ?? '');
      return doc.splitTextToSize(cellText, Math.max(colWidths[i] - 4, 8)) as string[];
    });

    const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
    const rowHeight = Math.max(7, maxLines * 4 + 3);

    if (cursorY + rowHeight > bottomLimit) {
      doc.addPage();
      cursorY = 16;
      cursorY = drawTableHeader(cursorY);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }

    if (rowIndex % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, cursorY, contentWidth, rowHeight, 'F');
    }

    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, cursorY + rowHeight, marginX + contentWidth, cursorY + rowHeight);
    doc.setTextColor(15, 23, 42);

    let x = marginX;
    columns.forEach((col, i) => {
      const w = colWidths[i];
      const align = col.align ?? 'left';
      const textX = align === 'right' ? x + w - 2 : align === 'center' ? x + w / 2 : x + 2;
      wrappedCells[i].forEach((line, lineIdx) => {
        doc.text(line, textX, cursorY + 4.8 + lineIdx * 4, { align });
      });
      x += w;
    });

    cursorY += rowHeight;
  });

  if (notes) {
    cursorY += 6;
    if (cursorY + 14 > bottomLimit) {
      doc.addPage();
      cursorY = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text('Notes:', marginX, cursorY);
    doc.setFont('helvetica', 'normal');
    const noteLines = doc.splitTextToSize(notes, contentWidth) as string[];
    doc.text(noteLines, marginX, cursorY + 4.5);
  }

  // Page numbers footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${storeName} · ${storeAddress}`,
      marginX,
      pageHeight - 8
    );
    doc.text(
      `Page ${p} of ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 8,
      { align: 'right' }
    );
  }

  const safeName = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  doc.save(safeName);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function triggerPrint(): void {
  window.print();
}
