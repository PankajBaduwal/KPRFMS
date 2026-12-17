import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { spreadsheetUpload } from '../middleware/upload.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { serviceRecordService, serviceInput, serviceUpdate, serviceDecision, serviceQuery, servicePolicyInput, classificationInput } from '../services/service-record.service.js';
import { servicePolicy } from '../services/approval-steps.js';
import { contributionService, contributionInput, contributionDecision, contributionQuery } from '../services/contribution.service.js';
import { institutionalUnitService, unitInput, unitUpdate, unitQuery, unitStatusInput, memberInput, logInput } from '../services/institutional-unit.service.js';
import { serviceReportService, serviceReportQuery, reportFormat, SERVICE_REPORTS, type ServiceReportKey } from '../services/service-report.service.js';
import { erpSyncService, connectionInput, conflictDecision, conflictQuery, runQuery } from '../services/erp-sync.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 *   /service-records   appointments, joining reports, promotions, classification, service history
 *   /contributions     institutional contributions
 *   /units             laboratories and centres
 *   /service-reports   reports and overview of all of these
 *   /erp-connections   ERP, HRMS and payroll connections (Administrator and Principal)
 */
const user = (req: Request) => (req as AuthenticatedRequest).user!;
const id = (v: unknown) => z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id').parse(String(v));
const reasonOf = (req: Request) => z.object({ reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(2000) }).parse(req.body ?? {}).reason;
type Handler = (req: Request, res: Response) => Promise<[unknown, string, number?] | void>;
const h = (fn: Handler) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const out = await fn(req, res);
    if (out) sendSuccess(res, out[0], out[1], out[2]);
  } catch (e) {
    next(e);
  }
};

// ---------------- Service records ----------------
export const serviceRecordRoutes = Router();
serviceRecordRoutes.use(requireAuth);
serviceRecordRoutes.get('/options', h(async (req) => [await serviceRecordService.options(user(req)), 'Service record options']));
serviceRecordRoutes.get('/people', h(async (req) => [await serviceRecordService.people(String(req.query.q ?? ''), user(req), req.query.kind === 'officer' ? 'officer' : 'faculty'), 'People']));
serviceRecordRoutes.get('/policy', h(async () => [await servicePolicy(), 'Service policy']));
serviceRecordRoutes.put('/policy', h(async (req) => [await serviceRecordService.updatePolicy(servicePolicyInput.parse(req.body ?? {}), user(req), req), 'Service policy saved']));
serviceRecordRoutes.get('/classifications', h(async (req) => [await serviceRecordService.classifications(req.query.all === '1'), 'Faculty classifications']));
serviceRecordRoutes.put('/classifications', h(async (req) => [await serviceRecordService.saveClassification(classificationInput.parse(req.body ?? {}), user(req), req), 'Classification saved']));
serviceRecordRoutes.get(
  '/timeline{/:facultyId}',
  h(async (req) => {
    const facultyId = req.params.facultyId ? id(req.params.facultyId) : await serviceRecordService.myFacultyId(user(req));
    return [facultyId ? await serviceRecordService.timeline(facultyId, user(req)) : null, 'Service history'];
  })
);
serviceRecordRoutes.get('/', h(async (req) => [await serviceRecordService.list(user(req), serviceQuery.parse(req.query)), 'Service records']));
serviceRecordRoutes.post('/', h(async (req) => [await serviceRecordService.create(serviceInput.parse(req.body ?? {}), user(req), req), 'Service record saved', 201]));
serviceRecordRoutes.get('/:id', h(async (req) => [await serviceRecordService.get(id(req.params.id), user(req), req), 'Service record']));
serviceRecordRoutes.put('/:id', h(async (req) => [await serviceRecordService.update(id(req.params.id), serviceUpdate.parse(req.body ?? {}), user(req), req), 'Service record saved']));
serviceRecordRoutes.post('/:id/submit', h(async (req) => [await serviceRecordService.submit(id(req.params.id), user(req), req), 'Submitted for approval']));
serviceRecordRoutes.post('/:id/decision', h(async (req) => [await serviceRecordService.decide(id(req.params.id), serviceDecision.parse(req.body ?? {}), user(req), req), 'Decision recorded']));
serviceRecordRoutes.post('/:id/cancel', h(async (req) => [await serviceRecordService.cancel(id(req.params.id), reasonOf(req), user(req), req), 'Record cancelled']));
serviceRecordRoutes.post('/:id/correct', h(async (req) => [await serviceRecordService.revise(id(req.params.id), reasonOf(req), user(req), req), 'Correction started', 201]));

