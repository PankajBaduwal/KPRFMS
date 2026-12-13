// Shared figures for the faculty profile header and Overview tab, so both show the same numbers.
// Records come from the server and may be in the newer shape (one mentoring record per student,
// funding with requested/sanctioned amounts and a lifecycle status), so fields are read loosely.

type AnyRec = Record<string, any>;

/** Students under mentoring: server metric first, then one per record (or the record's own count). */
export function menteeCount(profile: AnyRec): number {
  const metric = profile?.mentoringMetrics?.totalStudentsMentored;
  if (typeof metric === 'number') return metric;
  const recs: AnyRec[] = profile?.studentMentoring || [];
  return recs.reduce((n, r) => n + (r.studentCount || r.mentees?.length || 1), 0);
}

/** Distinct batches among mentees, newest first. */
export function menteeBatches(profile: AnyRec): string[] {
  const recs: AnyRec[] = profile?.studentMentoring || [];
  const set = new Set<string>(recs.map((r) => r.batch || r.academicYear).filter(Boolean));
  return [...set].sort().reverse();
}

const LIVE = ['APPROVED', 'SANCTIONED', 'ONGOING'];
const IN_REVIEW = ['APPLIED', 'SUBMITTED', 'PENDING', 'UNDER_REVIEW', 'CLARIFICATION_REQUIRED'];

export const projectAmount = (p: AnyRec): number => p.sanctionedAmount || p.grantAmount || 0;

export function projectFigures(profile: AnyRec) {
  const list: AnyRec[] = profile?.fundedProjects || [];
  const by = (s: string[]) => list.filter((p) => s.includes(p.status)).length;
  const funded = list.filter((p) => LIVE.includes(p.status) || p.status === 'COMPLETED');
  return {
    total: list.length,
    live: by(LIVE),
    completed: by(['COMPLETED']),
    inReview: by(IN_REVIEW),
    notFunded: by(['REJECTED', 'WITHDRAWN']),
    sanctioned: funded.reduce((n, p) => n + projectAmount(p), 0),
    requested: list.reduce((n, p) => n + (p.requestedAmount || 0), 0),
  };
}

/** Most relevant project to show: live first, then completed, then in review, then the rest. */
export function featuredProject(profile: AnyRec): AnyRec | null {
  const list: AnyRec[] = profile?.fundedProjects || [];
  if (!list.length) return null;
  const rank = (p: AnyRec) =>
    LIVE.includes(p.status) ? 0 : p.status === 'COMPLETED' ? 1 : IN_REVIEW.includes(p.status) ? 2 : 3;
  return [...list].sort((a, b) => rank(a) - rank(b) || projectAmount(b) - projectAmount(a))[0];
}

/** Role of this faculty member on a project. */
export function projectRole(project: AnyRec, profile: AnyRec): string {
  if (project.role) return String(project.role).replace(/_/g, '-').replace('CO-PI', 'Co-PI').replace(/^PI$/, 'Principal Investigator');
  if (project.piEmployeeId && profile?.employeeId) {
    return project.piEmployeeId === profile.employeeId ? 'Principal Investigator' : 'Co-Investigator';
  }
  return 'Investigator';
}

export function studentProjectFigures(profile: AnyRec) {
  const m = profile?.studentProjectMetrics;
  const list: AnyRec[] = profile?.studentProjects || [];
  const count = (s: string[]) => list.filter((p) => s.includes(p.status)).length;
  return {
    total: m?.totalProjects ?? list.length,
    ongoing: (m ? (m.ongoing || 0) + (m.approved || 0) + (m.proposed || 0) : count(['ONGOING', 'APPROVED', 'PROPOSED'])),
    submitted: (m ? (m.submitted || 0) + (m.underReview || 0) : count(['SUBMITTED', 'UNDER_REVIEW'])),
    completed: m?.completed ?? count(['COMPLETED']),
  };
}

/** Title-case an enum such as UNDER_REVIEW → "Under review". */
export const humanize = (s?: string) =>
  (s || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
