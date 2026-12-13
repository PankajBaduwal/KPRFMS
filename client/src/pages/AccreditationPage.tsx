import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import {
  Badge,
  Button,
  EmptyState,
  Modal,
  PageHeader,
  useToast,
} from "../components";
import {
  accreditationService,
  snapshotService,
  EXPORT_LABELS,
  FRAMEWORK_LABELS,
  OWNER_LABELS,
  TEMPLATE_STATUS_LABELS,
  figure,
  type AccreditationOptions,
  type AccreditationReport,
  type DrillRecord,
  type ExportFormat,
  type Framework,
  type OwnerKind,
  type TemplateDetail,
  type TemplateInput,
  type TemplateItem,
  type TemplateSummary,
} from "../services/reporting.service";
import {
  DrillDown,
  DrillNumber,
  SpecFields,
  describeSpec,
} from "../components/reporting/ReportingParts";
import { useAcademicYears } from "../hooks/useAcademicYears";
import { useAuthStore } from "../stores/authStore";
import { formatErrorMessage } from "../utils/errorHandler";
import { ROUTES } from "../constants/routes";

const EDITORS = ["ADMIN", "PRINCIPAL", "DEAN"];
const statusVariant = (s: string) =>
  s === "ACTIVE" ? "success" : s === "DRAFT" ? "warning" : "neutral";
const toKey = (s: string) =>
  s
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
const day = (s?: string | null) => (s ? String(s).slice(0, 10) : "");

const blankItem = (): TemplateItem => ({
  key: "",
  code: "",
  label: "",
  metric: "PUBLICATIONS",
  filter: {},
  aggregate: "COUNT_UNIQUE",
  years: 1,
  required: true,
  owner: { kind: "HOD" },
});

/** One item of a mapping */
const ItemEditor: React.FC<{
  item: TemplateItem | null;
  options: AccreditationOptions;
  onSave: (i: TemplateItem) => void;
  onClose: () => void;
}> = ({ item, options, onSave, onClose }) => {
  const [it, setIt] = useState<TemplateItem>(item ?? blankItem());
  useEffect(() => setIt(item ?? blankItem()), [item]);
  const valid =
    it.code.trim() &&
    it.label.trim().length >= 2 &&
    (it.owner.kind !== "NAMED" || it.owner.name?.trim());
  return (
    <Modal
      isOpen={!!item}
      onClose={onClose}
      title={it.key ? `Item ${it.code}` : "Add an item"}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!valid}
            onClick={() =>
              onSave({ ...it, key: it.key || toKey(`${it.code}_${it.label}`) })
            }
          >
            Keep item
          </Button>
        </>
      }
    >
      <div className="row g-2">
        <div className="col-md-3">
          <label className="form-label mb-1" htmlFor="it-code">
            Item code
          </label>
          <input
            id="it-code"
            className="form-control form-control-sm"
            value={it.code}
            onChange={(e) => setIt({ ...it, code: e.target.value })}
            placeholder="e.g. 5.7.1"
          />
        </div>
        <div className="col-md-9">
          <label className="form-label mb-1" htmlFor="it-label">
            What it reports
          </label>
          <input
            id="it-label"
            className="form-control form-control-sm"
            value={it.label}
            onChange={(e) => setIt({ ...it, label: e.target.value })}
          />
        </div>
        <div className="col-12">
          <label className="form-label mb-1" htmlFor="it-guidance">
            Guidance <span className="text-muted fw-normal">(optional)</span>
          </label>
          <textarea
            id="it-guidance"
            className="form-control form-control-sm"
            rows={2}
            value={it.guidance ?? ""}
            onChange={(e) => setIt({ ...it, guidance: e.target.value })}
          />
        </div>
        <SpecFields
          idPrefix="it"
          value={it}
          options={options}
          onChange={(v) => setIt({ ...it, ...v })}
        />
        <div className="col-md-3">
          <label className="form-label mb-1" htmlFor="it-years">
            Years covered
          </label>
          <select
            id="it-years"
            className="form-select form-select-sm"
            value={it.years}
            onChange={(e) => setIt({ ...it, years: Number(e.target.value) })}
          >
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? "Reporting year only" : `${n} years`}
              </option>
            ))}
          </select>
        </div>
        <div className="col-md-4">
          <label className="form-label mb-1" htmlFor="it-owner">
            Who owns the data
          </label>
          <select
            id="it-owner"
            className="form-select form-select-sm"
            value={it.owner.kind}
            onChange={(e) =>
              setIt({ ...it, owner: { kind: e.target.value as OwnerKind } })
            }
          >
            {options.owners.map((o) => (
              <option key={o} value={o}>
                {OWNER_LABELS[o]}
              </option>
            ))}
          </select>
        </div>
        {it.owner.kind === "NAMED" && (
          <div className="col-md-5">
            <label className="form-label mb-1" htmlFor="it-owner-name">
              Name
            </label>
            <input
              id="it-owner-name"
              className="form-control form-control-sm"
              value={it.owner.name ?? ""}
              onChange={(e) =>
                setIt({ ...it, owner: { kind: "NAMED", name: e.target.value } })
              }
            />
          </div>
        )}
        <div className="col-md-3">
          <label className="form-label mb-1" htmlFor="it-due">
            Due <span className="text-muted fw-normal">(optional)</span>
          </label>
          <input
            id="it-due"
            type="date"
            className="form-control form-control-sm"
            value={day(it.dueDate)}
            onChange={(e) => setIt({ ...it, dueDate: e.target.value || null })}
          />
        </div>
        <div className="col-12">
          <label className="form-check-label d-flex align-items-center gap-2">
            <input
              type="checkbox"
              className="form-check-input mt-0"
              checked={it.required}
              onChange={(e) => setIt({ ...it, required: e.target.checked })}
            />
            Required: raise a missing-data alert when a year has nothing
            verified
          </label>
        </div>
      </div>
    </Modal>
  );
};

