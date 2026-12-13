import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, useToast } from '../../components';
import { useAcademicYears } from '../../hooks/useAcademicYears';
import { listDepartments, type DeptRef } from '../../services/foundations.service';
import { LINK_KIND_LABELS, MILESTONE_KIND_LABELS, formatINR, fundingService, type FundingSummary, type GrantDeadline, type LinkKind, type MilestoneKind } from '../../services/funding.service';
import { ROUTES } from '../../constants/routes';
import { Empty, Section, errorText } from '../setup/shared';

type Cat = FundingSummary['seed'];

const CategoryCard: React.FC<{ title: string; c: Cat }> = ({ title, c }) => {
  const outcomes = Object.entries(c.outcomes);
  return (
    <div className="col-lg-6">
      <div className="border rounded p-3 h-100 small">
        <h3 className="h6 fw-bold mb-2">{title}</h3>
        <table className="table table-sm mb-2">
          <tbody>
            <tr>
              <td>Proposals awaiting a decision</td>
              <td className="text-end fw-semibold">
                {c.proposals.count} <span className="text-muted fw-normal">({formatINR(c.proposals.requested)} requested)</span>
              </td>
            </tr>
            <tr>
              <td>Awarded and verified</td>
              <td className="text-end fw-semibold">{c.awarded.count}</td>
            </tr>
            <tr>
              <td>Sanctioned</td>
              <td className="text-end fw-semibold">{formatINR(c.awarded.sanctioned)}</td>
            </tr>
            <tr>
              <td>Released</td>
              <td className="text-end fw-semibold">{formatINR(c.awarded.released)}</td>
            </tr>
            <tr>
              <td>Utilised</td>
              <td className="text-end fw-semibold">{formatINR(c.awarded.utilised)}</td>
            </tr>
            <tr>
              <td>Rejected</td>
              <td className="text-end">{c.rejected}</td>
            </tr>
          </tbody>
        </table>
        {c.awardedPendingVerification > 0 && <div className="text-warning mb-2">{c.awardedPendingVerification} sanctioned but not yet verified (not counted above).</div>}
        <div className="fw-semibold">Outcomes</div>
        {outcomes.length === 0 ? (
          <div className="text-muted">No outcomes linked yet.</div>
        ) : (
          <div>
            {c.grantsWithOutcomes} of {c.awarded.count} grants have linked outcomes: {outcomes.map(([k, v]) => `${v} ${LINK_KIND_LABELS[k as LinkKind].toLowerCase()}${v === 1 ? '' : 's'}`).join(', ')}
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * Funding at a glance for reviewers: internal seed grants kept apart from sponsored projects,
 * proposals vs awarded vs released vs utilised, consultancy sanctioned vs received, outcomes per
 * grant, and report or instalment deadlines that are due or overdue.
 */
export const FundingTab: React.FC<{ role: string }> = ({ role }) => {
  const { addToast } = useToast();
  const { years } = useAcademicYears();
  const [departments, setDepartments] = useState<DeptRef[]>([]);
  const [f, setF] = useState({ academicYear: '', departmentId: '' });
  const [data, setData] = useState<FundingSummary | null>(null);
  const [deadlines, setDeadlines] = useState<GrantDeadline[] | null>(null);
  const leader = role !== 'HOD';

  useEffect(() => {
    if (leader) listDepartments().then(setDepartments).catch(() => setDepartments([]));
    fundingService
      .deadlines(30)
      .then((r) => setDeadlines(r.data))
      .catch(() => setDeadlines([]));
  }, [leader]);

  useEffect(() => {
    let live = true;
    setData(null);
    fundingService
      .summary({ academicYear: f.academicYear || undefined, departmentId: f.departmentId || undefined })
      .then((r) => live && setData(r.data))
      .catch((e) => live && addToast(errorText(e), 'error'));
    return () => {
      live = false;
    };
  }, [f, addToast]);

  return (
    <>
      <Section
        title="Grants and consultancy"
        subtitle={role === 'HOD' ? 'Your department. Seed grants and sponsored projects are counted separately.' : 'Seed grants and sponsored projects are counted separately; only verified awards count as awarded.'}
        actions={
          <>
            <select className="form-select form-select-sm" style={{ width: 'auto' }} value={f.academicYear} onChange={(e) => setF({ ...f, academicYear: e.target.value })} aria-label="Academic year">
              <option value="">All years</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            {leader && (
              <select className="form-select form-select-sm" style={{ width: 'auto' }} value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })} aria-label="Department">
                <option value="">All departments</option>
                {departments.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.code}
                  </option>
                ))}
              </select>
            )}
          </>
        }
      >
        {!data && <div className="p-4 text-muted small">Loading…</div>}
        {data && (
          <div className="p-3">
            <div className="row g-3 mb-3">
              <CategoryCard title="Internal seed grants" c={data.seed} />
              <CategoryCard title="Sponsored projects" c={data.sponsored} />
            </div>
            <div className="border rounded p-3 small mb-3">
              <h3 className="h6 fw-bold mb-2">Consultancy</h3>
              <div className="d-flex flex-wrap gap-4">
                <span>
                  Proposals: <strong>{data.consultancy.proposals}</strong>
                </span>
                <span>
                  Awarded (verified): <strong>{data.consultancy.awarded}</strong>
                </span>
                <span>
                  Sanctioned: <strong>{formatINR(data.consultancy.sanctioned)}</strong>
                </span>
                <span>
                  Received: <strong>{formatINR(data.consultancy.received)}</strong>
                </span>
              </div>
            </div>
            {data.notes.map((n) => (
              <p key={n} className="small text-muted mb-1">
                {n}
              </p>
            ))}
          </div>
        )}
      </Section>

      <Section title="Report and instalment deadlines" subtitle="Due in the next 30 days or overdue, on sanctioned grants in your scope.">
        {!deadlines && <div className="p-4 text-muted small">Loading…</div>}
        {deadlines && deadlines.length === 0 && <Empty icon="bi-calendar-check" text="Nothing due in the next 30 days." />}
        {deadlines && deadlines.length > 0 && (
          <div className="table-responsive">
            <table className="table table-sm small mb-0 align-middle">
              <thead>
                <tr>
                  <th>Due</th>
                  <th>What</th>
                  <th>Grant</th>
                  <th>PI</th>
                  {leader && <th>Dept</th>}
                </tr>
              </thead>
              <tbody>
                {deadlines.map((d, i) => (
                  <tr key={i}>
                    <td className="text-nowrap">
                      {String(d.dueDate).slice(0, 10)}{' '}
                      {d.overdue && (
                        <Badge variant="danger" size="sm">
                          Overdue
                        </Badge>
                      )}
                    </td>
                    <td>
                      <div>{d.title}</div>
                      <div className="text-muted">{d.type === 'INSTALMENT' ? 'Instalment' : MILESTONE_KIND_LABELS[d.type as MilestoneKind]}</div>
                    </td>
                    <td>
                      <Link to={ROUTES.PROJECTS}>{d.project}</Link>
                      {d.grantCategory === 'SEED' && <span className="text-muted"> · seed</span>}
                    </td>
                    <td>{d.pi}</td>
                    {leader && <td>{d.department}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
};
