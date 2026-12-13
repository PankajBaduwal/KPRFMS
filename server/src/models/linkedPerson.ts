import { Schema, Types } from 'mongoose';

/** An inventor, contributor or similar person on a patent or copyright: internal faculty, student, or external. */
export interface ILinkedPerson {
  order: number;
  name: string;
  kind: 'FACULTY' | 'STUDENT' | 'EXTERNAL';
  facultyId?: Types.ObjectId;
  studentId?: Types.ObjectId;
  departmentId?: Types.ObjectId;
  registerNumber?: string;
  programCode?: string;
  affiliation?: string;
}

export const linkedPersonSchema = new Schema<ILinkedPerson>(
  {
    order: { type: Number, required: true, min: 1 },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    kind: { type: String, enum: ['FACULTY', 'STUDENT', 'EXTERNAL'], required: true },
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty' },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student' },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    registerNumber: { type: String, trim: true },
    programCode: { type: String, trim: true },
    affiliation: { type: String, trim: true, maxlength: 300 },
  },
  { _id: false }
);

export type InventorMix = 'FACULTY_ONLY' | 'STUDENT_ONLY' | 'FACULTY_STUDENT' | 'EXTERNAL_ONLY';

/** Faculty-only, student-only or joint, from the internal people listed. */
export function inventorMix(people: Array<Pick<ILinkedPerson, 'kind'>>): InventorMix {
  const f = people.some((p) => p.kind === 'FACULTY');
  const st = people.some((p) => p.kind === 'STUDENT');
  if (f && st) return 'FACULTY_STUDENT';
  if (f) return 'FACULTY_ONLY';
  if (st) return 'STUDENT_ONLY';
  return 'EXTERNAL_ONLY';
}

/** Jurisdiction + identifier with spaces, slashes and punctuation folded, for duplicate matching. */
export function identifierKey(jurisdiction: string, identifier: string): string {
  const j = jurisdiction.trim().toUpperCase().replace(/[^A-Z]/g, '');
  const id = identifier.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `${j}:${id}`;
}
