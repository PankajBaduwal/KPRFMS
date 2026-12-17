import { Types } from 'mongoose';
import type { Request } from 'express';
import {
  Delegation,
  DELEGABLE_RECORD_TYPES,
  DEFAULT_DELEGATED_TYPES,
  DELEGATION_CAPABILITIES,
  type DelegationCapability,
  DELEGATION_STATUS,
  type DelegableRecordType,
  type IDelegation,
} from '../models/Delegation.js';
import { Department } from '../models/Department.js';
import { Faculty } from '../models/Faculty.js';
import { User, USER_STATUS } from '../models/User.js';
import { InstitutionSettings } from '../models/InstitutionSettings.js';
import { Publication } from '../models/Publication.js';
import { Project } from '../models/Project.js';
import { AcademicActivity } from '../models/AcademicActivity.js';
import { Patent } from '../models/Patent.js';
import { Copyright } from '../models/Copyright.js';
import { Consultancy } from '../models/Consultancy.js';
import { Prototype } from '../models/Prototype.js';
import { OrganisedEvent } from '../models/OrganisedEvent.js';
import { StudentFeedback } from '../models/StudentFeedback.js';
import { StudentProject } from '../models/StudentProject.js';
import { InstitutionalContribution } from '../models/InstitutionalContribution.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { notificationService } from './notification.service.js';

export interface Actor {
  id: string;
  name: string;
  role: string;
}

const ELEVATED = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN] as string[];
const DAY_MS = 24 * 60 * 60 * 1000;

/** The record models a delegate may verify, by approval-queue record type. */
const RECORD_MODELS: Record<DelegableRecordType, { findById: (id: unknown) => any }> = {
  PUBLICATION: Publication,
  PROJECT: Project,
  ACADEMIC_ACTIVITY: AcademicActivity,
  PATENT: Patent,
  COPYRIGHT: Copyright,
  CONSULTANCY: Consultancy,
  STUDENT_PROJECT: StudentProject,
  PROTOTYPE: Prototype,
  ORGANISED_EVENT: OrganisedEvent,
  STUDENT_FEEDBACK: StudentFeedback,
  CONTRIBUTION: InstitutionalContribution,
};

export const isDelegableRecordType = (t: string): t is DelegableRecordType =>
  (DELEGABLE_RECORD_TYPES as readonly string[]).includes(t);

/** The department an HOD heads (hodId may hold the user id or, in older data, the faculty profile id). */
export async function hodDepartmentId(userId: string): Promise<Types.ObjectId | null> {
  const uid = new Types.ObjectId(userId);
  const faculty = await Faculty.findOne({ userId: uid }).select('_id departmentId').lean();
  const ids: Types.ObjectId[] = [uid, ...(faculty ? [faculty._id as Types.ObjectId] : [])];
  const dept = await Department.findOne({ hodId: { $in: ids } }).select('_id').lean();
  if (dept) return dept._id as Types.ObjectId;
  return (faculty?.departmentId as Types.ObjectId | undefined) ?? null;
}

function effectiveFilter(userId: string, now = new Date()) {
  return {
    delegateUserId: new Types.ObjectId(userId),
    capability: DELEGATION_CAPABILITIES.VERIFY_RECORDS,
    status: DELEGATION_STATUS.ACTIVE,
    startsAt: { $lte: now },
    endsAt: { $gte: now },
  };
}

function covers(d: Pick<IDelegation, 'departmentIds' | 'recordTypes'>, deptId: string, recordType?: string) {
  const deptOk = d.departmentIds.some((x) => x.toString() === deptId);
  const typeOk = !recordType || (d.recordTypes.length === 0 && (DEFAULT_DELEGATED_TYPES as string[]).includes(recordType)) || (d.recordTypes as string[]).includes(recordType);
  return deptOk && typeOk;
}

