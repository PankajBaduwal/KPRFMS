import { maskRegisterNumber } from './governance.service.js';
import { Types } from 'mongoose';
import type { Request } from 'express';
import ExcelJS from 'exceljs';
import { Student, STUDENT_STATUS, type StudentStatus } from '../models/Student.js';
import { Program } from '../models/Program.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { PRODUCT_NAME } from '../config/brand.js';
import { cellText, readWorkbook } from './faculty-import.service.js';
import { hodDepartmentId, type Actor } from './delegation.service.js';

const MAX_IMPORT_ROWS = 5000;
const READ_ALL = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN] as string[];

export interface StudentInput {
  registerNumber: string;
  name: string;
  email?: string;
  programId: string;
  batch: string;
  section?: string;
  status?: StudentStatus;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function validateBatch(batch: string): { admissionYear: number } {
  const m = /^(\d{4})-(\d{4})$/.exec(batch.trim());
  if (!m) throw AppError.badRequest(`Batch "${batch}" must look like 2022-2026.`);
  const start = Number(m[1]);
  const end = Number(m[2]);
  if (end <= start || end - start > 7) throw AppError.badRequest(`Batch "${batch}" must end 1 to 7 years after it starts.`);
  if (start < 1990 || start > new Date().getFullYear() + 1) throw AppError.badRequest(`Batch "${batch}" starts in an unexpected year.`);
  return { admissionYear: start };
}

/** Which departments the actor may manage (null = all) — HODs their own, Admin every one. */
async function manageScope(actor: Actor): Promise<string | null> {
  if (actor.role === ROLES.ADMIN) return null;
  if (actor.role === ROLES.HOD) {
    const dept = await hodDepartmentId(actor.id);
    if (!dept) throw AppError.forbidden('You are not assigned as HOD of any department.');
    return dept.toString();
  }
  throw AppError.forbidden('Only the Administrator or an HOD can change student records.');
}

/** Which departments the actor may list in full (null = all). */
async function readScope(actor: Actor): Promise<string | null> {
  if (READ_ALL.includes(actor.role)) return null;
  if (actor.role === ROLES.HOD) return manageScope(actor);
  throw AppError.forbidden('Only leadership and administrators can list student records.');
}

async function programFor(programId: string) {
  if (!Types.ObjectId.isValid(programId)) throw AppError.badRequest('Choose a programme.');
  const program = await Program.findById(programId).select('code departmentId status').lean();
  if (!program) throw AppError.badRequest('That programme was not found.');
  return program;
}

export const studentService = {
  async list(
    actor: Actor,
    f: { search?: string; programId?: string; departmentId?: string; batch?: string; status?: StudentStatus; page: number; limit: number }
  ) {
    const scope = await readScope(actor);
    const q: Record<string, unknown> = {};
    if (scope) {
      if (f.departmentId && f.departmentId !== scope) throw AppError.forbidden('You can list students of your own department only.');
      q.departmentId = new Types.ObjectId(scope);
    } else if (f.departmentId) q.departmentId = new Types.ObjectId(f.departmentId);
    if (f.programId) q.programId = new Types.ObjectId(f.programId);
    if (f.batch) q.batch = f.batch;
    if (f.status) q.status = f.status;
    if (f.search) {
      const rx = new RegExp(escapeRegex(f.search), 'i');
      q.$or = [{ name: rx }, { registerNumber: rx }, { email: rx }];
    }
    const [rows, total, batches] = await Promise.all([
      Student.find(q)
        .sort({ batch: -1, registerNumber: 1 })
        .skip((f.page - 1) * f.limit)
        .limit(f.limit)
        .populate('departmentId', 'name code')
        .lean(),
      Student.countDocuments(q),
      Student.distinct('batch', scope ? { departmentId: new Types.ObjectId(scope) } : {}),
    ]);
    return {
      // Erased students keep their register number for linking, shown masked
      data: rows.map((r) => (r.personalDataErasedAt ? { ...r, registerNumber: maskRegisterNumber(r.registerNumber), email: undefined } : r)),
      batches: (batches as string[]).sort().reverse(),
      pagination: { page: f.page, limit: f.limit, total, totalPages: Math.max(1, Math.ceil(total / f.limit)) },
    };
  },

  /**
   * Find students to link to a record (any signed-in staff member, whole institution).
   * Returns only identifying fields, at most 20 rows, and needs at least 2 characters.
   */
  async lookup(search: string) {
    const s = search.trim();
    if (s.length < 2) return [];
    const rx = new RegExp(escapeRegex(s), 'i');
    const rows = await Student.find({ $or: [{ name: rx }, { registerNumber: rx }], personalDataErasedAt: { $exists: false } })
      .select('registerNumber name programCode batch status departmentId')
      .populate('departmentId', 'code')
      .sort({ registerNumber: 1 })
      .limit(20)
      .lean();
    return rows.map((r) => ({
      _id: r._id,
      registerNumber: r.registerNumber,
      name: r.name,
      programCode: r.programCode,
      departmentCode: (r.departmentId as unknown as { code?: string })?.code,
      batch: r.batch,
      status: r.status,
    }));
  },

  async create(input: StudentInput, actor: Actor, req?: Request) {
    const scope = await manageScope(actor);
    const program = await programFor(input.programId);
    if (scope && program.departmentId.toString() !== scope) throw AppError.forbidden('You can add students only to programmes of your own department.');
    const { admissionYear } = validateBatch(input.batch);
    const reg = input.registerNumber.trim().toUpperCase();
    if (await Student.exists({ registerNumber: reg })) throw AppError.conflict(`A student with register number ${reg} already exists.`);
    const student = await Student.create({
      ...input,
      registerNumber: reg,
      programId: program._id,
      programCode: program.code,
      departmentId: program.departmentId,
      admissionYear,
      createdBy: new Types.ObjectId(actor.id),
    });
    await recordAudit({ action: 'STUDENT_CREATED', module: 'STUDENTS', resource: 'Student', resourceId: student._id, req, newState: { registerNumber: reg, name: input.name, program: program.code, batch: input.batch } });
    return student;
  },

  async update(id: string, input: Partial<StudentInput>, actor: Actor, req?: Request) {
    const scope = await manageScope(actor);
    const student = await this.find(id);
    if (scope && student.departmentId.toString() !== scope) throw AppError.forbidden('This student belongs to another department.');
    const before = student.toJSON();
    if (input.programId && input.programId !== student.programId.toString()) {
      const program = await programFor(input.programId);
      if (scope && program.departmentId.toString() !== scope) throw AppError.forbidden('You can move students only between programmes of your own department.');
      student.programId = program._id as Types.ObjectId;
      student.programCode = program.code;
      student.departmentId = program.departmentId as Types.ObjectId;
    }
    if (input.registerNumber) {
      const reg = input.registerNumber.trim().toUpperCase();
      if (reg !== student.registerNumber && (await Student.exists({ registerNumber: reg }))) throw AppError.conflict(`Register number ${reg} is already used.`);
      student.registerNumber = reg;
    }
    if (input.batch) {
      student.batch = input.batch;
      student.admissionYear = validateBatch(input.batch).admissionYear;
    }
    if (input.name !== undefined) student.name = input.name;
    if (input.email !== undefined) student.email = input.email || undefined;
    if (input.section !== undefined) student.section = input.section || undefined;
    if (input.status) student.status = input.status;
    student.updatedBy = new Types.ObjectId(actor.id);
    await student.save();
    await recordAudit({ action: 'STUDENT_UPDATED', module: 'STUDENTS', resource: 'Student', resourceId: student._id, req, previousState: before as unknown as Record<string, unknown>, newState: student.toJSON() as unknown as Record<string, unknown> });
    return student;
  },

  async remove(id: string, actor: Actor, req?: Request) {
    const scope = await manageScope(actor);
    const student = await this.find(id);
    if (scope && student.departmentId.toString() !== scope) throw AppError.forbidden('This student belongs to another department.');
    await student.deleteOne();
    await recordAudit({ action: 'STUDENT_DELETED', module: 'STUDENTS', resource: 'Student', resourceId: student._id, req, previousState: { registerNumber: student.registerNumber, name: student.name } });
  },

  async find(id: string) {
    if (!Types.ObjectId.isValid(id)) throw AppError.badRequest('Invalid student id.');
    const student = await Student.findById(id);
    if (!student) throw AppError.notFound('Student not found.');
    return student;
  },

  async buildTemplate(): Promise<Buffer> {
    const programs = await Program.find({ status: 'ACTIVE' }).select('code name').sort({ code: 1 }).lean();
    const workbook = new ExcelJS.Workbook();
    workbook.creator = PRODUCT_NAME;
    const sheet = workbook.addWorksheet('Students');
    sheet.columns = IMPORT_COLUMNS.map((c) => ({ header: c.header + (c.required ? ' *' : ''), key: c.key, width: c.width }));
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B345F' } };
    sheet.addRow({ registerNumber: '22CS001', name: 'Example Student', programCode: programs[0]?.code ?? 'BE-CSE', batch: '2022-2026', section: 'A', email: '', status: 'ACTIVE' });
    sheet.getRow(2).font = { italic: true, color: { argb: 'FF888888' } };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    const help = workbook.addWorksheet('Instructions');
    help.columns = [{ width: 22 }, { width: 90 }];
    [
      ['How to use', 'One student per row on the "Students" sheet. Delete the grey example row first.'],
      ['Only what is needed', 'This is a minimal list used to link students to publications, patents and projects. Do not add marks, fees or contact details.'],
      ['Programme Code', `One of: ${programs.map((p) => p.code).join(', ') || '(add programmes under Admin > Departments first)'}`],
      ['Batch', 'Admission year and graduation year, e.g. 2022-2026.'],
      ['Status', 'ACTIVE (default), GRADUATED or LEFT.'],
    ].forEach((r) => help.addRow(r));
    help.getColumn(1).font = { bold: true };
    return Buffer.from(await workbook.xlsx.writeBuffer());
  },

  /** Checks every row; with commit=true also writes the valid ones. Nothing is written when commit=false. */
  async importFile(file: { buffer: Buffer; originalname: string }, mode: 'CREATE_ONLY' | 'UPSERT', commit: boolean, actor: Actor, req?: Request) {
    const scope = await manageScope(actor);
    const sheet = await readWorkbook(file.buffer, file.originalname);
    const rows = parseImportRows(sheet);

    const programs = await Program.find({}).select('code departmentId status').lean();
    const programByCode = new Map(programs.map((p) => [p.code.toUpperCase(), p]));
    const existing = await Student.find({ registerNumber: { $in: rows.map((r) => r.registerNumber.toUpperCase()) } })
      .select('registerNumber departmentId name programCode batch section email status')
      .lean();
    const existingByReg = new Map(existing.map((s) => [s.registerNumber, s]));
    const seen = new Set<string>();

    const results = rows.map((r) => {
      const errors: string[] = [];
      const reg = r.registerNumber.trim().toUpperCase();
      if (!reg) errors.push('Register number is missing.');
      if (!r.name.trim()) errors.push('Name is missing.');
      if (seen.has(reg)) errors.push('This register number appears more than once in the file.');
      seen.add(reg);
      const program = programByCode.get(r.programCode.trim().toUpperCase());
      if (!program) errors.push(`Programme "${r.programCode}" was not found.`);
      else if (scope && program.departmentId.toString() !== scope) errors.push(`Programme ${program.code} belongs to another department.`);
      let admissionYear = 0;
      try {
        admissionYear = validateBatch(r.batch).admissionYear;
      } catch (e) {
        errors.push((e as Error).message);
      }
      const status = (r.status.trim().toUpperCase() || 'ACTIVE') as StudentStatus;
      if (!Object.values(STUDENT_STATUS).includes(status)) errors.push(`Status "${r.status}" must be ACTIVE, GRADUATED or LEFT.`);
      if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) errors.push(`"${r.email}" is not an email address.`);

      const current = existingByReg.get(reg);
      let action: 'CREATE' | 'UPDATE' | 'SKIP' | 'ERROR' = current ? (mode === 'UPSERT' ? 'UPDATE' : 'SKIP') : 'CREATE';
      if (current && scope && current.departmentId.toString() !== scope) errors.push('This student is recorded under another department.');
      if (errors.length) action = 'ERROR';
      return {
        row: r.row,
        registerNumber: reg,
        name: r.name.trim(),
        action,
        errors,
        data: program
          ? { registerNumber: reg, name: r.name.trim(), email: r.email.trim().toLowerCase() || undefined, programId: program._id, programCode: program.code, departmentId: program.departmentId, batch: r.batch.trim(), admissionYear, section: r.section.trim().toUpperCase() || undefined, status }
          : null,
      };
    });

    const summary = {
      total: results.length,
      create: results.filter((r) => r.action === 'CREATE').length,
      update: results.filter((r) => r.action === 'UPDATE').length,
      skip: results.filter((r) => r.action === 'SKIP').length,
      error: results.filter((r) => r.action === 'ERROR').length,
    };

    if (commit) {
      const actorId = new Types.ObjectId(actor.id);
      for (const r of results) {
        if (!r.data) continue;
        if (r.action === 'CREATE') await Student.create({ ...r.data, createdBy: actorId });
        else if (r.action === 'UPDATE') await Student.updateOne({ registerNumber: r.registerNumber }, { $set: { ...r.data, updatedBy: actorId } });
      }
      await recordAudit({ action: 'STUDENTS_IMPORTED', module: 'STUDENTS', resource: 'Student', req, details: { file: file.originalname, mode, ...summary } });
    }

    return { committed: commit, mode, summary, rows: results.map(({ data: _data, ...rest }) => rest) };
  },
};

