import { Types } from 'mongoose';
import { Faculty } from '../models/Faculty.js';
import { Student } from '../models/Student.js';
import { type ILinkedPerson, inventorMix } from '../models/linkedPerson.js';
import { normalizeTitle } from '../models/CanonicalPublication.js';
import { AppError } from '../utils/AppError.js';
import type { LinkedPersonInput } from '../validators/research-record.validator.js';

/** 'an inventor', 'a contributor', 'a team member' */
const withArticle = (n: string) => `${/^[aeiou]/i.test(n) ? 'an' : 'a'} ${n}`;

type Claimant = { _id: Types.ObjectId; name: string; departmentId: Types.ObjectId };

/**
 * Inventors (patents) and contributors (copyrights): resolves faculty and students to their records,
 * checks the claimant is listed (or, for a supervised student work, that they are not), and works out
 * whether it is faculty-only, student-only or joint.
 */
export async function resolvePeople(
  input: LinkedPersonInput[],
  claimant: Claimant,
  claimRole: 'AUTHOR' | 'SUPERVISOR',
  noun: 'inventor' | 'contributor' | 'team member',
  previous: ILinkedPerson[] = []
): Promise<{ people: ILinkedPerson[]; names: string[]; mix: ReturnType<typeof inventorMix> }> {
  const fIds = input.filter((p) => p.kind === 'FACULTY').map((p) => p.facultyId!);
  const sIds = input.filter((p) => p.kind === 'STUDENT').map((p) => p.studentId!);
  if (new Set(fIds).size !== fIds.length) throw AppError.badRequest(`The same faculty member is listed twice as ${withArticle(noun)}.`);
  if (new Set(sIds).size !== sIds.length) throw AppError.badRequest(`The same student is listed twice as ${withArticle(noun)}.`);
  const [faculty, students] = await Promise.all([
    Faculty.find({ _id: { $in: fIds } }).select('name departmentId').lean(),
    Student.find({ _id: { $in: sIds } }).select('name registerNumber programCode departmentId').lean(),
  ]);
  const fBy = new Map(faculty.map((f) => [String(f._id), f]));
  const sBy = new Map(students.map((s) => [String(s._id), s]));

  const people: ILinkedPerson[] = input.map((p, i) => {
    if (p.kind === 'FACULTY') {
      const f = fBy.get(p.facultyId!);
      if (!f) throw AppError.badRequest(`One of the faculty ${noun}s was not found.`);
      const prev = previous.find((x) => String(x.facultyId) === String(f._id));
      return { order: i + 1, kind: 'FACULTY', name: p.name || f.name, facultyId: f._id, departmentId: prev?.departmentId ?? f.departmentId, affiliation: p.affiliation };
    }
    if (p.kind === 'STUDENT') {
      const s = sBy.get(p.studentId!);
      if (!s) throw AppError.badRequest(`One of the student ${noun}s was not found.`);
      const prev = previous.find((x) => String(x.studentId) === String(s._id));
      return {
        order: i + 1,
        kind: 'STUDENT',
        name: p.name || s.name,
        studentId: s._id,
        registerNumber: s.registerNumber,
        programCode: s.programCode,
        departmentId: prev?.departmentId ?? s.departmentId,
        affiliation: p.affiliation,
      };
    }
    return { order: i + 1, kind: 'EXTERNAL', name: p.name, affiliation: p.affiliation };
  });

  const listed = people.some((p) => String(p.facultyId) === String(claimant._id));
  if (claimRole === 'AUTHOR' && !listed) throw AppError.badRequest(`Add yourself as ${withArticle(noun)}, or record this as a supervised student work.`);
  if (claimRole === 'SUPERVISOR' && listed) throw AppError.badRequest(`You are listed as ${withArticle(noun)}, so record this as your own rather than as supervisor.`);
  if (claimRole === 'SUPERVISOR' && !people.some((p) => p.kind === 'STUDENT')) throw AppError.badRequest(`A supervised student work must list at least one student ${noun}.`);
  return { people, names: people.map((p) => p.name), mix: inventorMix(people) };
}

/** For records entered as plain names: the claimant (matched by name, or added first) is linked; others are external */
export function peopleFromNames(names: string[], claimant: Claimant, claimRole: 'AUTHOR' | 'SUPERVISOR') {
  const me = normalizeTitle(claimant.name);
  let found = false;
  const people: ILinkedPerson[] = names.map((n, i) => {
    if (claimRole === 'AUTHOR' && !found && normalizeTitle(n) === me) {
      found = true;
      return { order: i + 1, kind: 'FACULTY', name: n, facultyId: claimant._id, departmentId: claimant.departmentId };
    }
    return { order: i + 1, kind: 'EXTERNAL', name: n };
  });
  if (claimRole === 'AUTHOR' && !found) {
    people.unshift({ order: 1, kind: 'FACULTY', name: claimant.name, facultyId: claimant._id, departmentId: claimant.departmentId });
    people.forEach((p, i) => (p.order = i + 1));
  }
  return { people, names: people.map((p) => p.name), mix: inventorMix(people) };
}
