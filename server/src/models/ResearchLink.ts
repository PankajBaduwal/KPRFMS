import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';

/**
 * Links a funded or supervised piece of work to what came out of it: a seed grant or sponsored
 * project, a consultancy, a prototype or a student project ("source") to its publications,
 * patents, copyrights, prototypes, student projects and awards ("outcome").
 *
 * Publications are linked through their shared record (one per paper), so a paper written by
 * three colleagues is one outcome of the grant, not three.
 */
export const LINK_SOURCE_KINDS = ['PROJECT', 'CONSULTANCY', 'PROTOTYPE', 'STUDENT_PROJECT'] as const;
export const LINK_OUTCOME_KINDS = ['PUBLICATION', 'PATENT', 'COPYRIGHT', 'PROTOTYPE', 'STUDENT_PROJECT', 'ACHIEVEMENT'] as const;
export type LinkSourceKind = (typeof LINK_SOURCE_KINDS)[number];
export type LinkOutcomeKind = (typeof LINK_OUTCOME_KINDS)[number];
export type LinkKind = LinkSourceKind | LinkOutcomeKind;

export interface IResearchLink {
  _id: Types.ObjectId;
  sourceKind: LinkSourceKind;
  sourceId: Types.ObjectId;
  outcomeKind: LinkOutcomeKind;
  outcomeId: Types.ObjectId;
  note?: string;
  createdBy: Types.ObjectId;
  createdByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const researchLinkSchema = new Schema<IResearchLink>(
  {
    sourceKind: { type: String, enum: LINK_SOURCE_KINDS, required: true },
    sourceId: { type: Schema.Types.ObjectId, required: true },
    outcomeKind: { type: String, enum: LINK_OUTCOME_KINDS, required: true },
    outcomeId: { type: Schema.Types.ObjectId, required: true },
    note: { type: String, trim: true, maxlength: 300 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, trim: true },
  },
  { timestamps: true }
);

researchLinkSchema.index({ sourceKind: 1, sourceId: 1, outcomeKind: 1, outcomeId: 1 }, { unique: true });
researchLinkSchema.index({ outcomeKind: 1, outcomeId: 1 });

export const ResearchLink = tenantModel<IResearchLink>('ResearchLink', researchLinkSchema);
