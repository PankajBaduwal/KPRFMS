/**
 * Counting records for reports: accreditation items and department targets both describe a
 * figure as "which records" (metric + filter + who is eligible) and "how to count them"
 * (aggregate). Every figure keeps the records it came from, so each number drills down to its
 * source evidence.
 *
 * Verified figures count verified records only. Provisional figures also count records still
 * awaiting verification; for single-figure metrics (citations, h-index, feedback) a pending
 * figure replaces the verified one for that person and year, as in the appraisal engine.
 */
import { Types } from 'mongoose';
import { z } from 'zod';
import { METRICS, type Metric, type IRuleFilter } from '../models/AppraisalPolicy.js';
import { passesFilter } from './appraisal-engine.js';
import { loadMetrics, type ScopedRecord, type MetricSpec } from './appraisal-metrics.js';
import { filterInput, filterProblems } from './appraisal-policy.service.js';

export const AGGREGATES = ['COUNT_UNIQUE', 'COUNT_CLAIMS', 'FACULTY_WITH', 'SUM_AMOUNT', 'SUM_HOURS', 'AVERAGE_VALUE', 'MAX_VALUE', 'SUM_VALUE'] as const;
export type Aggregate = (typeof AGGREGATES)[number];

/** Which aggregates make sense for each metric */
export const METRIC_AGGREGATES: Record<Metric, Aggregate[]> = {
  PUBLICATIONS: ['COUNT_UNIQUE', 'COUNT_CLAIMS', 'FACULTY_WITH'],
  CITATIONS: ['SUM_VALUE', 'AVERAGE_VALUE', 'MAX_VALUE', 'FACULTY_WITH'],
  H_INDEX: ['AVERAGE_VALUE', 'MAX_VALUE', 'FACULTY_WITH'],
  PATENTS: ['COUNT_UNIQUE', 'COUNT_CLAIMS', 'FACULTY_WITH'],
  COPYRIGHTS: ['COUNT_UNIQUE', 'COUNT_CLAIMS', 'FACULTY_WITH'],
  PROJECTS: ['COUNT_UNIQUE', 'SUM_AMOUNT', 'COUNT_CLAIMS', 'FACULTY_WITH'],
  CONSULTANCY: ['COUNT_UNIQUE', 'SUM_AMOUNT', 'FACULTY_WITH'],
  ACTIVITIES: ['COUNT_UNIQUE', 'COUNT_CLAIMS', 'SUM_HOURS', 'FACULTY_WITH'],
  COMMITTEES: ['COUNT_CLAIMS', 'COUNT_UNIQUE', 'FACULTY_WITH'],
  COURSES: ['COUNT_CLAIMS', 'SUM_HOURS', 'FACULTY_WITH'],
  ACHIEVEMENTS: ['COUNT_CLAIMS', 'FACULTY_WITH'],
  PHD_SUPERVISION: ['COUNT_UNIQUE', 'COUNT_CLAIMS', 'FACULTY_WITH'],
  STUDENT_PROJECTS: ['COUNT_UNIQUE', 'FACULTY_WITH'],
  PROTOTYPES: ['COUNT_UNIQUE', 'FACULTY_WITH'],
  STUDENT_FEEDBACK: ['AVERAGE_VALUE', 'MAX_VALUE', 'FACULTY_WITH'],
  CUSTOM_ACTIVITIES: ['COUNT_CLAIMS', 'SUM_AMOUNT', 'SUM_HOURS', 'FACULTY_WITH'],
  CONTRIBUTIONS: ['COUNT_UNIQUE', 'COUNT_CLAIMS', 'FACULTY_WITH'],
};

export const AGGREGATE_LABELS: Record<Aggregate, string> = {
  COUNT_UNIQUE: 'Number of distinct records (shared work counted once)',
  COUNT_CLAIMS: 'Number of entries (one per faculty member)',
  FACULTY_WITH: 'Number of faculty with at least one',
  SUM_AMOUNT: 'Total amount (shared work counted once)',
  SUM_HOURS: 'Total hours',
  AVERAGE_VALUE: 'Average across faculty',
  MAX_VALUE: 'Highest figure',
  SUM_VALUE: 'Sum of faculty figures',
};

/** Who an item or target applies to, beyond the department/programme being reported */
export const eligibilityInput = z
  .object({
    designations: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  })
  .optional();

export const itemSpecInput = {
  metric: z.enum(METRICS),
  filter: filterInput,
  aggregate: z.enum(AGGREGATES),
  eligibility: eligibilityInput,
};

export interface ItemSpec {
  metric: Metric;
  filter?: IRuleFilter | Record<string, unknown>;
  aggregate: Aggregate;
  eligibility?: { designations?: string[] };
}

export function specProblems(spec: ItemSpec, where: string): string[] {
  const out = filterProblems(spec.metric, spec.filter as Record<string, unknown>, where);
  if (!METRIC_AGGREGATES[spec.metric].includes(spec.aggregate)) {
    out.push(`${where}: ${spec.metric.toLowerCase().replace(/_/g, ' ')} can be counted as ${METRIC_AGGREGATES[spec.metric].map((a) => a.toLowerCase().replace(/_/g, ' ')).join(', ')}.`);
  }
  return out;
}

export interface FacultyLite {
  _id: Types.ObjectId;
  name: string;
  employeeId?: string;
  designation?: string;
  departmentId?: Types.ObjectId;
}

