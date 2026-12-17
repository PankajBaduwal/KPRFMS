import { Types } from 'mongoose';
import { User } from '../models/User.js';
import { DocumentRecord } from '../models/Document.js';
import { ServicePolicy, DEFAULT_SERVICE_POLICY, type IApprovalStep, type IServiceEvent, type IStepApproval } from '../models/ServiceRecord.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { notificationService } from './notification.service.js';

/** The institution's approval levels, shared by service records and contributions. */
export type Actor = { id: string; name?: string; role: string; departmentId?: string };
export const INSTITUTION_WIDE: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];

export type ServicePolicyValues = typeof DEFAULT_SERVICE_POLICY;
export async function servicePolicy(): Promise<ServicePolicyValues & { updatedByName?: string }> {
  const doc = await ServicePolicy.findOne({ key: 'default' }).lean();
  if (!doc) return DEFAULT_SERVICE_POLICY;
  const steps = (k: 'orderSteps' | 'joiningSteps' | 'contributionSteps') => (doc[k]?.length ? doc[k] : DEFAULT_SERVICE_POLICY[k]).map((s) => ({ label: s.label, roles: [...s.roles] }));
  return {
    orderSteps: steps('orderSteps'),
    joiningSteps: steps('joiningSteps'),
    contributionSteps: steps('contributionSteps'),
    joiningRequired: doc.joiningRequired ?? true,
    documentRequired: doc.documentRequired ?? true,
    recordPayLevel: doc.recordPayLevel ?? false,
    promotionCategories: doc.promotionCategories ?? [],
    appointmentTypes: doc.appointmentTypes ?? [],
    eventTypes: doc.eventTypes ?? [],
    updatedByName: doc.updatedByName,
  };
}

/** Whether a person holds the role a step asks for, in the right department */
export function holdsStep(user: Actor, step: IApprovalStep | undefined, departmentId: unknown) {
  if (!step?.roles.includes(user.role)) return false;
  return user.role !== ROLES.HOD || (Boolean(user.departmentId) && String(departmentId) === user.departmentId);
}

export const alreadyActed = (user: Actor, approvals: IStepApproval[]) => approvals.some((a) => String(a.by) === user.id);

export const event = (user: Actor | null, action: string, from: string | undefined, to: string, comment?: string): IServiceEvent => ({
  action,
  from,
  to,
  by: user ? new Types.ObjectId(user.id) : undefined,
  byName: user?.name || 'System',
  role: user?.role ?? 'SYSTEM',
  comment,
  at: new Date(),
});

/** Files must be ones this person uploaded; files already on the record may stay */
export async function checkDocuments(ids: string[] | undefined, userId: string, keep: Types.ObjectId[] = []): Promise<Types.ObjectId[]> {
  if (!ids?.length) return [];
  const all = [...new Set(ids)];
  const added = all.filter((i) => !keep.some((k) => String(k) === i)).map((i) => new Types.ObjectId(i));
  const owned = added.length ? await DocumentRecord.countDocuments({ _id: { $in: added }, ownerId: new Types.ObjectId(userId), isArchived: { $ne: true } }) : 0;
  if (owned !== added.length) throw AppError.forbidden('Attach only documents you uploaded.');
  return all.map((i) => new Types.ObjectId(i));
}

export const documentList = async (ids: Types.ObjectId[] = []) =>
  ids.length ? DocumentRecord.find({ _id: { $in: ids } }).select('title originalFilename mimeType fileSize version createdAt').lean() : [];

/** Tells the people who can act on a step that something is waiting. Never fails the action itself. */
export async function notifyStep(o: { step?: IApprovalStep; departmentId: unknown; exclude: string[]; title: string; message: string; url: string; type: string; id: string; extraUserId?: string }) {
  try {
    const or: Record<string, unknown>[] = (o.step?.roles ?? []).map((role) => (role === ROLES.HOD ? { role, departmentId: o.departmentId } : { role }));
    if (o.extraUserId) or.push({ _id: new Types.ObjectId(o.extraUserId) });
    if (!or.length) return;
    const people = await User.find({ status: 'ACTIVE', $or: or } as never).select('_id').lean();
    await Promise.all(
      people
        .map((p) => String(p._id))
        .filter((id) => !o.exclude.includes(id))
        .map((recipientId) => notificationService.createNotification({ recipientId, type: 'APPROVAL_REQUIRED', title: o.title, message: o.message, relatedEntityId: o.id, relatedEntityType: o.type, actionUrl: o.url } as never))
    );
  } catch (e) {
    logger.warn(`Approval notice failed for ${o.type} ${o.id}: ${e instanceof Error ? e.message : e}`);
  }
}

export async function notifyPeople(ids: string[], o: { title: string; message: string; url: string; type: string; id: string; kind: 'APPROVED' | 'REJECTED' | 'RETURNED_FOR_CORRECTION' }) {
  await Promise.all(
    [...new Set(ids)].map((recipientId) =>
      notificationService
        .createNotification({ recipientId, type: o.kind, title: o.title, message: o.message, relatedEntityId: o.id, relatedEntityType: o.type, actionUrl: o.url } as never)
        .catch((e) => logger.warn(`Decision notice failed for ${o.type} ${o.id}: ${e instanceof Error ? e.message : e}`))
    )
  );
}
