import { Schema, Document, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';

/**
 * Partner institution master: one standard record per collaborating institution or company,
 * with its known aliases, country, type and (where available) ROR ID. Publications, projects
 * and MoUs link to these records so collaboration reports count each partner once.
 */
export const PARTNER_TYPES = [
  'IIT',
  'NIT',
  'IISC',
  'IISER',
  'IIIT',
  'IIM',
  'CSIR',
  'DRDO',
  'ISRO',
  'CENTRAL_UNIVERSITY',
  'STATE_UNIVERSITY',
  'DEEMED_UNIVERSITY',
  'PRIVATE_UNIVERSITY',
  'COLLEGE',
  'RESEARCH_INSTITUTE',
  'FOREIGN_UNIVERSITY',
  'INDUSTRY',
  'GOVERNMENT',
  'OTHER',
] as const;

export type PartnerType = (typeof PARTNER_TYPES)[number];

export interface IQsRanking {
  /** Edition year, e.g. 2026 for "QS World University Rankings 2026" */
  edition: number;
  /** Exact position when published */
  rank?: number;
  /** Band when only a band is published, e.g. "601-650" or "1401+" */
  band?: string;
}

export interface IPartnerInstitution extends Document {
  _id: Types.ObjectId;
  name: string;
  normalizedName: string;
  aliases: string[];
  normalizedAliases: string[];
  type: PartnerType;
  /** ISO 3166-1 alpha-2 country code */
  country: string;
  city?: string;
  state?: string;
  rorId?: string;
  website?: string;
  qsRankings: IQsRanking[];
  mou: { hasMou: boolean; reference?: string; validFrom?: Date; validTo?: Date };
  notes?: string;
  isActive: boolean;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

/** Lower-case, accents and punctuation removed, "&" read as "and", single spaces. */
export function normalizeInstitutionName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const qsRankingSchema = new Schema<IQsRanking>(
  {
    edition: { type: Number, required: true, min: 2004, max: 2100 },
    rank: { type: Number, min: 1, max: 5000 },
    band: { type: String, trim: true, match: /^\d{1,4}(-\d{1,4}|\+)$/ },
  },
  { _id: false }
);

const partnerInstitutionSchema = new Schema<IPartnerInstitution>(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    normalizedName: { type: String, required: true, unique: true, index: true },
    aliases: { type: [{ type: String, trim: true, maxlength: 200 }], default: [] },
    normalizedAliases: { type: [String], default: [], index: true },
    type: { type: String, enum: PARTNER_TYPES, required: true, index: true },
    country: { type: String, required: true, uppercase: true, match: /^[A-Z]{2}$/, index: true },
    city: { type: String, trim: true, maxlength: 100 },
    state: { type: String, trim: true, maxlength: 100 },
    rorId: { type: String, trim: true, lowercase: true, match: /^0[a-z0-9]{6}[0-9]{2}$/ },
    website: { type: String, trim: true, maxlength: 300 },
    qsRankings: { type: [qsRankingSchema], default: [] },
    mou: {
      hasMou: { type: Boolean, default: false },
      reference: { type: String, trim: true, maxlength: 200 },
      validFrom: { type: Date },
      validTo: { type: Date },
    },
    notes: { type: String, trim: true, maxlength: 1000 },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret.__v;
        delete ret.normalizedName;
        delete ret.normalizedAliases;
        return ret;
      },
    },
  }
);

partnerInstitutionSchema.index({ rorId: 1 }, { unique: true, partialFilterExpression: { rorId: { $type: 'string' } } });

export const PartnerInstitution = tenantModel<IPartnerInstitution>('PartnerInstitution', partnerInstitutionSchema);
