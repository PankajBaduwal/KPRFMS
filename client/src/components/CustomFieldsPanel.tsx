import React, { useEffect, useState } from "react";
import {
  builderApi,
  type CustomField,
  type CustomValues,
} from "../services/governance.service";
import { useInstitution } from "../hooks/useInstitution";
import { formatErrorMessage } from "../utils/errorHandler";

const BUILDER_TYPES = [
  "PUBLICATION",
  "PROJECT",
  "ACADEMIC_ACTIVITY",
  "PATENT",
  "COPYRIGHT",
  "CONSULTANCY",
  "PROTOTYPE",
  "ORGANISED_EVENT",
  "STUDENT_PROJECT",
];

export const showCustomValue = (f: Pick<CustomField, "type">, v: unknown) => {
  if (v === undefined || v === null || v === "") return "—";
  if (f.type === "YES_NO") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.join(", ");
  if (f.type === "DATE") return new Date(String(v)).toLocaleDateString();
  return String(v);
};

/** One input for a custom field value (also used by the institution's own activity forms) */
export const CustomValueInput: React.FC<{
  f: Pick<CustomField, "type" | "options" | "help" | "required">;
  id: string;
  value: unknown;
  onChange: (v: unknown) => void;
}> = ({ f, id, value, onChange }) => {
  const common = {
    id,
    className: "form-control form-control-sm",
    "aria-describedby": f.help ? `${id}-help` : undefined,
    required: f.required,
  };
  switch (f.type) {
    case "LONG_TEXT":
      return (
        <textarea
          {...common}
          rows={3}
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "NUMBER":
      return (
        <input
          {...common}
          type="number"
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(e) =>
            onChange(e.target.value === "" ? null : Number(e.target.value))
          }
        />
      );
    case "DATE":
      return (
        <input
          {...common}
          type="date"
          value={value ? String(value).slice(0, 10) : ""}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
    case "LINK":
      return (
        <input
          {...common}
          type="url"
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "SELECT":
      return (
        <select
          {...common}
          className="form-select form-select-sm"
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value || null)}
        >
          <option value="">—</option>
          {f.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
    case "YES_NO":
      return (
        <select
          {...common}
          className="form-select form-select-sm"
          value={value === true ? "yes" : value === false ? "no" : ""}
          onChange={(e) =>
            onChange(e.target.value === "" ? null : e.target.value === "yes")
          }
        >
          <option value="">—</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      );
    case "MULTI_SELECT": {
      const cur = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div id={id} role="group" className="d-flex flex-wrap gap-3">
          {f.options.map((o) => (
            <label
              key={o}
              className="form-check-label small d-flex align-items-center gap-1"
            >
              <input
                type="checkbox"
                className="form-check-input mt-0"
                checked={cur.includes(o)}
                onChange={(e) =>
                  onChange(
                    e.target.checked ? [...cur, o] : cur.filter((x) => x !== o),
                  )
                }
              />
              {o}
            </label>
          ))}
        </div>
      );
    }
    default:
      return (
        <input
          {...common}
          type="text"
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
};

/**
 * The institution's own extra fields for one record (custom builder, Enterprise).
 * Renders nothing when the module is off, the type has no fields, or the viewer may not see the record.
 */
export const CustomFieldsPanel: React.FC<{
  recordType: string;
  recordId: string;
}> = ({ recordType, recordId }) => {
  const { enabledModules } = useInstitution();
  const on =
    BUILDER_TYPES.includes(recordType) &&
    (enabledModules.length === 0
      ? false
      : enabledModules.includes("customBuilder"));
  const [data, setData] = useState<CustomValues | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setData(null);
    setEditing(false);
    if (!on || !recordId) return;
    let live = true;
    builderApi.values(recordType, recordId).then(
      (d) => live && (setData(d), setDraft(d.values)),
      () => live && setData(null),
    );
    return () => {
      live = false;
    };
  }, [on, recordType, recordId]);

  if (!on || !data || data.fields.length === 0) return null;
  const fields = data.fields.filter(
    (f) => f.active || data.values[f.key] !== undefined,
  );
  const base = `cf-${recordType}-${recordId}`;

  return (
    <section
      className="border rounded p-3 my-3"
      aria-labelledby={`${base}-title`}
    >
      <div className="d-flex justify-content-between align-items-center mb-2">
        <h4 id={`${base}-title`} className="h6 mb-0">
          Extra details
        </h4>
        {data.canEdit && !editing && (
          <button
            type="button"
            className="btn btn-sm btn-outline-primary"
            onClick={() => {
              setEditing(true);
              setSaved(false);
            }}
          >
            {Object.keys(data.values).length ? "Edit" : "Fill in"}
          </button>
        )}
      </div>
      {data.missingRequired.length > 0 && !editing && (
        <p className="small text-warning-emphasis mb-2">
          Still needed:{" "}
          {data.missingRequired
            .map((k) => data.fields.find((f) => f.key === k)?.label ?? k)
            .join(", ")}
        </p>
      )}
      {data.locked && data.canEdit && editing && (
        <p className="small text-muted">
          This record is verified; changes are recorded in the audit log.
        </p>
      )}
      {saved && (
        <p className="small text-success mb-2" role="status">
          Saved.
        </p>
      )}
      {editing ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              const d = await builderApi.saveValues(
                recordType,
                recordId,
                draft,
              );
              setData(d);
              setDraft(d.values);
              setEditing(false);
              setSaved(true);
            } catch (err) {
              setError(
                formatErrorMessage(err, "The details could not be saved."),
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          {fields.map((f) => (
            <div key={f.key} className="mb-2">
              <label
                className="form-label small fw-semibold mb-1"
                htmlFor={`${base}-${f.key}`}
              >
                {f.label}
                {f.required && (
                  <span className="text-danger ms-1" aria-hidden="true">
                    *
                  </span>
                )}
              </label>
              <CustomValueInput
                f={f}
                id={`${base}-${f.key}`}
                value={draft[f.key]}
                onChange={(v) => setDraft((cur) => ({ ...cur, [f.key]: v }))}
              />
              {f.help && (
                <div id={`${base}-${f.key}-help`} className="form-text">
                  {f.help}
                </div>
              )}
            </div>
          ))}
          {error && (
            <p className="small text-danger" role="alert">
              {error}
            </p>
          )}
          <div className="d-flex gap-2">
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={busy}
            >
              {busy ? "Saving…" : "Save details"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-light"
              onClick={() => {
                setEditing(false);
                setDraft(data.values);
                setError("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <dl className="row small mb-0">
          {fields.map((f) => (
            <React.Fragment key={f.key}>
              <dt className="col-sm-5 fw-normal text-muted">{f.label}</dt>
              <dd className="col-sm-7 mb-1">{showCustomValue(f, data.values[f.key])}</dd>
            </React.Fragment>
          ))}
        </dl>
      )}
      {data.history.length > 0 && (
        <details className="small mt-2">
          <summary>Change history ({data.history.length})</summary>
          <ul className="mb-0 mt-1">
            {data.history.slice(0, 20).map((h, i) => (
              <li key={i}>
                {new Date(h.at).toLocaleString()}, {h.byName}:{" "}
                {h.changes
                  .map(
                    (c) =>
                      data.fields.find((f) => f.key === c.key)?.label ?? c.key,
                  )
                  .join(", ")}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
};
