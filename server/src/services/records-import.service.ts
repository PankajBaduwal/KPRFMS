import ExcelJS from 'exceljs';
import type { Request } from 'express';
import { Types } from 'mongoose';
import type { ZodTypeAny } from 'zod';
import { Faculty } from '../models/Faculty.js';
import { User } from '../models/User.js';
import { Subject } from '../models/Subject.js';
import { FacultyAllocation } from '../models/FacultyAllocation.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { cellText, readWorkbook } from './faculty-import.service.js';
import { hodDepartmentId } from './delegation.service.js';
import { rolePermissionService } from './role-permission.service.js';
import { publicationSchema } from '../validators/publication.validator.js';
import { projectSchema } from '../validators/project.validator.js';
import { patentSchema } from '../validators/patent.validator.js';
import { copyrightSchema } from '../validators/copyright.validator.js';
import { consultancySchema } from '../validators/consultancy.validator.js';
import { activitySchema } from '../validators/activity.validator.js';
import { createAllocationSchema } from '../validators/subject.validator.js';
import { publicationService } from './publication.service.js';
import { projectService } from './project.service.js';
import { patentService } from './patent.service.js';
import { copyrightService } from './copyright.service.js';
import { consultancyService } from './consultancy.service.js';
import { activityService } from './activity.service.js';
import { subjectService } from './subject.service.js';
import { researchRecordService } from './research-record.service.js';
import { PRODUCT_NAME } from '../config/brand.js';
import type { AuthenticatedUser } from '../types/index.js';

/**
 * Bulk import of existing records from Excel: one template per record type. Rows are checked first
 * (nothing is saved on preview); on import each row is saved as the faculty member's own record and
 * submitted, so it waits for the usual verification. Teaching workload rows become subject allocations.
 */

