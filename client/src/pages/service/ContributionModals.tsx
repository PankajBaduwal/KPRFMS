import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Modal, useToast } from "../../components";
import { ROUTES } from "../../constants/routes";
import { contributionApi, human, type CategoryField, type ContributionDetail, type ContributionOptions, type Doc } from "../../services/service-records.service";
import { Field, errorText, fmtDate, isoDay } from "../setup/shared";
import { DecisionBox, DocumentList, Facts, FilePicker, History, Part, PersonPicker, ReasonModal, StatusBadge, Steps } from "./parts";

/** An approved step with others still to come is not the end of the road, so it is not shown as "Approved" */
export const ContributionStatus: React.FC<{ status: string }> = ({ status }) => (status === "APPROVED" ? <Badge variant="info">Part approved</Badge> : <StatusBadge status={status} />);

type Shared = { _id: string; name: string; role: string };
interface Draft {
  category: string;
  title: string;
  role: string;
  startDate: string;
  endDate: string;
  activitiesCount: string;
  description: string;
  outcomes: string;
  details: Record<string, string>;
  unitId: string;
  committeeId: string;
  accreditationTemplateId: string;
  reportSnapshotId: string;
}
const blank = (category = ""): Draft => ({ category, title: "", role: "", startDate: "", endDate: "", activitiesCount: "1", description: "", outcomes: "", details: {}, unitId: "", committeeId: "", accreditationTemplateId: "", reportSnapshotId: "" });

const DetailInput: React.FC<{ f: CategoryField; value: string; onChange: (v: string) => void }> = ({ f, value, onChange }) => {
  const id = `co-d-${f.key}`;
  const cls = "form-control form-control-sm";
  return (
    <div className={f.type === "LONG_TEXT" ? "col-12" : "col-md-6"}>
      <Field label={f.label} htmlFor={id} required={f.required} hint={f.help}>
        {f.type === "SELECT" ? (
          <select id={id} className="form-select form-select-sm" value={value} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{f.options?.map((o) => <option key={o} value={o}>{human(o)}</option>)}</select>
        ) : f.type === "LONG_TEXT" ? (
          <textarea id={id} rows={2} maxLength={3000} className={cls} value={value} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <input id={id} type={f.type === "NUMBER" ? "number" : f.type === "DATE" ? "date" : "text"} min={f.type === "NUMBER" ? 0 : undefined} maxLength={300} className={cls} value={value} onChange={(e) => onChange(e.target.value)} />
        )}
      </Field>
    </div>
  );
};

