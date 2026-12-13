// Extracted from FacultyProfilePage.tsx — the "overview" tab.
// Main column: About, This term, Latest records. Side column: Verification, Research and Students figures.
// Each block links to the tab that holds the full records.
import { Badge, RecordStatusBadge } from '../../components';
import { FEATURES } from '../../constants/features';
import React from 'react';
import type { FacultyProfile, FundedProject, SubjectTaught } from '../../types/index';
import type { Qualification } from '../../types/faculty';
import type { Publication } from '../../types/publication';
import { humanize, projectFigures, projectRole, studentProjectFigures } from '../../utils/facultyFigures';
import '../../styles/profile-overview.css';

export interface OverviewTabProps {
  activeSubjects: SubjectTaught[];
  batchesMentored: any[];
  completedPhdScholars: any;
  completedProjects: number;
  confPubs: number;
  consultancyRevenue: number;
  formatINR: (amt?: number | undefined) => string;
  grantedPatents: number;
  guidedProjectsCount: number;
  highestQualification: Qualification | null;
  industryExpYears: number;
  isLeadership: boolean;
  isOwner: boolean;
  journalPubs: number;
  menteesCount: any;
  ongoingPhdScholars: any;
  ongoingProjects: number;
  pendingExp: number;
  pendingPubs: number;
  pendingQuals: number;
  pendingReviewCount: number;
  pgProjectsCount: number;
  profile: FacultyProfile;
  recentPubs: Publication[];
  researchExpYears: number;
  researchInterests: string[];
  scopusSciPubs: number;
  setActiveTab: React.Dispatch<React.SetStateAction<string>>;
  teachingExpYears: number;
  topProject: FundedProject;
  totalConsultancy: number;
  totalCopyrights: number;
  totalExperienceYears: number;
  totalFundedProjects: number;
  totalPatents: number;
  totalPendingVerification: number;
  totalPhdScholars: number;
  totalPubs: number;
  totalSanctionedAmt: number;
  totalWorkloadHours: number;
  ugProjectsCount: number;
  weeklyTimetableSessions: number;
  workloadAdmin: number;
  workloadLab: number;
  workloadProject: number;
  workloadStatus: { variant: 'success'; text: string } | { variant: 'warning'; text: string } | { variant: 'neutral'; text: string };
  workloadTheory: number;
}

const WORKLOAD_NORM = 16;
type Tone = '' | 'ok' | 'warn' | 'bad' | 'info';

const fmtYears = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} yr${n === 1 ? '' : 's'}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function recordTone(status?: string): [Tone, string] {
  switch (status) {
    case 'VERIFIED': return ['ok', 'Verified'];
    case 'SUBMITTED':
    case 'UNDER_REVIEW': return ['warn', 'In review'];
    case 'REJECTED': return ['bad', 'Returned'];
    case 'DRAFT': return ['', 'Draft'];
    default: return ['', humanize(status) || '—'];
  }
}

function fundingTone(status?: string): [Tone, string] {
  if (['APPROVED', 'SANCTIONED', 'ONGOING'].includes(status || '')) return ['ok', humanize(status)];
  if (status === 'COMPLETED') return ['info', 'Completed'];
  if (status === 'REJECTED') return ['bad', 'Not funded'];
  if (status === 'WITHDRAWN') return ['', 'Withdrawn'];
  if (status === 'CLARIFICATION_REQUIRED') return ['warn', 'Clarification'];
  return ['warn', humanize(status) || 'Submitted'];
}

function studentProjectTone(status?: string): [Tone, string] {
  if (status === 'COMPLETED') return ['ok', 'Completed'];
  if (status === 'SUBMITTED' || status === 'UNDER_REVIEW') return ['warn', humanize(status)];
  return ['info', humanize(status) || 'Ongoing'];
}

const Card: React.FC<{
  icon: string;
  title: string;
  action?: React.ReactNode;
  className?: string;
  bodyless?: boolean;
  children: React.ReactNode;
}> = ({ icon, title, action, className, bodyless, children }) => (
  <section className={`po-card${className ? ` ${className}` : ''}`}>
    <header className="po-card-head">
      <h3><i className={`bi ${icon}`} aria-hidden="true" />{title}</h3>
      {action}
    </header>
    {bodyless ? children : <div className="po-card-body">{children}</div>}
  </section>
);

