import React, { useCallback, useEffect, useState } from "react";
import { Badge, Button, Modal, useToast } from "../../components";
import { FIELD_TYPE_LABELS, type CustomFieldType } from "../../services/governance.service";
import {
  activityFormsApi,
  CATEGORY_LABELS,
  type ActivityForm,
  type ActivityOptions,
  type FormInput,
} from "../../services/custom-activity.service";
import { Empty, Field, Section, errorText } from "../setup/shared";

type DraftField = {
  key?: string;
  label: string;
  type: CustomFieldType;
  optionsText: string;
  required: boolean;
  help: string;
  active: boolean;
};
type Draft = Omit<FormInput, "fields"> & { _id?: string; status?: string; fields: DraftField[] };

const blankDraft = (): Draft => ({
  name: "",
  description: "",
  category: "OTHER",
  evidenceRequired: true,
  amountFieldKey: "",
  hoursFieldKey: "",
  fields: [{ label: "", type: "TEXT", optionsText: "", required: true, help: "", active: true }],
});

const toDraft = (f: ActivityForm): Draft => ({
  _id: f._id,
  status: f.status,
  name: f.name,
  description: f.description ?? "",
  category: f.category,
  evidenceRequired: f.evidenceRequired,
  amountFieldKey: f.amountFieldKey ?? "",
  hoursFieldKey: f.hoursFieldKey ?? "",
  fields: [...f.fields]
    .sort((a, b) => a.order - b.order)
    .map((x) => ({ key: x.key, label: x.label, type: x.type, optionsText: x.options.join("\n"), required: x.required, help: x.help ?? "", active: x.active })),
});

const STATUS_VARIANT = { DRAFT: "neutral", PUBLISHED: "success", ARCHIVED: "warning" } as const;
const STATUS_LABEL = { DRAFT: "Draft", PUBLISHED: "Open for entries", ARCHIVED: "Archived" } as const;
const choice = (t: CustomFieldType) => t === "SELECT" || t === "MULTI_SELECT";

