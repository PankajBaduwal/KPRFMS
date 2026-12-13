import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import type { FacultyDashboardData } from '../../services/dashboard.service';
import { ROUTES } from '../../constants/routes';
import { FEATURES, isHiddenPath } from '../../constants/features';
import { useInstitution } from '../../hooks/useInstitution';
import { FacultyPublicationsChart } from './insights/DashboardInsights';
import { QuickActions } from './faculty/QuickActions';
import '../../styles/faculty-dashboard.css';

interface FacultyDashboardViewProps {
  data: FacultyDashboardData;
}

/** Workflow states as people say them; anything else is shown as stored, in words. */
const STATUS: Record<string, [string, 'ok' | 'warn' | 'bad' | 'info' | '']> = {
  DRAFT: ['Draft', ''],
  IDEA: ['Idea', ''],
  SUBMITTED: ['Submitted', 'info'],
  PENDING: ['Pending', 'info'],
  UNDER_REVIEW: ['Under review', 'info'],
  RETURNED_FOR_CORRECTION: ['Needs correction', 'warn'],
  VERIFIED: ['Verified', 'ok'],
  APPROVED: ['Approved', 'ok'],
  SANCTIONED: ['Sanctioned', 'ok'],
  ONGOING: ['Ongoing', 'ok'],
  COMPLETED: ['Completed', 'ok'],
  GRANTED: ['Granted', 'ok'],
  PUBLISHED: ['Published', 'info'],
  FILED: ['Filed', 'info'],
  REJECTED: ['Rejected', 'bad'],
  CANCELLED: ['Cancelled', ''],
  WITHDRAWN: ['Withdrawn', ''],
};
const words = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const [label, tone] = STATUS[status] ?? [words(status || 'Unknown'), ''];
  return <span className={`fx-badge ${tone}`}>{label}</span>;
};
const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const initials = (name: string) =>
  name
    .replace(/^(dr|mr|mrs|ms|prof)\.?\s+/i, '')
    .split(/\s+/)
    .filter((p) => /^[A-Za-z]/.test(p))
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('') || '?';
const ACTIVITY_LABELS: Record<string, string> = { FDP: 'FDP', STTP: 'STTP', WORKSHOP: 'Workshop', SEMINAR: 'Seminar', CONFERENCE: 'Conference' };
const LEAVE_LABELS: Record<string, string> = {
  CASUAL: 'Casual leave',
  CASUAL_LEAVE: 'Casual leave',
  EARNED: 'Earned leave',
  EARNED_LEAVE: 'Earned leave',
  SICK: 'Sick leave',
  SICK_LEAVE: 'Sick leave',
  ON_DUTY: 'On duty',
  OD: 'On duty',
  COMPENSATORY_OFF: 'Compensatory off',
  COMP_OFF: 'Compensatory off',
};

/** Where a research record opens (the dashboard never has its own record pages). */
const linkForType = (type: string) =>
  /patent/i.test(type) ? `${ROUTES.IPR_CONSULTANCY}?tab=PATENTS` : /project/i.test(type) ? ROUTES.PROJECTS : ROUTES.PUBLICATIONS;

const titleCase = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** Appraisal workflow status in plain words */
const appraisalLabel = (status: string) =>
  status === 'NOT_STARTED'
    ? 'Not started'
    : status === 'DRAFT'
      ? 'Draft'
      : status.startsWith('RETURNED') || status === 'REVISION_REQUESTED'
        ? 'Returned'
        : status === 'APPROVED'
          ? 'Approved'
          : status === 'REJECTED'
            ? 'Rejected'
            : status.endsWith('_REVIEW')
              ? 'In review'
              : 'Submitted';

/** An in-page anchor (#…) or an app route, styled the same */
const TileLink: React.FC<{ to: string; className: string; children: React.ReactNode }> = ({ to, className, children }) =>
  to.startsWith('#') ? (
    <a href={to} className={className}>
      {children}
    </a>
  ) : (
    <Link to={to} className={className}>
      {children}
    </Link>
  );

type SnapshotTile = { key: string; icon: string; label: string; value: number | string; unit?: string; note: string; to: string; tone?: string; text?: boolean };
type RecordRow = { key: string; label: string; value: number | string; note: string; to: string };

/**
 * Faculty dashboard, in the order people use it: who I am, the figures checked every day, what needs
 * my attention and where my submissions stand (beside shortcuts and leave), the trends, and the rest
 * of my academic record grouped by kind of work. Every figure comes from the signed-in faculty
 * member's own records (server-computed); nothing is filled in when missing.
 */