/** The whole mapping */
const TemplateEditor: React.FC<{
  initial: TemplateInput | null;
  options: AccreditationOptions;
  saving: boolean;
  onSave: (t: TemplateInput) => void;
  onClose: () => void;
}> = ({ initial, options, saving, onSave, onClose }) => {
  const [t, setT] = useState<TemplateInput | null>(initial);
  const [editing, setEditing] = useState<{
    index: number;
    item: TemplateItem;
  } | null>(null);
  useEffect(() => setT(initial), [initial]);
  if (!t) return null;
  const valid = t.name.trim().length >= 3 && t.edition.trim().length >= 2;
  return (
    <Modal
      isOpen={!!initial}
      onClose={onClose}
      title="Accreditation mapping"
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={saving} disabled={!valid} onClick={() => onSave(t)}>
            Save draft
          </Button>
        </>
      }
    >
      <div className="row g-2 mb-3">
        <div className="col-md-2">
          <label className="form-label mb-1" htmlFor="tp-fw">
            Framework
          </label>
          <select
            id="tp-fw"
            className="form-select form-select-sm"
            value={t.framework}
            onChange={(e) =>
              setT({ ...t, framework: e.target.value as Framework })
            }
          >
            {options.frameworks.map((f) => (
              <option key={f} value={f}>
                {FRAMEWORK_LABELS[f]}
              </option>
            ))}
          </select>
        </div>
        <div className="col-md-5">
          <label className="form-label mb-1" htmlFor="tp-name">
            Name
          </label>
          <input
            id="tp-name"
            className="form-control form-control-sm"
            value={t.name}
            onChange={(e) => setT({ ...t, name: e.target.value })}
          />
        </div>
        <div className="col-md-3">
          <label className="form-label mb-1" htmlFor="tp-ed">
            Edition followed
          </label>
          <input
            id="tp-ed"
            className="form-control form-control-sm"
            value={t.edition}
            onChange={(e) => setT({ ...t, edition: e.target.value })}
            placeholder="e.g. SAR 2024, Tier II"
          />
        </div>
        <div className="col-md-2">
          <label className="form-label mb-1" htmlFor="tp-due">
            Data due
          </label>
          <input
            id="tp-due"
            type="date"
            className="form-control form-control-sm"
            value={day(t.dueDate)}
            onChange={(e) => setT({ ...t, dueDate: e.target.value || null })}
          />
        </div>
        <div className="col-12">
          <label className="form-label mb-1" htmlFor="tp-desc">
            Description
          </label>
          <textarea
            id="tp-desc"
            className="form-control form-control-sm"
            rows={2}
            value={t.description ?? ""}
            onChange={(e) => setT({ ...t, description: e.target.value })}
          />
        </div>
        <div className="col-12">
          <label className="form-label mb-1" htmlFor="tp-change">
            What changed in this version{" "}
            <span className="text-muted fw-normal">(optional)</span>
          </label>
          <input
            id="tp-change"
            className="form-control form-control-sm"
            value={t.changeSummary ?? ""}
            onChange={(e) => setT({ ...t, changeSummary: e.target.value })}
          />
        </div>
      </div>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <h3 className="h6 mb-0">Items</h3>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            setEditing({
              index: -1,
              item: {
                ...{
                  key: "",
                  code: "",
                  label: "",
                  metric: "PUBLICATIONS",
                  filter: {},
                  aggregate: "COUNT_UNIQUE",
                  years: 1,
                  required: true,
                  owner: { kind: "HOD" },
                },
              },
            })
          }
        >
          Add item
        </Button>
      </div>
      {t.items.length === 0 ? (
        <p className="text-muted">No items yet.</p>
      ) : (
        <table className="table table-sm align-middle">
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col">Item</th>
              <th scope="col">Records and counting</th>
              <th scope="col">Years</th>
              <th scope="col">Owner</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {t.items.map((it, i) => (
              <tr key={`${it.key}-${i}`}>
                <td className="text-nowrap">{it.code}</td>
                <td>
                  {it.label}
                  {!it.required && (
                    <span className="text-muted small"> (optional)</span>
                  )}
                </td>
                <td className="small">
                  {describeSpec(it)}
                  <div className="text-muted">
                    {options.aggregateLabels[it.aggregate]}
                  </div>
                </td>
                <td>{it.years}</td>
                <td className="small">
                  {it.owner.kind === "NAMED"
                    ? it.owner.name
                    : OWNER_LABELS[it.owner.kind]}
                </td>
                <td className="text-nowrap">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setEditing({ index: i, item: it })}
                    aria-label={`Edit item ${it.code} ${it.label}`}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setT({ ...t, items: t.items.filter((_, j) => j !== i) })
                    }
                    aria-label={`Remove item ${it.code} ${it.label}`}
                  >
                    Remove
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ItemEditor
        item={editing?.item ?? null}
        options={options}
        onClose={() => setEditing(null)}
        onSave={(item) => {
          const items = [...t.items];
          if (editing!.index < 0) items.push(item);
          else items[editing!.index] = item;
          setT({ ...t, items });
          setEditing(null);
        }}
      />
    </Modal>
  );
};

const ALERT_LABELS: Record<string, string> = {
  NO_DATA: "Missing data",
  AWAITING_VERIFICATION: "Awaiting verification",
  NO_EVIDENCE: "No evidence",
};

/** The report for a scope and year */
export const ReportView: React.FC<{
  report: AccreditationReport;
  onDrill: (t: string, r: DrillRecord[]) => void;
}> = ({ report, onDrill }) => (
  <>
    <div
      className="d-flex flex-wrap gap-2 mb-3"
      role="list"
      aria-label="Report summary"
    >
      <span role="listitem" className="badge text-bg-light border">
        {report.scope.facultyCount} faculty
      </span>
      <span
        role="listitem"
        className={`badge ${report.summary.noData ? "text-bg-danger" : "text-bg-light border"}`}
      >
        {report.summary.noData} missing-data alert
        {report.summary.noData === 1 ? "" : "s"}
      </span>
      <span
        role="listitem"
        className={`badge ${report.summary.awaitingVerification ? "text-bg-warning" : "text-bg-light border"}`}
      >
        {report.summary.awaitingVerification} awaiting verification
      </span>
      <span
        role="listitem"
        className={`badge ${report.summary.withoutEvidence ? "text-bg-warning" : "text-bg-light border"}`}
      >
        {report.summary.withoutEvidence} verified without evidence
      </span>
      {report.summary.overdue > 0 && (
        <span role="listitem" className="badge text-bg-danger">
          {report.summary.overdue} overdue
        </span>
      )}
    </div>
    <div className="table-responsive">
      <table className="table table-sm align-middle">
        <caption className="caption-top small">
          {report.scope.departmentName}
          {report.scope.programmeName ? ` · ${report.scope.programmeName}` : ""}
          , {report.scope.academicYear}. Select a figure to see its records and
          evidence. Verified figures count verified records only; in brackets,
          with records awaiting verification.
        </caption>
        <thead>
          <tr>
            <th scope="col">Code</th>
            <th scope="col">Item</th>
            {report.scope.years.map((y) => (
              <th scope="col" key={y} className="text-end">
                {y}
              </th>
            ))}
            <th scope="col">Owner · due</th>
          </tr>
        </thead>
        <tbody>
          {report.items.map((it) => (
            <tr key={it.key}>
              <td className="text-nowrap">{it.code}</td>
              <td>
                {it.label}
                <div className="small text-muted">{it.aggregateLabel}</div>
              </td>
              {report.scope.years.map((y) => {
                const c = it.years.find((x) => x.year === y);
                if (!c)
                  return (
                    <td key={y} className="text-end text-muted">
                      —
                    </td>
                  );
                return (
                  <td key={y} className="text-end text-nowrap">
                    <DrillNumber
                      value={figure(c.verified, it.aggregate)}
                      label={`${it.code} ${it.label}, ${y}`}
                      records={it.records.filter((r) => r.academicYear === y)}
                      onOpen={onDrill}
                      className="fw-semibold"
                    />
                    {c.provisional !== c.verified && (
                      <span className="small text-muted">
                        {" "}
                        ({figure(c.provisional, it.aggregate)})
                      </span>
                    )}
                    {it.required && c.verified === 0 && (
                      <div className="small text-danger">missing</div>
                    )}
                  </td>
                );
              })}
              <td className="small">
                {it.owner}
                {it.dueDate && (
                  <div className="text-muted">due {it.dueDate}</div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <h3 className="h6 mt-3">Missing data and open actions</h3>
    {report.alerts.length === 0 ? (
      <p className="text-success">Nothing missing.</p>
    ) : (
      <div className="table-responsive">
        <table className="table table-sm align-middle">
          <thead>
            <tr>
              <th scope="col">Issue</th>
              <th scope="col">Item</th>
              <th scope="col">Faculty</th>
              <th scope="col">Owner</th>
              <th scope="col">Due</th>
            </tr>
          </thead>
          <tbody>
            {report.alerts.map((a, i) => (
              <tr
                key={`${a.itemKey}-${a.kind}-${a.year ?? ""}-${i}`}
                className={a.overdue ? "table-danger" : undefined}
              >
                <td>
                  <Badge variant={a.kind === "NO_DATA" ? "danger" : "warning"}>
                    {ALERT_LABELS[a.kind]}
                  </Badge>
                  <div className="small">{a.message}</div>
                </td>
                <td className="small">
                  {a.code} {a.label}
                  {a.year && ` (${a.year})`}
                </td>
                <td className="small">{a.faculty.join(", ") || "—"}</td>
                <td className="small">{a.owner}</td>
                <td className="small text-nowrap">
                  {a.dueDate ?? "—"}
                  {a.overdue && (
                    <strong className="text-danger d-block">Overdue</strong>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
    <ul className="small text-muted mt-2">
      {report.notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  </>
);

const AccreditationPage: React.FC = () => {
  const toast = useToast();
  const user = useAuthStore((s) => s.user);
  const isEditor = EDITORS.includes(user?.role ?? "");
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("id") ?? "";
  const { currentYear, options: yearOptions } = useAcademicYears();

  const [options, setOptions] = useState<AccreditationOptions | null>(null);
  const [list, setList] = useState<TemplateSummary[] | null>(null);
  const [detail, setDetail] = useState<TemplateDetail | null>(null);
  const [depts, setDepts] = useState<{
    departments: Array<{ _id: string; name: string; code: string }>;
    wholeInstitution: boolean;
  } | null>(null);
  const [error, setError] = useState("");
  const [editorInitial, setEditorInitial] = useState<TemplateInput | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [starter, setStarter] = useState("");
  const [year, setYear] = useState("");
  const [dept, setDept] = useState("");
  const [report, setReport] = useState<AccreditationReport | null>(null);
  const [running, setRunning] = useState(false);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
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
      const [o, l, d] = await Promise.all([
        accreditationService.options(),
        accreditationService.list(),
        accreditationService.departments(),
      ]);
      setOptions(o);
      setList(l);
      setDepts(d);
      if (!d.wholeInstitution && d.departments.length)
        setDept((cur) => cur || d.departments[0]._id);
    } catch (e) {
      setError(formatErrorMessage(e));
    }
  }, []);
  useEffect(() => {
    loadList();
  }, [loadList]);
  useEffect(() => {
    if (!year && currentYear) setYear(currentYear);
  }, [currentYear, year]);
  useEffect(() => {
    setReport(null);
    if (!selectedId) return setDetail(null);
    accreditationService.get(selectedId).then(setDetail, fail);
  }, [selectedId, fail]);

  const select = (id: string) => setParams(id ? { id } : {});
  const act = async (
    fn: () => Promise<TemplateDetail | unknown>,
    msg: string,
    goTo?: (r: any) => string,
  ) => {
    try {
      const r = await fn();
      toast.addToast(msg, "success");
      await loadList();
      const next = goTo?.(r);
      if (next) select(next);
      else if (selectedId)
        setDetail(await accreditationService.get(selectedId));
    } catch (e) {
      fail(e);
    }
  };

  const save = async (t: TemplateInput) => {
    setSaving(true);
    try {
      const r =
        detail &&
        detail.status === "DRAFT" &&
        editorInitial &&
        (editorInitial as { _id?: string })._id
          ? await accreditationService.update(detail._id, t)
          : await accreditationService.create(t);
      toast.addToast("Draft saved", "success");
      setEditorInitial(null);
      await loadList();
      select(r._id);
      setDetail(await accreditationService.get(r._id));
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };

  const run = async () => {
    if (!detail || !year) return;
    setRunning(true);
    try {
      setReport(
        await accreditationService.report(detail._id, {
          academicYear: year,
          departmentId: dept || undefined,
        }),
      );
    } catch (e) {
      fail(e);
    } finally {
      setRunning(false);
    }
  };
  const exportAs = async (f: ExportFormat) => {
    if (!detail) return;
    setExporting(f);
    try {
      await accreditationService.exportReport(
        detail._id,
        { academicYear: year, departmentId: dept || undefined },
        f,
      );
    } catch (e) {
      fail(e);
    } finally {
      setExporting(null);
    }
  };

  const grouped = useMemo(() => {
    const m = new Map<string, TemplateSummary[]>();
    for (const t of list ?? []) {
      const k = String(t.lineageId);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(t);
    }
    return [...m.values()];
  }, [list]);

  if (error)
    return (
      <EmptyState
        icon="bi-shield-lock"
        title="Accreditation mappings are not available to you"
        reason={error}
      />
    );

  return (
    <div className="container-fluid py-3">
      <PageHeader
        title="Accreditation mappings"
        subtitle="Map your verified faculty records to NBA, NIRF, ABET, NAAC or other framework items, then prepare reports with their evidence."
        actions={
          isEditor && options ? (
            <div className="d-flex flex-wrap gap-2 align-items-end">
              <div>
                <label className="form-label mb-1 small" htmlFor="starter">
                  Start from
                </label>
                <select
                  id="starter"
                  className="form-select form-select-sm"
                  value={starter}
                  onChange={(e) => setStarter(e.target.value)}
                >
                  <option value="">Choose a starter mapping…</option>
                  {options.starters.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name} ({s.items} items)
                    </option>
                  ))}
                </select>
              </div>
              <Button
                size="sm"
                disabled={!starter}
                onClick={() =>
                  act(
                    () => accreditationService.fromStarter(starter),
                    "Draft copied from the starter",
                    (r) => r._id,
                  )
                }
              >
                Copy starter
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setEditorInitial({
                    framework: "NBA",
                    name: "",
                    edition: "",
                    programmeIds: [],
                    items: [],
                  })
                }
              >
                Blank mapping
              </Button>
            </div>
          ) : undefined
        }
      />
      {options && (
        <div className="alert alert-warning small py-2">
          {options.disclaimer}
        </div>
      )}

      <div className="row g-3">
        <div className="col-lg-3">
          <div className="card">
            <div className="card-header fw-semibold">Mappings</div>
            {list === null ? (
              <div className="card-body text-muted small">Loading…</div>
            ) : grouped.length === 0 ? (
              <div className="card-body small text-muted">
                {isEditor
                  ? "None yet. Copy a starter mapping to begin."
                  : "No mapping is in use yet."}
              </div>
            ) : (
              <ul className="list-group list-group-flush">
                {grouped.map((g) => (
                  <li key={g[0].lineageId} className="list-group-item">
                    <div className="fw-semibold small">
                      {FRAMEWORK_LABELS[g[0].framework]} · {g[0].name}
                    </div>
                    <div className="d-flex flex-column gap-1 mt-1">
                      {g.map((t) => (
                        <button
                          key={t._id}
                          type="button"
                          className={`btn btn-sm text-start ${t._id === selectedId ? "btn-primary" : "btn-outline-secondary"}`}
                          onClick={() => select(t._id)}
                          aria-current={
                            t._id === selectedId ? "true" : undefined
                          }
                        >
                          Version {t.version} ·{" "}
                          {TEMPLATE_STATUS_LABELS[t.status]}
                          <span className="d-block small opacity-75">
                            {t.edition}
                          </span>
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="col-lg-9">
          {!detail ? (
            <EmptyState
              icon="bi-diagram-3"
              title="Choose a mapping"
              reason="Pick a mapping on the left to see its items and prepare a report."
            />
          ) : (
            <>
              <div className="card mb-3">
                <div className="card-body">
                  <div className="d-flex flex-wrap justify-content-between gap-2">
                    <div>
                      <h2 className="h5 mb-1">
                        {detail.name}{" "}
                        <Badge variant={statusVariant(detail.status)}>
                          {TEMPLATE_STATUS_LABELS[detail.status]}
                        </Badge>
                      </h2>
                      <div className="small text-muted">
                        {FRAMEWORK_LABELS[detail.framework]} · {detail.edition}{" "}
                        · version {detail.version}
                        {detail.dueDate && ` · data due ${day(detail.dueDate)}`}
                      </div>
                      {detail.description && (
                        <p className="small mt-2 mb-0">{detail.description}</p>
                      )}
                    </div>
                    <div className="d-flex flex-wrap gap-2 align-items-start">
                      {detail.access.canEdit && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setEditorInitial({
                              ...(detail as unknown as TemplateInput),
                              _id: detail._id,
                            } as TemplateInput)
                          }
                        >
                          Edit
                        </Button>
                      )}
                      {detail.access.canActivate && (
                        <Button
                          size="sm"
                          onClick={() =>
                            window.confirm(
                              "Put this version in use? It can no longer be edited, and the version in use now is retired.",
                            ) &&
                            act(
                              () => accreditationService.activate(detail._id),
                              "Mapping in use",
                            )
                          }
                        >
                          Put in use
                        </Button>
                      )}
                      {detail.access.canRevise && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            act(
                              () => accreditationService.revise(detail._id),
                              "New version started",
                              (r) => r._id,
                            )
                          }
                        >
                          Start a new version
                        </Button>
                      )}
                      {detail.access.canRetire && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            window.confirm(
                              "Retire this mapping? Reports can no longer be prepared from it.",
                            ) &&
                            act(
                              () => accreditationService.retire(detail._id),
                              "Mapping retired",
                            )
                          }
                        >
                          Retire
                        </Button>
                      )}
                      {detail.access.canDelete && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            if (!window.confirm("Delete this draft?")) return;
                            try {
                              await accreditationService.remove(detail._id);
                              toast.addToast("Draft deleted", "success");
                              select("");
                              await loadList();
                            } catch (e) {
                              fail(e);
                            }
                          }}
                        >
                          Delete draft
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
                <div className="table-responsive">
                  <table className="table table-sm mb-0 align-middle">
                    <thead>
                      <tr>
                        <th scope="col">Code</th>
                        <th scope="col">Item</th>
                        <th scope="col">Records and counting</th>
                        <th scope="col">Years</th>
                        <th scope="col">Owner</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.items.map((it) => (
                        <tr key={it.key}>
                          <td className="text-nowrap">{it.code}</td>
                          <td>
                            {it.label}
                            {!it.required && (
                              <span className="text-muted small">
                                {" "}
                                (optional)
                              </span>
                            )}
                            {it.guidance && (
                              <div className="small text-muted">
                                {it.guidance}
                              </div>
                            )}
                          </td>
                          <td className="small">
                            {describeSpec(it)}
                            <div className="text-muted">
                              {options?.aggregateLabels[it.aggregate]}
                            </div>
                          </td>
                          <td>{it.years}</td>
                          <td className="small">
                            {it.owner.kind === "NAMED"
                              ? it.owner.name
                              : OWNER_LABELS[it.owner.kind]}
                            {it.dueDate && (
                              <div className="text-muted">
                                due {day(it.dueDate)}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card mb-3">
                <div className="card-header fw-semibold">
                  Prepare the report
                </div>
                <div className="card-body">
                  <div className="row g-2 align-items-end mb-3">
                    <div className="col-6 col-lg-3">
                      <label className="form-label mb-1" htmlFor="rep-year">
                        Reporting year
                      </label>
                      <select
                        id="rep-year"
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
                    <div className="col-6 col-lg-5">
                      <label className="form-label mb-1" htmlFor="rep-dept">
                        Department
                      </label>
                      <select
                        id="rep-dept"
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
                    <div className="col-12 col-lg-4 d-flex flex-wrap gap-2">
                      <Button size="sm" loading={running} onClick={run}>
                        Prepare report
                      </Button>
                      {report && detail.status === "ACTIVE" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            act(
                              () =>
                                snapshotService.generate({
                                  kind: "ACCREDITATION",
                                  templateId: detail._id,
                                  academicYear: year,
                                  departmentId: dept || undefined,
                                }),
                              "Draft snapshot saved; it now needs approval by the Dean or Principal",
                            )
                          }
                        >
                          Save as snapshot
                        </Button>
                      )}
                    </div>
                  </div>
                  {detail.status === "DRAFT" && (
                    <p className="small text-warning-emphasis">
                      This mapping is a draft: you can try it out, but it cannot
                      be saved as a snapshot until it is in use.
                    </p>
                  )}
                  {report && (
                    <>
                      <div
                        className="d-flex flex-wrap gap-2 mb-3"
                        role="group"
                        aria-label="Export"
                      >
                        {(Object.keys(EXPORT_LABELS) as ExportFormat[]).map(
                          (f) => (
                            <Button
                              key={f}
                              size="sm"
                              variant="outline"
                              loading={exporting === f}
                              onClick={() => exportAs(f)}
                            >
                              {EXPORT_LABELS[f]}
                            </Button>
                          ),
                        )}
                        <Link
                          to={ROUTES.REPORT_SNAPSHOTS}
                          className="btn btn-sm btn-link"
                        >
                          Approved snapshots
                        </Link>
                      </div>
                      <ReportView
                        report={report}
                        onDrill={(title, records) =>
                          setDrill({ title, records })
                        }
                      />
                    </>
                  )}
                </div>
              </div>

              <details className="card">
                <summary className="card-header">Versions and history</summary>
                <div className="card-body small">
                  <ul>
                    {detail.versions.map((v) => (
                      <li key={v._id}>
                        <button
                          type="button"
                          className="btn btn-link btn-sm p-0"
                          onClick={() => select(v._id)}
                        >
                          Version {v.version}
                        </button>{" "}
                        · {TEMPLATE_STATUS_LABELS[v.status]} · {v.edition}
                      </li>
                    ))}
                  </ul>
                  <ul className="mb-0">
                    {detail.history.map((h, i) => (
                      <li key={i}>
                        {new Date(h.at).toLocaleString("en-IN")}:{" "}
                        {h.action.toLowerCase()} by {h.byName} (
                        {h.role.toLowerCase()}){h.comment && `: ${h.comment}`}
                      </li>
                    ))}
                  </ul>
                </div>
              </details>
            </>
          )}
        </div>
      </div>

      {options && (
        <TemplateEditor
          initial={editorInitial}
          options={options}
          saving={saving}
          onSave={save}
          onClose={() => setEditorInitial(null)}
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

export default AccreditationPage;