/** A record as shown in a drill-down */
export interface DrillRecord {
  type: string;
  id: string;
  title: string;
  date?: string;
  status: string;
  verified: boolean;
  academicYear: string;
  facultyId: string;
  facultyName: string;
  employeeId?: string;
  amount?: number;
  hours?: number;
  value?: number;
  evidence: string[];
  key: string;
}

export interface Figure {
  verified: number;
  provisional: number;
  records: DrillRecord[];
  /** Verified records with no evidence link or file */
  withoutEvidence: number;
  pending: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function count(list: ScopedRecord[], aggregate: Aggregate): number {
  switch (aggregate) {
    case 'COUNT_UNIQUE':
      return new Set(list.map((r) => r.key)).size;
    case 'COUNT_CLAIMS':
      return list.length;
    case 'FACULTY_WITH':
      return new Set(list.map((r) => r.facultyId)).size;
    case 'SUM_AMOUNT': {
      const byKey = new Map<string, number>();
      for (const r of list) byKey.set(r.key, Math.max(byKey.get(r.key) ?? 0, r.amount ?? 0));
      return round2([...byKey.values()].reduce((t, v) => t + v, 0));
    }
    case 'SUM_HOURS':
      return round2(list.reduce((t, r) => t + (r.hours ?? 0), 0));
    case 'AVERAGE_VALUE':
    case 'MAX_VALUE':
    case 'SUM_VALUE': {
      const values = list.map((r) => r.value ?? 0);
      if (!values.length) return 0;
      if (aggregate === 'MAX_VALUE') return Math.max(...values);
      const sum = values.reduce((t, v) => t + v, 0);
      return round2(aggregate === 'SUM_VALUE' ? sum : sum / values.length);
    }
  }
}

const VALUE_METRICS: Metric[] = ['CITATIONS', 'H_INDEX', 'STUDENT_FEEDBACK'];

/**
 * For single-figure metrics keep one record per faculty member and year: the verified one for the
 * verified figure; the pending one (if newer) for the provisional figure.
 */
function onePerPerson(list: ScopedRecord[], provisional: boolean) {
  const best = new Map<string, ScopedRecord>();
  for (const r of list) {
    if (!provisional && !r.verified) continue;
    const k = `${r.facultyId}|${r.academicYear}`;
    const cur = best.get(k);
    if (!cur || (provisional && !r.verified)) best.set(k, r);
  }
  return [...best.values()];
}

export function figureOf(spec: ItemSpec, records: ScopedRecord[], people: Map<string, FacultyLite>): Figure {
  const eligible = records.filter((r) => {
    const f = people.get(r.facultyId);
    if (!f) return false;
    const want = spec.eligibility?.designations;
    if (want?.length && !want.some((d) => d.trim().toLowerCase() === (f.designation ?? '').trim().toLowerCase())) return false;
    return passesFilter({ filter: spec.filter as IRuleFilter }, r);
  });
  const isValue = VALUE_METRICS.includes(spec.metric);
  const verifiedList = isValue ? onePerPerson(eligible, false) : eligible.filter((r) => r.verified);
  const provisionalList = isValue ? onePerPerson(eligible, true) : eligible;
  const drill = eligible.map((r): DrillRecord => {
    const f = people.get(r.facultyId)!;
    return {
      type: r.type,
      id: r.id,
      title: r.title,
      date: r.date ? new Date(r.date).toISOString().slice(0, 10) : undefined,
      status: r.status,
      verified: r.verified,
      academicYear: r.academicYear,
      facultyId: r.facultyId,
      facultyName: f.name,
      employeeId: f.employeeId,
      amount: r.amount,
      hours: r.hours,
      value: r.value,
      evidence: r.evidence,
      key: r.key,
    };
  });
  drill.sort((a, b) => Number(b.verified) - Number(a.verified) || (b.date ?? '').localeCompare(a.date ?? '') || a.title.localeCompare(b.title));
  return {
    verified: count(verifiedList, spec.aggregate),
    provisional: count(provisionalList, spec.aggregate),
    records: drill,
    withoutEvidence: eligible.filter((r) => r.verified && r.evidence.length === 0 && r.type !== 'STUDENT_FEEDBACK' && r.type !== 'PHD_SCHOLAR').length,
    pending: eligible.filter((r) => !r.verified).length,
  };
}

/** Loads the records every spec needs for these faculty and years, once per metric */
export async function loadFor(specs: ItemSpec[], faculty: FacultyLite[], academicYears: string[]) {
  const lookup = await loadMetrics(specs as MetricSpec[], { facultyIds: faculty.map((f) => f._id), academicYears });
  const people = new Map(faculty.map((f) => [String(f._id), f]));
  return {
    people,
    /** The figure for one spec in the given years (all loaded years when omitted) */
    figure(spec: ItemSpec, years?: string[], onlyFaculty?: string | Set<string>) {
      let list = lookup(spec as MetricSpec);
      if (years) list = list.filter((r) => years.includes(r.academicYear));
      if (typeof onlyFaculty === 'string') list = list.filter((r) => r.facultyId === onlyFaculty);
      else if (onlyFaculty) list = list.filter((r) => onlyFaculty.has(r.facultyId));
      return figureOf(spec, list, people);
    },
  };
}

/** The academic year n years before "2025-2026" (n = 1 gives "2024-2025") */
export function yearsBefore(academicYear: string, n: number): string {
  const start = Number(academicYear.slice(0, 4)) - n;
  return `${start}-${start + 1}`;
}
