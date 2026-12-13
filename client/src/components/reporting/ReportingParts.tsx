import React from "react";
import { Badge, Modal } from "..";
import {
  FILTER_LABELS,
  LONG_FILTERS,
  filterValueLabel,
  METRIC_LABELS,
  human,
  type Metric,
} from "../../services/appraisal-engine.service";
import {
  money,
  type Aggregate,
  type DrillRecord,
} from "../../services/reporting.service";
import { fileUrl } from "../../utils/fileUrl";

/** The records behind a number, with their evidence */
export const DrillDown: React.FC<{
  title: string;
  records: DrillRecord[] | null;
  onClose: () => void;
}> = ({ title, records, onClose }) => (
  <Modal isOpen={!!records} onClose={onClose} title={title} size="xl">
    {records && records.length === 0 && (
      <p className="text-muted mb-0">No records.</p>
    )}
    {records && records.length > 0 && (
      <div className="table-responsive">
        <table className="table table-sm align-middle">
          <caption className="caption-top small">
            {records.length} record{records.length === 1 ? "" : "s"} (
            {records.filter((r) => r.verified).length} verified). Shared work
            appears once per faculty member who recorded it.
          </caption>
          <thead>
            <tr>
              <th scope="col">Year</th>
              <th scope="col">Faculty</th>
              <th scope="col">Record</th>
              <th scope="col">Status</th>
              <th scope="col">Evidence</th>
            </tr>
          </thead>
          <tbody>
            {records.map((r) => (
              <tr key={`${r.type}-${r.id}-${r.facultyId}`}>
                <td className="text-nowrap small">{r.academicYear}</td>
                <td className="small">
                  {r.facultyName}
                  {r.employeeId && (
                    <div className="text-muted">{r.employeeId}</div>
                  )}
                </td>
                <td>
                  <div>{r.title}</div>
                  <div className="small text-muted">
                    {human(r.type)}
                    {r.date && ` · ${r.date}`}
                    {r.amount ? ` · ${money(r.amount)}` : ""}
                    {r.hours ? ` · ${r.hours} h` : ""}
                    {r.value != null ? ` · ${r.value}` : ""}
                  </div>
                </td>
                <td>
                  {r.verified ? (
                    <Badge variant="success">Verified</Badge>
                  ) : (
                    <Badge variant="warning">{human(r.status)}</Badge>
                  )}
                </td>
                <td className="small">
                  {r.evidence.length === 0 ? (
                    <span className="text-danger">None attached</span>
                  ) : (
                    r.evidence.map((e, i) => {
                      const href = fileUrl(e);
                      return href ? (
                        <div key={e}>
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Evidence {r.evidence.length > 1 ? i + 1 : ""}
                            <span className="visually-hidden">
                              {" "}
                              for {r.title} (opens in a new tab)
                            </span>
                          </a>
                        </div>
                      ) : null;
                    })
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </Modal>
);

/** A number that opens its records */
export const DrillNumber: React.FC<{
  value: string;
  label: string;
  records: DrillRecord[];
  onOpen: (title: string, records: DrillRecord[]) => void;
  className?: string;
}> = ({ value, label, records, onOpen, className }) => (
  <button
    type="button"
    className={`btn btn-link p-0 text-decoration-none ${className ?? ""}`}
    onClick={() => onOpen(label, records)}
    aria-label={`${value}: show the ${records.length} record${records.length === 1 ? "" : "s"} behind ${label}`}
  >
    {value}
  </button>
);

export interface SpecValue {
  metric: Metric;
  filter: Record<string, unknown>;
  aggregate: Aggregate;
  eligibility?: { designations?: string[] };
}

export interface SpecOptions {
  metrics: Metric[];
  aggregateLabels: Record<Aggregate, string>;
  metricAggregates: Record<Metric, Aggregate[]>;
  filters: Record<string, string[]>;
  filterValueLabels?: Record<string, Record<string, string>>;
  metricFilters: Record<Metric, string[]>;
}

/** Which records count and how they are counted (shared by accreditation items and targets) */
export const SpecFields: React.FC<{
  idPrefix: string;
  value: SpecValue;
  options: SpecOptions;
  onChange: (v: SpecValue) => void;
}> = ({ idPrefix, value, options, onChange }) => {
  const filters = options.metricFilters[value.metric] ?? [];
  const toggle = (k: string, v: string) => {
    const cur = (value.filter[k] as string[] | undefined) ?? [];
    onChange({
      ...value,
      filter: {
        ...value.filter,
        [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v],
      },
    });
  };
  return (
    <>
      <div className="col-md-6">
        <label className="form-label mb-1" htmlFor={`${idPrefix}-metric`}>
          Records
        </label>
        <select
          id={`${idPrefix}-metric`}
          className="form-select form-select-sm"
          value={value.metric}
          onChange={(e) => {
            const m = e.target.value as Metric;
            onChange({
              ...value,
              metric: m,
              filter:
                m === "CITATIONS" || m === "H_INDEX"
                  ? { citationSource: "SCOPUS" }
                  : {},
              aggregate: options.metricAggregates[m][0],
            });
          }}
        >
          {options.metrics.map((m) => (
            <option key={m} value={m}>
              {METRIC_LABELS[m]}
            </option>
          ))}
        </select>
      </div>
      <div className="col-md-6">
        <label className="form-label mb-1" htmlFor={`${idPrefix}-agg`}>
          Counted as
        </label>
        <select
          id={`${idPrefix}-agg`}
          className="form-select form-select-sm"
          value={value.aggregate}
          onChange={(e) =>
            onChange({ ...value, aggregate: e.target.value as Aggregate })
          }
        >
          {(options.metricAggregates[value.metric] ?? []).map((a) => (
            <option key={a} value={a}>
              {options.aggregateLabels[a]}
            </option>
          ))}
        </select>
      </div>
      {filters.length > 0 && (
        <fieldset className="col-12 border rounded p-2">
          <legend className="float-none w-auto px-1 fs-6 mb-0">
            Which records count (leave a group empty for all)
          </legend>
          {filters.map((k) =>
            k === "citationSource" ? (
              <div key={k} className="mb-2">
                <label className="form-label mb-1" htmlFor={`${idPrefix}-cite`}>
                  {FILTER_LABELS[k]}
                </label>
                <select
                  id={`${idPrefix}-cite`}
                  className="form-select form-select-sm w-auto"
                  value={(value.filter.citationSource as string) ?? "SCOPUS"}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      filter: {
                        ...value.filter,
                        citationSource: e.target.value,
                      },
                    })
                  }
                >
                  {["SCOPUS", "WOS", "GOOGLE_SCHOLAR"].map((s) => (
                    <option key={s} value={s}>
                      {human(s)}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div key={k} className="mb-2">
                <div className="fw-semibold small">{FILTER_LABELS[k] ?? k}</div>
                {(options.filters[k] ?? []).length === 0 && <div className="small text-muted">None on record yet.</div>}
                <div className="d-flex flex-wrap gap-3" style={LONG_FILTERS.has(k) ? { maxHeight: 140, overflowY: "auto" } : undefined}>
                  {(options.filters[k] ?? []).map((v) => (
                    <label
                      key={v}
                      className="form-check-label d-flex align-items-center gap-1 small"
                    >
                      <input
                        type="checkbox"
                        className="form-check-input mt-0"
                        checked={(
                          (value.filter[k] as string[] | undefined) ?? []
                        ).includes(v)}
                        onChange={() => toggle(k, v)}
                      />
                      {filterValueLabel(k, v, options.filterValueLabels)}
                    </label>
                  ))}
                </div>
              </div>
            ),
          )}
        </fieldset>
      )}
      <div className="col-12">
        <label className="form-label mb-1" htmlFor={`${idPrefix}-desig`}>
          Only these designations{" "}
          <span className="text-muted fw-normal">
            (optional, separated by commas)
          </span>
        </label>
        <input
          id={`${idPrefix}-desig`}
          className="form-control form-control-sm"
          value={(value.eligibility?.designations ?? []).join(", ")}
          onChange={(e) => {
            const d = e.target.value
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            onChange({
              ...value,
              eligibility: d.length ? { designations: d } : undefined,
            });
          }}
        />
      </div>
    </>
  );
};

/** Short description of which records count */
export function describeSpec(v: {
  metric: Metric;
  filter: Record<string, unknown>;
}) {
  const parts = Object.entries(v.filter ?? {})
    .filter(([, x]) => (Array.isArray(x) ? x.length > 0 : !!x))
    .map(
      ([k, x]) =>
        k === "partnerIds" || k === "activityForms"
          ? `${FILTER_LABELS[k]}: ${(Array.isArray(x) ? x : [x]).length} chosen`
          : `${FILTER_LABELS[k] ?? k}: ${(Array.isArray(x) ? x : [x]).map((y) => filterValueLabel(k, String(y))).join(", ")}`,
    );
  return [METRIC_LABELS[v.metric], ...parts].join(" · ");
}