export const IMPORT_KINDS = ['PUBLICATION', 'PROJECT', 'PATENT', 'COPYRIGHT', 'CONSULTANCY', 'ACTIVITY', 'WORKLOAD'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const MAX_RECORD_ROWS = 1000;

type Col = { key: string; header: string; aliases?: string[]; required?: boolean; kind?: 'list' | 'enum' | 'number' | 'date'; example: string | number; help?: string };

const EMP: Col = { key: 'employeeId', header: 'Employee ID', aliases: ['Emp ID', 'Employee Code', 'Faculty ID', 'Staff ID'], required: true, example: 'EMP001' };
const AY: Col = { key: 'academicYear', header: 'Academic Year', aliases: ['AY', 'Year'], required: true, example: '2024-2025', help: 'Like 2024-2025.' };

const KINDS: Record<ImportKind, { label: string; sheet: string; columns: Col[]; schema: ZodTypeAny }> = {
  PUBLICATION: {
    label: 'Publications',
    sheet: 'Publications',
    schema: publicationSchema,
    columns: [
      EMP,
      { key: 'title', header: 'Title', required: true, example: 'Deep learning for crop disease detection' },
      { key: 'publicationType', header: 'Type', aliases: ['Publication Type'], kind: 'enum', example: 'JOURNAL', help: 'JOURNAL, CONFERENCE, BOOK, BOOK_CHAPTER, EDITED_BOOK, REVIEW_PAPER, TECHNICAL_PAPER or OTHER.' },
      { key: 'journalOrConference', header: 'Journal or Conference', aliases: ['Journal', 'Conference', 'Source', 'Venue'], required: true, example: 'Computers and Electronics in Agriculture' },
      { key: 'publisher', header: 'Publisher', example: 'Elsevier' },
      { key: 'issn', header: 'ISSN', aliases: ['ISBN'], example: '0168-1699' },
      { key: 'doi', header: 'DOI', example: '10.1016/j.compag.2024.000001', help: 'A paper already recorded by the same faculty member is refused; the same paper by colleagues is linked as one shared record.' },
      { key: 'publicationDate', header: 'Publication Date', aliases: ['Date', 'Published On'], required: true, kind: 'date', example: '2024-09-15' },
      AY,
      { key: 'volume', header: 'Volume', example: '220' },
      { key: 'issue', header: 'Issue', example: '3' },
      { key: 'pages', header: 'Pages', example: '101-112' },
      { key: 'indexing', header: 'Indexing', kind: 'enum', example: 'SCOPUS', help: 'SCOPUS, SCI, SCIE, WEB_OF_SCIENCE, UGC_CARE, IEEE_XPLORE, PUBMED, OTHER or NONE.' },
      { key: 'quartile', header: 'Quartile', kind: 'enum', example: 'Q1', help: 'Q1 to Q4, or NA.' },
      { key: 'impactFactor', header: 'Impact Factor', kind: 'number', example: 5.6 },
      { key: 'authorPosition', header: 'Author Position', kind: 'enum', example: 'FIRST_AUTHOR', help: 'FIRST_AUTHOR, SECOND_AUTHOR, CORRESPONDING_AUTHOR or CO_AUTHOR.' },
      { key: 'numberOfAuthors', header: 'Number of Authors', kind: 'number', example: 3 },
      { key: 'coAuthors', header: 'Co-authors', aliases: ['Coauthors', 'Other Authors'], kind: 'list', example: 'R. Kumar, S. Devi', help: 'Separate names with commas.' },
    ],
  },
  PROJECT: {
    label: 'Funded projects',
    sheet: 'Projects',
    schema: projectSchema,
    columns: [
      EMP,
      { key: 'title', header: 'Title', aliases: ['Project Title'], required: true, example: 'Low-cost soil sensor network' },
      { key: 'fundingAgency', header: 'Funding Agency', aliases: ['Agency', 'Sponsor'], required: true, example: 'DST-SERB' },
      { key: 'fundingType', header: 'Funding Type', kind: 'enum', example: 'GOVERNMENT', help: 'GOVERNMENT, INDUSTRY, INSTITUTIONAL, INTERNATIONAL or OTHER.' },
      { key: 'grantCategory', header: 'Grant Category', kind: 'enum', example: 'SPONSORED', help: 'SPONSORED, or SEED for an internal seed grant.' },
      { key: 'scheme', header: 'Scheme', example: 'Core Research Grant' },
      { key: 'sanctionNumber', header: 'Sanction Number', aliases: ['Sanction Order'], example: 'CRG/2024/000123' },
      { key: 'requestedAmount', header: 'Requested Amount', required: true, kind: 'number', example: 2500000 },
      { key: 'sanctionedAmount', header: 'Sanctioned Amount', kind: 'number', example: 2200000 },
      { key: 'receivedAmount', header: 'Received Amount', kind: 'number', example: 1100000 },
      { key: 'startDate', header: 'Start Date', kind: 'date', example: '2024-07-01' },
      { key: 'endDate', header: 'End Date', kind: 'date', example: '2027-06-30' },
      AY,
      { key: 'status', header: 'Status', required: true, kind: 'enum', example: 'ONGOING', help: 'The project stage, e.g. SUBMITTED, SANCTIONED, ONGOING or COMPLETED. Drafts and ideas cannot be imported.' },
      { key: 'coInvestigators', header: 'Co-investigators', kind: 'list', example: 'A. Raj', help: 'Separate names with commas.' },
    ],
  },
  PATENT: {
    label: 'Patents',
    sheet: 'Patents',
    schema: patentSchema,
    columns: [
      EMP,
      { key: 'title', header: 'Title', required: true, example: 'Smart irrigation controller' },
      { key: 'applicationNumber', header: 'Application Number', required: true, example: '202441012345' },
      { key: 'patentNumber', header: 'Patent Number', example: '' },
      { key: 'inventors', header: 'Inventors', required: true, kind: 'list', example: 'K. Priya, M. Arun', help: 'At least one; separate names with commas.' },
      { key: 'filingDate', header: 'Filing Date', required: true, kind: 'date', example: '2024-02-20' },
      { key: 'publicationDate', header: 'Publication Date', kind: 'date', example: '2024-08-09' },
      { key: 'grantDate', header: 'Grant Date', kind: 'date', example: '' },
      { key: 'status', header: 'Status', kind: 'enum', example: 'PUBLISHED', help: 'FILED, PUBLISHED, GRANTED, REJECTED or LAPSED.' },
      { key: 'jurisdiction', header: 'Jurisdiction', aliases: ['Country'], example: 'Indian' },
      AY,
    ],
  },
  COPYRIGHT: {
    label: 'Copyrights',
    sheet: 'Copyrights',
    schema: copyrightSchema,
    columns: [
      EMP,
      { key: 'title', header: 'Title', required: true, example: 'Lab manual for embedded systems' },
      { key: 'registrationNumber', header: 'Registration Number', required: true, example: 'L-123456/2024' },
      { key: 'applicants', header: 'Applicants', required: true, kind: 'list', example: 'K. Priya' },
      { key: 'registrationDate', header: 'Registration Date', required: true, kind: 'date', example: '2024-05-10' },
      { key: 'category', header: 'Category', required: true, example: 'Literary' },
      AY,
    ],
  },
  CONSULTANCY: {
    label: 'Consultancy',
    sheet: 'Consultancy',
    schema: consultancySchema,
    columns: [
      EMP,
      { key: 'organization', header: 'Organization', aliases: ['Organisation', 'Client'], required: true, example: 'ABC Textiles Pvt Ltd' },
      { key: 'projectTitle', header: 'Project Title', aliases: ['Title'], required: true, example: 'Energy audit of the dyeing unit' },
      { key: 'role', header: 'Role', required: true, example: 'Lead consultant' },
      { key: 'value', header: 'Value', aliases: ['Amount', 'Revenue'], required: true, kind: 'number', example: 150000 },
      { key: 'duration', header: 'Duration', required: true, example: '3 months' },
      { key: 'startDate', header: 'Start Date', required: true, kind: 'date', example: '2024-06-01' },
      { key: 'endDate', header: 'End Date', kind: 'date', example: '2024-08-31' },
      { key: 'status', header: 'Status', kind: 'enum', example: 'COMPLETED', help: 'PROPOSED, ONGOING, COMPLETED or TERMINATED.' },
      AY,
    ],
  },
  ACTIVITY: {
    label: 'Events and activities',
    sheet: 'Activities',
    schema: activitySchema,
    columns: [
      EMP,
      { key: 'activityType', header: 'Activity Type', aliases: ['Type'], required: true, kind: 'enum', example: 'FDP', help: 'CONFERENCE, WORKSHOP, SEMINAR, FDP, STTP, WEBINAR, TRAINING, TECHNICAL_EVENT or INVITED_TALK.' },
      { key: 'title', header: 'Title', required: true, example: 'FDP on Machine Learning' },
      { key: 'organizer', header: 'Organizer', aliases: ['Organiser', 'Organised By'], required: true, example: 'NIT Trichy' },
      AY,
      { key: 'startDate', header: 'Start Date', kind: 'date', example: '2024-12-02' },
      { key: 'endDate', header: 'End Date', kind: 'date', example: '2024-12-06' },
      { key: 'hours', header: 'Hours', kind: 'number', example: 30 },
      { key: 'participationRole', header: 'Participation', aliases: ['Participation Role', 'Role'], kind: 'enum', example: 'ATTENDED', help: 'ATTENDED, PRESENTED, ORGANISED or RESOURCE_PERSON.' },
      { key: 'level', header: 'Level', kind: 'enum', example: 'NATIONAL', help: 'For example INSTITUTIONAL, STATE, NATIONAL or INTERNATIONAL.' },
      { key: 'mode', header: 'Mode', example: 'Offline', help: 'Online, Offline or Hybrid.' },
      { key: 'location', header: 'Location', aliases: ['Venue', 'Place'], example: 'Tiruchirappalli' },
      { key: 'country', header: 'Country', example: 'India' },
    ],
  },
  WORKLOAD: {
    label: 'Teaching workload',
    sheet: 'Workload',
    schema: createAllocationSchema,
    columns: [
      EMP,
      { key: 'subjectCode', header: 'Subject Code', aliases: ['Course Code', 'Code'], required: true, example: 'CS3501', help: 'Must match a subject already set up for that academic year.' },
      { key: 'section', header: 'Section', required: true, example: 'A' },
      { key: 'semester', header: 'Semester', aliases: ['Sem'], required: true, kind: 'number', example: 5 },
      AY,
      { key: 'lectureHours', header: 'Lecture Hours', aliases: ['L'], kind: 'number', example: 3, help: 'Hours per week.' },
      { key: 'tutorialHours', header: 'Tutorial Hours', aliases: ['T'], kind: 'number', example: 1 },
      { key: 'practicalHours', header: 'Practical Hours', aliases: ['P', 'Lab Hours'], kind: 'number', example: 0 },
      { key: 'labBatch', header: 'Lab Batch', example: '' },
      { key: 'coordinatorResponsibility', header: 'Course Coordinator', aliases: ['Coordinator'], example: 'No', help: 'Yes or No.' },
    ],
  },
};

const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');
const enumText = (v: string) => v.trim().toUpperCase().replace(/[\s-]+/g, '_');

export function kindOrThrow(k: unknown): ImportKind {
  const v = String(k ?? '').toUpperCase();
  if (!(IMPORT_KINDS as readonly string[]).includes(v)) throw AppError.badRequest(`Choose one of: ${IMPORT_KINDS.join(', ')}.`);
  return v as ImportKind;
}

function readRows(sheet: ExcelJS.Worksheet, cols: Col[]) {
  const index = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, n) => {
    const h = norm(cellText(cell.value).replace(/\*/g, ''));
    const c = cols.find((x) => [x.header, ...(x.aliases ?? [])].some((a) => norm(a) === h));
    if (c && !index.has(c.key)) index.set(c.key, n);
  });
  const missing = cols.filter((c) => c.required && !index.has(c.key)).map((c) => c.header);
  if (missing.length) throw AppError.badRequest(`Missing column(s): ${missing.join(', ')}. Download the template to see the expected layout.`);
  const rows: Array<{ row: number; values: Record<string, string> }> = [];
  sheet.eachRow((r, n) => {
    if (n === 1) return;
    const values = Object.fromEntries(cols.map((c) => [c.key, index.has(c.key) ? cellText(r.getCell(index.get(c.key)!).value) : '']));
    if (Object.values(values).every((v) => !v)) return;
    rows.push({ row: n, values });
  });
  if (!rows.length) throw AppError.badRequest('No rows found below the header row.');
  if (rows.length > MAX_RECORD_ROWS) throw AppError.badRequest(`Too many rows (${rows.length}). Split the file into batches of ${MAX_RECORD_ROWS}.`);
  return rows;
}

