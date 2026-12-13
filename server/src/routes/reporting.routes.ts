import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { accreditationService, templateInput, reportQuery } from '../services/accreditation.service.js';
import { exportReport, EXPORT_FORMATS } from '../services/accreditation-export.js';
import { reportSnapshotService, generateInput } from '../services/report-snapshot.service.js';
import { performanceTrackerService, trackerQuery, targetInput } from '../services/performance-tracker.service.js';
import { buildPeriodReport, periodReportCsv, type PeriodReport } from '../services/period-report.service.js';
import { resolveScope, facultyIn } from '../services/report-scope.js';
import { ReportingPeriod } from '../models/ReportingPeriod.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * Phase 6: reporting and accreditation (requirements addendum 5.1, A10, A11).
 *   /accreditation      versioned framework mappings (NBA, NIRF, ABET, NAAC ...), reports, exports
 *   /report-snapshots   approved, versioned period and accreditation reports
 *   /performance        live targets, headline figures and overdue actions
 */
const user = (req: Request) => (req as AuthenticatedRequest).user!;
const id = (v: unknown) => z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id').parse(String(v));
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const comment = (req: Request) => str((req.body ?? {}).comment);
type Handler = (req: Request, res: Response) => Promise<[unknown, string, number?] | void>;
const h = (fn: Handler) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const out = await fn(req, res);
    if (out) sendSuccess(res, out[0], out[1], out[2]);
  } catch (e) {
    next(e);
  }
};
const formatOf = (v: unknown) => z.enum(EXPORT_FORMATS, { message: `Choose one of: ${EXPORT_FORMATS.join(', ')}` }).parse(String(v ?? '').toLowerCase());
function send(res: Response, file: { body: string | Buffer; type: string; filename: string }) {
  res.setHeader('Content-Type', file.type);
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename.replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(file.body);
}

// ---------------- Accreditation ----------------
export const accreditationRoutes = Router();
accreditationRoutes.use(requireAuth);
accreditationRoutes.get('/options', h(async () => [await accreditationService.options(), 'Accreditation options']));
accreditationRoutes.get('/departments', h(async (req) => [await accreditationService.departments(user(req)), 'Departments you can report on']));
accreditationRoutes.get('/templates', h(async (req) => [await accreditationService.list(user(req)), 'Accreditation templates']));
accreditationRoutes.post('/templates', h(async (req) => [await accreditationService.create(templateInput.parse(req.body ?? {}), user(req), req), 'Draft template saved', 201]));
accreditationRoutes.post(
  '/templates/from-starter',
  h(async (req) => [await accreditationService.fromStarter(z.object({ starterKey: z.string().min(1) }).parse(req.body ?? {}).starterKey, user(req), req), 'Draft copied from the starter', 201])
);
accreditationRoutes.get('/templates/:id', h(async (req) => [await accreditationService.get(id(req.params.id), user(req)), 'Accreditation template']));
accreditationRoutes.put('/templates/:id', h(async (req) => [await accreditationService.update(id(req.params.id), templateInput.parse(req.body ?? {}), user(req), req), 'Draft template saved']));
accreditationRoutes.post('/templates/:id/activate', h(async (req) => [await accreditationService.activate(id(req.params.id), comment(req), user(req), req), 'Template in use']));
accreditationRoutes.post('/templates/:id/retire', h(async (req) => [await accreditationService.retire(id(req.params.id), comment(req), user(req), req), 'Template retired']));
accreditationRoutes.post('/templates/:id/revise', h(async (req) => [await accreditationService.revise(id(req.params.id), user(req), req), 'New version started', 201]));
accreditationRoutes.delete('/templates/:id', h(async (req) => [await accreditationService.remove(id(req.params.id), user(req), req), 'Draft deleted']));
accreditationRoutes.get('/templates/:id/report', h(async (req) => [await accreditationService.report(id(req.params.id), reportQuery.parse(req.query), user(req)), 'Accreditation report']));
accreditationRoutes.get(
  '/templates/:id/export',
  h(async (req, res) => {
    const format = formatOf(req.query.format);
    const report = await accreditationService.report(id(req.params.id), reportQuery.parse(req.query), user(req));
    const file = await exportReport(report, format);
    await recordAudit({
      userId: user(req).id,
      action: 'ACCREDITATION_REPORT_EXPORTED',
      module: 'REPORTS',
      resource: 'AccreditationTemplate',
      resourceId: report.template.id,
      details: { format, scope: report.scope.departmentName, academicYear: report.scope.academicYear, records: report.items.reduce((t, i) => t + i.records.length, 0), via: report.generatedBy.via, files: (file as { files?: number }).files },
      req,
    });
    send(res, file);
  })
);