export type ContributionTarget = { record?: ContributionDetail; category?: string };
/** One form for every kind of contribution; the kind decides which details and roles it asks for */
export const ContributionEditor: React.FC<{ target: ContributionTarget | null; options: ContributionOptions; onClose: () => void; onSaved: (id: string) => void }> = ({ target, options, onClose, onSaved }) => {
  const toast = useToast();
  const [d, setD] = useState<Draft>(blank());
  const [people, setPeople] = useState<Shared[]>([]);
  const [students, setStudents] = useState<Array<{ _id: string; name: string; number: string }>>([]);
  const [number, setNumber] = useState("");
  const [files, setFiles] = useState<Doc[]>([]);
  const [id, setId] = useState<string>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!target) return;
    const r = target.record;
    setD(r ? { category: r.category, title: r.title, role: r.role, startDate: r.startDate.slice(0, 10), endDate: r.endDate?.slice(0, 10) ?? "", activitiesCount: String(r.activitiesCount), description: r.description ?? "", outcomes: r.outcomes ?? "", details: Object.fromEntries(Object.entries(r.details ?? {}).map(([k, v]) => [k, String(v)])), unitId: r.unitId ?? "", committeeId: r.committeeId ?? "", accreditationTemplateId: r.accreditationTemplateId ?? "", reportSnapshotId: r.reportSnapshotId ?? "" } : blank(target.category));
    setPeople(r?.participants.map((p) => ({ _id: p.facultyId, name: p.name, role: p.role })) ?? []);
    setStudents(r?.students ?? []);
    setFiles(r?.documents ?? []);
    setId(r?._id);
    setNumber("");
    setError("");
  }, [target]);
  if (!target) return null;
  const cat = options.categories.find((c) => c.key === d.category);
  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setD((x) => ({ ...x, [k]: e.target.value }));
  const link = (k: "unitId" | "committeeId" | "accreditationTemplateId" | "reportSnapshotId", label: string, list: Array<[string, string]>, current?: { _id: string; name: string } | null, required = false, hint?: string) => (
    <div className="col-md-6"><Field label={label} htmlFor={`co-${k}`} required={required} hint={hint}>
      <select id={`co-${k}`} className="form-select form-select-sm" value={d[k]} onChange={set(k)}>
        <option value="">{required ? "Choose…" : "None"}</option>
        {current && !list.some(([x]) => x === current._id) && <option value={current._id}>{current.name}</option>}
        {list.map(([x, l]) => <option key={x} value={x}>{l}</option>)}
      </select>
    </Field></div>
  );
  const addStudent = async () => {
    try {
      const s = await contributionApi.student(number);
      if (!s) return setError("No student has this register number.");
      setStudents((l) => (l.some((x) => x._id === s._id) ? l : [...l, s]));
      setNumber("");
      setError("");
    } catch (e) {
      setError(errorText(e));
    }
  };
  const save = async (submit: boolean) => {
    if (!cat) return;
    setBusy(submit ? "submit" : "save");
    setError("");
    try {
      const body = {
        ...d,
        activitiesCount: Number(d.activitiesCount) || 0,
        details: Object.fromEntries(cat.fields.map((f) => [f.key, d.details[f.key] ?? ""])),
        unitId: cat.unit ? d.unitId : "",
        accreditationTemplateId: cat.accreditation ? d.accreditationTemplateId : "",
        reportSnapshotId: cat.accreditation ? d.reportSnapshotId : "",
        participants: people.map((p) => ({ facultyId: p._id, role: p.role })),
        studentIds: cat.students ? students.map((s) => s._id) : [],
        documentIds: files.map((f) => f._id),
      };
      const saved = (await contributionApi.save(id, body))._id;
      // If submitting then fails, saving again must change this draft and not add another
      setId(saved);
      if (submit) await contributionApi.submit(saved);
      toast.addToast(submit ? "Sent for verification" : "Draft saved", "success");
      onSaved(saved);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy("");
    }
  };
  const ready = cat && d.title.trim().length >= 3 && d.role && d.startDate && people.every((p) => p.role);
  const r = target.record;
  return (
    <Modal isOpen onClose={onClose} size="lg" closeOnBackdrop={false} title={r ? `Edit: ${r.title}` : "Record a contribution"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="secondary" loading={busy === "save"} disabled={!ready || !!busy} onClick={() => save(false)}>Save draft</Button><Button loading={busy === "submit"} disabled={!ready || !!busy} onClick={() => save(true)}>Save and submit</Button></>}>
      {error && <p className="small alert alert-danger py-2" role="alert">{error}</p>}
      {r?.status === "RETURNED_FOR_CORRECTION" && r.reviewComment && <p className="small alert alert-warning py-2"><strong>Returned:</strong> {r.reviewComment}</p>}
      <div className="row g-2">
        <div className="col-md-6"><Field label="Kind of contribution" htmlFor="co-category" required>
          <select id="co-category" className="form-select form-select-sm" value={d.category} disabled={!!id} onChange={(e) => { setD((x) => ({ ...x, category: e.target.value, role: "", details: {}, unitId: "" })); setPeople((l) => l.map((p) => ({ ...p, role: "" }))); }}>
            <option value="">Choose…</option>{options.categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </Field></div>
        {cat && <>
          <div className="col-md-6"><Field label="Your role" htmlFor="co-role" required><select id="co-role" className="form-select form-select-sm" value={d.role} onChange={set("role")}><option value="">Choose…</option>{cat.roles.map((x) => <option key={x} value={x}>{human(x)}</option>)}</select></Field></div>
          {cat.note && <p className="small text-muted col-12 mb-2">{cat.note}</p>}
          <div className="col-12"><Field label="Title" htmlFor="co-title" required><input id="co-title" maxLength={200} className="form-control form-control-sm" value={d.title} onChange={set("title")} /></Field></div>
          <div className="col-md-4"><Field label="From" htmlFor="co-from" required hint="Decides the academic year"><input id="co-from" type="date" className="form-control form-control-sm" value={d.startDate} onChange={set("startDate")} /></Field></div>
          <div className="col-md-4"><Field label="To" htmlFor="co-to" hint="Leave empty if it continues"><input id="co-to" type="date" className="form-control form-control-sm" value={d.endDate} onChange={set("endDate")} /></Field></div>
          <div className="col-md-4"><Field label="Number of activities" htmlFor="co-count"><input id="co-count" type="number" min={0} max={10000} className="form-control form-control-sm" value={d.activitiesCount} onChange={set("activitiesCount")} /></Field></div>
          {cat.unit && link("unitId", cat.unit === "LAB" ? "Laboratory" : "Centre", options.units.filter((u) => u.kind === cat.unit).map((u) => [u._id, u.name]), r?.unit, true, cat.unit === "CENTRE" ? "A new centre is proposed under Laboratories & centres." : undefined)}
          {cat.fields.map((f) => <DetailInput key={f.key} f={f} value={d.details[f.key] ?? ""} onChange={(v) => setD((x) => ({ ...x, details: { ...x.details, [f.key]: v } }))} />)}
          {cat.accreditation && <>{link("accreditationTemplateId", "Accreditation template", options.templates.map((t) => [t._id, t.name]), r?.template)}{link("reportSnapshotId", "Accreditation report", options.reports.map((t) => [t._id, [t.name, t.academicYear].filter(Boolean).join(", ")]), r?.report)}</>}
          {link("committeeId", "Part of a committee", options.committees.map((c) => [c._id, `${c.title} (${c.academicYear})`]), r?.committee && { _id: r.committee._id, name: r.committee.title }, false, "Choose your committee record if this was its work, so the two are counted once.")}
          <div className="col-12"><Field label="What you did" htmlFor="co-desc"><textarea id="co-desc" rows={3} maxLength={3000} className="form-control form-control-sm" value={d.description} onChange={set("description")} /></Field></div>
          <div className="col-12"><Field label="Outcome" htmlFor="co-out"><textarea id="co-out" rows={2} maxLength={3000} className="form-control form-control-sm" value={d.outcomes} onChange={set("outcomes")} /></Field></div>
          <div className="col-12">
            <PersonPicker label="Colleagues who shared this work" search={contributionApi.colleagues} onPick={(p) => setPeople((l) => (l.some((x) => x._id === p._id) ? l : [...l, { _id: p._id, name: p.name, role: "" }]))} hint="Shared work is one record. They do not record it again." />
            {people.map((p) => (
              <div key={p._id} className="d-flex flex-wrap align-items-center gap-2 mb-2">
                <span className="small">{p.name}</span>
                <select className="form-select form-select-sm w-auto" aria-label={`Role of ${p.name}`} value={p.role} onChange={(e) => setPeople((l) => l.map((x) => (x._id === p._id ? { ...x, role: e.target.value } : x)))}><option value="">Role…</option>{cat.roles.map((x) => <option key={x} value={x}>{human(x)}</option>)}</select>
                <Button size="sm" variant="ghost" aria-label={`Remove ${p.name}`} onClick={() => setPeople((l) => l.filter((x) => x._id !== p._id))}>Remove</Button>
              </div>
            ))}
          </div>
          {cat.students && (
            <div className="col-12"><Field label="Students" htmlFor="co-student" hint="Enter each full register number. Only students on the institution's list are found.">
              <div className="d-flex gap-2"><input id="co-student" className="form-control form-control-sm" style={{ maxWidth: 240 }} value={number} onChange={(e) => setNumber(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (number.trim()) addStudent(); } }} /><Button size="sm" variant="secondary" disabled={!number.trim()} onClick={addStudent}>Add</Button></div>
            </Field>
              {students.length > 0 && <ul className="small ps-3">{students.map((s) => <li key={s._id}>{s.name} ({s.number}) <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setStudents((l) => l.filter((x) => x._id !== s._id))}>Remove</button></li>)}</ul>}
            </div>
          )}
        </>}
      </div>
      {cat && <FilePicker files={files} onChange={setFiles} entity="CONTRIBUTION" title="Contribution evidence" hint="At least one file is needed before you submit. Do not upload applicants' or students' personal documents." />}
    </Modal>
  );
};