/** Turns the text of a row into the input the record's own form would send */
function toInput(cols: Col[], values: Record<string, string>) {
  const out: Record<string, unknown> = {};
  for (const c of cols) {
    if (c.key === 'employeeId') continue;
    const v = values[c.key]?.trim();
    if (!v) continue;
    if (c.kind === 'list') out[c.key] = v.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    else if (c.kind === 'enum') out[c.key] = enumText(v);
    else if (c.kind === 'number') out[c.key] = Number(v.replace(/,/g, ''));
    else out[c.key] = v;
  }
  return out;
}

const zodErrors = (issues: Array<{ path: PropertyKey[]; message: string }>, cols: Col[]) =>
  issues.map((i) => {
    const col = cols.find((c) => c.key === String(i.path[0]));
    return col ? `${col.header}: ${i.message}` : i.message;
  });

type RowResult = { row: number; employeeId: string; facultyName?: string; title: string; action: 'SAVE' | 'ERROR' | 'SAVED' | 'FAILED'; errors: string[]; recordId?: string };

class RecordsImportService {
  templates() {
    return IMPORT_KINDS.map((k) => ({ kind: k, label: KINDS[k].label, columns: KINDS[k].columns.map((c) => ({ header: c.header, required: !!c.required, help: c.help })) }));
  }

