import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, EmptyState, Modal, PageHeader, useToast } from "../components";
import {
  accreditationService,
  trackerService,
  figure,
  money,
  type AccreditationOptions,
  type DrillRecord,
  type TargetInput,
  type TrackerData,
} from "../services/reporting.service";
import {
  SCORECARD_STATUS_LABELS,
  fmt,
} from "../services/appraisal-engine.service";
import {
  DrillDown,
  DrillNumber,
  SpecFields,
  describeSpec,
} from "../components/reporting/ReportingParts";
import { useAcademicYears } from "../hooks/useAcademicYears";
import { formatErrorMessage } from "../utils/errorHandler";
import { ROUTES } from "../constants/routes";
import { useAuthStore } from "../stores/authStore";

const TargetEditor: React.FC<{
  value: (TargetInput & { _id?: string }) | null;
  options: AccreditationOptions;
  saving: boolean;
  onSave: (t: TargetInput & { _id?: string }) => void;
  onClose: () => void;
}> = ({ value, options, saving, onSave, onClose }) => {
  const [t, setT] = useState(value);
  useEffect(() => setT(value), [value]);
  if (!t) return null;
  return (
    <Modal
      isOpen={!!value}
      onClose={onClose}
      title={t._id ? "Change target" : "Add a target"}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={saving}
            disabled={t.label.trim().length < 2 || !(t.target >= 0)}
            onClick={() => onSave(t)}
          >
            Save target
          </Button>
        </>
      }
    >
      <div className="row g-2">
        <div className="col-md-8">
          <label className="form-label mb-1" htmlFor="tg-label">
            Target
          </label>
          <input
            id="tg-label"
            className="form-control form-control-sm"
            value={t.label}
            onChange={(e) => setT({ ...t, label: e.target.value })}
            placeholder="e.g. Scopus journal papers"
          />
        </div>
        <div className="col-md-4">
          <label className="form-label mb-1" htmlFor="tg-value">
            Aim for the year
          </label>
          <input
            id="tg-value"
            type="number"
            min={0}
            className="form-control form-control-sm"
            value={t.target}
            onChange={(e) => setT({ ...t, target: Number(e.target.value) })}
          />
        </div>
        <SpecFields
          idPrefix="tg"
          value={t}
          options={options}
          onChange={(v) => setT({ ...t, ...v })}
        />
        <div className="col-12">
          <label className="form-label mb-1" htmlFor="tg-note">
            Note <span className="text-muted fw-normal">(optional)</span>
          </label>
          <input
            id="tg-note"
            className="form-control form-control-sm"
            value={t.note ?? ""}
            onChange={(e) => setT({ ...t, note: e.target.value })}
          />
        </div>
      </div>
    </Modal>
  );
};