// ---------------- Report snapshots ----------------
export const reportSnapshotRoutes = Router();
reportSnapshotRoutes.use(requireAuth);
reportSnapshotRoutes.get(
  '/',
  h(async (req) => [await reportSnapshotService.list(user(req), { kind: str(req.query.kind), periodId: str(req.query.periodId), status: str(req.query.status), departmentId: str(req.query.departmentId) }), 'Report snapshots'])
);
/** The live period report, not saved */
reportSnapshotRoutes.get(
  '/period-preview',
  h(async (req) => {
    const q = z.object({ periodId: z.string().regex(/^[a-f\d]{24}$/i), departmentId: z.string().regex(/^[a-f\d]{24}$/i).optional() }).parse(req.query);
    const scope = await resolveScope(user(req), { departmentId: q.departmentId }, 'GENERAL');
    const period = await ReportingPeriod.findById(q.periodId).lean();
    if (!period) throw AppError.notFound('Reporting period not found.');
    const report = await buildPeriodReport(await facultyIn(scope), period.startDate, period.endDate);
    return [{ period: { id: String(period._id), name: period.name, type: period.type, academicYear: period.academicYear, reportDueDate: period.reportDueDate }, scope, ...report }, 'Period report (live)'];
  })
);
reportSnapshotRoutes.post('/', h(async (req) => [await reportSnapshotService.generate(generateInput.parse(req.body ?? {}), user(req), req), 'Draft snapshot prepared', 201]));
reportSnapshotRoutes.get('/:id', h(async (req) => [await reportSnapshotService.get(id(req.params.id), user(req)), 'Report snapshot']));
reportSnapshotRoutes.get('/:id/verify', h(async (req) => [await reportSnapshotService.verify(id(req.params.id), user(req)), 'Integrity check']));
reportSnapshotRoutes.post('/:id/refresh', h(async (req) => [await reportSnapshotService.refresh(id(req.params.id), user(req), req), 'Draft refreshed from live records']));
reportSnapshotRoutes.post('/:id/approve', h(async (req) => [await reportSnapshotService.approve(id(req.params.id), comment(req), user(req), req), 'Snapshot approved']));
reportSnapshotRoutes.post('/:id/correct', h(async (req) => [await reportSnapshotService.correct(id(req.params.id), str((req.body ?? {}).reason) ?? '', user(req), req), 'Corrected version started', 201]));
reportSnapshotRoutes.delete('/:id', h(async (req) => [await reportSnapshotService.remove(id(req.params.id), user(req), req), 'Draft deleted']));
reportSnapshotRoutes.get(
  '/:id/export',
  h(async (req, res) => {
    const format = formatOf(req.query.format);
    const snap = await reportSnapshotService.get(id(req.params.id), user(req));
    let file: { body: string | Buffer; type: string; filename: string };
    const base = `snapshot_v${snap.version}_${snap.title.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 60)}`;
    if (snap.kind === 'ACCREDITATION') {
      file = await exportReport(snap.data as never, format);
      file.filename = `${base}_${file.filename}`;
    } else {
      if (format !== 'csv') throw AppError.badRequest('Period snapshots export as CSV.');
      file = { body: periodReportCsv(snap.data as unknown as PeriodReport, snap), type: 'text/csv; charset=utf-8', filename: `${base}.csv` };
    }
    await recordAudit({ userId: user(req).id, action: 'REPORT_SNAPSHOT_EXPORTED', module: 'REPORTS', resource: 'ReportSnapshot', resourceId: snap._id, details: { format, version: snap.version, status: snap.status, dataHash: snap.dataHash }, req });
    send(res, file);
  })
);

// ---------------- Performance tracking ----------------
export const performanceRoutes = Router();
performanceRoutes.use(requireAuth);
performanceRoutes.get('/tracker', h(async (req) => [await performanceTrackerService.tracker(trackerQuery.parse(req.query), user(req)), 'Performance tracker']));
performanceRoutes.post('/targets', h(async (req) => [await performanceTrackerService.createTarget(targetInput.parse(req.body ?? {}), user(req), req), 'Target added', 201]));
performanceRoutes.put('/targets/:id', h(async (req) => [await performanceTrackerService.updateTarget(id(req.params.id), targetInput.parse(req.body ?? {}), user(req), req), 'Target saved']));
performanceRoutes.delete('/targets/:id', h(async (req) => [await performanceTrackerService.removeTarget(id(req.params.id), user(req), req), 'Target deleted']));