  async buildTemplate(kind: ImportKind) {
    const def = KINDS[kind];
    const wb = new ExcelJS.Workbook();
    wb.creator = PRODUCT_NAME;
    const sh = wb.addWorksheet(def.sheet);
    sh.columns = def.columns.map((c) => ({ header: c.header + (c.required ? ' *' : ''), key: c.key, width: Math.max(12, c.header.length + 4) }));
    sh.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sh.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B345F' } };
    sh.addRow(Object.fromEntries(def.columns.map((c) => [c.key, c.example])));
    sh.getRow(2).font = { italic: true, color: { argb: 'FF888888' } };
    sh.views = [{ state: 'frozen', ySplit: 1 }];
    const help = wb.addWorksheet('Instructions');
    help.columns = [{ width: 24 }, { width: 100 }];
    help.addRow(['How to use', 'One record per row. Delete the grey example row first. Columns marked * are required. Dates as YYYY-MM-DD.']);
    help.addRow(['What happens', kind === 'WORKLOAD' ? 'Each row becomes a subject allocation, checked for clashes like one entered by hand.' : 'Each row is saved as the faculty member\'s own record and sent for verification, exactly as if they had submitted it.']);
    for (const c of def.columns) if (c.help) help.addRow([c.header, c.help]);
    help.getColumn(1).font = { bold: true };
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** Which faculty records this person may import for: their own, their department (HoD), or any (leaders) */
  private async scope(user: AuthenticatedUser): Promise<{ all: boolean; departmentId?: string; ownUserId?: string }> {
    // Everyone may import their own records; importing for others is a role permission
    if (!(await rolePermissionService.can(user.role, 'IMPORT_RECORDS_FOR_OTHERS'))) return { all: false, ownUserId: user.id };
    if (([ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN] as string[]).includes(user.role)) return { all: true };
    if (user.role === ROLES.HOD) {
      const d = await hodDepartmentId(user.id);
      if (!d) throw AppError.forbidden('Your account is not linked to a department.');
      return { all: false, departmentId: String(d) };
    }
    return { all: false, ownUserId: user.id };
  }

  async importFile(kind: ImportKind, file: { buffer: Buffer; originalname: string }, commit: boolean, user: AuthenticatedUser, req?: Request) {
    if (kind === 'WORKLOAD') await rolePermissionService.assert(user, 'IMPORT_WORKLOAD', 'Your role is not set to import teaching workload at this institution.');
    const def = KINDS[kind];
    const scope = await this.scope(user);
    const rows = readRows(await readWorkbook(file.buffer, file.originalname), def.columns);

    const emps = [...new Set(rows.map((r) => r.values.employeeId.trim().toUpperCase()).filter(Boolean))];
    const faculty = await Faculty.find({ employeeId: { $in: emps.map((e) => new RegExp(`^${e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')) } })
      .select('employeeId name userId departmentId')
      .lean();
    const byEmp = new Map(faculty.map((f) => [String(f.employeeId).toUpperCase(), f]));
    const users = await User.find({ _id: { $in: faculty.map((f) => f.userId).filter(Boolean) } }).select('name email employeeId role status departmentId').lean();
    const userBy = new Map(users.map((u) => [String(u._id), u]));

    const seen = new Set<string>();
    const results: Array<RowResult & { input?: Record<string, unknown>; facultyUser?: AuthenticatedUser }> = [];
    for (const r of rows) {
      const errors: string[] = [];
      const emp = r.values.employeeId.trim();
      const f = byEmp.get(emp.toUpperCase());
      if (!emp) errors.push('Employee ID is missing.');
      else if (!f) errors.push(`No faculty member with employee ID "${emp}".`);
      else if (!scope.all && scope.departmentId && String(f.departmentId) !== scope.departmentId) errors.push('That faculty member is not in your department.');
      else if (!scope.all && scope.ownUserId && String(f.userId) !== scope.ownUserId) errors.push('You can import only your own records.');
      const u = f?.userId ? userBy.get(String(f.userId)) : undefined;
      if (f && !u) errors.push('That faculty member has no login account, so the record has no owner.');

      for (const c of def.columns) if (c.required && c.key !== 'employeeId' && !r.values[c.key]?.trim()) errors.push(`${c.header} is required.`);
      const input = toInput(def.columns, r.values);
      const title = String(input.title ?? input.projectTitle ?? input.subjectCode ?? '');
      let parsed: Record<string, unknown> | undefined;
      if (kind === 'WORKLOAD') {
        const subject = await Subject.findOne({ subjectCode: String(input.subjectCode ?? '').toUpperCase(), academicYear: String(input.academicYear ?? '') }).select('_id department').lean();
        if (!subject) errors.push(`Subject ${input.subjectCode ?? ''} is not set up for ${input.academicYear ?? 'that year'}.`);
        const coord = String(r.values.coordinatorResponsibility ?? '').trim().toLowerCase();
        const p = createAllocationSchema.safeParse({ ...input, facultyId: f ? String(f._id) : 'x', subjectId: subject ? String(subject._id) : 'x', coordinatorResponsibility: ['yes', 'y', 'true', '1'].includes(coord), remarks: `Imported from ${file.originalname}` });
        if (!p.success) errors.push(...zodErrors(p.error.issues, def.columns));
        else if (f && subject && !errors.length) {
          parsed = p.data as Record<string, unknown>;
          const same = await FacultyAllocation.exists({ facultyId: f._id, subjectId: subject._id, section: p.data.section, academicYear: p.data.academicYear, semester: p.data.semester, status: { $ne: 'CANCELLED' } });
          if (same) errors.push('This allocation already exists.');
          const c = await subjectService.checkAllocationConflict(p.data as never);
          if (c.hasConflict) errors.push(...c.conflicts);
        }
      } else {
        if (kind === 'PROJECT' && ['IDEA', 'DRAFT'].includes(String(input.status ?? ''))) errors.push('Status: drafts and ideas cannot be imported; enter them on the Projects page.');
        const p = def.schema.safeParse(input);
        if (!p.success) errors.push(...zodErrors(p.error.issues, def.columns));
        else parsed = p.data as Record<string, unknown>;
        if (kind === 'PUBLICATION' && f && parsed?.doi) {
          try {
            await researchRecordService.assertNotAlreadyClaimed(f._id, String(parsed.doi));
          } catch {
            errors.push('DOI: this faculty member has already recorded that paper.');
          }
        }
      }
      if (kind === 'PUBLICATION' || kind === 'WORKLOAD') {
        const key = kind === 'PUBLICATION' ? `${emp.toUpperCase()}|${String(input.doi ?? '').toLowerCase() || title.toLowerCase()}` : `${emp.toUpperCase()}|${input.subjectCode}|${input.section}|${input.academicYear}`;
        if (seen.has(key)) errors.push('The same row appears more than once in the file.');
        seen.add(key);
      }
      results.push({
        row: r.row,
        employeeId: emp,
        facultyName: f?.name,
        title,
        action: errors.length ? 'ERROR' : 'SAVE',
        errors,
        input: errors.length ? undefined : parsed,
        facultyUser: u ? ({ id: String(u._id), name: u.name, email: u.email, employeeId: u.employeeId, role: u.role, status: u.status, departmentId: u.departmentId ? String(u.departmentId) : undefined } as AuthenticatedUser) : undefined,
      });
    }

    if (commit) {
      for (const x of results) {
        if (x.action !== 'SAVE' || !x.input) continue;
        try {
          x.recordId = await this.save(kind, x.input, x.facultyUser!, user);
          x.action = 'SAVED';
        } catch (e) {
          x.action = 'FAILED';
          x.errors.push(e instanceof Error ? e.message : 'Could not be saved.');
        }
      }
    }
    const summary = {
      total: results.length,
      valid: results.filter((x) => x.action !== 'ERROR').length,
      errors: results.filter((x) => x.action === 'ERROR').length,
      saved: results.filter((x) => x.action === 'SAVED').length,
      failed: results.filter((x) => x.action === 'FAILED').length,
    };
    if (commit) await recordAudit({ userId: user.id, action: 'RECORDS_IMPORTED', module: 'IMPORT', resource: kind, details: { kind, file: file.originalname, ...summary }, req });
    return { kind, committed: commit, summary, rows: results.map(({ input: _i, facultyUser: _u, ...rest }) => rest) };
  }

  /** Saves one row through the record's own service, so every usual check and link applies */
  private async save(kind: ImportKind, input: Record<string, unknown>, owner: AuthenticatedUser, importer: AuthenticatedUser): Promise<string> {
    const note = `Imported by ${importer.name}`;
    switch (kind) {
      case 'PUBLICATION': {
        const p = await publicationService.createPublication(owner, input as never);
        await publicationService.submitPublication(owner, String(p._id));
        return String(p._id);
      }
      case 'PROJECT': {
        const p = await projectService.createProject(owner, { ...input, remarks: input.remarks ?? note } as never);
        return String(p._id);
      }
      case 'PATENT': {
        const p = await patentService.createPatent(owner, input as never);
        await patentService.submitPatent(String(p._id), owner, note);
        return String(p._id);
      }
      case 'COPYRIGHT': {
        const p = await copyrightService.createCopyright(owner, input as never);
        await copyrightService.submitCopyright(String(p._id), owner, note);
        return String(p._id);
      }
      case 'CONSULTANCY': {
        const p = await consultancyService.createConsultancy(owner, input as never);
        await consultancyService.submitConsultancy(String(p._id), owner, note);
        return String(p._id);
      }
      case 'ACTIVITY': {
        const p = await activityService.createActivity(owner, { ...input, remarks: input.remarks ?? note } as never);
        await activityService.submitActivity(String(p._id), owner, note);
        return String(p._id);
      }
      case 'WORKLOAD': {
        const a = await subjectService.createAllocation(input as never, { id: importer.id, role: importer.role, departmentId: importer.departmentId } as never);
        return String((a as { _id: Types.ObjectId })._id);
      }
    }
  }
}

export const recordsImportService = new RecordsImportService();