const FormEditor: React.FC<{
  value: Draft | null;
  /** Field keys of the saved published form: these cannot be removed or retyped */
  lockedKeys: string[];
  options: ActivityOptions;
  onClose: () => void;
  onSaved: () => void;
}> = ({ value, lockedKeys, options, onClose, onSaved }) => {
  const toast = useToast();
  const [d, setD] = useState<Draft | null>(value);
  const [busy, setBusy] = useState(false);
  useEffect(() => setD(value), [value]);
  if (!d) return null;
  const setField = (i: number, patch: Partial<DraftField>) => setD({ ...d, fields: d.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= d.fields.length) return;
    const next = [...d.fields];
    [next[i], next[j]] = [next[j], next[i]];
    setD({ ...d, fields: next });
  };
  const numberFields = d.fields.filter((f) => f.type === "NUMBER" && f.active && f.key);
  const published = d.status && d.status !== "DRAFT";
  const valid = d.name.trim().length >= 3 && d.fields.every((f) => f.label.trim().length >= 2 && (!choice(f.type) || f.optionsText.split("\n").filter((x) => x.trim()).length >= 2));

  const save = async () => {
    setBusy(true);
    try {
      const body: FormInput = {
        name: d.name.trim(),
        description: d.description?.trim() || undefined,
        category: d.category,
        evidenceRequired: d.evidenceRequired,
        amountFieldKey: d.amountFieldKey || undefined,
        hoursFieldKey: d.hoursFieldKey || undefined,
        fields: d.fields.map((f, i) => ({
          key: f.key || undefined,
          label: f.label.trim(),
          type: f.type,
          options: choice(f.type) ? f.optionsText.split("\n").map((x) => x.trim()).filter(Boolean) : [],
          required: f.required,
          help: f.help.trim() || undefined,
          active: f.active,
          order: i,
        })),
      };
      if (d._id) await activityFormsApi.updateForm(d._id, body);
      else await activityFormsApi.createForm(body);
      toast.addToast("Form saved", "success");
      onSaved();
    } catch (e) {
      toast.addToast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={!!value}
      onClose={onClose}
      title={d._id ? `Form: ${value?.name}` : "Design an activity form"}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} disabled={!valid} onClick={save}>
            Save form
          </Button>
        </>
      }
    >
      {published && (
        <p className="small alert alert-info py-2">
          This form is in use. You can add fields, reword them, add choices, or switch a field off; fields already in use cannot be removed or change type, so earlier entries still read correctly. Saving creates version {(value as Draft & { version?: number })?.version ?? ""} +1.
        </p>
      )}
      <div className="row g-2">
        <div className="col-md-6">
          <Field label="Form name" htmlFor="af-name" required>
            <input id="af-name" className="form-control form-control-sm" value={d.name} maxLength={120} onChange={(e) => setD({ ...d, name: e.target.value })} />
          </Field>
        </div>
        <div className="col-md-6">
          <Field label="Category" htmlFor="af-cat">
            <select id="af-cat" className="form-select form-select-sm" value={d.category} onChange={(e) => setD({ ...d, category: e.target.value })}>
              {options.categories.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c] ?? c}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="col-12">
          <Field label="What faculty should record here" htmlFor="af-desc">
            <textarea id="af-desc" rows={2} className="form-control form-control-sm" maxLength={1000} value={d.description ?? ""} onChange={(e) => setD({ ...d, description: e.target.value })} />
          </Field>
        </div>
        <div className="col-12">
          <label className="form-check-label small d-flex align-items-center gap-2 mb-3">
            <input type="checkbox" className="form-check-input mt-0" checked={d.evidenceRequired} onChange={(e) => setD({ ...d, evidenceRequired: e.target.checked })} />
            Evidence (a certificate, letter or report) is needed before an entry can be submitted
          </label>
        </div>
      </div>

      <h3 className="h6 fw-bold mt-1">Fields</h3>
      <p className="small text-muted">Every entry also has a title and a date, which decide its academic year.</p>
      {d.fields.map((f, i) => {
        const locked = Boolean(f.key && lockedKeys.includes(f.key));
        return (
          <div key={i} className={`border rounded p-2 mb-2 ${f.active ? "" : "bg-light"}`}>
            <div className="row g-2 align-items-end">
              <div className="col-md-4">
                <label className="form-label small mb-1" htmlFor={`af-l-${i}`}>
                  Label
                </label>
                <input id={`af-l-${i}`} className="form-control form-control-sm" value={f.label} maxLength={120} onChange={(e) => setField(i, { label: e.target.value })} />
              </div>
              <div className="col-md-3">
                <label className="form-label small mb-1" htmlFor={`af-t-${i}`}>
                  Kind
                </label>
                <select id={`af-t-${i}`} className="form-select form-select-sm" value={f.type} disabled={locked} onChange={(e) => setField(i, { type: e.target.value as CustomFieldType })}>
                  {options.fieldTypes.map((t) => (
                    <option key={t} value={t}>
                      {FIELD_TYPE_LABELS[t] ?? t}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-md-5 d-flex flex-wrap gap-3 align-items-center">
                <label className="form-check-label small d-flex align-items-center gap-1">
                  <input type="checkbox" className="form-check-input mt-0" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} />
                  Required
                </label>
                <label className="form-check-label small d-flex align-items-center gap-1">
                  <input type="checkbox" className="form-check-input mt-0" checked={f.active} onChange={(e) => setField(i, { active: e.target.checked })} />
                  In use
                </label>
                <span className="ms-auto d-flex gap-1">
                  <Button size="sm" variant="secondary" aria-label={`Move ${f.label || "field"} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                    <i className="bi bi-arrow-up" aria-hidden />
                  </Button>
                  <Button size="sm" variant="secondary" aria-label={`Move ${f.label || "field"} down`} disabled={i === d.fields.length - 1} onClick={() => move(i, 1)}>
                    <i className="bi bi-arrow-down" aria-hidden />
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`Remove ${f.label || "field"}`}
                    title={locked ? "In use on the published form: switch it off instead" : undefined}
                    disabled={locked}
                    onClick={() => setD({ ...d, fields: d.fields.filter((_, j) => j !== i) })}
                  >
                    <i className="bi bi-trash" aria-hidden />
                  </Button>
                </span>
              </div>
              {choice(f.type) && (
                <div className="col-md-6">
                  <label className="form-label small mb-1" htmlFor={`af-o-${i}`}>
                    Choices, one per line{locked ? " (existing choices stay)" : ""}
                  </label>
                  <textarea id={`af-o-${i}`} rows={3} className="form-control form-control-sm" value={f.optionsText} onChange={(e) => setField(i, { optionsText: e.target.value })} />
                </div>
              )}
              <div className={choice(f.type) ? "col-md-6" : "col-12"}>
                <label className="form-label small mb-1" htmlFor={`af-h-${i}`}>
                  Help text (optional)
                </label>
                <input id={`af-h-${i}`} className="form-control form-control-sm" value={f.help} maxLength={300} onChange={(e) => setField(i, { help: e.target.value })} />
              </div>
            </div>
          </div>
        );
      })}
      <Button
        size="sm"
        variant="secondary"
        disabled={d.fields.length >= options.maxFields}
        onClick={() => setD({ ...d, fields: [...d.fields, { label: "", type: "TEXT", optionsText: "", required: false, help: "", active: true }] })}
      >
        <i className="bi bi-plus-lg me-1" aria-hidden />
        Add a field
      </Button>

      <h3 className="h6 fw-bold mt-4">Counting in appraisal and reports</h3>
      <p className="small text-muted">
        Appraisal rules and saved reports can count entries in this form. To add up an amount or hours as well, choose the number field that holds it. {numberFields.length === 0 && "Save the form with a number field first to choose one here."}
      </p>
      <div className="row g-2">
        <div className="col-md-6">
          <Field label="Amount (₹) comes from" htmlFor="af-amt">
            <select id="af-amt" className="form-select form-select-sm" value={d.amountFieldKey ?? ""} onChange={(e) => setD({ ...d, amountFieldKey: e.target.value })}>
              <option value="">Not counted</option>
              {numberFields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="col-md-6">
          <Field label="Hours come from" htmlFor="af-hrs">
            <select id="af-hrs" className="form-select form-select-sm" value={d.hoursFieldKey ?? ""} onChange={(e) => setD({ ...d, hoursFieldKey: e.target.value })}>
              <option value="">Not counted</option>
              {numberFields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>
    </Modal>
  );
};

/** The Principal, Dean or an administrator designs new kinds of activity without code changes. */
export const ActivityFormsSection: React.FC = () => {
  const toast = useToast();
  const [opts, setOpts] = useState<ActivityOptions | null>(null);
  const [forms, setForms] = useState<ActivityForm[] | null>(null);
  const [edit, setEdit] = useState<{ draft: Draft; locked: string[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const [o, f] = await Promise.all([activityFormsApi.options(), activityFormsApi.forms()]);
      setOpts(o);
      setForms(f);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (f: ActivityForm, what: "publish" | "archive" | "delete") => {
    if (what === "delete" && !window.confirm(`Delete the draft form "${f.name}"?`)) return;
    setBusy(`${what}:${f._id}`);
    try {
      if (what === "publish") await activityFormsApi.publish(f._id);
      else if (what === "archive") await activityFormsApi.archive(f._id);
      else await activityFormsApi.removeForm(f._id);
      toast.addToast(what === "publish" ? "Form open for entries" : what === "archive" ? "Form archived: no new entries, earlier ones still count" : "Form deleted", "success");
      load();
    } catch (e) {
      toast.addToast(errorText(e), "error");
    } finally {
      setBusy("");
    }
  };

  return (
    <Section
      title="Activity forms"
      subtitle="New kinds of faculty activity with their own fields. Faculty fill them in under Other activities; entries are verified like any other record and can be counted by appraisal rules and saved reports."
      actions={
        opts && (
          <Button size="sm" onClick={() => setEdit({ draft: blankDraft(), locked: [] })}>
            Design a form
          </Button>
        )
      }
    >
      {error ? (
        <Empty icon="bi-ui-radios" text={error} />
      ) : !forms || !opts ? (
        <p className="text-muted p-3 mb-0">Loading…</p>
      ) : forms.length === 0 ? (
        <Empty icon="bi-ui-radios" text="No activity forms yet." />
      ) : (
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead>
              <tr>
                <th scope="col">Form</th>
                <th scope="col">Category</th>
                <th scope="col">Fields</th>
                <th scope="col">Entries</th>
                <th scope="col">Status</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {forms.map((f) => (
                <tr key={f._id}>
                  <td>
                    <div className="fw-semibold">{f.name}</div>
                    <div className="small text-muted">
                      Version {f.version}
                      {f.updatedByName ? ` · last changed by ${f.updatedByName}` : ` · by ${f.createdByName}`}
                    </div>
                  </td>
                  <td>{CATEGORY_LABELS[f.category] ?? f.category}</td>
                  <td>
                    {f.fields.filter((x) => x.active).length}
                    {f.fields.some((x) => !x.active) && <span className="small text-muted"> (+{f.fields.filter((x) => !x.active).length} off)</span>}
                  </td>
                  <td>{f.entryCount ?? 0}</td>
                  <td>
                    <Badge variant={STATUS_VARIANT[f.status]}>{STATUS_LABEL[f.status]}</Badge>
                  </td>
                  <td className="text-end text-nowrap">
                    <Button size="sm" variant="secondary" onClick={() => setEdit({ draft: { ...toDraft(f), version: f.version } as Draft, locked: f.status === "DRAFT" ? [] : f.fields.map((x) => x.key) })}>
                      Edit
                    </Button>{" "}
                    {f.status !== "PUBLISHED" && (
                      <Button size="sm" loading={busy === `publish:${f._id}`} onClick={() => act(f, "publish")}>
                        {f.status === "ARCHIVED" ? "Reopen" : "Publish"}
                      </Button>
                    )}{" "}
                    {f.status === "PUBLISHED" && (
                      <Button size="sm" variant="secondary" loading={busy === `archive:${f._id}`} onClick={() => act(f, "archive")}>
                        Archive
                      </Button>
                    )}
                    {f.status === "DRAFT" && (f.entryCount ?? 0) === 0 && (
                      <Button size="sm" variant="secondary" aria-label={`Delete ${f.name}`} loading={busy === `delete:${f._id}`} onClick={() => act(f, "delete")}>
                        <i className="bi bi-trash" aria-hidden />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {opts && (
        <FormEditor
          value={edit?.draft ?? null}
          lockedKeys={edit?.locked ?? []}
          options={opts}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            load();
          }}
        />
      )}
    </Section>
  );
};