const PerformanceTrackerPage: React.FC = () => {
  const toast = useToast();
  // Accreditation coordinators follow progress here but do not set targets
  const canManage = ["ADMIN", "PRINCIPAL", "DEAN", "HOD"].includes(
    useAuthStore((st) => st.user?.role ?? ""),
  );
  const { currentYear, options: yearOptions } = useAcademicYears();
  const [year, setYear] = useState("");
  const [depts, setDepts] = useState<{
    departments: Array<{ _id: string; name: string; code: string }>;
    wholeInstitution: boolean;
  } | null>(null);
  const [dept, setDept] = useState<string | null>(null);
  const [data, setData] = useState<TrackerData | null>(null);
  const [options, setOptions] = useState<AccreditationOptions | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<
    (TargetInput & { _id?: string }) | null
  >(null);
  const [saving, setSaving] = useState(false);
  const [drill, setDrill] = useState<{
    title: string;
    records: DrillRecord[];
  } | null>(null);
  const openDrill = (title: string, records: DrillRecord[]) =>
    setDrill({ title, records });

  useEffect(() => {
    accreditationService.options().then(setOptions, () => undefined);
    accreditationService.departments().then(
      (d) => {
        setDepts(d);
        setDept(d.wholeInstitution ? "" : (d.departments[0]?._id ?? ""));
      },
      (e) => setError(formatErrorMessage(e)),
    );
  }, []);
  useEffect(() => {
    if (!year && currentYear) setYear(currentYear);
  }, [currentYear, year]);

  const load = useCallback(async () => {
    if (!year || dept === null) return;
    setLoading(true);
    try {
      setData(await trackerService.tracker(year, dept || undefined));
      setError("");
    } catch (e) {
      setError(formatErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [year, dept]);
  useEffect(() => {
    load();
  }, [load]);

  const saveTarget = async (t: TargetInput & { _id?: string }) => {
    setSaving(true);
    try {
      const { _id, ...body } = t;
      if (_id) await trackerService.updateTarget(_id, body);
      else await trackerService.createTarget(body);
      toast.addToast("Target saved", "success");
      setEditing(null);
      await load();
    } catch (e) {
      toast.addToast(formatErrorMessage(e), "error");
    } finally {
      setSaving(false);
    }
  };

  if (error && !data)
    return (
      <EmptyState
        icon="bi-shield-lock"
        title="Tracking is not available"
        reason={error}
      />
    );

  const o = data?.overdue;
  const overdueCount =
    (o?.awaitingVerification.reduce((t, x) => t + x.count, 0) ?? 0) +
    (o?.periodReports.length ?? 0) +
    (o?.scorecards?.awaitingReview ?? 0);

  return (
    <div className="container-fluid py-3">
      <PageHeader
        title="Targets and tracking"
        subtitle="Live progress from verified records, with what is still awaiting verification. Select any figure to see the records behind it."
        actions={
          <div className="d-flex flex-wrap gap-2 align-items-end">
            <div>
              <label className="form-label mb-1 small" htmlFor="tr-year">
                Academic year
              </label>
              <select
                id="tr-year"
                className="form-select form-select-sm"
                value={year}
                onChange={(e) => setYear(e.target.value)}
              >
                {yearOptions.map((y) => (
                  <option key={y.value} value={y.value}>
                    {y.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="form-label mb-1 small" htmlFor="tr-dept">
                Department
              </label>
              <select
                id="tr-dept"
                className="form-select form-select-sm"
                value={dept ?? ""}
                onChange={(e) => setDept(e.target.value)}
              >
                {depts?.wholeInstitution && (
                  <option value="">Whole institution</option>
                )}
                {depts?.departments.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.name} ({d.code})
                  </option>
                ))}
              </select>
            </div>
          </div>
        }
      />
      {loading && !data && <p className="text-muted">Loading…</p>}
      {data && (
        <>
          <div className="row g-2 mb-3">
            {data.headlines.map((h) => (
              <div key={h.key} className="col-6 col-md-3">
                <div className="card h-100">
                  <div className="card-body py-2">
                    <div className="small text-muted">{h.label}</div>
                    <div className="fs-4">
                      <DrillNumber
                        value={figure(h.verified, h.aggregate)}
                        label={h.label}
                        records={h.records}
                        onOpen={openDrill}
                      />
                    </div>
                    <div className="small text-muted">
                      {h.provisional !== h.verified
                        ? `${figure(h.provisional, h.aggregate)} with ${h.pending} awaiting verification`
                        : "all verified"}
                    </div>
                    {h.note && (
                      <div className="small text-muted fst-italic">
                        {h.note}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="row g-3">
            <div className="col-lg-8">
              <div className="card mb-3">
                <div className="card-header d-flex justify-content-between align-items-center">
                  <span className="fw-semibold">
                    Targets for {data.scope.departmentName},{" "}
                    {data.scope.academicYear}
                  </span>
                  {options && canManage && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setEditing({
                          academicYear: year,
                          departmentId: dept || null,
                          label: "",
                          metric: "PUBLICATIONS",
                          filter: {},
                          aggregate: "COUNT_UNIQUE",
                          target: 1,
                        })
                      }
                    >
                      Add target
                    </Button>
                  )}
                </div>
                <div className="card-body">
                  {data.targets.length === 0 ? (
                    <p className="text-muted small mb-0">
                      No targets set for this year.
                    </p>
                  ) : (
                    <ul className="list-unstyled mb-0">
                      {data.targets.map((t) => (
                        <li key={t._id} className="mb-3">
                          <div className="d-flex justify-content-between flex-wrap gap-2">
                            <div>
                              <span className="fw-semibold">{t.label}</span>
                              <div className="small text-muted">
                                {describeSpec(t)} · {t.aggregateLabel}
                              </div>
                            </div>
                            <div className="text-end">
                              <DrillNumber
                                value={figure(t.verified, t.aggregate)}
                                label={t.label}
                                records={t.records}
                                onOpen={openDrill}
                                className="fw-semibold"
                              />{" "}
                              of {figure(t.target, t.aggregate)}
                              <div className="small">
                                {t.met ? (
                                  <span className="text-success">Met</span>
                                ) : (
                                  <span>
                                    {figure(t.gap, t.aggregate)} to go
                                    {t.gapIfPendingVerified < t.gap
                                      ? `; ${figure(t.gapIfPendingVerified, t.aggregate)} once pending records are verified`
                                      : ""}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          <div
                            className="progress mt-1"
                            role="progressbar"
                            aria-label={`${t.label} progress`}
                            aria-valuenow={Math.round(t.progress * 100)}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            style={{ height: 8 }}
                          >
                            <div
                              className={`progress-bar ${t.met ? "bg-success" : ""}`}
                              style={{
                                width: `${Math.round(t.progress * 100)}%`,
                              }}
                            />
                          </div>
                          {canManage && (
                            <div className="mt-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setEditing({
                                    _id: t._id,
                                    academicYear: year,
                                    departmentId: dept || null,
                                    label: t.label,
                                    metric: t.metric,
                                    filter: t.filter,
                                    aggregate: t.aggregate,
                                    eligibility: t.eligibility,
                                    target: t.target,
                                    note: t.note,
                                  })
                                }
                                aria-label={`Change target ${t.label}`}
                              >
                                Change
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label={`Delete target ${t.label}`}
                                onClick={async () => {
                                  if (
                                    !window.confirm(
                                      `Delete the target "${t.label}"?`,
                                    )
                                  )
                                    return;
                                  try {
                                    await trackerService.removeTarget(t._id);
                                    await load();
                                  } catch (e) {
                                    toast.addToast(
                                      formatErrorMessage(e),
                                      "error",
                                    );
                                  }
                                }}
                              >
                                Delete
                              </Button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
            <div className="col-lg-4">
              <div className="card mb-3">
                <div className="card-header fw-semibold">
                  Overdue actions{" "}
                  {overdueCount > 0 && (
                    <span className="badge text-bg-danger ms-1">
                      {overdueCount}
                    </span>
                  )}
                </div>
                <div className="card-body small">
                  {overdueCount === 0 && (
                    <p className="text-success mb-0">Nothing overdue.</p>
                  )}
                  {o && o.awaitingVerification.length > 0 && (
                    <>
                      <div className="fw-semibold">
                        Waiting more than {o.verifyWithinDays} days for
                        verification
                      </div>
                      <ul>
                        {o.awaitingVerification.map((x) => (
                          <li key={x.type}>
                            {x.type}: {x.count}
                            {x.oldest && ` (oldest ${x.oldest})`}
                          </li>
                        ))}
                      </ul>
                      <Link
                        to={`${ROUTES.APPROVALS}?status=PENDING&sort=oldest`}
                      >
                        Open the approvals queue
                      </Link>
                    </>
                  )}
                  {o && o.periodReports.length > 0 && (
                    <>
                      <div className="fw-semibold mt-2">
                        Period reports past their due date, not yet approved
                      </div>
                      <ul>
                        {o.periodReports.map((p) => (
                          <li key={p.periodId}>
                            {p.name} (due {p.dueDate})
                          </li>
                        ))}
                      </ul>
                      <Link to={ROUTES.REPORT_SNAPSHOTS}>
                        Prepare snapshots
                      </Link>
                    </>
                  )}
                  {o?.scorecards && o.scorecards.awaitingReview > 0 && (
                    <div className="mt-2">
                      <span className="fw-semibold">
                        Scorecards waiting for review:
                      </span>{" "}
                      {o.scorecards.awaitingReview} ·{" "}
                      <Link to={ROUTES.SCORECARDS}>Review</Link>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header fw-semibold">
              Faculty ({data.scope.facultyCount})
            </div>
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <caption className="caption-top small px-3">
                  Verified figures; in brackets, with records awaiting
                  verification.
                  {!data.appraisalVisible &&
                    " Appraisal marks are confidential and not shown to you."}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Faculty</th>
                    <th scope="col" className="text-end">
                      Publications
                    </th>
                    <th scope="col" className="text-end">
                      Indexed
                    </th>
                    <th scope="col" className="text-end">
                      Funding
                    </th>
                    <th scope="col" className="text-end">
                      Events
                    </th>
                    {data.appraisalVisible && (
                      <>
                        <th scope="col" className="text-end">
                          Appraisal
                        </th>
                        <th scope="col">Scorecard</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {data.faculty.map((f) => {
                    const pair = (
                      v: { verified: number; provisional: number },
                      m = false,
                    ) => (
                      <>
                        {m ? money(v.verified) : v.verified}
                        {v.provisional !== v.verified && (
                          <span className="text-muted small">
                            {" "}
                            ({m ? money(v.provisional) : v.provisional})
                          </span>
                        )}
                      </>
                    );
                    return (
                      <tr key={f.facultyId}>
                        <th scope="row" className="fw-normal">
                          {f.name || (
                            <span className="text-muted fst-italic">
                              Name not recorded
                            </span>
                          )}
                          <div className="small text-muted">
                            {f.designation}{" "}
                            {f.employeeId && `· ${f.employeeId}`}
                          </div>
                        </th>
                        <td className="text-end">{pair(f.publications)}</td>
                        <td className="text-end">{pair(f.indexed)}</td>
                        <td className="text-end text-nowrap">
                          {pair(f.funding, true)}
                        </td>
                        <td className="text-end">{pair(f.activities)}</td>
                        {data.appraisalVisible && (
                          <>
                            <td className="text-end text-nowrap">
                              {f.appraisal ? (
                                <>
                                  {fmt(f.appraisal.final)}
                                  {f.appraisal.target != null && (
                                    <span className="text-muted small">
                                      {" "}
                                      / {f.appraisal.target}
                                    </span>
                                  )}
                                  {f.appraisal.remaining ? (
                                    <div className="small text-danger">
                                      {fmt(f.appraisal.remaining)} to go
                                    </div>
                                  ) : null}
                                </>
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </td>
                            <td className="small">
                              {f.appraisal ? (
                                <Link
                                  to={`${ROUTES.SCORECARDS}/${f.facultyId}?academicYear=${year}`}
                                >
                                  {SCORECARD_STATUS_LABELS[
                                    f.appraisal.status
                                  ] ?? f.appraisal.status}
                                </Link>
                              ) : (
                                <span className="text-muted">
                                  No policy in force
                                </span>
                              )}
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <ul className="small text-muted mt-2">
            {data.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      )}
      {options && (
        <TargetEditor
          value={editing}
          options={options}
          saving={saving}
          onSave={saveTarget}
          onClose={() => setEditing(null)}
        />
      )}
      <DrillDown
        title={drill?.title ?? ""}
        records={drill?.records ?? null}
        onClose={() => setDrill(null)}
      />
    </div>
  );
};

export default PerformanceTrackerPage;