export const delegationService = {
  async getPolicy() {
    const s = await InstitutionSettings.findOne().select('delegationPolicy').lean();
    return { allowHodDelegation: s?.delegationPolicy?.allowHodDelegation ?? true, maxDays: s?.delegationPolicy?.maxDays ?? 180 };
  },

  async updatePolicy(input: { allowHodDelegation: boolean; maxDays: number }, actor: Actor, req?: Request) {
    const before = await this.getPolicy();
    const settings = await InstitutionSettings.findOne();
    if (!settings) throw AppError.notFound('Institution settings have not been set up yet.');
    settings.delegationPolicy = { allowHodDelegation: input.allowHodDelegation, maxDays: input.maxDays };
    settings.updatedBy = new Types.ObjectId(actor.id);
    await settings.save();
    await recordAudit({ action: 'DELEGATION_POLICY_UPDATED', module: 'SETTINGS', resource: 'InstitutionSettings', resourceId: settings._id, req, previousState: before, newState: input });
    return this.getPolicy();
  },

  /** Delegations the actor may see: all for leadership, those touching their department for an HOD. */
  async list(actor: Actor, filters: { status?: 'ACTIVE' | 'REVOKED' | 'EXPIRED' | 'ALL' }) {
    const query: Record<string, unknown> = {};
    if (actor.role === ROLES.HOD) {
      const dept = await hodDepartmentId(actor.id);
      if (!dept) throw AppError.forbidden('You are not assigned as HOD of any department.');
      query.departmentIds = dept;
    } else if (!ELEVATED.includes(actor.role)) {
      throw AppError.forbidden('Only the HOD, Dean, Principal or Administrator can manage delegations.');
    }
    const now = new Date();
    if (filters.status === 'ACTIVE') Object.assign(query, { status: DELEGATION_STATUS.ACTIVE, endsAt: { $gte: now } });
    else if (filters.status === 'REVOKED') query.status = DELEGATION_STATUS.REVOKED;
    else if (filters.status === 'EXPIRED') Object.assign(query, { status: DELEGATION_STATUS.ACTIVE, endsAt: { $lt: now } });

    const rows = await Delegation.find(query).sort({ createdAt: -1 }).limit(500).populate('departmentIds', 'name code').lean();
    return rows.map((d) => ({ ...d, state: stateOf(d, now) }));
  },

  /** The signed-in user's own delegations that are in force now. */
  async mine(userId: string) {
    const rows = await Delegation.find(effectiveFilter(userId)).populate('departmentIds', 'name code').sort({ endsAt: 1 }).lean();
    const departments = new Map<string, { _id: string; name: string; code: string }>();
    const recordTypes = new Set<string>();
    for (const d of rows) {
      for (const dep of d.departmentIds as unknown as Array<{ _id: Types.ObjectId; name: string; code: string }>) {
        departments.set(dep._id.toString(), { _id: dep._id.toString(), name: dep.name, code: dep.code });
      }
      (d.recordTypes.length ? d.recordTypes : DEFAULT_DELEGATED_TYPES).forEach((t) => recordTypes.add(t));
    }
    const coordinatorDepartments = await this.coordinatorDepartments(userId);
    return { delegations: rows, departments: [...departments.values()], recordTypes: [...recordTypes], coordinatorDepartments };
  },

  async grant(
    input: { delegateUserId: string; departmentIds: string[]; recordTypes: DelegableRecordType[]; startsAt?: Date; endsAt: Date; reason: string; capability?: DelegationCapability },
    actor: Actor,
    req?: Request
  ) {
    const policy = await this.getPolicy();
    const deptIds = [...new Set(input.departmentIds)];
    const capability = input.capability ?? DELEGATION_CAPABILITIES.VERIFY_RECORDS;
    const coordinator = capability === DELEGATION_CAPABILITIES.ACCREDITATION_REPORTS;

    if (actor.role === ROLES.HOD) {
      if (!policy.allowHodDelegation) throw AppError.forbidden('Your institution does not allow HODs to delegate verification.');
      const own = await hodDepartmentId(actor.id);
      if (!own || deptIds.some((d) => d !== own.toString())) {
        throw AppError.forbidden('An HOD can delegate verification only for their own department.');
      }
    } else if (!ELEVATED.includes(actor.role)) {
      throw AppError.forbidden('Only the HOD, Dean, Principal or Administrator can delegate verification.');
    }

    if (input.delegateUserId === actor.id) throw AppError.badRequest('You cannot delegate to yourself.');
    const delegate = await User.findById(input.delegateUserId).select('name employeeId role status').lean();
    if (!delegate) throw AppError.notFound('The person you chose was not found.');
    if (delegate.role !== ROLES.FACULTY) {
      throw AppError.badRequest(
        coordinator
          ? 'Coordinator access is for a faculty member; leadership roles can already prepare these reports.'
          : 'Verification can be delegated only to a faculty member; leadership roles already verify records.'
      );
    }
    if (delegate.status !== USER_STATUS.ACTIVE) throw AppError.badRequest(`${delegate.name}'s account is not active.`);

    const depts = await Department.find({ _id: { $in: deptIds }, isActive: true }).select('_id').lean();
    if (depts.length !== deptIds.length) throw AppError.badRequest('One or more departments were not found or are inactive.');

    const startsAt = input.startsAt ?? new Date();
    if (input.endsAt.getTime() <= startsAt.getTime()) throw AppError.badRequest('The end date must be after the start date.');
    const days = Math.ceil((input.endsAt.getTime() - startsAt.getTime()) / DAY_MS);
    if (days > policy.maxDays) throw AppError.badRequest(`A delegation may last at most ${policy.maxDays} days under your institution's policy.`);

    const delegation = await Delegation.create({
      delegateUserId: delegate._id,
      delegateName: delegate.name,
      delegateEmployeeId: delegate.employeeId,
      capability,
      departmentIds: deptIds.map((d) => new Types.ObjectId(d)),
      recordTypes: coordinator ? [] : [...new Set(input.recordTypes)],
      startsAt,
      endsAt: input.endsAt,
      reason: input.reason,
      grantedBy: new Types.ObjectId(actor.id),
      grantedByName: actor.name,
      grantedByRole: actor.role,
    });

    await recordAudit({
      action: 'DELEGATION_GRANTED',
      module: 'APPROVALS',
      resource: 'Delegation',
      resourceId: delegation._id,
      req,
      newState: { delegate: delegate.name, capability, departmentIds: deptIds, recordTypes: delegation.recordTypes, startsAt, endsAt: input.endsAt },
      reason: input.reason,
    });
    await notificationService
      .notifySystemNotification({
        recipientId: delegate._id,
        senderId: actor.id,
        title: coordinator ? 'You are an accreditation coordinator' : 'You can now verify records',
        message: coordinator
          ? `${actor.name} has asked you to prepare accreditation reports until ${input.endsAt.toDateString()}.`
          : `${actor.name} has asked you to verify submitted records until ${input.endsAt.toDateString()}.`,
        actionUrl: coordinator ? '/portal/accreditation' : '/portal/approvals?status=PENDING&sort=oldest',
      })
      .catch(() => undefined);

    return delegation;
  },

  async revoke(id: string, reason: string, actor: Actor, req?: Request) {
    if (!Types.ObjectId.isValid(id)) throw AppError.badRequest('Invalid delegation id.');
    const delegation = await Delegation.findById(id);
    if (!delegation) throw AppError.notFound('Delegation not found.');
    if (delegation.status === DELEGATION_STATUS.REVOKED) throw AppError.badRequest('This delegation has already been revoked.');

    if (actor.role === ROLES.HOD) {
      const own = await hodDepartmentId(actor.id);
      const onlyOwn = own && delegation.departmentIds.every((d) => d.toString() === own.toString());
      if (!onlyOwn) throw AppError.forbidden('An HOD can revoke only delegations for their own department.');
    } else if (!ELEVATED.includes(actor.role)) {
      throw AppError.forbidden('Only the HOD, Dean, Principal or Administrator can revoke delegations.');
    }

    delegation.status = DELEGATION_STATUS.REVOKED;
    delegation.revokedAt = new Date();
    delegation.revokedBy = new Types.ObjectId(actor.id);
    delegation.revokedByName = actor.name;
    delegation.revokeReason = reason;
    await delegation.save();

    await recordAudit({ action: 'DELEGATION_REVOKED', module: 'APPROVALS', resource: 'Delegation', resourceId: delegation._id, req, reason });
    return delegation;
  },

  /** Departments a faculty member may prepare accreditation reports for right now (as coordinator). */
  async coordinatorDepartments(userId: string): Promise<string[]> {
    const rows = await Delegation.find({ ...effectiveFilter(userId), capability: DELEGATION_CAPABILITIES.ACCREDITATION_REPORTS }).select('departmentIds').lean();
    return [...new Set(rows.flatMap((d) => d.departmentIds.map(String)))];
  },

  /** Coordinators in force for a department (names), shown as data owners */
  async coordinatorsFor(departmentId?: string): Promise<string[]> {
    const now = new Date();
    const q: Record<string, unknown> = { capability: DELEGATION_CAPABILITIES.ACCREDITATION_REPORTS, status: DELEGATION_STATUS.ACTIVE, startsAt: { $lte: now }, endsAt: { $gte: now } };
    if (departmentId) q.departmentIds = new Types.ObjectId(departmentId);
    const rows = await Delegation.find(q as never).select('delegateName').lean();
    return [...new Set(rows.map((r) => r.delegateName))];
  },

  /** Departments and record types a faculty delegate may verify right now. */
  async verifierScope(userId: string) {
    const rows = await Delegation.find(effectiveFilter(userId)).select('departmentIds recordTypes').lean();
    return rows;
  },

  /** The department a delegate is working in: the requested one if covered, else the first covered. */
  async resolveDelegateDepartment(userId: string, requestedDeptId?: string): Promise<Types.ObjectId> {
    const rows = await this.verifierScope(userId);
    if (rows.length === 0) throw AppError.forbidden('You have no verification delegation in force.');
    const all = rows.flatMap((d) => d.departmentIds.map((x) => x.toString()));
    if (requestedDeptId) {
      if (!all.includes(requestedDeptId)) throw AppError.forbidden('You have not been asked to verify records for that department.');
      return new Types.ObjectId(requestedDeptId);
    }
    return new Types.ObjectId(all[0]);
  },

  /** Record types a delegate may see in one department (union over their delegations). */
  async allowedRecordTypes(userId: string, deptId: string): Promise<DelegableRecordType[]> {
    const rows = await this.verifierScope(userId);
    const types = new Set<DelegableRecordType>();
    for (const d of rows) {
      if (!d.departmentIds.some((x) => x.toString() === deptId)) continue;
      (d.recordTypes.length ? d.recordTypes : DEFAULT_DELEGATED_TYPES).forEach((t) => types.add(t as DelegableRecordType));
    }
    return [...types];
  },

  /**
   * Throws unless the delegate holds a delegation in force covering this record's department
   * and type. Returns the delegation so the action can be attributed to it.
   */
  async assertDelegateMayVerify(userId: string, recordType: string, recordId: string): Promise<IDelegation> {
    if (!isDelegableRecordType(recordType)) {
      throw AppError.forbidden('This kind of record can be verified only by academic leadership.');
    }
    if (!Types.ObjectId.isValid(recordId)) throw AppError.badRequest('Invalid record ID');
    const record = await RECORD_MODELS[recordType].findById(recordId).select('departmentId').lean();
    if (!record) throw AppError.notFound('Record not found');
    const deptId = record.departmentId?.toString();
    const rows = await Delegation.find(effectiveFilter(userId));
    const match = deptId ? rows.find((d) => covers(d, deptId, recordType)) : undefined;
    if (!match) throw AppError.forbidden('You have not been asked to verify this record.');
    return match;
  },
};

function stateOf(d: { status: string; startsAt: Date; endsAt: Date }, now: Date): 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'REVOKED' {
  if (d.status === DELEGATION_STATUS.REVOKED) return 'REVOKED';
  if (new Date(d.endsAt) < now) return 'EXPIRED';
  if (new Date(d.startsAt) > now) return 'SCHEDULED';
  return 'ACTIVE';
}
