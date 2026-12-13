import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge, Button, EmptyState, PageHeader, useToast } from "../components";
import {
  snapshotService,
  accreditationService,
  money,
  EXPORT_LABELS,
  SNAPSHOT_STATUS_LABELS,
  type AccreditationReport,
  type DrillRecord,
  type ExportFormat,
  type PeriodReportData,
  type SnapshotDetail,
  type SnapshotSummary,
} from "../services/reporting.service";
import {
  foundationsService,
  type ReportingPeriod,
} from "../services/foundations.service";
import { DrillDown } from "../components/reporting/ReportingParts";
import { ReportView } from "./AccreditationPage";
import { useAcademicYears } from "../hooks/useAcademicYears";
import { useAuthStore } from "../stores/authStore";
import { formatErrorMessage } from "../utils/errorHandler";

const statusVariant = (s: string) =>
  s === "APPROVED" ? "success" : s === "DRAFT" ? "warning" : "neutral";
const when = (s?: string) => (s ? new Date(s).toLocaleString("en-IN") : "—");

/** A period report: sections with counts, each opening its records */
export const PeriodView: React.FC<{ data: PeriodReportData }> = ({ data }) => {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <p className="small text-muted">
        {data.from} to {data.to} · {data.facultyCount} faculty ·{" "}
        {data.totals.verified} verified, {data.totals.pending} awaiting
        verification
      </p>
      <div className="table-responsive">
        <table className="table table-sm align-middle">
          <caption className="caption-top small">
            Distinct works per activity. Select a row to see its records.
          </caption>
          <thead>
            <tr>
              <th scope="col">Activity</th>
              <th scope="col" className="text-end">
                Verified
              </th>
              <th scope="col" className="text-end">
                Awaiting verification
              </th>
              <th scope="col" className="text-end">
                Faculty entries
              </th>
              <th scope="col">By department (verified)</th>
            </tr>
          </thead>
          <tbody>
            {data.sections.map((s) => (
              <React.Fragment key={s.type}>
                <tr>
                  <th scope="row" className="fw-normal">
                    <button
                      type="button"
                      className="btn btn-link btn-sm p-0 text-start"
                      aria-expanded={open === s.type}
                      onClick={() => setOpen(open === s.type ? null : s.type)}
                      disabled={s.records.length === 0}
                    >
                      {s.label}
                    </button>
                  </th>
                  <td className="text-end fw-semibold">
                    {s.verified}
                    {s.amountVerified ? (
                      <div className="small text-muted fw-normal">
                        {money(s.amountVerified)}
                      </div>
                    ) : null}
                  </td>
                  <td className="text-end">{s.pending || "—"}</td>
                  <td className="text-end">{s.entries || "—"}</td>
                  <td className="small">
                    {s.byDepartment
                      .map((d) => `${d.code} ${d.verified}`)
                      .join(" · ") || "—"}
                  </td>
                </tr>
                {open === s.type && (
                  <tr>
                    <td colSpan={5} className="bg-body-tertiary">
                      <ul className="small mb-0">
                        {s.records.map((r) => (
                          <li key={r.id}>
                            {r.date ?? "—"} · {r.title} · {r.faculty.join(", ")}{" "}
                            ({r.departments.join(", ")})
                            {r.amount ? ` · ${money(r.amount)}` : ""} ·{" "}
                            {r.verified
                              ? "verified"
                              : r.status.toLowerCase().replace(/_/g, " ")}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="small text-muted">
        {data.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </>
  );
};

const ReportSnapshotsPage: React.FC = () => {
  const toast = useToast();
  const user = useAuthStore((s) => s.user);
  const canPeriod = ["ADMIN", "PRINCIPAL", "DEAN", "HOD"].includes(
    user?.role ?? "",
  );
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("id") ?? "";
  const { currentYear, options: yearOptions } = useAcademicYears();
  const [year, setYear] = useState("");
  const [periods, setPeriods] = useState<ReportingPeriod[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [depts, setDepts] = useState<{
    departments: Array<{ _id: string; name: string; code: string }>;
    wholeInstitution: boolean;
  } | null>(null);
  const [dept, setDept] = useState("");
  const [preview, setPreview] = useState<PeriodReportData | null>(null);
  const [list, setList] = useState<SnapshotSummary[] | null>(null);
  const [detail, setDetail] = useState<SnapshotDetail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [integrity, setIntegrity] = useState<{ intact: boolean } | null>(null);
  const [drill, setDrill] = useState<{
    title: string;
    records: DrillRecord[];
  } | null>(null);

  const fail = useCallback(
    (e: unknown) => toast.addToast(formatErrorMessage(e), "error"),
    [toast],
  );
  const loadList = useCallback(async () => {
    try {
      setList(await snapshotService.list());
    } catch (e) {
      setError(formatErrorMessage(e));
    }
  }, []);
  useEffect(() => {
    loadList();
    accreditationService.departments().then(
      (d) => {
        setDepts(d);
        if (!d.wholeInstitution && d.departments.length)
          setDept(d.departments[0]._id);
      },
      () => undefined,
    );
  }, [loadList]);
  useEffect(() => {
    if (!year && currentYear) setYear(currentYear);
  }, [currentYear, year]);
  useEffect(() => {
    if (!year || !canPeriod) return;
    foundationsService.periods({ academicYear: year }).then(
      (p) => {
        setPeriods(p);
        setPeriodId(
          p.find((x) => x.type === "QUARTER")?._id ?? p[0]?._id ?? "",
        );
      },
      () => setPeriods([]),
    );
  }, [year, canPeriod]);
  useEffect(() => {
    setIntegrity(null);
    if (!selectedId) return setDetail(null);
    snapshotService.get(selectedId).then(setDetail, fail);
  }, [selectedId, fail]);

  const select = (id: string) => setParams(id ? { id } : {});
  const doing = async <T,>(
    key: string,
    fn: () => Promise<T>,
    msg?: string,
    after?: (r: T) => void,
  ) => {
    setBusy(key);
    try {
      const r = await fn();
      if (msg) toast.addToast(msg, "success");
      after?.(r);
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  };
  const afterChange = async (r: SnapshotDetail) => {
    await loadList();
    select(r._id);
    setDetail(r);
  };

  if (error)
    return (
      <EmptyState
        icon="bi-shield-lock"
        title="Report snapshots are not available to you"
        reason={error}
      />
    );

  const exportFormats: ExportFormat[] =
    detail?.kind === "ACCREDITATION"
      ? (Object.keys(EXPORT_LABELS) as ExportFormat[])
      : ["csv"];

  return (
    <div className="container-fluid py-3">
      <PageHeader
        title="Approved report snapshots"
        subtitle="Monthly, quarterly and yearly activity reports and accreditation reports, frozen once approved. A later correction becomes a new version; the approved one never changes."
      />

      {canPeriod && (
        <div className="card mb-3">
          <div className="card-header fw-semibold">Prepare a period report</div>
          <div className="card-body">
            <div className="row g-2 align-items-end">
              <div className="col-6 col-lg-2">
                <label className="form-label mb-1" htmlFor="sn-year">
                  Academic year
                </label>
                <select
                  id="sn-year"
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
              <div className="col-12 col-lg-4">
                <label className="form-label mb-1" htmlFor="sn-period">
                  Period
                </label>
                <select
                  id="sn-period"
                  className="form-select form-select-sm"
                  value={periodId}
                  onChange={(e) => setPeriodId(e.target.value)}
                  disabled={!periods.length}
                >
                  {!periods.length && (
                    <option value="">
                      No reporting periods set up for this year
                    </option>
                  )}
                  {periods.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.name} ({p.startDate.slice(0, 10)} to{" "}
                      {p.endDate.slice(0, 10)})
                      {p.reportDueDate
                        ? `, due ${p.reportDueDate.slice(0, 10)}`
                        : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-6 col-lg-3">
                <label className="form-label mb-1" htmlFor="sn-dept">
                  Department
                </label>
                <select
                  id="sn-dept"
                  className="form-select form-select-sm"
                  value={dept}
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
              <div className="col-12 col-lg-3 d-flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!periodId}
                  loading={busy === "preview"}
                  onClick={() =>
                    doing(
                      "preview",
                      () =>
                        snapshotService.preview(periodId, dept || undefined),
                      undefined,
                      setPreview,
                    )
                  }
                >
                  See it live
                </Button>
                <Button
                  size="sm"
                  disabled={!periodId}
                  loading={busy === "gen"}
                  onClick={() =>
                    doing(
                      "gen",
                      () =>
                        snapshotService.generate({
                          kind: "PERIOD",
                          periodId,
                          departmentId: dept || undefined,
                        }),
                      "Draft snapshot saved; the Dean or Principal approves it",
                      afterChange,
                    )
                  }
                >
                  Save as draft snapshot
                </Button>
              </div>
            </div>
            {preview && (
              <div className="mt-3">
                <div className="d-flex justify-content-between">
                  <h3 className="h6">Live: {preview.period?.name}</h3>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setPreview(null)}
                  >
                    Close
                  </Button>
                </div>
                <PeriodView data={preview} />
              </div>
            )}
          </div>
        </div>
      )}

      <div className="row g-3">
        <div className="col-lg-5">
          <div className="card">
            <div className="card-header fw-semibold">Snapshots</div>
            {list === null ? (
              <div className="card-body small text-muted">Loading…</div>
            ) : list.length === 0 ? (
              <div className="card-body small text-muted">None yet.</div>
            ) : (
              <ul className="list-group list-group-flush">
                {list.map((s) => (
                  <li key={s._id} className="list-group-item">
                    <button
                      type="button"
                      className={`btn btn-sm w-100 text-start ${s._id === selectedId ? "btn-primary" : "btn-light"}`}
                      onClick={() => select(s._id)}
                      aria-current={s._id === selectedId ? "true" : undefined}
                    >
                      <span className="d-block">{s.title}</span>
                      <span className="small opacity-75">
                        Version {s.version} · {SNAPSHOT_STATUS_LABELS[s.status]}{" "}
                        ·{" "}
                        {s.kind === "PERIOD"
                          ? "period report"
                          : "accreditation"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <div className="col-lg-7">
          {!detail ? (
            <EmptyState
              icon="bi-safe"
              title="Choose a snapshot"
              reason="Pick one on the left to see it, approve it or start a corrected version."
            />
          ) : (
            <div className="card">
              <div className="card-body">
                <h2 className="h5">
                  {detail.title}{" "}
                  <Badge variant={statusVariant(detail.status)}>
                    {SNAPSHOT_STATUS_LABELS[detail.status]}
                  </Badge>
                </h2>
                <dl className="row small mb-2">
                  <dt className="col-sm-3">Version</dt>
                  <dd className="col-sm-9">{detail.version}</dd>
                  <dt className="col-sm-3">Prepared</dt>
                  <dd className="col-sm-9">
                    {when(detail.generatedAt)} by {detail.generatedByName}
                  </dd>
                  <dt className="col-sm-3">Approved</dt>
                  <dd className="col-sm-9">
                    {detail.approvedAt
                      ? `${when(detail.approvedAt)} by ${detail.approvedByName}`
                      : "Not yet"}
                  </dd>
                  {detail.correctionReason && (
                    <>
                      <dt className="col-sm-3">Correction</dt>
                      <dd className="col-sm-9">{detail.correctionReason}</dd>
                    </>
                  )}
                  <dt className="col-sm-3">Fingerprint</dt>
                  <dd className="col-sm-9">
                    <code className="small text-break">{detail.dataHash}</code>{" "}
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy === "verify"}
                      onClick={() =>
                        doing(
                          "verify",
                          () => snapshotService.verify(detail._id),
                          undefined,
                          setIntegrity,
                        )
                      }
                    >
                      Check it
                    </Button>
                    {integrity && (
                      <span
                        role="status"
                        className={
                          integrity.intact ? "text-success" : "text-danger"
                        }
                      >
                        {integrity.intact
                          ? "Unchanged since it was prepared."
                          : "Does not match: the data has been altered."}
                      </span>
                    )}
                  </dd>
                </dl>
                <div className="d-flex flex-wrap gap-2 mb-3">
                  {detail.access.canRefresh && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busy === "refresh"}
                      onClick={() =>
                        doing(
                          "refresh",
                          () => snapshotService.refresh(detail._id),
                          "Draft refreshed from live records",
                          afterChange,
                        )
                      }
                    >
                      Refresh from live records
                    </Button>
                  )}
                  {detail.access.canApprove && (
                    <Button
                      size="sm"
                      loading={busy === "approve"}
                      onClick={() =>
                        window.confirm(
                          "Approve this snapshot? Its figures are then frozen; any later change needs a corrected version.",
                        ) &&
                        doing(
                          "approve",
                          () => snapshotService.approve(detail._id),
                          "Snapshot approved",
                          afterChange,
                        )
                      }
                    >
                      Approve
                    </Button>
                  )}
                  {detail.access.canCorrect && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busy === "correct"}
                      onClick={() => {
                        const reason = window.prompt(
                          "What is being corrected? (at least 10 characters)",
                        );
                        if (reason)
                          doing(
                            "correct",
                            () => snapshotService.correct(detail._id, reason),
                            "Corrected version started as a draft",
                            afterChange,
                          );
                      }}
                    >
                      Start a corrected version
                    </Button>
                  )}
                  {detail.access.canDelete && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        window.confirm("Delete this draft?") &&
                        doing(
                          "delete",
                          () => snapshotService.remove(detail._id),
                          "Draft deleted",
                          async () => {
                            select("");
                            await loadList();
                          },
                        )
                      }
                    >
                      Delete draft
                    </Button>
                  )}
                  {exportFormats.map((f) => (
                    <Button
                      key={f}
                      size="sm"
                      variant="ghost"
                      loading={busy === `x-${f}`}
                      onClick={() =>
                        doing(`x-${f}`, () =>
                          snapshotService.exportSnapshot(detail._id, f),
                        )
                      }
                    >
                      {EXPORT_LABELS[f]}
                    </Button>
                  ))}
                </div>
                {detail.kind === "PERIOD" ? (
                  <PeriodView data={detail.data as PeriodReportData} />
                ) : (
                  <ReportView
                    report={detail.data as AccreditationReport}
                    onDrill={(title, records) => setDrill({ title, records })}
                  />
                )}
                <details className="mt-3">
                  <summary>Versions and history</summary>
                  <ul className="small mt-2">
                    {detail.versions.map((v) => (
                      <li key={v._id}>
                        <button
                          type="button"
                          className="btn btn-link btn-sm p-0"
                          onClick={() => select(v._id)}
                        >
                          Version {v.version}
                        </button>{" "}
                        · {SNAPSHOT_STATUS_LABELS[v.status]}
                        {v.approvedByName &&
                          ` · approved by ${v.approvedByName}`}
                        {v.correctionReason && ` · ${v.correctionReason}`}
                      </li>
                    ))}
                  </ul>
                  <ul className="small mb-0">
                    {detail.history.map((h, i) => (
                      <li key={i}>
                        {when(h.at)}:{" "}
                        {h.action.toLowerCase().replace(/_/g, " ")} by{" "}
                        {h.byName} ({h.role.toLowerCase()})
                        {h.comment && `: ${h.comment}`}
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
            </div>
          )}
        </div>
      </div>
      <DrillDown
        title={drill?.title ?? ""}
        records={drill?.records ?? null}
        onClose={() => setDrill(null)}
      />
    </div>
  );
};

export default ReportSnapshotsPage;
