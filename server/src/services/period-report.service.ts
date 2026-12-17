/**
 * Period reports: every kind of faculty activity dated within a reporting period (a month,
 * quarter, half-year, academic or calendar year, or custom dates), for a department or the whole
 * institution. Each section gives verified and pending counts, distinct works (a paper three
 * faculty recorded counts once), a split by department, and the records themselves.
 */
import { Types, type Model } from 'mongoose';
import { Publication } from '../models/Publication.js';
import { Patent } from '../models/Patent.js';
import { Copyright } from '../models/Copyright.js';
import { Project } from '../models/Project.js';
import { Consultancy } from '../models/Consultancy.js';
import { AcademicActivity } from '../models/AcademicActivity.js';
import { FacultyCommittee } from '../models/FacultyCommittee.js';
import { InstitutionalContribution } from '../models/InstitutionalContribution.js';
import { FacultyCourse } from '../models/FacultyCourse.js';
import { FacultyAchievement } from '../models/FacultyAchievement.js';
import { PhdScholar } from '../models/PhdScholar.js';
import { StudentProject } from '../models/StudentProject.js';
import { Prototype } from '../models/Prototype.js';
import { Department } from '../models/Department.js';
import { FUNDED_STATUSES } from './funding-lifecycle.js';
import type { FacultyLite } from './report-items.js';

const PENDING = ['SUBMITTED', 'UNDER_REVIEW'];
const COUNTED = ['VERIFIED', ...PENDING];

interface Source {
  type: string;
  label: string;
  model: Model<any>;
  dateField: string;
  facultyFields: string[];
  title: (r: any) => string;
  key: (r: any) => string;
  verified: (r: any) => boolean;
  status: (r: any) => string;
  extra?: Record<string, unknown>;
  select: string;
  amount?: (r: any) => number | undefined;
}

const by = (field: string) => (r: any) => String(r[field] ?? '');
const verifiedBy = (field: string) => (r: any) => r[field] === 'VERIFIED';

