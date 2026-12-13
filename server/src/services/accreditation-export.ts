/**
 * Exports of an accreditation report (live, or frozen in an approved snapshot): CSV, Excel,
 * Word, a printable page for PDF, and an evidence ZIP with an index of every record and the
 * evidence files held in the institution's own storage.
 */
import fs from 'fs';
import { readStoredFileSync } from '../utils/fileCrypto.js';
import path from 'path';
import ExcelJS from 'exceljs';
import { buildZip, type ZipEntry } from '../utils/zip.js';
import { tenantUploadsRoot } from '../tenancy/files.js';
import { getInstitutionProfile } from '../utils/institution.js';
import type { AccreditationReport } from './accreditation.service.js';

export const EXPORT_FORMATS = ['csv', 'xlsx', 'doc', 'pdf', 'zip'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** Evidence files larger than this, in total, are listed but not packed */
const ZIP_FILE_BUDGET = 150 * 1024 * 1024;

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const csvCell = (v: unknown) => {
  let s = String(v ?? '');
  // Spreadsheet formula injection: a leading = + - @ is made literal
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvRow = (cells: unknown[]) => cells.map(csvCell).join(',');
const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-IN') : n.toLocaleString('en-IN', { maximumFractionDigits: 2 }));

export function fileBase(r: AccreditationReport) {
  const part = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
  return `${part(r.template.framework)}_${part(r.template.name)}_${part(r.scope.departmentName)}_${r.scope.academicYear}`;
}

function summaryRows(r: AccreditationReport) {
  const rows: unknown[][] = [];
  for (const it of r.items) for (const y of it.years) rows.push([it.code, it.label, y.year, y.verified, y.provisional, y.pending, y.withoutEvidence, it.aggregateLabel, it.owner, it.dueDate ?? '']);
  return rows;
}
const SUMMARY_HEAD = ['Code', 'Item', 'Academic year', 'Verified', 'Provisional (incl. pending)', 'Awaiting verification', 'Verified without evidence', 'Counted as', 'Owner', 'Due'];

function recordRows(r: AccreditationReport) {
  const rows: unknown[][] = [];
  for (const it of r.items)
    for (const rec of it.records)
      rows.push([it.code, it.label, rec.academicYear, rec.facultyName, rec.employeeId ?? '', rec.type, rec.title, rec.date ?? '', rec.status, rec.verified ? 'Yes' : 'No', rec.amount ?? '', rec.hours ?? '', rec.value ?? '', rec.evidence.join(' | ')]);
  return rows;
}
const RECORD_HEAD = ['Code', 'Item', 'Academic year', 'Faculty', 'Employee ID', 'Record type', 'Title', 'Date', 'Status', 'Verified', 'Amount', 'Hours', 'Value', 'Evidence'];

const ALERT_HEAD = ['Kind', 'Code', 'Item', 'Year', 'Message', 'Faculty', 'Owner', 'Due', 'Overdue'];
const alertRows = (r: AccreditationReport) => r.alerts.map((a) => [a.kind, a.code, a.label, a.year ?? '', a.message, a.faculty.join('; '), a.owner, a.dueDate ?? '', a.overdue ? 'Yes' : 'No']);

function headerLines(r: AccreditationReport, institution: string) {
  return [
    institution,
    `${r.template.name} (${r.template.framework}, ${r.template.edition}, version ${r.template.version}${r.template.status === 'DRAFT' ? ', draft' : ''})`,
    `${r.scope.departmentName}${r.scope.programmeName ? ` · ${r.scope.programmeName}` : ''} · academic year ${r.scope.academicYear} (covering ${r.scope.years.join(', ')})`,
    `Prepared ${new Date(r.generatedAt).toLocaleString('en-IN')} by ${r.generatedBy.name} (${r.generatedBy.role.toLowerCase()}${r.generatedBy.via === 'COORDINATOR' ? ', accreditation coordinator' : ''})`,
  ];
}

export function toCsv(r: AccreditationReport, institution: string) {
  const out = [...headerLines(r, institution).map((l) => csvRow([l])), '', csvRow(SUMMARY_HEAD), ...summaryRows(r).map(csvRow), '', csvRow(RECORD_HEAD), ...recordRows(r).map(csvRow), '', csvRow(ALERT_HEAD), ...alertRows(r).map(csvRow), '', ...r.notes.map((n) => csvRow([n]))];
  return '﻿' + out.join('\r\n');
}

export async function toXlsx(r: AccreditationReport, institution: string) {
  const wb = new ExcelJS.Workbook();
  wb.creator = institution;
  const sheet = (name: string, head: string[], rows: unknown[][], top?: string[]) => {
    const ws = wb.addWorksheet(name);
    for (const l of top ?? []) ws.addRow([l]);
    if (top?.length) ws.addRow([]);
    const h = ws.addRow(head);
    h.font = { bold: true };
    h.eachCell((c) => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } }));
    for (const row of rows) ws.addRow(row.map((v) => (typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : v)));
    ws.columns.forEach((c) => (c.width = 18));
    return ws;
  };
  sheet('Summary', SUMMARY_HEAD, summaryRows(r), headerLines(r, institution));
  sheet('Records and evidence', RECORD_HEAD, recordRows(r));
  sheet('Alerts', ALERT_HEAD, alertRows(r));
  const notes = wb.addWorksheet('Notes');
  for (const n of r.notes) notes.addRow([n]);
  notes.getColumn(1).width = 140;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** One HTML body serves both the Word document and the printable page */