const Link: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button type="button" className="po-link" onClick={onClick}>
    {children} <i className="bi bi-arrow-right" aria-hidden="true" />
  </button>
);

const Row: React.FC<{ icon: string; title: string; meta?: React.ReactNode; tag?: [Tone, string] }> = ({ icon, title, meta, tag }) => (
  <li className="po-row">
    <span className="po-row-icon" aria-hidden="true"><i className={`bi ${icon}`} /></span>
    <span className="po-row-text">
      <strong title={title}>{title}</strong>
      {meta && <small>{meta}</small>}
    </span>
    {tag && <span className={`po-tag ${tag[0]}`}>{tag[1]}</span>}
  </li>
);

const KV: React.FC<{ label: string; note?: React.ReactNode; value: React.ReactNode; flag?: boolean }> = ({ label, note, value, flag }) => (
  <li className={flag ? 'has-items' : undefined}>
    <span className="po-kv-label">
      {label}
      {note && <small>{note}</small>}
    </span>
    <span className="po-kv-val">{value}</span>
  </li>
);

export const OverviewTab: React.FC<OverviewTabProps> = (props) => {
  const {
    activeSubjects, batchesMentored, completedPhdScholars, confPubs, consultancyRevenue, formatINR,
    grantedPatents, highestQualification, industryExpYears, isLeadership, isOwner, journalPubs,
    menteesCount, ongoingPhdScholars, pendingExp, pendingPubs, pendingQuals, pendingReviewCount, profile,
    recentPubs, researchExpYears, researchInterests, scopusSciPubs, setActiveTab, teachingExpYears,
    topProject, totalConsultancy, totalCopyrights, totalExperienceYears, totalPatents,
    totalPendingVerification, totalPhdScholars, totalPubs, totalWorkloadHours, weeklyTimetableSessions,
    workloadAdmin, workloadLab, workloadProject, workloadStatus, workloadTheory,
  } = props;

  const p = profile as any;
  const emp = profile.employment;
  const joined = emp?.joiningDate
    ? new Date(emp.joiningDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : null;
  const address = profile.basicInfo?.communicationAddress || profile.basicInfo?.permanentAddress;
  const expParts = [
    teachingExpYears > 0 && `Teaching ${fmtYears(teachingExpYears)}`,
    industryExpYears > 0 && `Industry ${fmtYears(industryExpYears)}`,
    researchExpYears > 0 && `Research ${fmtYears(researchExpYears)}`,
  ].filter(Boolean).join(' · ');

  // Verification
  const status = profile.verificationStatus;
  const tone = status === 'REJECTED' ? ' is-rejected' : status === 'VERIFIED' && totalPendingVerification === 0 ? '' : ' is-pending';
  const headline =
    status === 'REJECTED' ? 'Corrections requested'
      : status === 'VERIFIED' ? (totalPendingVerification > 0 ? 'Profile verified' : 'Everything verified')
      : 'Profile under review';
  const subline = totalPendingVerification > 0
    ? `${plural(totalPendingVerification, 'new record')} waiting for approval`
    : 'No records waiting for approval';

  // Workload bar
  const scale = Math.max(totalWorkloadHours, WORKLOAD_NORM * 1.25, 1);
  const parts = [
    { label: 'Theory', h: workloadTheory, c: '#17365D' },
    { label: 'Lab', h: workloadLab, c: '#2864A5' },
    { label: 'Project', h: workloadProject, c: '#6F9BD1' },
    { label: 'Admin', h: workloadAdmin, c: '#B4C8E2' },
  ];

  // Figures
  const proj = projectFigures(profile);
  const sp = studentProjectFigures(profile);
  const scholars: any[] = p.phdScholars || [];
  const studentProjects: any[] = p.studentProjects || [];
  const sanctionedNote = proj.total === 0
    ? 'No proposals yet'
    : [
        proj.live > 0 && `${proj.live} active`,
        proj.completed > 0 && `${proj.completed} completed`,
        proj.inReview > 0 && `${proj.inReview} in review`,
        proj.notFunded > 0 && `${proj.notFunded} not funded`,
      ].filter(Boolean).join(' · ');

  return (
    <div className="po">
      <div className="po-main">
        {/* About */}
        <Card icon="bi-person-vcard" title="About" action={<Link onClick={() => setActiveTab('academic')}>Qualifications &amp; experience</Link>}>
          <dl className="po-facts">
            <div className="po-fact">
              <dt>Highest qualification</dt>
              <dd>
                {highestQualification
                  ? `${highestQualification.degree}${highestQualification.specialization ? ` in ${highestQualification.specialization}` : ''}`
                  : 'Not added yet'}
                {highestQualification && (
                  <small>
                    {highestQualification.institution}
                    {highestQualification.completionYear ? `, ${highestQualification.completionYear}` : ''}
                  </small>
                )}
              </dd>
            </div>
            <div className="po-fact">
              <dt>Experience</dt>
              <dd>
                {totalExperienceYears > 0 ? fmtYears(totalExperienceYears) : 'Not added yet'}
                {expParts && <small>{expParts}</small>}
              </dd>
            </div>
            <div className="po-fact">
              <dt>Appointment</dt>
              <dd>
                {profile.designation || '—'}
                <small>
                  {[emp?.cadre && emp.cadre !== profile.designation ? `Cadre: ${emp.cadre}` : null,
                    humanize(emp?.employmentType || 'REGULAR'),
                    emp?.probationStatus === 'CONFIRMED' ? 'Confirmed' : humanize(emp?.probationStatus)]
                    .filter(Boolean).join(' · ')}
                </small>
              </dd>
            </div>
            <div className="po-fact">
              <dt>Joined</dt>
              <dd>
                {joined || 'Not recorded'}
                <small>
                  Employee ID {profile.employeeId || '—'}
                  {emp?.biometricId ? ` · Biometric ${emp.biometricId}` : ''}
                </small>
              </dd>
            </div>
            <div className="po-fact is-wide">
              <dt>Research areas</dt>
              <dd>
                {researchInterests.length > 0 ? (
                  <div className="po-chips">
                    {researchInterests.map((r, i) => <span key={i} className="po-chip">{r}</span>)}
                  </div>
                ) : (
                  <small style={{ marginTop: 0 }}>None added yet</small>
                )}
              </dd>
            </div>
            {address && (
              <div className="po-fact is-wide">
                <dt>Address</dt>
                <dd style={{ fontWeight: 500 }}>{address}</dd>
              </div>
            )}
          </dl>
        </Card>

        {/* This term */}
        {FEATURES.TEACHING && (
          <Card icon="bi-calendar-week" title="This term" bodyless action={<Link onClick={() => setActiveTab('teaching')}>Timetable</Link>}>
            <div className="po-term">
              <div>
                <div className="po-sub">
                  <span>{plural(activeSubjects.length, 'course')}</span>
                  <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>
                    {plural(weeklyTimetableSessions, 'session')} a week
                  </span>
                </div>
                {activeSubjects.length === 0 ? (
                  <p className="po-empty">No courses allocated for this term yet.</p>
                ) : (
                  <ul className="po-list">
                    {activeSubjects.slice(0, 4).map((s, i) => (
                      <Row key={i} icon="bi-book" title={s.subjectName} meta={s.subjectCode} tag={['', s.degreeProgram || 'Course']} />
                    ))}
                    {activeSubjects.length > 4 && <li className="po-muted">+{activeSubjects.length - 4} more</li>}
                  </ul>
                )}
              </div>
              <div>
                <div className="po-sub">
                  <span>Weekly workload</span>
                  <Badge variant={workloadStatus.variant}>{workloadStatus.text}</Badge>
                </div>
                <div className="po-figure">
                  <b>{totalWorkloadHours}</b>
                  <span>hrs a week · norm {WORKLOAD_NORM}</span>
                </div>
                <div className="po-stack" role="img" aria-label={`Workload ${totalWorkloadHours} hours against a norm of ${WORKLOAD_NORM}`}>
                  {parts.filter((x) => x.h > 0).map((x) => (
                    <span key={x.label} style={{ width: `${(x.h / scale) * 100}%`, background: x.c }} />
                  ))}
                  <i className="po-stack-norm" style={{ left: `${(WORKLOAD_NORM / scale) * 100}%` }} title={`Norm: ${WORKLOAD_NORM} hrs`} />
                </div>
                <ul className="po-legend">
                  {parts.map((x) => (
                    <li key={x.label}><i style={{ background: x.c }} />{x.label} <b>{x.h}h</b></li>
                  ))}
                </ul>
                <Link onClick={() => setActiveTab('workload')}>Workload details</Link>
              </div>
            </div>
          </Card>
        )}

        {/* Latest records */}
        <Card icon="bi-collection" title="Latest records">
          <div className="po-group">
            <div className="po-sub">
              <span>Publications</span>
              <Link onClick={() => setActiveTab('publications')}>All {totalPubs}</Link>
            </div>
            {recentPubs.length > 0 ? (
              <ul className="po-list">
                {recentPubs.map((pub, i) => (
                  <Row
                    key={i}
                    icon={pub.publicationType === 'CONFERENCE' ? 'bi-megaphone' : 'bi-journal-text'}
                    title={pub.title}
                    meta={[pub.journalOrConference, pub.publicationDate ? new Date(pub.publicationDate).getFullYear() : pub.academicYear]
                      .filter(Boolean).join(' · ')}
                    tag={recordTone((pub as any).verificationStatus)}
                  />
                ))}
              </ul>
            ) : (
              <p className="po-empty">No publications yet.{isOwner ? ' Add one from the Publications tab.' : ''}</p>
            )}
          </div>

          <div className="po-group">
            <div className="po-sub">
              <span>Funded projects</span>
              <Link onClick={() => setActiveTab('projects')}>All {proj.total}</Link>
            </div>
            {topProject ? (
              <ul className="po-list">
                <Row
                  icon="bi-cash-stack"
                  title={topProject.title}
                  meta={[
                    topProject.fundingAgency,
                    projectRole(topProject, profile),
                    (topProject as any).sanctionedAmount
                      ? `${formatINR((topProject as any).sanctionedAmount)} sanctioned`
                      : (topProject as any).requestedAmount
                      ? `${formatINR((topProject as any).requestedAmount)} requested`
                      : topProject.grantAmount ? formatINR(topProject.grantAmount) : null,
                  ].filter(Boolean).join(' · ')}
                  tag={fundingTone(topProject.status)}
                />
              </ul>
            ) : (
              <p className="po-empty">No funded projects yet.{isOwner ? ' Submit a proposal from the Projects tab.' : ''}</p>
            )}
          </div>

          <div className="po-group">
            <div className="po-sub">
              <span>PhD scholars</span>
              <Link onClick={() => setActiveTab('phd')}>All {totalPhdScholars}</Link>
            </div>
            {scholars.length > 0 ? (
              <ul className="po-list">
                {scholars.slice(0, 2).map((s, i) => (
                  <Row
                    key={i}
                    icon="bi-mortarboard"
                    title={s.scholarName || 'Scholar'}
                    meta={s.title || s.researchTitle || 'Research title not added'}
                    tag={s.stage === 'COMPLETED' || s.status === 'AWARDED' ? ['ok', 'Awarded'] : ['info', humanize(s.stage || s.status) || 'Ongoing']}
                  />
                ))}
              </ul>
            ) : (
              <p className="po-empty">No PhD scholars registered yet.</p>
            )}
          </div>

          <div className="po-group">
            <div className="po-sub">
              <span>Student projects</span>
              <Link onClick={() => setActiveTab('students')}>All {sp.total}</Link>
            </div>
            {studentProjects.length > 0 ? (
              <ul className="po-list">
                {studentProjects.slice(0, 2).map((s, i) => (
                  <Row
                    key={i}
                    icon="bi-kanban"
                    title={s.projectTitle || s.title || 'Project'}
                    meta={[humanize(s.projectType), s.batch && `Batch ${s.batch}`, s.industryCollaboration].filter(Boolean).join(' · ')}
                    tag={studentProjectTone(s.status)}
                  />
                ))}
              </ul>
            ) : (
              <p className="po-empty">No student projects guided yet.</p>
            )}
          </div>
        </Card>
      </div>

      <aside className="po-side" aria-label="Status and figures">
        {/* Verification */}
        <section className={`po-card po-verify${tone}`}>
          <header className="po-card-head">
            <h3><i className="bi bi-shield-check" aria-hidden="true" />Verification</h3>
            <RecordStatusBadge status={status} />
          </header>
          <div className="po-card-body">
            <div className="po-verify-state">
              <span className="po-verify-icon" aria-hidden="true">
                <i className={`bi ${tone === '' ? 'bi-patch-check-fill' : tone === ' is-rejected' ? 'bi-exclamation-octagon' : 'bi-hourglass-split'}`} />
              </span>
              <div>
                <strong>{headline}</strong>
                <small>{subline}</small>
              </div>
            </div>
            {totalPendingVerification > 0 && (
              <ul className="po-kv">
                {pendingQuals > 0 && <KV label="Qualifications" value={pendingQuals} flag />}
                {pendingExp > 0 && <KV label="Experience" value={pendingExp} flag />}
                {pendingPubs > 0 && <KV label="Publications" value={pendingPubs} flag />}
              </ul>
            )}
            {isLeadership ? (
              <button type="button" className="po-btn po-btn-primary" onClick={() => setActiveTab('review_queue')}>
                <i className="bi bi-check2-square" aria-hidden="true" /> Open review queue ({pendingReviewCount})
              </button>
            ) : (
              <button type="button" className="po-btn" onClick={() => setActiveTab(pendingPubs > 0 && pendingQuals + pendingExp === 0 ? 'publications' : 'academic')}>
                Review my records <i className="bi bi-arrow-right" aria-hidden="true" />
              </button>
            )}
          </div>
        </section>

        {/* Research figures */}
        <Card icon="bi-graph-up" title="Research" action={<Link onClick={() => setActiveTab('research')}>Details</Link>}>
          <ul className="po-kv">
            <KV label="Publications" note={`${journalPubs} journal · ${confPubs} conference`} value={totalPubs} />
            <KV label="Scopus / SCI indexed" value={scopusSciPubs} />
            <KV label="Funding sanctioned" note={sanctionedNote} value={proj.sanctioned > 0 ? formatINR(proj.sanctioned) : '—'} />
            <KV label="Patents" note={totalPatents > 0 ? `${grantedPatents} granted` : undefined} value={totalPatents} />
            <KV label="Copyrights" value={totalCopyrights} />
            <KV label="Consultancy" note={totalConsultancy > 0 ? `${formatINR(consultancyRevenue)} earned` : undefined} value={totalConsultancy} />
          </ul>
        </Card>

        {/* Students figures */}
        <Card icon="bi-people" title="Students" action={<Link onClick={() => setActiveTab('students')}>Details</Link>}>
          <ul className="po-kv">
            <KV label="Mentees" note={batchesMentored.length ? `Batches ${batchesMentored.join(', ')}` : undefined} value={menteesCount} />
            <KV
              label="Student projects"
              note={sp.total > 0 ? [sp.ongoing && `${sp.ongoing} ongoing`, sp.submitted && `${sp.submitted} submitted`, sp.completed && `${sp.completed} completed`].filter(Boolean).join(' · ') : undefined}
              value={sp.total}
            />
            <KV
              label="PhD scholars"
              note={totalPhdScholars > 0 ? `${ongoingPhdScholars} ongoing · ${completedPhdScholars} awarded` : undefined}
              value={totalPhdScholars}
            />
          </ul>
        </Card>
      </aside>
    </div>
  );
};