export const PERIOD_SOURCES: Source[] = [
  { type: 'PUBLICATION', label: 'Publications', model: Publication, dateField: 'publicationDate', facultyFields: ['facultyId'], extra: { claimRole: { $ne: 'SUPERVISOR' }, verificationStatus: { $in: COUNTED } }, select: 'title canonicalId verificationStatus', title: (r) => r.title, key: (r) => `P:${r.canonicalId ?? r._id}`, verified: verifiedBy('verificationStatus'), status: by('verificationStatus') },
  { type: 'PATENT', label: 'Patents filed', model: Patent, dateField: 'filingDate', facultyFields: ['facultyId'], extra: { claimRole: { $ne: 'SUPERVISOR' }, verificationStatus: { $in: COUNTED } }, select: 'title familyKey verificationStatus', title: (r) => r.title, key: (r) => `PT:${r.familyKey ?? r._id}`, verified: verifiedBy('verificationStatus'), status: by('verificationStatus') },
  { type: 'COPYRIGHT', label: 'Copyrights registered', model: Copyright, dateField: 'registrationDate', facultyFields: ['facultyId'], extra: { claimRole: { $ne: 'SUPERVISOR' }, verificationStatus: { $in: COUNTED } }, select: 'title registrationKey verificationStatus', title: (r) => r.title, key: (r) => `C:${r.registrationKey ?? r._id}`, verified: verifiedBy('verificationStatus'), status: by('verificationStatus') },
  { type: 'PROJECT', label: 'Funded projects started', model: Project, dateField: 'startDate', facultyFields: ['facultyId', 'coInvestigators.facultyId'], extra: { status: { $in: FUNDED_STATUSES }, verificationStatus: { $in: COUNTED } }, select: 'title verificationStatus sanctionedAmount', title: (r) => r.title, key: (r) => `PR:${r._id}`, verified: verifiedBy('verificationStatus'), status: by('verificationStatus'), amount: (r) => r.sanctionedAmount },
  { type: 'CONSULTANCY', label: 'Consultancy assignments', model: Consultancy, dateField: 'startDate', facultyFields: ['facultyId'], extra: { verificationStatus: { $in: COUNTED } }, select: 'projectTitle verificationStatus receivedAmount', title: (r) => r.projectTitle, key: (r) => `CN:${r._id}`, verified: verifiedBy('verificationStatus'), status: by('verificationStatus'), amount: (r) => r.receivedAmount },
  { type: 'ACTIVITY', label: 'Conferences, workshops, FDPs and talks', model: AcademicActivity, dateField: 'startDate', facultyFields: ['facultyId'], extra: { status: { $in: COUNTED } }, select: 'title eventId status participationRole', title: (r) => r.title, key: (r) => (r.eventId ? `E:${r.eventId}` : `A:${r._id}`), verified: verifiedBy('status'), status: by('status') },
  { type: 'COMMITTEE', label: 'Committee service', model: FacultyCommittee, dateField: 'startDate', facultyFields: ['facultyId'], extra: { status: { $in: COUNTED } }, select: 'title status', title: (r) => r.title, key: (r) => `CM:${r._id}`, verified: verifiedBy('status'), status: by('status') },
  // Work recorded as part of a committee is already in the line above
  { type: 'CONTRIBUTION', label: 'Institutional contributions', model: InstitutionalContribution, dateField: 'startDate', facultyFields: ['facultyId', 'participants.facultyId'], extra: { status: { $in: [...COUNTED, 'APPROVED'] }, committeeId: null }, select: 'title status participants.facultyId', title: (r) => r.title, key: (r) => `IC:${r._id}`, verified: verifiedBy('status'), status: by('status') },
  { type: 'COURSE', label: 'Courses and certifications completed', model: FacultyCourse, dateField: 'completionDate', facultyFields: ['facultyId'], extra: { status: { $in: COUNTED } }, select: 'title status', title: (r) => r.title, key: (r) => `CO:${r._id}`, verified: verifiedBy('status'), status: by('status') },
  { type: 'ACHIEVEMENT', label: 'Awards and recognition', model: FacultyAchievement, dateField: 'date', facultyFields: ['facultyId'], extra: { status: { $in: COUNTED } }, select: 'title status', title: (r) => r.title, key: (r) => `AW:${r._id}`, verified: verifiedBy('status'), status: by('status') },
  { type: 'PHD_REGISTERED', label: 'PhD scholars registered', model: PhdScholar, dateField: 'registrationDate', facultyFields: ['supervisorFacultyId', 'coSupervisorFacultyId'], select: 'scholarName title stage', title: (r) => `${r.scholarName}: ${r.title}`, key: (r) => `PH:${r._id}`, verified: () => true, status: by('stage') },
  { type: 'PHD_AWARDED', label: 'PhDs awarded', model: PhdScholar, dateField: 'actualCompletion', facultyFields: ['supervisorFacultyId', 'coSupervisorFacultyId'], extra: { thesisStatus: 'AWARDED' }, select: 'scholarName title thesisStatus', title: (r) => `${r.scholarName}: ${r.title}`, key: (r) => `PA:${r._id}`, verified: () => true, status: () => 'AWARDED' },
  { type: 'STUDENT_PROJECT', label: 'Student projects guided', model: StudentProject, dateField: 'startDate', facultyFields: ['guideFacultyId'], extra: { status: { $ne: 'PROPOSED' } }, select: 'projectTitle status', title: (r) => r.projectTitle, key: (r) => `SP:${r._id}`, verified: (r) => r.status === 'COMPLETED', status: by('status') },
  { type: 'PROTOTYPE', label: 'Prototypes', model: Prototype, dateField: 'startDate', facultyFields: ['facultyId'], extra: { verificationStatus: { $in: ['VERIFIED', 'SUBMITTED'] } }, select: 'title verificationStatus', title: (r) => r.title, key: (r) => `PT2:${r._id}`, verified: verifiedBy('verificationStatus'), status: by('verificationStatus') },
];

export interface PeriodRecord {
  id: string;
  title: string;
  date?: string;
  status: string;
  verified: boolean;
  faculty: string[];
  departments: string[];
  amount?: number;
}

export interface PeriodSection {
  type: string;
  label: string;
  /** Distinct works (shared work counted once) */
  verified: number;
  pending: number;
  /** One per faculty member who recorded it */
  entries: number;
  amountVerified?: number;
  byDepartment: Array<{ code: string; verified: number; pending: number }>;
  records: PeriodRecord[];
}

const get = (obj: any, pathStr: string): unknown[] => {
  const parts = pathStr.split('.');
  let cur: unknown[] = [obj];
  for (const p of parts) cur = cur.flatMap((c: any) => (c == null ? [] : Array.isArray(c[p]) ? c[p] : [c[p]]));
  return cur.filter((x) => x != null);
};