function htmlBody(r: AccreditationReport, institution: string) {
  const [inst, title, scope, prepared] = headerLines(r, institution);
  const items = r.items
    .map((it) => {
      const years = it.years.map((y) => `<tr><td>${esc(y.year)}</td><td class="n">${fmt(y.verified)}</td><td class="n">${fmt(y.provisional)}</td><td class="n">${y.pending}</td><td class="n">${y.withoutEvidence}</td></tr>`).join('');
      const recs = it.records.length
        ? `<table class="recs"><tr><th>Year</th><th>Faculty</th><th>Record</th><th>Status</th><th>Evidence</th></tr>${it.records
            .map(
              (x) =>
                `<tr><td>${esc(x.academicYear)}</td><td>${esc(x.facultyName)}</td><td>${esc(x.title)}${x.amount ? ` · ₹${fmt(x.amount)}` : ''}${x.value != null ? ` · ${fmt(x.value)}` : ''}</td><td>${x.verified ? 'Verified' : esc(x.status.toLowerCase().replace(/_/g, ' '))}</td><td>${x.evidence.length ? x.evidence.map((e) => esc(e)).join('<br>') : '<em>none</em>'}</td></tr>`
            )
            .join('')}</table>`
        : '<p class="muted">No records.</p>';
      return `<h3>${esc(it.code)} · ${esc(it.label)}${it.required ? '' : ' <span class="muted">(optional)</span>'}</h3>
<p class="muted">${esc(it.aggregateLabel)} · owner: ${esc(it.owner)}${it.dueDate ? ` · due ${esc(it.dueDate)}` : ''}</p>
${it.guidance ? `<p>${esc(it.guidance)}</p>` : ''}
<table><tr><th>Year</th><th>Verified</th><th>Provisional</th><th>Awaiting verification</th><th>Verified, no evidence</th></tr>${years}</table>
${recs}`;
    })
    .join('\n');
  const alerts = r.alerts.length
    ? `<table><tr><th>Item</th><th>Issue</th><th>Faculty</th><th>Owner</th><th>Due</th></tr>${r.alerts
        .map((a) => `<tr${a.overdue ? ' class="overdue"' : ''}><td>${esc(a.code)} ${esc(a.label)}${a.year ? ` (${esc(a.year)})` : ''}</td><td>${esc(a.message)}</td><td>${esc(a.faculty.join(', '))}</td><td>${esc(a.owner)}</td><td>${esc(a.dueDate ?? '')}${a.overdue ? ' (overdue)' : ''}</td></tr>`)
        .join('')}</table>`
    : '<p>None.</p>';
  return `<h1>${esc(inst)}</h1><h2>${esc(title)}</h2><p>${esc(scope)}</p><p class="muted">${esc(prepared)}</p>
<p class="note">${esc(r.notes[0])}</p>
<h2>Items</h2>${items}
<h2>Missing data and open actions</h2>${alerts}
<h2>Notes</h2><ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`;
}

const STYLE = `body{font-family:Calibri,Arial,sans-serif;font-size:10.5pt;color:#1f2937}h1{font-size:16pt;margin:0}h2{font-size:13pt;margin:18px 0 6px}h3{font-size:11.5pt;margin:16px 0 2px}
table{border-collapse:collapse;width:100%;margin:4px 0 8px}th,td{border:1px solid #cbd5e1;padding:3px 6px;text-align:left;vertical-align:top}th{background:#e8eef7}
td.n{text-align:right}.muted{color:#64748b}.note{border:1px solid #f59e0b;background:#fffbeb;padding:6px}.recs td{font-size:9.5pt}tr.overdue td{background:#fef2f2}`;