export const ContributionDetailModal: React.FC<{ id: string | null; onClose: () => void; onChanged: () => void; onEdit: (t: ContributionTarget) => void }> = ({ id, onClose, onChanged, onEdit }) => {
  const toast = useToast();
  const [r, setR] = useState<ContributionDetail | null>(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  const [ask, setAsk] = useState<React.ComponentProps<typeof ReasonModal>["ask"]>(null);
  useEffect(() => {
    let live = true;
    setR(null);
    setError("");
    if (id) contributionApi.get(id).then((x) => live && setR(x), (e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [id, again]);
  if (!id) return null;
  const done = (m: string) => {
    toast.addToast(m, "success");
    onChanged();
    setAgain((n) => n + 1);
  };
  const remove = async () => {
    if (!r || !window.confirm(`Delete the draft "${r.title}"?`)) return;
    try {
      await contributionApi.remove(r._id);
      toast.addToast("Draft deleted", "success");
      onChanged();
      onClose();
    } catch (e) {
      toast.addToast(errorText(e), "error");
    }
  };
  return (
    <>
      <Modal isOpen={!ask} onClose={onClose} size="lg" title={r?.title ?? "Contribution"}
        footer={r && <>
          {r.canDelete && <Button variant="ghost" onClick={remove}>Delete draft</Button>}
          {r.canArchive && !r.canDelete && <Button variant="secondary" onClick={() => setAsk({ title: "Archive this contribution", text: "It is kept, but no longer counts in the appraisal or reports.", confirm: "Archive", run: async (reason) => { await contributionApi.archive(r._id, reason); done("Archived"); } })}>Archive</Button>}
          {r.canReopen && <Button variant="secondary" onClick={() => setAsk({ title: "Change a verified contribution", text: "The verified version is kept. Until your change is verified, this contribution does not count as verified.", confirm: "Reopen", run: async (reason) => { await contributionApi.reopen(r._id, reason); onChanged(); onEdit({ record: await contributionApi.get(r._id) }); } })}>Change</Button>}
          {r.canEdit && <Button onClick={() => onEdit({ record: r })}>Edit</Button>}
        </>}>
        {error ? <p className="text-danger mb-0" role="alert">{error}</p> : !r ? <p className="text-muted mb-0" role="status">Loading…</p> : <>
          <p className="mb-2"><ContributionStatus status={r.status} /> <span className="small text-muted">{r.categoryLabel} · {r.facultyName} · {r.academicYear}{r.version > 1 ? ` · version ${r.version}` : ""}</span></p>
          {r.reviewComment && <p className="small alert alert-secondary py-2">Reviewer: {r.reviewComment}</p>}
          <Facts items={[
            ["Role", human(r.role)],
            ["Period", `${fmtDate(r.startDate)}${r.endDate ? ` to ${fmtDate(r.endDate)}` : " onwards"}`],
            ["Activities", r.activitiesCount],
            [r.unit?.kind === "CENTRE" ? "Centre" : "Laboratory", r.unit && <Link to={`${ROUTES.CONTRIBUTIONS}?tab=units&open=${r.unit._id}`}>{r.unit.name}</Link>],
            ...r.fields.map((f): [string, React.ReactNode] => { const v = r.details[f.key]; return [f.label, f.type === "DATE" && v ? fmtDate(String(v)) : f.type === "SELECT" ? human(String(v ?? "")) : v]; }),
            ["Committee", r.committee && `${r.committee.title} (${human(r.committee.status).toLowerCase()})`],
            ["Accreditation template", r.template?.name],
            ["Accreditation report", r.report?.name],
            ["Shared with", r.participants.map((p) => `${p.name} (${human(p.role).toLowerCase()})`).join(", ")],
            ["Students", r.students.map((s) => `${s.name} (${s.number})`).join(", ")],
            ["What was done", r.description],
            ["Outcome", r.outcomes],
          ]} />
          <Part title="Evidence"><DocumentList documents={r.documents} /></Part>
          <Part title="Verification"><Steps steps={r.steps} /></Part>
          {r.canDecide && <DecisionBox onDecide={async (a, c) => { await contributionApi.decide(r._id, a, c); done(a === "APPROVE" ? "Approved" : a === "RETURN" ? "Returned for correction" : "Rejected"); }} />}
          <Part title="History"><History events={r.history} /></Part>
        </>}
      </Modal>
      <ReasonModal ask={ask} onClose={() => setAsk(null)} />
    </>
  );
};

export const today = () => isoDay(new Date());