/** The period report for these faculty between two dates (inclusive, whole days) */
export async function buildPeriodReport(faculty: FacultyLite[], start: Date, end: Date) {
  const endOfDay = new Date(end);
  endOfDay.setUTCHours(23, 59, 59, 999);
  const ids = faculty.map((f) => f._id);
  const people = new Map(faculty.map((f) => [String(f._id), f]));
  const depts = await Department.find({}).select('code').lean();
  const code = new Map(depts.map((d) => [String(d._id), d.code]));

  const sections: PeriodSection[] = [];
  for (const s of PERIOD_SOURCES) {
    const q: Record<string, unknown> = { ...(s.extra ?? {}), [s.dateField]: { $gte: start, $lte: endOfDay }, $or: s.facultyFields.map((f) => ({ [f]: { $in: ids } })) };
    const rows = await s.model.find(q as never).select(`${s.select} ${s.dateField} ${s.facultyFields.join(' ')}`).lean();
    const works = new Map<string, PeriodRecord & { key: string }>();
    let entries = 0;
    for (const r of rows) {
      const who = [...new Set(s.facultyFields.flatMap((f) => get(r, f).map(String)))].filter((x) => people.has(x));
      if (!who.length) continue;
      entries += who.length;
      const k = s.key(r);
      const verified = s.verified(r);
      const cur = works.get(k);
      const names = who.map((x) => people.get(x)!.name);
      const deps = who.map((x) => code.get(String(people.get(x)!.departmentId)) ?? '—');
      if (cur) {
        cur.faculty = [...new Set([...cur.faculty, ...names])];
        cur.departments = [...new Set([...cur.departments, ...deps])];
        if (verified && !cur.verified) Object.assign(cur, { verified: true, status: s.status(r), id: String(r._id) });
      } else {
        const d = (r as Record<string, unknown>)[s.dateField];
        works.set(k, { key: k, id: String(r._id), title: s.title(r), date: d ? new Date(d as Date).toISOString().slice(0, 10) : undefined, status: s.status(r), verified, faculty: [...new Set(names)], departments: [...new Set(deps)], amount: s.amount?.(r) });
      }
    }
    const list = [...works.values()].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
    const deptCodes = [...new Set(list.flatMap((r) => r.departments))].sort();
    sections.push({
      type: s.type,
      label: s.label,
      verified: list.filter((r) => r.verified).length,
      pending: list.filter((r) => !r.verified).length,
      entries,
      ...(s.amount ? { amountVerified: list.filter((r) => r.verified).reduce((t, r) => t + (r.amount ?? 0), 0) } : {}),
      byDepartment: deptCodes.map((c) => ({ code: c, verified: list.filter((r) => r.verified && r.departments.includes(c)).length, pending: list.filter((r) => !r.verified && r.departments.includes(c)).length })),
      records: list.map(({ key: _k, ...rest }) => rest),
    });
  }
  return {
    from: start.toISOString().slice(0, 10),
    to: end.toISOString().slice(0, 10),
    facultyCount: faculty.length,
    sections,
    totals: { verified: sections.reduce((t, s) => t + s.verified, 0), pending: sections.reduce((t, s) => t + s.pending, 0) },
    notes: [
      'Records are placed in the period by their own date (publication, filing, start, completion or award date).',
      'Each work is counted once however many faculty recorded it; a work shared by two departments appears in both department counts.',
      'Pending: submitted and awaiting verification. Drafts, returned and rejected records are left out.',
    ],
  };
}

export type PeriodReport = Awaited<ReturnType<typeof buildPeriodReport>>;
export const asObjectId = (s: string) => new Types.ObjectId(s);

const csvCell = (v: unknown) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV of a period report (live or snapshot) */
export function periodReportCsv(r: PeriodReport, meta: { title?: string; version?: number; status?: string; approvedByName?: string; dataHash?: string }) {
  const row = (cells: unknown[]) => cells.map(csvCell).join(',');
  const lines = [
    row([meta.title ?? 'Period report']),
    row([`From ${r.from} to ${r.to}`, `Faculty: ${r.facultyCount}`, meta.version ? `Version ${meta.version} (${(meta.status ?? '').toLowerCase()})` : '', meta.approvedByName ? `Approved by ${meta.approvedByName}` : '', meta.dataHash ? `SHA-256 ${meta.dataHash}` : '']),
    '',
    row(['Section', 'Verified (distinct)', 'Pending', 'Entries', 'Verified amount']),
    ...r.sections.map((s) => row([s.label, s.verified, s.pending, s.entries, s.amountVerified ?? ''])),
    '',
    row(['Section', 'Title', 'Date', 'Status', 'Verified', 'Faculty', 'Departments', 'Amount']),
    ...r.sections.flatMap((s) => s.records.map((x) => row([s.label, x.title, x.date ?? '', x.status, x.verified ? 'Yes' : 'No', x.faculty.join('; '), x.departments.join('; '), x.amount ?? '']))),
    '',
    ...r.notes.map((n) => row([n])),
  ];
  return '\uFEFF' + lines.join('\r\n');
}