export const FacultyDashboardView: React.FC<FacultyDashboardViewProps> = ({ data }) => {
  const inst = useInstitution();
  const [allTasks, setAllTasks] = useState(false);
  const p = data.profile;
  const m = data.metrics;
  const tasks = data.attentionItems ?? [];
  const shownTasks = allTasks ? tasks : tasks.slice(0, 3);
  const visible = (to: string) => !isHiddenPath(to, inst.enabledModules);
  const charts = data.charts;
  const returned = m?.verification.returned ?? 0;

  // Leave: casual leave as the headline figure (adding long leave types like maternity would mislead)
  const balances = data.leaveStatus.balances;
  const leaveMain = balances.find((b) => /^casual/i.test(b.type)) ?? balances[0];
  const leaveOthers = balances.filter((b) => b !== leaveMain && /^(earned|sick)/i.test(b.type));

  // Snapshot: the handful of figures checked every day, each opening its own page
  const attendance =
    charts && charts.attendanceRate90d !== null
      ? { value: `${charts.attendanceRate90d}%`, note: 'Last 90 days' }
      : data.attendance.totalMarked > 0
        ? { value: `${data.attendance.percentage}%`, note: `This month · ${data.attendance.presentDays} of ${data.attendance.totalMarked} days` }
        : { value: '—', note: 'No attendance marked yet' };
  const snapshot = [
    {
      key: 'publications',
      icon: 'bi-journal-text',
      label: 'Publications',
      value: m ? m.publications.total : '—',
      note: m ? `${m.publications.verified} verified · ${m.publications.indexed} indexed` : 'Could not be loaded',
      to: ROUTES.PUBLICATIONS,
    },
    {
      key: 'review',
      icon: 'bi-hourglass-split',
      label: 'Awaiting review',
      value: m ? m.verification.awaiting : '—',
      note: returned > 0 ? `${returned} returned for correction` : 'With your HOD for review',
      to: '#fx-submissions',
      tone: returned > 0 ? 'warn' : '',
    },
    FEATURES.TEACHING && {
      key: 'workload',
      icon: 'bi-easel',
      label: 'Teaching workload',
      value: data.workloadSummary.totalHours,
      unit: 'hrs/week',
      note: `${data.workloadSummary.subjectsCount} course section${data.workloadSummary.subjectsCount === 1 ? '' : 's'}`,
      to: ROUTES.WORKLOAD,
    },
    visible(ROUTES.ATTENDANCE) && {
      key: 'attendance',
      icon: 'bi-calendar-check',
      label: 'Attendance',
      value: attendance.value,
      note: attendance.note,
      to: ROUTES.ATTENDANCE,
    },
    visible(ROUTES.LEAVES) && {
      key: 'leave',
      icon: 'bi-calendar2-range',
      label: leaveMain ? `${titleCase(leaveMain.type)} left` : 'Leave balance',
      value: leaveMain ? leaveMain.remaining : '—',
      note: leaveMain ? leaveOthers.map((b) => `${titleCase(b.type)} ${b.remaining}`).join(' · ') || 'days this year' : 'Not set up for this year',
      to: ROUTES.LEAVES,
    },
    visible(ROUTES.APPRAISALS) && {
      key: 'appraisal',
      icon: 'bi-award',
      label: 'Self-appraisal',
      value: data.appraisalStatus.hasActiveCycle ? appraisalLabel(data.appraisalStatus.status) : '—',
      note: data.appraisalStatus.hasActiveCycle ? data.appraisalStatus.cycleTitle : 'No appraisal cycle is open',
      to: ROUTES.APPRAISALS,
      text: true,
    },
  ].filter(Boolean) as SnapshotTile[];

  // Academic record: everything else the faculty member owns, grouped by kind of work
  const recordGroups = [
    {
      id: 'research',
      title: 'Research & IPR',
      icon: 'bi-lightbulb',
      rows: [
        m && visible(ROUTES.PROJECTS) && { key: 'projects', label: 'Research projects', value: m.projects.total, note: `${m.projects.verifiedFunded} funded and verified`, to: ROUTES.PROJECTS },
        m?.patents && visible(ROUTES.IPR_CONSULTANCY) && { key: 'patents', label: 'Patents', value: m.patents.total, note: `${m.patents.granted} granted`, to: `${ROUTES.IPR_CONSULTANCY}?tab=PATENTS` },
        m?.copyrights && visible(ROUTES.IPR_CONSULTANCY) && { key: 'copyrights', label: 'Copyrights', value: m.copyrights.total, note: 'Registered and filed works', to: `${ROUTES.IPR_CONSULTANCY}?tab=COPYRIGHTS` },
        m?.consultancy && visible(ROUTES.IPR_CONSULTANCY) && { key: 'consultancy', label: 'Consultancy', value: m.consultancy.total, note: `${m.consultancy.ongoing} ongoing`, to: `${ROUTES.IPR_CONSULTANCY}?tab=CONSULTANCY` },
        m?.thisYear && {
          key: 'this-year',
          label: `Added in ${m.thisYear.academicYear}`,
          value: m.thisYear.publications,
          note: `publication${m.thisYear.publications === 1 ? '' : 's'} · ${m.thisYear.activities} activit${m.thisYear.activities === 1 ? 'y' : 'ies'}`,
          to: ROUTES.PUBLICATIONS,
        },
      ].filter(Boolean) as RecordRow[],
    },
    {
      id: 'students',
      title: 'Students & supervision',
      icon: 'bi-people',
      rows: [
        m && visible(ROUTES.MENTORING) && { key: 'mentoring', label: 'Students mentored', value: m.mentoring.students, note: `${m.mentoring.batches} active batch${m.mentoring.batches === 1 ? '' : 'es'}`, to: ROUTES.MENTORING },
        m?.studentProjects && visible(ROUTES.STUDENT_PROJECTS) && { key: 'student-projects', label: 'Student projects guided', value: m.studentProjects.guided, note: 'Projects where you are the guide', to: ROUTES.STUDENT_PROJECTS },
        m && visible(ROUTES.PHD_SCHOLARS) && { key: 'phd', label: 'PhD scholars', value: m.phdScholars.total, note: `${m.phdScholars.active} currently in progress`, to: ROUTES.PHD_SCHOLARS },
      ].filter(Boolean) as RecordRow[],
    },
    {
      id: 'growth',
      title: 'Professional development',
      icon: 'bi-patch-check',
      rows: [
        m?.activities && visible(ROUTES.ACTIVITIES) && { key: 'activities', label: 'Academic activities', value: m.activities.total, note: `${m.activities.verified} verified · FDPs, workshops, talks`, to: ROUTES.ACTIVITIES },
        m?.courses && visible(ROUTES.COURSES) && { key: 'courses', label: 'Courses & certifications', value: m.courses.total, note: `${m.courses.verified} verified`, to: ROUTES.COURSES },
        m?.achievements && visible(ROUTES.ACHIEVEMENTS) && { key: 'achievements', label: 'Achievements', value: m.achievements.total, note: `${m.achievements.verified} verified`, to: ROUTES.ACHIEVEMENTS },
      ].filter(Boolean) as RecordRow[],
    },
  ].filter((g) => g.rows.length > 0);

  // Submissions: pending items and recent research, one row per record
  const seen = new Set<string>();
  const submissions = [
    ...data.pendingSubmissions.items.map((s) => ({ id: s.id, title: s.title, type: s.type, date: s.submittedDate, status: s.status, link: s.link })),
    ...data.recentResearchActivity.map((r) => ({ id: r.id, title: r.title, type: r.type, date: r.date, status: r.status, link: linkForType(r.type) })),
  ].filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));

  const activityTotal = charts ? charts.activityMix.reduce((n, a) => n + a.value, 0) : 0;
  const activityMax = charts ? Math.max(1, ...charts.activityMix.map((a) => a.value)) : 1;
  const appraisalTask = tasks.find((t) => t.kind === 'APPRAISAL');

  return (
    <div className="fx">
      {/* 1 — who I am */}
      <section className="fx-card fx-identity" aria-label="Your profile">
        <div className="fx-identity-main">
          <div className="fx-avatar" aria-hidden="true">{initials(p?.name || data.facultyName)}</div>
          <div className="fx-identity-text">
            <h1>{p?.name || data.facultyName}</h1>
            <p className="fx-identity-line">{[p?.designation || data.designation, p?.department || data.department].filter(Boolean).join(' · ')}</p>
            <p className="fx-identity-line fx-identity-meta">{[p?.employeeId ? `Employee ID ${p.employeeId}` : '', p?.email, inst.name].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        <div className="fx-identity-actions">
          {p?.status && <span className={`fx-badge ${p.status === 'ACTIVE' ? 'ok' : 'warn'}`}>{words(p.status)}</span>}
          <Link to={ROUTES.FACULTY_PROFILE} className="fx-btn">
            <i className="bi bi-person-gear" aria-hidden="true" /> Edit profile
          </Link>
        </div>
      </section>

      {/* 2 — snapshot: the figures checked every day */}
      <section aria-label="Snapshot" className="fx-snapshot">
        {snapshot.map((s) => (
          <TileLink key={s.key} to={s.to} className={`fx-tile ${s.tone ? `is-${s.tone}` : ''}`}>
            <span className="fx-tile-label">
              <i className={`bi ${s.icon}`} aria-hidden="true" /> {s.label}
            </span>
            <span className={`fx-tile-value ${s.text ? 'is-text' : ''}`}>
              {s.value}
              {s.unit && <small> {s.unit}</small>}
            </span>
            <span className="fx-tile-note" title={s.note}>{s.note}</span>
          </TileLink>
        ))}
      </section>

      {/* 3 — work area: what needs me and my submissions; shortcuts and leave beside them */}
      <div className="fx-main">
        <div className="fx-col fx-col-main">
          <section className={`fx-card fx-attention ${tasks.length === 0 ? 'is-clear' : ''}`} aria-labelledby="fx-attention">
            <div className="fx-card-head">
              <div>
                <h2 id="fx-attention" className="fx-h2">Needs your attention</h2>
                <p className="fx-sub">{tasks.length === 0 ? 'Nothing is waiting on you.' : `${tasks.length} pending task${tasks.length === 1 ? '' : 's'}, most urgent first.`}</p>
              </div>
              {tasks.length > 3 && (
                <button type="button" className="fx-link-btn" onClick={() => setAllTasks((v) => !v)}>
                  {allTasks ? 'Show fewer' : `View all tasks (${tasks.length})`}
                </button>
              )}
            </div>
            {tasks.length === 0 ? (
              <p className="fx-clear">
                <i className="bi bi-check2-circle" aria-hidden="true" /> You&apos;re all caught up.
              </p>
            ) : (
              <ul className="fx-attention-list">
                {shownTasks.map((t) => (
                  <li key={t.id} className="fx-attention-item">
                    <div>
                      <h3>{t.title}</h3>
                      <p>{t.detail}</p>
                      <div className="fx-attention-meta">
                        {t.dueDate && <span>Due {fmtDate(t.dueDate)}</span>}
                        <span>Status: {t.status}</span>
                        <span className={`fx-badge ${t.urgency === 'OVERDUE' ? 'bad' : t.urgency === 'DUE_SOON' ? 'warn' : 'info'}`}>
                          {t.urgency === 'OVERDUE' ? 'Overdue' : t.urgency === 'DUE_SOON' ? 'Due soon' : 'Action required'}
                        </span>
                      </div>
                    </div>
                    <div className="fx-attention-actions">
                      {t.secondary && (
                        <Link to={t.secondary.link} className="fx-link">
                          {t.secondary.label}
                        </Link>
                      )}
                      <Link to={t.link} className="fx-btn fx-btn-primary">
                        {t.actionText}
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section id="fx-submissions" className="fx-card fx-submissions" aria-labelledby="fx-subs">
            <div className="fx-card-head">
              <div>
                <h2 id="fx-subs" className="fx-h2">My submissions &amp; verification</h2>
                <p className="fx-sub">Where each record stands. Reviews are done by your HOD.</p>
              </div>
              <div className="fx-shortcuts">
                <Link to={ROUTES.PUBLICATIONS} className="fx-link">Publications</Link>
                {visible(ROUTES.PROJECTS) && <Link to={ROUTES.PROJECTS} className="fx-link">Projects</Link>}
                {visible(ROUTES.FUNDING) && <Link to={ROUTES.FUNDING} className="fx-link">Funding</Link>}
              </div>
            </div>
            {submissions.length === 0 ? (
              <p className="fx-empty">No submissions yet. Records you add appear here with their review status.</p>
            ) : (
              <div className="fx-table-wrap">
                <table className="fx-table">
                  <thead>
                    <tr>
                      <th>Submission</th>
                      <th>Type</th>
                      <th>Date</th>
                      <th>Status</th>
                      <th aria-label="Open" />
                    </tr>
                  </thead>
                  <tbody>
                    {submissions.map((s) => (
                      <tr key={s.id}>
                        <td className="title">{s.title}</td>
                        <td>{s.type}</td>
                        <td className="date">{fmtDate(typeof s.date === 'string' ? s.date : String(s.date))}</td>
                        <td>
                          <StatusBadge status={s.status} />
                        </td>
                        <td>
                          <Link to={s.link} className="fx-link">Open</Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <div className="fx-col fx-col-side">
          <QuickActions appraisalLabel={appraisalTask?.actionText} compact />

          <section className="fx-card fx-leave" aria-labelledby="fx-leave-title">
            <div className="fx-card-head">
              <div>
                <h2 id="fx-leave-title" className="fx-h2">Leave balance</h2>
                <p className="fx-sub">Days left this year, by leave type.</p>
              </div>
            </div>
            {!charts ? (
              <p className="fx-empty">These figures could not be loaded.</p>
            ) : charts.leaveBalance.length === 0 ? (
              <p className="fx-empty">No leave balance has been set up for you this year.</p>
            ) : (
              <ul className="fx-rows">
                {charts.leaveBalance.map((b) => (
                  <li key={b.type} className="fx-row">
                    <span>{LEAVE_LABELS[b.type] ?? words(b.type)}</span>
                    <strong>
                      {b.remaining} of {b.total} left
                    </strong>
                    <span className="fx-row-bar" aria-hidden="true">
                      <span style={{ width: `${b.total ? (b.remaining / b.total) * 100 : 0}%` }} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {visible(ROUTES.LEAVES) && (
              <div className="fx-card-foot">
                <Link to={`${ROUTES.LEAVES}?new=leave`} className="fx-btn fx-btn-primary">
                  <i className="bi bi-calendar2-plus" aria-hidden="true" /> Apply leave
                </Link>
                <Link to={ROUTES.LEAVES} className="fx-link">Applications &amp; history</Link>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* 4 — trends */}
      <section aria-label="Trends" className="fx-trends">
        <div className="fx-card">
          <div className="fx-card-head">
            <div>
              <h2 className="fx-h2">Publications by year</h2>
              <p className="fx-sub">Verified publications across the last 5 academic years.</p>
            </div>
            {m && (
              <span className="fx-badge ok" title="Verified publications">
                {m.publications.verified} verified
              </span>
            )}
          </div>
          {!charts ? (
            <p className="fx-empty">This chart could not be loaded.</p>
          ) : (
            <>
              <FacultyPublicationsChart rows={charts.publicationsByYear} />
              {charts.publicationsByYear.every((r) => Object.entries(r).every(([k, v]) => k === 'year' || k === 'academicYear' || !Number(v))) && (
                <p className="fx-empty">No verified publications in these years yet.</p>
              )}
            </>
          )}
          <div className="fx-card-foot">
            <Link to={ROUTES.PUBLICATIONS} className="fx-link">View publications</Link>
          </div>
        </div>

        <div className="fx-card">
          <div className="fx-card-head">
            <div>
              <h2 className="fx-h2">Academic activities</h2>
              <p className="fx-sub">FDPs, workshops, seminars, conferences and more, by type.</p>
            </div>
            {charts && charts.activityMix.length > 0 && <span className="fx-badge info">{activityTotal} total</span>}
          </div>
          {!charts ? (
            <p className="fx-empty">These figures could not be loaded.</p>
          ) : charts.activityMix.length === 0 ? (
            <p className="fx-empty">No activities recorded yet.</p>
          ) : (
            <ul className="fx-rows">
              {charts.activityMix.map((a) => (
                <li key={a.name} className="fx-row">
                  <span>{ACTIVITY_LABELS[a.name] ?? words(a.name)}</span>
                  <strong>{a.value}</strong>
                  <span className="fx-row-bar" aria-hidden="true">
                    <span style={{ width: `${(a.value / activityMax) * 100}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="fx-card-foot">
            <Link to={ROUTES.ACTIVITIES} className="fx-link">View my activities</Link>
          </div>
        </div>
      </section>

      {/* 5 — the rest of my academic record, grouped by kind of work */}
      {recordGroups.length > 0 && (
        <section className="fx-card" aria-labelledby="fx-record">
          <div className="fx-card-head">
            <div>
              <h2 id="fx-record" className="fx-h2">My academic record</h2>
              <p className="fx-sub">Your own records{m ? '' : ' could not be loaded'}, grouped by kind of work.</p>
            </div>
            {visible(ROUTES.DOSSIER) && (
              <Link to={ROUTES.DOSSIER} className="fx-link">Open my dossier</Link>
            )}
          </div>
          <div className="fx-record">
            {recordGroups.map((g) => (
              <div key={g.id} className="fx-record-group">
                <h3>
                  <i className={`bi ${g.icon}`} aria-hidden="true" /> {g.title}
                </h3>
                <ul>
                  {g.rows.map((r) => (
                    <li key={r.key}>
                      <TileLink to={r.to} className="fx-record-row">
                        <span className="fx-record-text">
                          <strong>{r.label}</strong>
                          <small>{r.note}</small>
                        </span>
                        <span className="fx-record-value">{r.value}</span>
                      </TileLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
