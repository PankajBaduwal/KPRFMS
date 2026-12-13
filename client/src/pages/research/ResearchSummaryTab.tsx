import React, { useEffect, useState } from 'react';
import { useToast } from '../../components';
import { useAcademicYears } from '../../hooks/useAcademicYears';
import { COLLABORATION_LABELS, INDEX_DATABASE_LABELS, researchService, type IndexDatabase, type ResearchSummary } from '../../services/research.service';
import { countryName, listDepartments, type DeptRef } from '../../services/foundations.service';
import { Empty, Section, errorText } from '../setup/shared';

const MIX_LABELS: Record<string, string> = {
  FACULTY_ONLY: 'Faculty only',
  STUDENT_ONLY: 'Student only',
  FACULTY_STUDENT: 'Faculty + student',
  EXTERNAL_ONLY: 'External only',
  UNKNOWN: 'Not stated',
};
const QS_LABELS: Record<string, string> = { TOP_50: 'QS Top 50', TOP_100: 'QS Top 100', TOP_200: 'QS Top 200', TOP_500: 'QS Top 500', TOP_1000: 'QS Top 1000' };

const Stat: React.FC<{ label: string; value: number | string; hint?: string }> = ({ label, value, hint }) => (
  <div className="col-6 col-md-3">
    <div className="border rounded p-3 h-100">
      <div className="small text-muted">{label}</div>
      <div className="fs-4 fw-bold">{value}</div>
      {hint && <div className="small text-muted">{hint}</div>}
    </div>
  </div>
);

const CountList: React.FC<{ title: string; rows: Array<[string, number]>; empty?: string }> = ({ title, rows, empty = 'None' }) => (
  <div className="col-md-6 col-lg-4">
    <h3 className="h6 fw-bold">{title}</h3>
    {rows.filter(([, n]) => n > 0).length === 0 ? (
      <p className="small text-muted">{empty}</p>
    ) : (
      <table className="table table-sm small mb-0">
        <tbody>
          {rows
            .filter(([, n]) => n > 0)
            .map(([k, n]) => (
              <tr key={k}>
                <td>{k}</td>
                <td className="text-end fw-semibold">{n}</td>
              </tr>
            ))}
        </tbody>
      </table>
    )}
  </div>
);

/** Institution or department research totals, each paper, patent and copyright counted once. */
export const ResearchSummaryTab: React.FC<{ role: string }> = ({ role }) => {
  const { addToast } = useToast();
  const { years } = useAcademicYears();
  const [departments, setDepartments] = useState<DeptRef[]>([]);
  const [f, setF] = useState({ academicYear: '', departmentId: '', includePending: false });
  const [data, setData] = useState<ResearchSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const leader = role !== 'HOD';

  useEffect(() => {
    if (leader) listDepartments().then(setDepartments).catch(() => setDepartments([]));
  }, [leader]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    researchService
      .summary({ academicYear: f.academicYear || undefined, departmentId: f.departmentId || undefined, includePending: f.includePending })
      .then((d) => live && setData(d))
      .catch((e) => live && addToast(errorText(e), 'error'))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [f, addToast]);

  const p = data?.publications;
  return (
    <Section
      title="Research summary"
      subtitle={role === 'HOD' ? 'Your department. Each paper is counted once, however many colleagues recorded it.' : 'Each paper, patent and copyright is counted once, however many faculty recorded it.'}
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
          <div className="form-check form-switch ms-1 d-flex align-items-center gap-2">
            <input id="rs-pending" className="form-check-input" type="checkbox" checked={f.includePending} onChange={(e) => setF({ ...f, includePending: e.target.checked })} />
            <label className="form-check-label small" htmlFor="rs-pending">
              Include records awaiting verification
            </label>
          </div>
        </>
      }
    >
      {loading && <div className="p-4 text-muted small">Loading…</div>}
      {!loading && !p && <Empty icon="bi-bar-chart" text="No figures yet." />}
      {!loading && p && data && (
        <div className="p-3">
          <div className="row g-3 mb-4">
            <Stat label="Publications" value={p.unique} hint={`${p.profileEntries} author entries`} />
            <Stat label="Shared by departments" value={p.sharedAcrossDepartments} hint={p.byDepartment.length > 1 ? `Department counts add up to ${p.sumOfDepartmentCounts}` : undefined} />
            <Stat label="Patents" value={data.patents.unique} hint={`${data.patents.profileEntries} inventor entries`} />
            <Stat label="Copyrights" value={data.copyrights.unique} hint={`${data.copyrights.profileEntries} contributor entries`} />
          </div>

          <div className="row g-4">
            <CountList title="By department" rows={p.byDepartment.map((d) => [d.code, d.publications])} />
            <CountList title="Collaboration (these overlap)" rows={Object.entries(p.byCollaboration).map(([k, n]) => [COLLABORATION_LABELS[k] ?? k, n])} />
            {p.byFunding && (
              <CountList
                title="Funding (these overlap)"
                rows={Object.entries(p.byFunding).map(([k, n]) => [{ FUNDED: 'Linked to a funded grant', SEED_FUNDED: 'Seed-funded', SPONSORED_FUNDED: 'Sponsor-funded', NOT_FUNDED: 'Not linked to a funded grant' }[k] ?? k, n])}
              />
            )}
            <CountList title="Indexing (these overlap)" rows={Object.entries(p.byIndexing).map(([k, n]) => [INDEX_DATABASE_LABELS[k as IndexDatabase] ?? k, n])} empty="No indexing recorded" />
            <CountList
              title="Partner institutions by QS rank"
              rows={[...Object.entries(p.collaboration.byQsRank).map(([k, n]) => [QS_LABELS[k] ?? k, n] as [string, number]), ['Unranked partner', p.collaboration.withUnrankedPartner], ['Any foreign partner', p.collaboration.foreign]]}
              empty="No linked partner institutions"
            />
            <CountList title="Collaborating countries" rows={p.collaboration.byCountry.map((c) => [countryName(c.country), c.publications])} empty="No linked partner institutions" />
            <CountList title="Department pairs" rows={p.departmentPairs.map((x) => [`${x.a} + ${x.b}`, x.publications])} empty="No papers shared between departments" />
            <CountList title="Patents by inventors" rows={Object.entries(data.patents.byInventorMix).map(([k, n]) => [MIX_LABELS[k] ?? k, n])} />
            <CountList title="Patents by status" rows={Object.entries(data.patents.byStatus).map(([k, n]) => [k.charAt(0) + k.slice(1).toLowerCase(), n])} />
            <CountList title="Copyrights by contributors" rows={Object.entries(data.copyrights.byContributorMix).map(([k, n]) => [MIX_LABELS[k] ?? k, n])} />
          </div>

          {p.collaboration.topPartners.length > 0 && (
            <div className="mt-4">
              <h3 className="h6 fw-bold">Top partner institutions</h3>
              <table className="table table-sm small">
                <thead>
                  <tr>
                    <th scope="col">Institution</th>
                    <th scope="col">Country</th>
                    <th scope="col" className="text-end">
                      Papers
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {p.collaboration.topPartners.map((t) => (
                    <tr key={t.partnerId}>
                      <td>{t.name}</td>
                      <td>{t.country ? countryName(t.country) : '—'}</td>
                      <td className="text-end">{t.publications}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <ul className="small text-muted mt-3 mb-0">
            {data.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
};
