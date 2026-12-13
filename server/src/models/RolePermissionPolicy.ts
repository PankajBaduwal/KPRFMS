import { Schema, type Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';

/** The institution's choices for the adjustable permissions (one document per institution) */
export interface IRolePermissionPolicy {
  _id: Types.ObjectId;
  key: 'default';
  grants: Record<string, string[]>;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
  updatedAt: Date;
}

const schema = new Schema<IRolePermissionPolicy>(
  {
    key: { type: String, default: 'default', unique: true },
    grants: { type: Schema.Types.Mixed, default: {} },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedByName: String,
  },
  { timestamps: true, collection: 'role_permission_policies', minimize: false },
);

export const RolePermissionPolicy = tenantModel<IRolePermissionPolicy>('RolePermissionPolicy', schema);