// ---------------- Contributions ----------------
export const contributionRoutes = Router();
contributionRoutes.use(requireAuth);
contributionRoutes.get('/options', h(async (req) => [await contributionService.options(user(req)), 'Contribution options']));
contributionRoutes.get('/colleagues', h(async (req) => [await contributionService.colleagues(String(req.query.q ?? '')), 'Colleagues']));
contributionRoutes.get('/students', h(async (req) => [await contributionService.students(String(req.query.q ?? '')), 'Student']));
contributionRoutes.get('/', h(async (req) => [await contributionService.list(user(req), contributionQuery.parse(req.query)), 'Contributions']));
contributionRoutes.post('/', h(async (req) => [await contributionService.create(contributionInput.parse(req.body ?? {}), user(req), req), 'Contribution saved', 201]));
contributionRoutes.get('/:id', h(async (req) => [await contributionService.get(id(req.params.id), user(req)), 'Contribution']));
contributionRoutes.put('/:id', h(async (req) => [await contributionService.update(id(req.params.id), contributionInput.parse(req.body ?? {}), user(req), req), 'Contribution saved']));
contributionRoutes.delete('/:id', h(async (req) => [await contributionService.removeDraft(id(req.params.id), user(req), req), 'Draft deleted']));
contributionRoutes.post('/:id/submit', h(async (req) => [await contributionService.submit(id(req.params.id), user(req), req), 'Submitted for verification']));
contributionRoutes.post('/:id/decision', h(async (req) => [await contributionService.decide(id(req.params.id), contributionDecision.parse(req.body ?? {}), user(req), req), 'Decision recorded']));
contributionRoutes.post('/:id/reopen', h(async (req) => [await contributionService.reopen(id(req.params.id), reasonOf(req), user(req), req), 'Reopened for changes']));
contributionRoutes.post('/:id/archive', h(async (req) => [await contributionService.archive(id(req.params.id), reasonOf(req), user(req), req), 'Archived']));

