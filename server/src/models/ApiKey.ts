import { Schema, type Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';

/** What an ERP or HRMS key may do; each key gets only the jobs it needs */
export const API_KEY_SCOPES = ['STAFF', 'WORKLOAD', 'FEEDBACK', 'RECORDS', 'PAYROLL'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export interface IApiKey {
  _id: Types.ObjectId;
  name: string;
  /** First characters of the key, shown so people can tell keys apart; the key itself is never stored */
  prefix: string;
  /** SHA-256 of the key */
  hash: string;
  scopes: ApiKeyScope[];
  createdBy: Types.ObjectId;
  createdByName?: string;
  expiresAt?: Date;
  lastUsedAt?: Date;
  useCount: number;
  revokedAt?: Date;
  revokedBy?: Types.ObjectId;
  createdAt: Date;
}

const schema = new Schema<IApiKey>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    prefix: { type: String, required: true },
    hash: { type: String, required: true, unique: true, select: false },
    scopes: { type: [String], enum: API_KEY_SCOPES, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: String,
    expiresAt: Date,
    lastUsedAt: Date,
    useCount: { type: Number, default: 0 },
    revokedAt: Date,
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'api_keys' },
);

export const ApiKey = tenantModel<IApiKey>('ApiKey', schema);
