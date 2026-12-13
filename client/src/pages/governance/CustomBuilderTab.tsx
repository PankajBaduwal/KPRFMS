import React, { useCallback, useEffect, useState } from "react";
import { Badge, Button, Modal, useToast } from "../../components";
import {
  builderApi,
  FIELD_TYPE_LABELS,
  GROUP_LABELS,
  type BuilderOptions,
  type CustomField,
  type CustomFieldInput,
  type ReportRun,
  type SavedReport,
  type SavedReportInput,
} from "../../services/governance.service";
import {
  accreditationService,
  figure,
  type AccreditationOptions,
  type DrillRecord,
} from "../../services/reporting.service";
import {
  DrillDown,
  DrillNumber,
  SpecFields,
  describeSpec,
} from "../../components/reporting/ReportingParts";
import { useAcademicYears } from "../../hooks/useAcademicYears";
import { useAuthStore } from "../../stores/authStore";
import { Empty, Field, Section, errorText } from "../setup/shared";
import { ActivityFormsSection } from "./ActivityFormsSection";

const DESIGNERS = ["ADMIN", "PRINCIPAL", "DEAN"];
const blankField = (recordType: string): CustomFieldInput => ({
  recordType,
  key: "",
  label: "",
  type: "TEXT",
  options: [],
  required: false,
  help: "",
  active: true,
  order: 0,
});
const blankReport = (): SavedReportInput => ({
  name: "",
  description: "",
  groupBy: "DEPARTMENT",
  years: 1,
  visibility: "PRIVATE",
  columns: [
    {
      label: "Publications",
      metric: "PUBLICATIONS",
      filter: {},
      aggregate: "COUNT_UNIQUE",
    },
  ],
});