export function toWord(r: AccreditationReport, institution: string) {
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${esc(r.template.name)}</title><style>${STYLE}</style></head><body>${htmlBody(r, institution)}</body></html>`;
}

export function toPrintable(r: AccreditationReport, institution: string) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(r.template.name)} · ${esc(r.scope.academicYear)}</title><style>${STYLE}@media print{.noprint{display:none}}</style></head><body><p class="noprint"><button onclick="window.print()">Print or save as PDF</button></p>${htmlBody(r, institution)}</body></html>`;
}

/** Evidence ZIP: an index of every record and evidence link, plus the files kept in this institution's storage */
export function toZip(r: AccreditationReport, institution: string) {
  const root = path.resolve(tenantUploadsRoot());
  const entries: ZipEntry[] = [];
  const index: unknown[][] = [];
  const packed = new Map<string, string>();
  let budget = ZIP_FILE_BUDGET;
  let skipped = 0;
  for (const it of r.items) {
    for (const rec of it.records) {
      const local: string[] = [];
      for (const link of rec.evidence) {
        const m = /^\/?uploads\/(.+)$/.exec(link.split('?')[0]);
        if (!m) continue;
        let rel: string;
        try {
          rel = decodeURIComponent(m[1]);
        } catch {
          continue;
        }
        const abs = path.resolve(root, rel);
        if (!abs.startsWith(root + path.sep)) continue; // never outside this institution's storage
        if (!packed.has(abs)) {
          let size = 0;
          try {
            const st = fs.statSync(abs);
            if (!st.isFile()) continue;
            size = st.size;
          } catch {
            continue;
          }
          if (size > budget) {
            skipped++;
            continue;
          }
          budget -= size;
          const name = `evidence/${packed.size + 1}_${path.basename(abs)}`;
          entries.push({ name, data: readStoredFileSync(abs) });
          packed.set(abs, name);
        }
        local.push(packed.get(abs)!);
      }
      index.push([it.code, it.label, rec.academicYear, rec.facultyName, rec.employeeId ?? '', rec.type, rec.title, rec.date ?? '', rec.verified ? 'Verified' : rec.status, rec.evidence.join(' | '), local.join(' | ')]);
    }
  }
  const readme = [
    ...headerLines(r, institution),
    '',
    'index.csv     every record behind every figure, with its evidence links and the packed file names',
    'summary.csv   the figures per item and year',
    'alerts.csv    missing data, records awaiting verification and records without evidence',
    'evidence/     evidence files held in the institution\'s own storage (external links are listed in index.csv only)',
    ...(skipped ? ['', `${skipped} file(s) were too large to pack; they are listed in index.csv.`] : []),
    '',
    ...r.notes,
  ].join('\r\n');
  entries.unshift(
    { name: 'README.txt', data: readme },
    { name: 'index.csv', data: '﻿' + [csvRow(['Code', 'Item', 'Academic year', 'Faculty', 'Employee ID', 'Record type', 'Title', 'Date', 'Status', 'Evidence links', 'Packed files']), ...index.map(csvRow)].join('\r\n') },
    { name: 'summary.csv', data: '﻿' + [csvRow(SUMMARY_HEAD), ...summaryRows(r).map(csvRow)].join('\r\n') },
    { name: 'alerts.csv', data: '﻿' + [csvRow(ALERT_HEAD), ...alertRows(r).map(csvRow)].join('\r\n') }
  );
  return { buffer: buildZip(entries), files: packed.size, skipped };
}

export async function exportReport(r: AccreditationReport, format: ExportFormat) {
  const institution = (await getInstitutionProfile()).name;
  const base = fileBase(r);
  switch (format) {
    case 'csv':
      return { body: toCsv(r, institution), type: 'text/csv; charset=utf-8', filename: `${base}.csv` };
    case 'xlsx':
      return { body: await toXlsx(r, institution), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: `${base}.xlsx` };
    case 'doc':
      return { body: toWord(r, institution), type: 'application/msword; charset=utf-8', filename: `${base}.doc` };
    case 'pdf':
      return { body: toPrintable(r, institution), type: 'text/html; charset=utf-8', filename: `${base}.html` };
    case 'zip': {
      const z = toZip(r, institution);
      return { body: z.buffer, type: 'application/zip', filename: `${base}_evidence.zip`, files: z.files };
    }
  }
}
