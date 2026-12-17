import React, { useEffect, useState } from "react";
import { Button, Modal, useToast } from "../../components";
import { CENTRE_TYPES, UNIT_LOG_TYPES, UNIT_ROLES, contributionApi, human, unitApi, type Doc, type Params, type Unit, type UnitDetail } from "../../services/service-records.service";
import { Field, Section, errorText, fmtDate, isoDay } from "../setup/shared";
import { DataTable, DocumentList, Facts, FilePicker, History, Part, PersonPicker, Pick, ReasonModal, SearchBox, StatusBadge, usePaged, type Column } from "./parts";

/** Laboratories and centres: who is responsible and since when, and what happened there */
const TEXT = ["name", "centreType", "departmentId", "purpose", "objectives", "establishmentDate", "approvalOrder", "fundingSource", "facilities", "collaborations", "outcomes"] as const;
type Draft = Partial<Record<(typeof TEXT)[number], string>> & { equipment?: string };
type Dept = { _id: string; name: string };

const UnitEditor: React.FC<{ target: { kind: "LAB" | "CENTRE"; unit?: UnitDetail } | null; departments: Dept[]; onClose: () => void; onSaved: (u: UnitDetail) => void }> = ({ target, departments, onClose, onSaved }) => {
  const toast = useToast();
  const [d, setD] = useState<Draft>({});
  const [files, setFiles] = useState<Doc[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const u = target?.unit;
    setD(u ? { ...Object.fromEntries(TEXT.map((k) => [k, k === "establishmentDate" ? (u[k]?.slice(0, 10) ?? "") : (u[k] ?? "")])), equipment: u.equipmentReferences.join("\n") } : departments.length === 1 ? { departmentId: departments[0]._id } : {});
    setFiles(u?.documents ?? []);
    setError("");
  }, [target, departments]);
  if (!target) return null;
  const lab = target.kind === "LAB";
  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setD((x) => ({ ...x, [k]: e.target.value }));
  const area = (k: keyof Draft, label: string, hint?: string, required = false) => <div className="col-12"><Field label={label} htmlFor={`un-${k}`} hint={hint} required={required}><textarea id={`un-${k}`} rows={2} maxLength={k === "equipment" ? 20000 : 2000} className="form-control form-control-sm" value={d[k] ?? ""} onChange={set(k)} /></Field></div>;
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const { equipment, ...rest } = d;
      const body = { ...rest, centreType: lab ? "" : rest.centreType, equipmentReferences: (equipment ?? "").split("\n").map((x) => x.trim()).filter(Boolean), documentIds: files.map((f) => f._id) };
      const u = await unitApi.save(target.unit?._id, target.unit ? body : { ...body, kind: target.kind });
      toast.addToast(target.unit ? "Saved" : lab ? "Laboratory added" : "Centre proposed to the Principal", "success");
      onSaved(u);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen onClose={onClose} size="lg" closeOnBackdrop={false} title={target.unit ? `Edit: ${target.unit.name}` : lab ? "Add a laboratory" : "Propose a centre"} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={(d.name ?? "").trim().length < 3} onClick={save}>{target.unit ? "Save" : lab ? "Add laboratory" : "Send proposal"}</Button></>}>
      {error && <p className="small alert alert-danger py-2" role="alert">{error}</p>}
      <div className="row g-2">
        <div className="col-md-6"><Field label="Name" htmlFor="un-name" required><input id="un-name" maxLength={200} className="form-control form-control-sm" value={d.name ?? ""} onChange={set("name")} /></Field></div>
        <div className="col-md-6"><Field label="Department" htmlFor="un-dept" required={lab} hint={lab ? undefined : "Leave empty for a centre of the whole institution"}><select id="un-dept" className="form-select form-select-sm" value={d.departmentId ?? ""} onChange={set("departmentId")}><option value="">{lab ? "Choose…" : "Whole institution"}</option>{departments.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}</select></Field></div>
        {!lab && <div className="col-md-6"><Field label="Kind of centre" htmlFor="un-type" required><select id="un-type" className="form-select form-select-sm" value={d.centreType ?? ""} onChange={set("centreType")}><option value="">Choose…</option>{CENTRE_TYPES.map((x) => <option key={x} value={x}>{human(x)}</option>)}</select></Field></div>}
        {(lab || target.unit) && <div className="col-md-6"><Field label="Established" htmlFor="un-est"><input id="un-est" type="date" className="form-control form-control-sm" value={d.establishmentDate ?? ""} onChange={set("establishmentDate")} /></Field></div>}
        {(lab || target.unit) && <div className="col-md-6"><Field label="Approval order" htmlFor="un-order"><input id="un-order" maxLength={120} className="form-control form-control-sm" value={d.approvalOrder ?? ""} onChange={set("approvalOrder")} /></Field></div>}
        {!lab && <div className="col-md-6"><Field label="Funding source" htmlFor="un-fund"><input id="un-fund" maxLength={200} className="form-control form-control-sm" value={d.fundingSource ?? ""} onChange={set("fundingSource")} /></Field></div>}
        {area("purpose", "Purpose", undefined, !lab)}
        {!lab && area("objectives", "Objectives")}
        {area("facilities", "Facilities")}
        {area("equipment", "Equipment references", "One on each line: the number in the institution's own stock register. This is not an inventory.")}
        {!lab && area("collaborations", "Industry and other collaborations")}
        {area("outcomes", "Outcomes")}
      </div>
      <FilePicker files={files} onChange={setFiles} entity="INSTITUTIONAL_UNIT" title={lab ? "Laboratory document" : "Centre document"} hint="Approval orders, safety certificates or other supporting files." />
    </Modal>
  );
};