const FieldEditor: React.FC<{
  value: (CustomFieldInput & { _id?: string }) | null;
  options: BuilderOptions;
  onClose: () => void;
  onSaved: () => void;
}> = ({ value, options, onClose, onSaved }) => {
  const toast = useToast();
  const [f, setF] = useState(value);
  const [optText, setOptText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setF(value);
    setOptText((value?.options ?? []).join("\n"));
  }, [value]);
  if (!f) return null;
  const choice = f.type === "SELECT" || f.type === "MULTI_SELECT";
  const editing = Boolean(f._id);
  return (
    <Modal
      isOpen={!!value}
      onClose={onClose}
      title={editing ? `Field: ${value?.label}` : "Add a field"}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={f.label.trim().length < 2}
            onClick={async () => {
              setBusy(true);
              try {
                const { _id, ...rest } = f;
                const body = {
                  ...rest,
                  key: rest.key || undefined,
                  options: choice
                    ? optText
                        .split("\n")
                        .map((s) => s.trim())
                        .filter(Boolean)
                    : [],
                } as CustomFieldInput;
                if (_id) await builderApi.updateField(_id, body);
                else await builderApi.createField(body);
                toast.addToast("Field saved", "success");
                onSaved();
              } catch (e) {
                toast.addToast(errorText(e), "error");
              } finally {
                setBusy(false);
              }
            }}
          >
            Save field
          </Button>
        </>
      }
    >
      <div className="row g-2">
        <div className="col-md-6">
          <Field label="Record type" htmlFor="cf-type">
            <select
              id="cf-type"
              className="form-select form-select-sm"
              value={f.recordType}
              disabled={editing}
              onChange={(e) => setF({ ...f, recordType: e.target.value })}
            >
              {options.recordTypes.map((t) => (
                <option key={t} value={t}>
                  {options.recordTypeLabels[t]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="col-md-6">
          <Field
            label="Kind of value"
            htmlFor="cf-kind"
            hint={
              editing
                ? "Fixed once created, so stored values keep their meaning."
                : undefined
            }
          >
            <select
              id="cf-kind"
              className="form-select form-select-sm"
              value={f.type}
              disabled={editing}
              onChange={(e) =>
                setF({ ...f, type: e.target.value as CustomField["type"] })
              }
            >
              {options.fieldTypes.map((t) => (
                <option key={t} value={t}>
                  {FIELD_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="col-md-8">
          <Field label="Label" htmlFor="cf-label" required>
            <input
              id="cf-label"
              className="form-control form-control-sm"
              value={f.label}
              onChange={(e) => setF({ ...f, label: e.target.value })}
            />
          </Field>
        </div>
        <div className="col-md-4">
          <Field label="Order" htmlFor="cf-order">
            <input
              id="cf-order"
              type="number"
              min={0}
              max={999}
              className="form-control form-control-sm"
              value={f.order}
              onChange={(e) => setF({ ...f, order: Number(e.target.value) })}
            />
          </Field>
        </div>
        {choice && (
          <div className="col-12">
            <Field
              label="Options (one per line)"
              htmlFor="cf-options"
              hint="At least two. Options already used in records cannot be removed."
            >
              <textarea
                id="cf-options"
                className="form-control form-control-sm"
                rows={4}
                value={optText}
                onChange={(e) => setOptText(e.target.value)}
              />
            </Field>
          </div>
        )}
        <div className="col-12">
          <Field label="Help text" htmlFor="cf-help">
            <input
              id="cf-help"
              className="form-control form-control-sm"
              value={f.help ?? ""}
              onChange={(e) => setF({ ...f, help: e.target.value })}
            />
          </Field>
        </div>
        <div className="col-12 d-flex gap-4">
          <label className="form-check-label d-flex align-items-center gap-2">
            <input
              type="checkbox"
              className="form-check-input mt-0"
              checked={f.required}
              onChange={(e) => setF({ ...f, required: e.target.checked })}
            />
            Required
          </label>
          <label className="form-check-label d-flex align-items-center gap-2">
            <input
              type="checkbox"
              className="form-check-input mt-0"
              checked={f.active}
              onChange={(e) => setF({ ...f, active: e.target.checked })}
            />
            In use (switch off to retire it; stored values are kept)
          </label>
        </div>
      </div>
    </Modal>
  );
};

const ReportEditor: React.FC<{
  value: (SavedReportInput & { _id?: string }) | null;
  options: AccreditationOptions;
  onClose: () => void;
  onSaved: (r: SavedReport) => void;
}> = ({ value, options, onClose, onSaved }) => {
  const toast = useToast();
  const [r, setR] = useState(value);
  const [busy, setBusy] = useState(false);
  useEffect(() => setR(value), [value]);
  if (!r) return null;
  return (
    <Modal
      isOpen={!!value}
      onClose={onClose}
      title={r._id ? "Change report" : "New report"}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={
              r.name.trim().length < 3 ||
              !r.columns.length ||
              r.columns.some((c) => !c.label.trim())
            }
            onClick={async () => {
              setBusy(true);
              try {
                const { _id, ...body } = r;
                const saved = _id
                  ? await builderApi.updateReport(_id, body)
                  : await builderApi.createReport(body);
                toast.addToast("Report saved", "success");
                onSaved(saved);
              } catch (e) {
                toast.addToast(errorText(e), "error");
              } finally {
                setBusy(false);
              }
            }}
          >
            Save report
          </Button>
        </>
      }
    >
      <div className="row g-2 mb-3">
        <div className="col-md-6">
          <Field label="Name" htmlFor="rp-name" required>
            <input
              id="rp-name"
              className="form-control form-control-sm"
              value={r.name}
              onChange={(e) => setR({ ...r, name: e.target.value })}
            />
          </Field>
        </div>
        <div className="col-md-3">
          <Field label="Rows" htmlFor="rp-group">
            <select
              id="rp-group"
              className="form-select form-select-sm"
              value={r.groupBy}
              onChange={(e) =>
                setR({
                  ...r,
                  groupBy: e.target.value as SavedReportInput["groupBy"],
                })
              }
            >
              {Object.entries(GROUP_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="col-md-3">
          <Field label="Years covered" htmlFor="rp-years">
            <select
              id="rp-years"
              className="form-select form-select-sm"
              value={r.years}
              onChange={(e) => setR({ ...r, years: Number(e.target.value) })}
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "The chosen year" : `${n} years to the chosen one`}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="col-md-8">
          <Field label="Description" htmlFor="rp-desc">
            <input
              id="rp-desc"
              className="form-control form-control-sm"
              value={r.description ?? ""}
              onChange={(e) => setR({ ...r, description: e.target.value })}
            />
          </Field>
        </div>
        <div className="col-md-4">
          <Field
            label="Who can use it"
            htmlFor="rp-vis"
            hint="Everyone sees only the departments they are allowed to."
          >
            <select
              id="rp-vis"
              className="form-select form-select-sm"
              value={r.visibility}
              onChange={(e) =>
                setR({
                  ...r,
                  visibility: e.target.value as SavedReportInput["visibility"],
                })
              }
            >
              <option value="PRIVATE">Only me</option>
              <option value="LEADERSHIP">
                HoDs, Dean, Principal and administrators
              </option>
            </select>
          </Field>
        </div>
      </div>
      <h3 className="h6">Columns</h3>
      {r.columns.map((c, i) => (
        <fieldset key={i} className="border rounded p-2 mb-2">
          <legend className="float-none w-auto px-1 fs-6 mb-0">
            Column {i + 1}
          </legend>
          <div className="row g-2">
            <div className="col-md-9">
              <label
                className="form-label mb-1 small"
                htmlFor={`col-${i}-label`}
              >
                Heading
              </label>
              <input
                id={`col-${i}-label`}
                className="form-control form-control-sm"
                value={c.label}
                onChange={(e) =>
                  setR({
                    ...r,
                    columns: r.columns.map((x, j) =>
                      j === i ? { ...x, label: e.target.value } : x,
                    ),
                  })
                }
              />
            </div>
            <div className="col-md-3 d-flex align-items-end">
              <Button
                size="sm"
                variant="ghost"
                disabled={r.columns.length === 1}
                onClick={() =>
                  setR({ ...r, columns: r.columns.filter((_, j) => j !== i) })
                }
                aria-label={`Remove column ${i + 1}`}
              >
                Remove
              </Button>
            </div>
            <SpecFields
              idPrefix={`col-${i}`}
              value={c}
              options={options}
              onChange={(v) =>
                setR({
                  ...r,
                  columns: r.columns.map((x, j) =>
                    j === i ? { ...x, ...v } : x,
                  ),
                })
              }
            />
          </div>
        </fieldset>
      ))}
      <Button
        size="sm"
        variant="outline"
        disabled={r.columns.length >= 20}
        onClick={() =>
          setR({
            ...r,
            columns: [
              ...r.columns,
              {
                label: "",
                metric: "PUBLICATIONS",
                filter: {},
                aggregate: "COUNT_UNIQUE",
              },
            ],
          })
        }
      >
        Add column
      </Button>
    </Modal>
  );
};

export const CustomBuilderTab: React.FC = () => {
  const toast = useToast();
  const user = useAuthStore((s) => s.user);
  const designer = DESIGNERS.includes(user?.role ?? "");
  const { currentYear, options: yearOptions } = useAcademicYears();
  const [opts, setOpts] = useState<BuilderOptions | null>(null);
  const [specOpts, setSpecOpts] = useState<AccreditationOptions | null>(null);
  const [fields, setFields] = useState<CustomField[] | null>(null);
  const [reports, setReports] = useState<SavedReport[] | null>(null);
  const [depts, setDepts] = useState<{
    departments: Array<{ _id: string; name: string; code: string }>;
    wholeInstitution: boolean;
  } | null>(null);
  const [error, setError] = useState("");
  const [editField, setEditField] = useState<
    (CustomFieldInput & { _id?: string }) | null
  >(null);
  const [editReport, setEditReport] = useState<
    (SavedReportInput & { _id?: string }) | null
  >(null);
  const [selected, setSelected] = useState<SavedReport | null>(null);
  const [year, setYear] = useState("");
  const [dept, setDept] = useState("");
  const [run, setRun] = useState<ReportRun | null>(null);
  const [busy, setBusy] = useState("");
  const [drill, setDrill] = useState<{
    title: string;
    records: DrillRecord[];
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const [o, f, r, s, d] = await Promise.all([
        builderApi.options(),
        builderApi.fields(),
        builderApi.reports(),
        accreditationService.options(),
        accreditationService.departments(),
      ]);
      setOpts(o);
      setFields(f);
      setReports(r);
      setSpecOpts(s);
      setDepts(d);
      if (!d.wholeInstitution && d.departments.length)
        setDept((cur) => cur || d.departments[0]._id);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (!year && currentYear) setYear(currentYear);
  }, [currentYear, year]);

  const runReport = async (rep: SavedReport) => {
    setSelected(rep);
    setBusy("run");
    try {
      setRun(await builderApi.run(rep._id, year, dept || undefined));
    } catch (e) {
      toast.addToast(errorText(e), "error");
    } finally {
      setBusy("");
    }
  };

  if (error) return <Empty icon="bi-puzzle" text={error} />;
  if (!opts || !fields || !reports || !specOpts)
    return <p className="text-muted">Loading…</p>;

  return (
    <>
      {designer && <ActivityFormsSection />}
      {designer && (
        <Section
          title="Custom fields"
          subtitle="Extra details on research records without code changes. They appear on the record’s form after it is first saved, and to its reviewer; changes are kept in each record’s history."
          actions={
            <Button
              size="sm"
              onClick={() => setEditField(blankField(opts.recordTypes[0]))}
            >
              Add a field
            </Button>
          }
        >
          {fields.length === 0 ? (
            <Empty icon="bi-input-cursor-text" text="No custom fields yet." />
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th scope="col">Record type</th>
                    <th scope="col">Field</th>
                    <th scope="col">Kind</th>
                    <th scope="col">Status</th>
                    <th scope="col">
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {fields.map((f) => (
                    <tr key={f._id}>
                      <td className="small">
                        {opts.recordTypeLabels[f.recordType]}
                      </td>
                      <td>
                        {f.label}
                        {f.required && (
                          <span className="text-danger small"> (required)</span>
                        )}
                        <div className="small text-muted">
                          {f.key}
                          {f.options.length > 0 && ` · ${f.options.join(", ")}`}
                        </div>
                      </td>
                      <td className="small">{FIELD_TYPE_LABELS[f.type]}</td>
                      <td>
                        {f.active ? (
                          <Badge variant="success">In use</Badge>
                        ) : (
                          <Badge variant="neutral">Retired</Badge>
                        )}
                      </td>
                      <td className="text-nowrap">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditField({ ...f })}
                          aria-label={`Edit field ${f.label}`}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete field ${f.label}`}
                          onClick={async () => {
                            if (
                              !window.confirm(`Delete the field "${f.label}"?`)
                            )
                              return;
                            try {
                              await builderApi.removeField(f._id);
                              await load();
                            } catch (e) {
                              toast.addToast(errorText(e), "error");
                            }
                          }}
                        >
                          Delete
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      <Section
        title="Saved reports"
        subtitle="Your own report layouts, counted the same way as accreditation reports (shared work counted once). Appraisal marks are never part of them."
        actions={
          <Button size="sm" onClick={() => setEditReport(blankReport())}>
            New report
          </Button>
        }
      >
        <div className="row g-0">
          <div className="col-lg-4 border-end">
            {reports.length === 0 ? (
              <Empty icon="bi-table" text="No saved reports yet." />
            ) : (
              <ul className="list-group list-group-flush">
                {reports.map((r) => (
                  <li key={r._id} className="list-group-item">
                    <button
                      type="button"
                      className={`btn btn-sm w-100 text-start ${selected?._id === r._id ? "btn-primary" : "btn-light"}`}
                      onClick={() => runReport(r)}
                      aria-current={
                        selected?._id === r._id ? "true" : undefined
                      }
                    >
                      <span className="d-block">{r.name}</span>
                      <span className="small opacity-75">
                        {GROUP_LABELS[r.groupBy]} · {r.columns.length} column
                        {r.columns.length === 1 ? "" : "s"} ·{" "}
                        {r.visibility === "PRIVATE"
                          ? "only me"
                          : `shared by ${r.ownerName}`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="col-lg-8 p-3">
            <div className="row g-2 align-items-end mb-3">
              <div className="col-6 col-md-4">
                <label className="form-label small mb-1" htmlFor="cr-year">
                  Academic year
                </label>
                <select
                  id="cr-year"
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
              <div className="col-6 col-md-5">
                <label className="form-label small mb-1" htmlFor="cr-dept">
                  Department
                </label>
                <select
                  id="cr-dept"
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
              <div className="col-12 col-md-3">
                <Button
                  size="sm"
                  disabled={!selected}
                  loading={busy === "run"}
                  onClick={() => selected && runReport(selected)}
                >
                  Run
                </Button>
              </div>
            </div>
            {!selected ? (
              <Empty icon="bi-table" text="Pick a report to run it." />
            ) : (
              <>
                <div className="d-flex flex-wrap justify-content-between gap-2 mb-2">
                  <div>
                    <h3 className="h6 mb-0">{selected.name}</h3>
                    {selected.description && (
                      <div className="small text-muted">
                        {selected.description}
                      </div>
                    )}
                  </div>
                  <div className="d-flex flex-wrap gap-2">
                    {(["csv", "xlsx"] as const).map((f) => (
                      <Button
                        key={f}
                        size="sm"
                        variant="outline"
                        loading={busy === f}
                        onClick={async () => {
                          setBusy(f);
                          try {
                            await builderApi.exportReport(
                              selected._id,
                              year,
                              f,
                              dept || undefined,
                            );
                          } catch (e) {
                            toast.addToast(errorText(e), "error");
                          } finally {
                            setBusy("");
                          }
                        }}
                      >
                        {f === "csv" ? "CSV" : "Excel"}
                      </Button>
                    ))}
                    {selected.ownerId === user?.id && (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditReport({ ...selected })}
                        >
                          Change
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            if (
                              !window.confirm(
                                `Delete the report "${selected.name}"?`,
                              )
                            )
                              return;
                            try {
                              await builderApi.removeReport(selected._id);
                              setSelected(null);
                              setRun(null);
                              await load();
                            } catch (e) {
                              toast.addToast(errorText(e), "error");
                            }
                          }}
                        >
                          Delete
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                {run && run.report._id === selected._id && (
                  <div className="table-responsive">
                    <table className="table table-sm align-middle">
                      <caption className="caption-top small">
                        {run.scope.departmentName}, {run.scope.years.join(", ")}
                        . Verified figures; in brackets, with records awaiting
                        verification. Select a figure to see its records.
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">
                            {run.rows.length
                              ? GROUP_LABELS[run.report.groupBy].replace(
                                  "By ",
                                  "",
                                )
                              : "Scope"}
                          </th>
                          {run.columns.map((c) => (
                            <th key={c.key} scope="col" className="text-end">
                              {c.label}
                              <div className="small fw-normal text-muted">
                                {c.aggregateLabel}
                              </div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {[...run.rows, run.total].map((row, ri) => (
                          <tr
                            key={`${row.label}-${ri}`}
                            className={
                              ri === run.rows.length
                                ? "table-light fw-semibold"
                                : undefined
                            }
                          >
                            <th scope="row" className="fw-normal small">
                              {row.label}
                              <span className="text-muted">
                                {" "}
                                · {row.faculty} faculty
                              </span>
                            </th>
                            {row.cells.map((c, ci) => (
                              <td key={ci} className="text-end text-nowrap">
                                <DrillNumber
                                  value={figure(
                                    c.verified,
                                    run.columns[ci].aggregate,
                                  )}
                                  label={`${run.columns[ci].label}: ${row.label}`}
                                  records={c.records}
                                  onOpen={(title, records) =>
                                    setDrill({ title, records })
                                  }
                                />
                                {c.provisional !== c.verified && (
                                  <span className="small text-muted">
                                    {" "}
                                    (
                                    {figure(
                                      c.provisional,
                                      run.columns[ci].aggregate,
                                    )}
                                    )
                                  </span>
                                )}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <ul className="small text-muted">
                      {run.notes.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {!run && (
                  <ul className="small">
                    {selected.columns.map((c, i) => (
                      <li key={i}>
                        {c.label}: {describeSpec(c)}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
      </Section>

      <FieldEditor
        value={editField}
        options={opts}
        onClose={() => setEditField(null)}
        onSaved={() => {
          setEditField(null);
          load();
        }}
      />
      <ReportEditor
        value={editReport}
        options={specOpts}
        onClose={() => setEditReport(null)}
        onSaved={async (r) => {
          setEditReport(null);
          await load();
          setRun(null);
          setSelected(r);
        }}
      />
      <DrillDown
        title={drill?.title ?? ""}
        records={drill?.records ?? null}
        onClose={() => setDrill(null)}
      />
    </>
  );
};
