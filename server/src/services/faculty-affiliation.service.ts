import { Types } from 'mongoose';
import type { Request } from 'express';
import { Faculty } from '../models/Faculty.js';
import { Program } from '../models/Program.js';
import { SystemMasterItem, MASTER_CATEGORIES, DEFAULT_FACULTY_CATEGORIES } from '../models/SystemMasterItem.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { assertNotServiceManaged } from './service-guard.js';
import { hodDepartmentId, type Actor } from './delegation.service.js';

const READ_ALL = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN] as string[];

async function loadFaculty(facultyId: string) {
  if (!Types.ObjectId.isValid(facultyId)) throw AppError.badRequest('Invalid faculty id.');
  const faculty = await Faculty.findById(facultyId);
  if (!faculty) throw AppError.notFound('Faculty profile not found.');
  return faculty;
}

export const facultyAffiliationService = {
  /** Faculty categories in force (active master items), in display order. */
  async categories() {
    return SystemMasterItem.find({ category: MASTER_CATEGORIES.FACULTY_CATEGORY, isActive: true }).select('code name description').sort({ order: 1, name: 1 }).lean();
  },

  /** Adds the suggested categories that are missing; existing ones are left untouched. */
  async loadDefaultCategories(req?: Request) {
    let added = 0;
    for (const [i, c] of DEFAULT_FACULTY_CATEGORIES.entries()) {
      const res = await SystemMasterItem.updateOne(
        { category: MASTER_CATEGORIES.FACULTY_CATEGORY, code: c.code },
        { $setOnInsert: { ...c, category: MASTER_CATEGORIES.FACULTY_CATEGORY, order: i + 1, isActive: true, isSystem: false } },
        { upsert: true }
      );
      added += res.upsertedCount;
    }
    if (added) await recordAudit({ action: 'MASTER_ITEM_CREATED', module: 'SETTINGS', resource: 'SystemMasterItem', req, details: { category: MASTER_CATEGORIES.FACULTY_CATEGORY, added } });
    return { added };
  },

  async get(facultyId: string, actor: Actor) {
    const faculty = await loadFaculty(facultyId);
    const own = faculty.userId?.toString() === actor.id;
    if (!own && !READ_ALL.includes(actor.role)) {
      const dept = actor.role === ROLES.HOD ? await hodDepartmentId(actor.id) : null;
      if (!dept || dept.toString() !== faculty.departmentId?.toString()) throw AppError.forbidden('You cannot view this faculty member’s affiliations.');
    }
    const programIds = (faculty.programmeAffiliations ?? []).map((a) => a.programId);
    const programs = await Program.find({ _id: { $in: programIds } }).select('code name degreeLevel departmentId').lean();
    const byId = new Map(programs.map((p) => [p._id.toString(), p]));
    return {
      facultyId: faculty._id,
      facultyCategory: faculty.facultyCategory ?? null,
      programmeAffiliations: (faculty.programmeAffiliations ?? []).map((a) => ({
        programId: a.programId,
        isPrimary: a.isPrimary,
        program: byId.get(a.programId.toString()) ?? null,
      })),
    };
  },

  /** Admin for anyone; an HOD for faculty of their own department. */
  async update(
    facultyId: string,
    input: { facultyCategory?: string | null; programmeAffiliations?: Array<{ programId: string; isPrimary?: boolean }> },
    actor: Actor,
    req?: Request
  ) {
    const faculty = await loadFaculty(facultyId);
    if (actor.role === ROLES.HOD) {
      const dept = await hodDepartmentId(actor.id);
      if (!dept || dept.toString() !== faculty.departmentId?.toString()) throw AppError.forbidden('An HOD can change affiliations only for faculty of their own department.');
    } else if (actor.role !== ROLES.ADMIN) {
      throw AppError.forbidden('Only the Administrator or the HOD can change faculty affiliations.');
    }
    const before = { facultyCategory: faculty.facultyCategory ?? null, programmeAffiliations: faculty.programmeAffiliations?.map((a) => ({ programId: a.programId.toString(), isPrimary: a.isPrimary })) };

    if (input.facultyCategory !== undefined && (input.facultyCategory || '').toUpperCase() !== (faculty.facultyCategory ?? '')) await assertNotServiceManaged({ _id: faculty._id }, ['classification']);
    if (input.facultyCategory !== undefined) {
      if (input.facultyCategory) {
        const code = input.facultyCategory.toUpperCase();
        const exists = await SystemMasterItem.exists({ category: MASTER_CATEGORIES.FACULTY_CATEGORY, code, isActive: true });
        if (!exists) throw AppError.badRequest(`"${code}" is not an active faculty category. Add it under Admin > Master lists first.`);
        faculty.facultyCategory = code;
      } else {
        faculty.facultyCategory = undefined;
      }
    }

    if (input.programmeAffiliations !== undefined) {
      const ids = [...new Set(input.programmeAffiliations.map((a) => a.programId))];
      if (ids.length !== input.programmeAffiliations.length) throw AppError.badRequest('A programme is listed twice.');
      if (ids.some((id) => !Types.ObjectId.isValid(id))) throw AppError.badRequest('Invalid programme id.');
      const found = await Program.countDocuments({ _id: { $in: ids }, status: 'ACTIVE' });
      if (found !== ids.length) throw AppError.badRequest('One or more programmes were not found or are inactive.');
      const primaries = input.programmeAffiliations.filter((a) => a.isPrimary).length;
      if (primaries > 1) throw AppError.badRequest('Only one programme can be the primary one.');
      faculty.programmeAffiliations = input.programmeAffiliations.map((a, i) => ({
        programId: new Types.ObjectId(a.programId),
        // The first programme is primary when none is marked
        isPrimary: primaries ? !!a.isPrimary : i === 0,
      }));
    }

    await faculty.save();
    await recordAudit({
      action: 'FACULTY_AFFILIATION_UPDATED',
      module: 'FACULTY',
      resource: 'Faculty',
      resourceId: faculty._id,
      req,
      previousState: before,
      newState: { facultyCategory: faculty.facultyCategory ?? null, programmeAffiliations: faculty.programmeAffiliations.map((a) => ({ programId: a.programId.toString(), isPrimary: a.isPrimary })) },
    });
    return this.get(facultyId, actor);
  },
};