const AddPerson: React.FC<{ unit: UnitDetail; onDone: (u: UnitDetail) => void }> = ({ unit, onDone }) => {
  const [p, setP] = useState<{ _id: string; name: string } | null>(null);
  const [role, setRole] = useState(unit.kind === "LAB" ? "LAB_IN_CHARGE" : "COORDINATOR");
  const [from, setFrom] = useState(isoDay(new Date()));
  const [duty, setDuty] = useState("");
  const [error, setError] = useState("");
  const add = async () => {
    try {
      onDone(await unitApi.addMember(unit._id, { facultyId: p!._id, role, from, responsibilities: duty }));
      setP(null);
      setDuty("");
      setError("");
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <div className="border rounded p-3 mt-2">
      <div className="row g-2">
        <div className="col-md-6"><PersonPicker label="Assign a person" search={contributionApi.colleagues} picked={p?.name} onPick={setP} onClear={() => setP(null)} /></div>
        <div className="col-md-3"><Field label="As" htmlFor="um-role"><select id="um-role" className="form-select form-select-sm" value={role} onChange={(e) => setRole(e.target.value)}>{UNIT_ROLES.map((r) => <option key={r} value={r}>{human(r)}</option>)}</select></Field></div>
        <div className="col-md-3"><Field label="From" htmlFor="um-from"><input id="um-from" type="date" className="form-control form-control-sm" value={from} onChange={(e) => setFrom(e.target.value)} /></Field></div>
        <div className="col-12"><Field label="Responsibilities" htmlFor="um-duty"><input id="um-duty" maxLength={1000} className="form-control form-control-sm" value={duty} onChange={(e) => setDuty(e.target.value)} /></Field></div>
      </div>
      {error && <p className="small text-danger" role="alert">{error}</p>}
      <Button size="sm" disabled={!p || !from} onClick={add}>Assign</Button>
    </div>
  );
};
const AddLog: React.FC<{ unit: UnitDetail; onDone: (u: UnitDetail) => void }> = ({ unit, onDone }) => {
  const empty = { type: unit.kind === "LAB" ? "MAINTENANCE" : "ACTIVITY", date: isoDay(new Date()), title: "", details: "", reference: "" };
  const [v, setV] = useState(empty);
  const [error, setError] = useState("");
  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const add = async () => {
    try {
      onDone(await unitApi.addLog(unit._id, v));
      setV({ ...empty, type: v.type });
      setError("");
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <div className="border rounded p-3 mb-2">
      <div className="row g-2">
        <div className="col-md-4"><Field label="New entry" htmlFor="ul-type"><select id="ul-type" className="form-select form-select-sm" value={v.type} onChange={set("type")}>{UNIT_LOG_TYPES.map((t) => <option key={t} value={t}>{human(t)}</option>)}</select></Field></div>
        <div className="col-md-4"><Field label="Date" htmlFor="ul-date"><input id="ul-date" type="date" className="form-control form-control-sm" value={v.date} onChange={set("date")} /></Field></div>
        <div className="col-md-4"><Field label="Reference" htmlFor="ul-ref"><input id="ul-ref" maxLength={200} className="form-control form-control-sm" value={v.reference} onChange={set("reference")} /></Field></div>
        <div className="col-md-5"><Field label="Title" htmlFor="ul-title"><input id="ul-title" maxLength={200} className="form-control form-control-sm" value={v.title} onChange={set("title")} /></Field></div>
        <div className="col-md-7"><Field label="Details" htmlFor="ul-details"><input id="ul-details" maxLength={2000} className="form-control form-control-sm" value={v.details} onChange={set("details")} /></Field></div>
      </div>
      {error && <p className="small text-danger" role="alert">{error}</p>}
      <Button size="sm" disabled={v.title.trim().length < 3 || !v.date} onClick={add}>Add entry</Button>
    </div>
  );
};

const UnitModal: React.FC<{ id: string | null; onClose: () => void; onChanged: () => void; onEdit: (u: UnitDetail) => void; refresh: number }> = ({ id, onClose, onChanged, onEdit, refresh }) => {
  const toast = useToast();
  const [u, setU] = useState<UnitDetail | null>(null);
  const [error, setError] = useState("");
  const [order, setOrder] = useState("");
  const [ending, setEnding] = useState<{ id: string; to: string } | null>(null);
  const [ask, setAsk] = useState<React.ComponentProps<typeof ReasonModal>["ask"]>(null);
  useEffect(() => {
    let live = true;
    setU(null);
    setError("");
    if (id) unitApi.get(id).then((x) => live && setU(x), (e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [id, refresh]);
  if (!id) return null;
  const put = (x: UnitDetail) => {
    setU(x);
    onChanged();
  };
  const run = async (fn: () => Promise<UnitDetail>, message: string) => {
    try {
      put(await fn());
      toast.addToast(message, "success");
    } catch (e) {
      toast.addToast(errorText(e), "error");
    }
  };
  const withReason = (status: string, title: string, text: string, confirm: string) => setAsk({ title, text, confirm, run: async (comment) => put(await unitApi.status(u!._id, { status, comment })) });
  const nowOn = (m: { to?: string }) => !m.to || +new Date(m.to) > Date.now();
  return (
    <>
      <Modal isOpen={!ask} onClose={onClose} size="lg" title={u?.name ?? "Laboratory or centre"} footer={u && <>
        {u.canClose && u.status === "ACTIVE" && <Button variant="secondary" onClick={() => withReason("SUSPENDED", `Suspend ${u.name}`, "It can be made active again later.", "Suspend")}>Suspend</Button>}
        {u.canClose && u.status === "SUSPENDED" && <Button variant="secondary" onClick={() => run(() => unitApi.status(u._id, { status: "ACTIVE" }), "Active again")}>Make active</Button>}
        {u.canClose && <Button variant="secondary" onClick={() => withReason("CLOSED", `Close ${u.name}`, "Every assignment ends today. The record and its history stay. This cannot be undone.", "Close it")}>Close</Button>}
        {u.canEdit && <Button onClick={() => onEdit(u)}>Edit</Button>}
      </>}>
        {error ? <p className="text-danger mb-0" role="alert">{error}</p> : !u ? <p className="text-muted mb-0" role="status">Loading…</p> : <>
          <p className="mb-2"><StatusBadge status={u.status} /> <span className="small text-muted">{u.kind === "LAB" ? "Laboratory" : human(u.centreType) + " centre"} · {u.department ?? "Whole institution"} · entered by {u.createdByName}</span></p>
          <Facts items={[["Purpose", u.purpose], ["Objectives", u.objectives], ["Established", u.establishmentDate && fmtDate(u.establishmentDate)], ["Approval order", u.approvalOrder], ["Funding", u.fundingSource], ["Facilities", u.facilities], ["Equipment references", u.equipmentReferences.join(", ")], ["Collaborations", u.collaborations], ["Outcomes", u.outcomes]]} />
          {u.canDecide && (
            <div className="border rounded bg-light p-3 mt-3">
              <Field label="Approval order number" htmlFor="ud-order"><input id="ud-order" maxLength={120} className="form-control form-control-sm" value={order} onChange={(e) => setOrder(e.target.value)} /></Field>
              <div className="d-flex gap-2"><Button size="sm" onClick={() => run(() => unitApi.status(u._id, { status: "ACTIVE", approvalOrder: order }), "Centre approved")}>Approve centre</Button><Button size="sm" variant="danger" onClick={() => withReason("REJECTED", `Reject ${u.name}`, "The proposer is told the reason.", "Reject")}>Reject</Button></div>
            </div>
          )}
          <Part title="People responsible">
            {!u.members.length ? <p className="small text-muted mb-0">Nobody is assigned yet.</p> : (
              <div className="table-responsive"><table className="table-custom w-100 mb-0"><thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">From</th><th scope="col">To</th>{u.canAssign && <th scope="col"><span className="visually-hidden">Actions</span></th>}</tr></thead>
                <tbody>{u.members.map((m) => <tr key={m._id}><td>{m.name}{m.responsibilities && <div className="small text-muted">{m.responsibilities}</div>}</td><td>{human(m.role)}</td><td className="text-nowrap">{fmtDate(m.from)}</td><td className="text-nowrap">{m.to ? fmtDate(m.to) : "present"}</td>{u.canAssign && <td className="text-end">{nowOn(m) && (ending?.id === m._id ? <span className="d-inline-flex gap-1"><input type="date" aria-label={`Last day of ${m.name}`} className="form-control form-control-sm" value={ending.to} onChange={(e) => setEnding({ id: m._id, to: e.target.value })} /><Button size="sm" disabled={!ending.to} onClick={() => run(() => unitApi.endMember(u._id, m._id, ending.to), "Assignment ended").then(() => setEnding(null))}>Save</Button></span> : <Button size="sm" variant="ghost" aria-label={`End assignment of ${m.name}`} onClick={() => setEnding({ id: m._id, to: isoDay(new Date()) })}>End</Button>)}</td>}</tr>)}</tbody></table></div>
            )}
            {u.canAssign && <AddPerson unit={u} onDone={put} />}
          </Part>
          <Part title="Register">
            {u.canLog && <AddLog unit={u} onDone={put} />}
            {!u.log.length ? <p className="small text-muted mb-0">No entries yet.</p> : <ul className="small ps-3 mb-0" style={{ maxHeight: 260, overflowY: "auto" }}>{u.log.map((l) => <li key={l._id}>{fmtDate(l.date)}, {human(l.type).toLowerCase()}: <strong>{l.title}</strong>{l.details ? ` — ${l.details}` : ""}{l.reference ? ` (${l.reference})` : ""} <span className="text-muted">by {l.byName}</span></li>)}</ul>}
          </Part>
          <Part title="Verified contributions">{!u.contributions.length ? <p className="small text-muted mb-0">None yet.</p> : <ul className="small ps-3 mb-0">{u.contributions.map((c) => <li key={c._id}>{c.title}, {c.facultyName} ({fmtDate(c.startDate)})</li>)}</ul>}</Part>
          {(u.documents.length > 0 || u.history.length > 0) && <><Part title="Files"><DocumentList documents={u.documents} /></Part><Part title="History"><History events={u.history} /></Part></>}
        </>}
      </Modal>
      <ReasonModal ask={ask} onClose={() => setAsk(null)} />
    </>
  );
};

const columns: Column<Unit>[] = [
  { key: "name", label: "Name", sort: "name", cell: (u) => <><div className="fw-semibold">{u.name}</div><div className="small text-muted">{u.kind === "LAB" ? "Laboratory" : `${human(u.centreType)} centre`}</div></> },
  { key: "department", label: "Department", cell: (u) => u.department ?? "Whole institution" },
  { key: "people", label: "Responsible", cell: (u) => (u.people.length ? <>{u.people.slice(0, 3).map((p, i) => <div key={i} className="small">{p.name} <span className="text-muted">({human(p.role).toLowerCase()})</span></div>)}{u.people.length > 3 && <div className="small text-muted">and {u.people.length - 3} more</div>}</> : <span className="text-muted">Nobody assigned</span>) },
  { key: "est", label: "Established", sort: "establishmentDate", cell: (u) => fmtDate(u.establishmentDate) },
  { key: "status", label: "Status", sort: "status", cell: (u) => <StatusBadge status={u.status} /> },
];
export const UnitsPanel: React.FC<{ departments: Dept[]; ownDepartment?: string; canPropose: boolean; open: string | null; onOpen: (id: string | null) => void; kind?: string }> = ({ departments, ownDepartment, canPropose, open, onOpen, kind }) => {
  const [p, setP] = useState<Params>({ sort: "name", dir: "asc", page: 1, limit: 20, kind });
  const [editing, setEditing] = useState<{ kind: "LAB" | "CENTRE"; unit?: UnitDetail } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const state = usePaged(unitApi.list, p);
  useEffect(() => setP((x) => ({ ...x, kind, page: 1 })), [kind]);
  const set = (k: string) => (v: string) => setP((x) => ({ ...x, [k]: v, page: 1 }));
  const canAddLab = (state.data as { canAddLab?: boolean } | null)?.canAddLab;
  const mine = ownDepartment ? departments.filter((d) => d._id === ownDepartment) : departments;
  return (
    <Section title="Laboratories & centres" subtitle="Who is responsible, since when, and what happened there." actions={<>{canAddLab && <Button size="sm" variant="secondary" onClick={() => setEditing({ kind: "LAB" })}>Add a laboratory</Button>}{canPropose && <Button size="sm" onClick={() => setEditing({ kind: "CENTRE" })}>Propose a centre</Button>}</>}>
      <div className="d-flex flex-wrap gap-2 p-3 border-bottom">
        <SearchBox label="Name or person" value={String(p.search ?? "")} onChange={set("search")} />
        <Pick label="Kind" all="Laboratories and centres" value={String(p.kind ?? "")} onChange={set("kind")} options={[["LAB", "Laboratories"], ["CENTRE", "Centres"]]} />
        <Pick label="Status" all="Every status" value={String(p.status ?? "")} onChange={set("status")} options={["PROPOSED", "ACTIVE", "SUSPENDED", "CLOSED", "REJECTED"].map((s) => [s, human(s)])} />
        <Pick label="Department" all="All departments" value={String(p.departmentId ?? "")} onChange={set("departmentId")} options={departments.map((d) => [d._id, d.name])} />
        <Pick label="Whose" all="Everyone's" value={String(p.mine ?? "")} onChange={set("mine")} options={[["1", "Where I have a role"]]} />
      </div>
      <DataTable columns={columns} state={state} params={p} setParams={setP} empty="No laboratories or centres match." icon="bi-building-gear" actions={(u) => <Button size="sm" variant="secondary" aria-label={`Open ${u.name}`} onClick={() => onOpen(u._id)}>Open</Button>} />
      <UnitModal id={editing ? null : open} refresh={refresh} onClose={() => onOpen(null)} onChanged={state.reload} onEdit={(u) => setEditing({ kind: u.kind, unit: u })} />
      <UnitEditor target={editing} departments={editing?.kind === "LAB" ? mine : departments} onClose={() => setEditing(null)} onSaved={(u) => { setEditing(null); state.reload(); setRefresh((n) => n + 1); onOpen(u._id); }} />
    </Section>
  );
};