// ---------------- Laboratories and centres ----------------
export const unitRoutes = Router();
unitRoutes.use(requireAuth);
unitRoutes.get('/', h(async (req) => [await institutionalUnitService.list(user(req), unitQuery.parse(req.query)), 'Laboratories and centres']));
unitRoutes.post('/', h(async (req) => [await institutionalUnitService.create(unitInput.parse(req.body ?? {}), user(req), req), 'Saved', 201]));
unitRoutes.get('/:id', h(async (req) => [await institutionalUnitService.get(id(req.params.id), user(req)), 'Laboratory or centre']));
unitRoutes.put('/:id', h(async (req) => [await institutionalUnitService.update(id(req.params.id), unitUpdate.parse(req.body ?? {}), user(req), req), 'Saved']));
unitRoutes.post('/:id/status', h(async (req) => [await institutionalUnitService.setStatus(id(req.params.id), unitStatusInput.parse(req.body ?? {}), user(req), req), 'Status changed']));
unitRoutes.post('/:id/members', h(async (req) => [await institutionalUnitService.addMember(id(req.params.id), memberInput.parse(req.body ?? {}), user(req), req), 'Person assigned', 201]));
unitRoutes.post('/:id/members/:memberId/end', h(async (req) => [await institutionalUnitService.endMember(id(req.params.id), id(req.params.memberId), z.object({ to: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Enter a valid date') }).parse(req.body ?? {}).to, user(req), req), 'Assignment ended']));
unitRoutes.post('/:id/log', h(async (req) => [await institutionalUnitService.addLog(id(req.params.id), logInput.parse(req.body ?? {}), user(req), req), 'Entry added', 201]));

// ---------------- Reports ----------------
export const serviceReportRoutes = Router();
serviceReportRoutes.use(requireAuth);
serviceReportRoutes.get('/', h(async (req) => [serviceReportService.available(user(req)), 'Reports']));
serviceReportRoutes.get('/overview', h(async (req) => [await serviceReportService.overview(user(req), req.query.departmentId ? id(req.query.departmentId) : undefined), 'Overview']));
serviceReportRoutes.get(
  '/:key',
  h(async (req, res) => {
    const key = z.enum(Object.keys(SERVICE_REPORTS) as [ServiceReportKey, ...ServiceReportKey[]]).parse(req.params.key);
    const { format, ...rest } = req.query;
    const f = reportFormat.parse(format);
    const query = serviceReportQuery.parse(rest);
    if (f === 'json') return [await serviceReportService.build(key, query, user(req)), SERVICE_REPORTS[key]];
    const out = await serviceReportService.export(key, f, query, user(req), req);
    res.setHeader('Content-Type', out.type);
    if (out.filename) res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.status(200).send(out.body);
    return undefined;
  })
);

// ---------------- ERP, HRMS and payroll connections ----------------
export const erpConnectionRoutes = Router();
erpConnectionRoutes.use(requireAuth);
erpConnectionRoutes.use((req, _res, next) => {
  try {
    erpSyncService.assertEditor(user(req));
    next();
  } catch (e) {
    next(e);
  }
});
const paging = z.object({ search: z.string().trim().max(80).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) });
erpConnectionRoutes.get('/', h(async () => [await erpSyncService.list(), 'Connections']));
erpConnectionRoutes.post('/', h(async (req) => [await erpSyncService.create(connectionInput.parse(req.body ?? {}), user(req), req), 'Connection saved', 201]));
erpConnectionRoutes.get('/runs', h(async (req) => [await erpSyncService.runs(runQuery.parse(req.query)), 'Sync history']));
erpConnectionRoutes.get('/runs/:id', h(async (req) => [await erpSyncService.run(id(req.params.id)), 'Sync run']));
erpConnectionRoutes.post('/runs/:id/retry', h(async (req) => [await erpSyncService.retry(id(req.params.id), user(req), req), 'Failed rows tried again']));
erpConnectionRoutes.get('/conflicts', h(async (req) => [await erpSyncService.conflicts(conflictQuery.parse(req.query)), 'Differences to decide']));
erpConnectionRoutes.post('/conflicts/:id', h(async (req) => [await erpSyncService.resolve(id(req.params.id), conflictDecision.parse(req.body ?? {}), user(req), req), 'Decision recorded']));
erpConnectionRoutes.get('/payroll', h(async (req) => [await erpSyncService.payrollList(user(req), paging.parse(req.query), req), 'Payroll references']));
erpConnectionRoutes.put('/:id', h(async (req) => [await erpSyncService.update(id(req.params.id), connectionInput.parse(req.body ?? {}), user(req), req), 'Connection saved']));
erpConnectionRoutes.post('/:id/status', h(async (req) => [await erpSyncService.setStatus(id(req.params.id), z.object({ status: z.enum(['ACTIVE', 'DISABLED', 'REVOKED']) }).parse(req.body ?? {}).status, user(req), req), 'Connection updated']));
erpConnectionRoutes.post('/:id/test', h(async (req) => [await erpSyncService.test(id(req.params.id), user(req), req), 'Connection tested']));
erpConnectionRoutes.post('/:id/sync', h(async (req) => [await erpSyncService.sync(id(req.params.id), z.object({ mode: z.enum(['FULL', 'INCREMENTAL']).default('INCREMENTAL'), wait: z.boolean().optional() }).parse(req.body ?? {}), user(req), req), 'Sync started', 202]));
erpConnectionRoutes.get(
  '/:id/template',
  h(async (req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="template.csv"');
    res.status(200).send(await erpSyncService.template(id(req.params.id)));
  })
);
for (const mode of ['preview', 'import'] as const) {
  erpConnectionRoutes.post(`/:id/${mode}`, spreadsheetUpload.single('file'), h(async (req) => {
    const file = z.custom<{ buffer: Buffer; originalname: string }>((f) => Boolean(f), 'Choose a file').parse(req.file);
    return [await erpSyncService.receive(id(req.params.id), { file }, mode === 'import', user(req), req), mode === 'import' ? 'File imported' : 'Checked; nothing has been saved yet.'];
  }));
}