const IMPORT_COLUMNS = [
  { key: 'registerNumber', header: 'Register Number', aliases: ['Reg No', 'Registration Number', 'Roll Number', 'Roll No'], required: true, width: 18 },
  { key: 'name', header: 'Name', aliases: ['Student Name', 'Full Name'], required: true, width: 28 },
  { key: 'programCode', header: 'Programme Code', aliases: ['Program Code', 'Programme', 'Program'], required: true, width: 16 },
  { key: 'batch', header: 'Batch', aliases: ['Batch Year'], required: true, width: 12 },
  { key: 'section', header: 'Section', aliases: [], required: false, width: 9 },
  { key: 'email', header: 'Email', aliases: ['Email Address', 'Student Email'], required: false, width: 28 },
  { key: 'status', header: 'Status', aliases: [], required: false, width: 12 },
] as const;

type ImportKey = (typeof IMPORT_COLUMNS)[number]['key'];
const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');

function parseImportRows(sheet: ExcelJS.Worksheet) {
  const index = new Map<ImportKey, number>();
  sheet.getRow(1).eachCell((cell, col) => {
    const h = norm(cellText(cell.value));
    const match = IMPORT_COLUMNS.find((c) => [c.header, ...c.aliases].some((x) => norm(x) === h));
    if (match && !index.has(match.key)) index.set(match.key, col);
  });
  const missing = IMPORT_COLUMNS.filter((c) => c.required && !index.has(c.key)).map((c) => c.header);
  if (missing.length) throw AppError.badRequest(`Missing column(s): ${missing.join(', ')}. Download the template to see the expected layout.`);
  const out: Array<Record<ImportKey, string> & { row: number }> = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const get = (k: ImportKey) => (index.has(k) ? cellText(row.getCell(index.get(k)!).value) : '');
    const entry = Object.fromEntries(IMPORT_COLUMNS.map((c) => [c.key, get(c.key)])) as Record<ImportKey, string>;
    if (!entry.registerNumber && !entry.name && !entry.programCode) return;
    out.push({ ...entry, row: rowNumber });
  });
  if (out.length === 0) throw AppError.badRequest('No rows found below the header row.');
  if (out.length > MAX_IMPORT_ROWS) throw AppError.badRequest(`Too many rows (${out.length}). Split the file into batches of ${MAX_IMPORT_ROWS}.`);
  return out;
}
