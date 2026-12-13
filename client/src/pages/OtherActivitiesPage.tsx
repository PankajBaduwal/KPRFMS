import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Modal, PageHeader, useToast } from "../components";
import { CustomValueInput, showCustomValue } from "../components/CustomFieldsPanel";
import { useAuthStore } from "../stores/authStore";
import { documentService } from "../services/document.service";
import {
  activityFormsApi,
  CATEGORY_LABELS,
  ENTRY_STATUS_LABELS,
  ENTRY_STATUS_VARIANT,
  type ActivityEntry,
  type ActivityForm,
  type EntryDetail,
} from "../services/custom-activity.service";
import { ROUTES } from "../constants/routes";
import { Empty, Field, Section, errorText, isoDay } from "./setup/shared";

const LEADERS = ["HOD", "DEAN", "PRINCIPAL", "ADMIN"];
const EDITABLE = ["DRAFT", "RETURNED_FOR_CORRECTION", "VERIFIED"];
const SUBMITTABLE = ["DRAFT", "RETURNED_FOR_CORRECTION"];
const fmt = (d?: string) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");

type Editing = { form: ActivityForm; entry?: ActivityEntry; docNames: Record<string, string> };

/** Fill in, correct and submit an entry in one of the institution's own activity forms */
const EntryEditor: React.FC<{ value: Editing | null; onClose: () => void; onSaved: () => void }> = ({ value, onClose, onSaved }) => {
  const toast = useToast();
  const myId = useAuthStore((s) => s.user?.id);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [docIds, setDocIds] = useState<string[]>([]);
  const [docNames, setDocNames] = useState<Record<string, string>>({});
  const [vault, setVault] = useState<Array<{ _id: string; title: string }> | null>(null);
  const [uploading, setUploading] = useState(0);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setTitle(value?.entry?.title ?? "");
    setDate(value?.entry?.date ? value.entry.date.slice(0, 10) : isoDay(new Date()));
    setValues(value?.entry?.values ?? {});
    setDocIds((value?.entry?.documentIds ?? []).map(String));
    setDocNames(value?.docNames ?? {});
    setVault(null);
    setError("");
  }, [value]);
  if (!value) return null;
  const { form, entry } = value;
  const fields = [...form.fields].filter((f) => f.active).sort((a, b) => a.order - b.order);
  const verified = entry?.status === "VERIFIED";

  const upload = async (file: File) => {
    setUploading(1);
    setError("");
    try {
      const doc = await documentService.uploadDocument(
        file,
        { title: `Evidence: ${form.name} – ${title || file.name}`.slice(0, 280), documentType: "CERTIFICATE" as never, relatedEntityType: "CUSTOM_ACTIVITY", relatedEntityId: entry?._id },
        (p) => setUploading(Math.max(p, 1)),
      );
      setDocIds((x) => [...x, String(doc._id)]);
      setDocNames((x) => ({ ...x, [String(doc._id)]: file.name }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setUploading(0);
    }
  };
  const openVault = async () => {
    try {
      const r = await documentService.getDocuments({ ownerId: myId, limit: 100, sortBy: "createdAt", sortOrder: "desc" } as never);
      setVault(r.items.filter((d: any) => String(d.ownerId?._id ?? d.ownerId) === myId).map((d: any) => ({ _id: d._id, title: d.title })));
    } catch (e) {
      setError(errorText(e));
    }
  };

  const save = async (submit: boolean) => {
    setBusy(submit ? "submit" : "save");
    setError("");
    try {
      const body = { title: title.trim(), date, values: Object.fromEntries(fields.map((f) => [f.key, values[f.key] ?? null])), documentIds: docIds };
      if (entry) {
        await activityFormsApi.updateEntry(entry._id, body);
        if (submit && SUBMITTABLE.includes(entry.status)) await activityFormsApi.submitEntry(entry._id);
      } else await activityFormsApi.createEntry({ ...body, formId: form._id, submit });
      toast.addToast(submit ? "Entry sent for verification" : verified ? "Change sent for verification" : "Draft saved", "success");
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <Modal
      isOpen={!!value}
      onClose={onClose}
      title={entry ? `${form.name}: ${entry.title}` : `New entry: ${form.name}`}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {!verified && (
            <Button variant="secondary" loading={busy === "save"} disabled={!!busy || title.trim().length < 3} onClick={() => save(false)}>
              Save draft
            </Button>
          )}
          <Button loading={busy === "submit"} disabled={!!busy || title.trim().length < 3} onClick={() => save(true)}>
            {verified ? "Save and send for verification" : "Save and submit"}
          </Button>
        </>
      }
    >
      {form.description && <p className="small text-muted">{form.description}</p>}
      {verified && <p className="small alert alert-warning py-2">This entry is verified. Saving a change sends it for verification again; the verified version is kept until the reviewer decides.</p>}
      {entry?.status === "RETURNED_FOR_CORRECTION" && entry.reviewComment && (
        <p className="small alert alert-warning py-2">
          <strong>Returned for correction:</strong> {entry.reviewComment}
        </p>
      )}
      {error && (
        <p className="small alert alert-danger py-2" role="alert">
          {error}
        </p>
      )}
      <div className="row g-2">
        <div className="col-md-8">
          <Field label="Title" htmlFor="oa-title" required>
            <input id="oa-title" className="form-control form-control-sm" maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
        </div>
        <div className="col-md-4">
          <Field label="Date" htmlFor="oa-date" required hint="Decides the academic year">
            <input id="oa-date" type="date" className="form-control form-control-sm" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        {fields.map((f) => (
          <div key={f.key} className={f.type === "LONG_TEXT" || f.type === "MULTI_SELECT" ? "col-12" : "col-md-6"}>
            <Field label={f.label} htmlFor={`oa-${f.key}`} required={f.required}>
              <CustomValueInput f={f} id={`oa-${f.key}`} value={values[f.key]} onChange={(v) => setValues((x) => ({ ...x, [f.key]: v }))} />
              {f.help && (
                <div id={`oa-${f.key}-help`} className="form-text">
                  {f.help}
                </div>
              )}
            </Field>
          </div>
        ))}
      </div>
      <div className="mt-2">
        <div className="fw-semibold small mb-1">Evidence</div>
        <p className="small text-muted mb-2">
          {form.evidenceRequired ? "Required before you can submit." : "Optional for this form."} Files go to your secure document vault; only you and your reviewers can open them.
        </p>
        {docIds.length > 0 && (
          <ul className="small ps-3">
            {docIds.map((id) => (
              <li key={id}>
                {docNames[id] ?? "Attached file"}{" "}
                <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setDocIds((x) => x.filter((y) => y !== id))}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="d-flex flex-wrap gap-2 align-items-center">
          <label className="btn btn-sm btn-outline-secondary mb-0">
            {uploading ? `Uploading… ${uploading}%` : "Upload file"}
            <input type="file" accept=".pdf,.png,.jpg,.jpeg" hidden disabled={uploading > 0} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </label>
          {vault === null ? (
            <Button size="sm" variant="secondary" onClick={openVault}>
              Choose from my documents
            </Button>
          ) : (
            <>
              <label className="visually-hidden" htmlFor="oa-vault">
                Choose one of your documents
              </label>
              <select
                id="oa-vault"
                className="form-select form-select-sm w-auto"
                value=""
                onChange={(e) => {
                  const d = vault.find((x) => x._id === e.target.value);
                  if (!d) return;
                  setDocIds((x) => (x.includes(d._id) ? x : [...x, d._id]));
                  setDocNames((x) => ({ ...x, [d._id]: d.title }));
                }}
              >
                <option value="">{vault.length ? "Choose a document…" : "No documents in your vault"}</option>
                {vault.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
};

/** One entry, read-only: values, evidence, decision and history */
const EntryView: React.FC<{ id: string | null; onClose: () => void }> = ({ id, onClose }) => {
  const [d, setD] = useState<EntryDetail | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setD(null);
    setError("");
    if (id) activityFormsApi.entry(id).then(setD, (e) => setError(errorText(e)));
  }, [id]);
  return (
    <Modal isOpen={!!id} onClose={onClose} title={d ? `${d.formName}: ${d.title}` : "Entry"} size="lg">
      {error ? (
        <p className="text-danger">{error}</p>
      ) : !d ? (
        <p className="text-muted">Loading…</p>
      ) : (
        <>
          <p className="mb-2">
            <Badge variant={ENTRY_STATUS_VARIANT[d.status]}>{ENTRY_STATUS_LABELS[d.status]}</Badge>{" "}
            <span className="small text-muted">
              {d.facultyName} · {fmt(d.date)} · {d.academicYear} · form version {d.formVersion}
            </span>
          </p>
          {d.reviewComment && <p className="small alert alert-secondary py-2">Reviewer: {d.reviewComment}</p>}
          <dl className="row small mb-2">
            {[...(d.form?.fields ?? [])]
              .sort((a, b) => a.order - b.order)
              .filter((f) => d.values[f.key] !== undefined)
              .map((f) => (
                <React.Fragment key={f.key}>
                  <dt className="col-sm-5 text-muted fw-normal">
                    {f.label}
                    {!f.active && " (no longer asked)"}
                  </dt>
                  <dd className="col-sm-7 mb-1">{showCustomValue(f, d.values[f.key])}</dd>
                </React.Fragment>
              ))}
          </dl>
          <div className="small mb-2">
            <strong>Evidence:</strong> {d.documents.length ? d.documents.map((x) => x.originalFilename || x.title).join(", ") : "none attached"}
          </div>
          {d.canReview && (
            <p className="small">
              <Link to={`${ROUTES.APPROVALS}?status=PENDING&open=CUSTOM_ACTIVITY:${d._id}`}>Decide on this entry in Approvals</Link>
            </p>
          )}
          <h3 className="h6 fw-bold mt-3">History</h3>
          <ul className="small ps-3 mb-0">
            {d.history.map((h, i) => (
              <li key={i}>
                {fmt(h.at)}: {h.action.toLowerCase().replace(/_/g, " ")} by {h.byName}
                {h.comment ? ` — ${h.comment}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
};

const OtherActivitiesPage: React.FC = () => {
  const toast = useToast();
  const role = useAuthStore((s) => s.user?.role ?? "FACULTY");
  const leader = LEADERS.includes(role);
  const [scope, setScope] = useState<"mine" | "team">(role === "ADMIN" ? "team" : "mine");
  const [forms, setForms] = useState<ActivityForm[] | null>(null);
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [formFilter, setFormFilter] = useState("");
  const [newForm, setNewForm] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const [f, e] = await Promise.all([activityFormsApi.forms(), activityFormsApi.entries({ scope, formId: formFilter || undefined })]);
      setForms(f);
      setEntries(e);
      setError("");
    } catch (e) {
      setError(errorText(e));
    }
  }, [scope, formFilter]);
  useEffect(() => {
    load();
  }, [load]);

  const open = useMemo(() => (forms ?? []).filter((f) => f.status === "PUBLISHED"), [forms]);

  const startNew = () => {
    const f = open.find((x) => x._id === newForm);
    if (f) setEditing({ form: f, docNames: {} });
  };
  const edit = async (e: ActivityEntry) => {
    try {
      const d = await activityFormsApi.entry(e._id);
      if (!d.form) throw new Error("The form for this entry could not be found.");
      setEditing({ form: d.form, entry: d, docNames: Object.fromEntries(d.documents.map((x) => [String(x._id), x.originalFilename || x.title])) });
    } catch (err) {
      toast.addToast(errorText(err), "error");
    }
  };
  const run = async (e: ActivityEntry, what: "submit" | "delete") => {
    if (what === "delete" && !window.confirm(`Delete "${e.title}"?`)) return;
    setBusy(`${what}:${e._id}`);
    try {
      if (what === "submit") await activityFormsApi.submitEntry(e._id);
      else await activityFormsApi.removeEntry(e._id);
      toast.addToast(what === "submit" ? "Entry sent for verification" : "Entry deleted", "success");
      load();
    } catch (err) {
      toast.addToast(errorText(err), "error");
    } finally {
      setBusy("");
    }
  };

  return (
    <div>
      <PageHeader
        title="Other activities"
        subtitle="Activities the institution records on its own forms. Each entry is verified by your HoD, Dean or Principal and counts in appraisal and reports where the institution's rules say so."
      />
      {leader && (
        <div className="btn-group btn-group-sm mb-3" role="group" aria-label="Whose entries">
          {role !== "ADMIN" && (
            <button type="button" className={`btn ${scope === "mine" ? "btn-primary" : "btn-outline-primary"}`} aria-pressed={scope === "mine"} onClick={() => setScope("mine")}>
              My entries
            </button>
          )}
          <button type="button" className={`btn ${scope === "team" ? "btn-primary" : "btn-outline-primary"}`} aria-pressed={scope === "team"} onClick={() => setScope("team")}>
            {role === "HOD" ? "My department" : "All departments"}
          </button>
        </div>
      )}

      {scope === "mine" && (
        <Section title="Record an activity" subtitle={open.length ? "Choose the form that fits the activity." : undefined}>
          <div className="p-3">
            {!forms ? (
              <p className="text-muted mb-0">Loading…</p>
            ) : open.length === 0 ? (
              <p className="text-muted mb-0">The institution has not opened any activity forms yet.</p>
            ) : (
              <div className="d-flex flex-wrap gap-2 align-items-end">
                <div>
                  <label className="form-label small mb-1" htmlFor="oa-new">
                    Form
                  </label>
                  <select id="oa-new" className="form-select form-select-sm" value={newForm} onChange={(e) => setNewForm(e.target.value)}>
                    <option value="">Choose a form…</option>
                    {open.map((f) => (
                      <option key={f._id} value={f._id}>
                        {f.name} ({CATEGORY_LABELS[f.category] ?? f.category})
                      </option>
                    ))}
                  </select>
                </div>
                <Button size="sm" disabled={!newForm} onClick={startNew}>
                  New entry
                </Button>
              </div>
            )}
          </div>
        </Section>
      )}

      <Section
        title={scope === "mine" ? "My entries" : "Entries to oversee"}
        subtitle={scope === "team" ? "Submitted entries only; drafts stay private to their owner. Decide on them in Approvals." : undefined}
        actions={
          forms &&
          forms.length > 0 && (
            <>
              <label className="visually-hidden" htmlFor="oa-filter">
                Show entries for
              </label>
              <select id="oa-filter" className="form-select form-select-sm w-auto" value={formFilter} onChange={(e) => setFormFilter(e.target.value)}>
                <option value="">All forms</option>
                {forms.map((f) => (
                  <option key={f._id} value={f._id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </>
          )
        }
      >
        {error ? (
          <Empty icon="bi-ui-radios" text={error} />
        ) : !entries ? (
          <p className="text-muted p-3 mb-0">Loading…</p>
        ) : entries.length === 0 ? (
          <Empty icon="bi-ui-radios" text={scope === "mine" ? "You have no entries yet." : "No submitted entries."} />
        ) : (
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr>
                  <th scope="col">Activity</th>
                  {scope === "team" && <th scope="col">Faculty</th>}
                  <th scope="col">Date</th>
                  <th scope="col">Year</th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e._id}>
                    <td>
                      <div className="fw-semibold">{e.title}</div>
                      <div className="small text-muted">{e.formName}</div>
                    </td>
                    {scope === "team" && <td>{e.facultyName}</td>}
                    <td>{fmt(e.date)}</td>
                    <td>{e.academicYear}</td>
                    <td>
                      <Badge variant={ENTRY_STATUS_VARIANT[e.status]}>{ENTRY_STATUS_LABELS[e.status]}</Badge>
                    </td>
                    <td className="text-end text-nowrap">
                      <Button size="sm" variant="secondary" onClick={() => setViewing(e._id)}>
                        View
                      </Button>{" "}
                      {scope === "mine" && EDITABLE.includes(e.status) && (
                        <Button size="sm" variant="secondary" onClick={() => edit(e)}>
                          Edit
                        </Button>
                      )}{" "}
                      {scope === "mine" && SUBMITTABLE.includes(e.status) && (
                        <>
                          <Button size="sm" loading={busy === `submit:${e._id}`} onClick={() => run(e, "submit")}>
                            Submit
                          </Button>{" "}
                          <Button size="sm" variant="secondary" aria-label={`Delete ${e.title}`} loading={busy === `delete:${e._id}`} onClick={() => run(e, "delete")}>
                            <i className="bi bi-trash" aria-hidden />
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <EntryEditor
        value={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          load();
        }}
      />
      <EntryView id={viewing} onClose={() => setViewing(null)} />
    </div>
  );
};

export default OtherActivitiesPage;
