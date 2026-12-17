import React, { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Modal, Tabs, useToast } from "../../components";
import { API_BASE_URL } from "../../api/client";
import { getInstitutionCode } from "../../lib/institution";
import { erpApi, human, type ErpConflict, type ErpConnection, type ErpCounts, type ErpOverview, type ErpPreview, type ErpRun, type Params, type PayrollRef } from "../../services/service-records.service";
import { when } from "../../services/governance.service";
import { Empty, Field, Section, errorText, fmtDate } from "../setup/shared";
import { DataTable, Pick, SearchBox, StatusBadge, usePaged, type Column } from "../service/parts";

/** Connections to the institution's own ERP, HRMS or payroll system; no vendor is built in */
const TRANSPORT = { REST: "Read from a web address (REST)", FILE: "Import a file (CSV or Excel)", PUSH: "The other system sends it here" } as const;
const OWNER: Array<[string, string]> = [["HRMS", "The HRMS"], ["SYSTEM", "FacultyCore"], ["ASK", "Ask each time"]];
const tally = (c: ErpCounts) => [`${c.received} received`, c.created && `${c.created} added`, c.updated && `${c.updated} updated`, `${c.unchanged} unchanged`, c.conflicts && `${c.conflicts} to decide`, c.failed && `${c.failed} failed`].filter(Boolean).join(", ");

type Draft = Omit<Partial<ErpConnection>, "mapping" | "valueMap"> & { map: Record<string, string>; values: string; secret: string };
const toDraft = (c?: ErpConnection): Draft => ({ name: "", purpose: "HRMS", transport: "REST", authType: "API_KEY", paging: { mode: "NONE" }, owners: {}, createPeople: false, everyHours: 0, ...c, map: Object.fromEntries((c?.mapping ?? []).map((m) => [m.field, m.source])), values: Object.entries(c?.valueMap ?? {}).map(([a, b]) => `${a} = ${b}`).join("\n"), secret: "" });

const ConnectionEditor: React.FC<{ target: { c?: ErpConnection } | null; overview: ErpOverview; onClose: () => void; onSaved: () => void }> = ({ target, overview, onClose, onSaved }) => {
  const toast = useToast();
  const [d, setD] = useState<Draft>(toDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (target) setD(toDraft(target.c));
    setError("");
  }, [target]);
  if (!target) return null;
  const c = target.c;
  const put = (x: Partial<Draft>) => setD((y) => ({ ...y, ...x }));
  const fields = overview.fields[d.purpose ?? "HRMS"];
  const rest = d.transport === "REST";
  const paging = d.paging ?? { mode: "NONE" };
  const input = (k: "name" | "provider" | "url" | "authHeader" | "authUser" | "itemsPath" | "sinceParam", label: string, o: { hint?: string; required?: boolean; col?: string; max?: number } = {}) => (
    <div className={o.col ?? "col-md-6"}><Field label={label} htmlFor={`er-${k}`} hint={o.hint} required={o.required}><input id={`er-${k}`} maxLength={o.max ?? 80} autoComplete="off" className="form-control form-control-sm" value={d[k] ?? ""} onChange={(e) => put({ [k]: e.target.value })} /></Field></div>
  );
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const valueMap = Object.fromEntries(d.values.split("\n").map((l) => l.split("=").map((x) => x.trim())).filter((p) => p.length === 2 && p[0] && p[1]));
      const owners = Object.fromEntries(Object.entries(d.owners ?? {}).filter(([k]) => fields.some((f) => f.key === k && f.owner)));
      await erpApi.save(c?._id, {
        name: d.name, purpose: d.purpose, provider: d.provider || undefined, transport: d.transport,
        ...(rest ? { url: d.url, authType: d.authType, authHeader: d.authHeader || undefined, authUser: d.authUser || undefined, itemsPath: d.itemsPath || undefined, sinceParam: d.sinceParam || undefined, paging: { mode: paging.mode, param: paging.param || undefined, sizeParam: paging.sizeParam || undefined, size: paging.size || undefined, cursorPath: paging.cursorPath || undefined }, everyHours: Number(d.everyHours) || 0 } : { authType: "NONE" }),
        ...(d.secret.trim() ? { secret: d.secret.trim() } : {}),
        mapping: Object.entries(d.map).filter(([k, v]) => v.trim() && fields.some((f) => f.key === k)).map(([field, source]) => ({ field, source: source.trim() })),
        owners, valueMap, createPeople: d.purpose === "HRMS" && Boolean(d.createPeople),
      });
      toast.addToast("Connection saved", "success");
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen onClose={onClose} size="lg" closeOnBackdrop={false} title={c ? `Edit: ${c.name}` : "Add a connection"} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!d.name || !d.map.employeeId?.trim()} onClick={save}>Save</Button></>}>
      {error && <p className="small alert alert-danger py-2" role="alert">{error}</p>}
      <div className="row g-2">
        {input("name", "Name", { required: true })}
        {input("provider", "System", { hint: "The product's name, for your own reference" })}
        <div className="col-md-6"><Field label="What it supplies" htmlFor="er-purpose"><select id="er-purpose" className="form-select form-select-sm" disabled={!!c} value={d.purpose} onChange={(e) => put({ purpose: e.target.value as Draft["purpose"], map: {} })}><option value="HRMS">Staff details (HRMS)</option><option value="PAYROLL">Payroll references</option></select></Field></div>
        <div className="col-md-6"><Field label="How the data arrives" htmlFor="er-transport"><select id="er-transport" className="form-select form-select-sm" value={d.transport} onChange={(e) => put({ transport: e.target.value as Draft["transport"] })}>{Object.entries(TRANSPORT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>
        {d.purpose === "PAYROLL" && <p className="small text-muted col-12 mb-2">Only references are kept. Salary, bank, tax and payslip columns are refused.</p>}
        {rest && <>
          {input("url", "Address", { required: true, col: "col-12", max: 500, hint: "https only" })}
          <div className="col-md-6"><Field label="Sign-in" htmlFor="er-auth"><select id="er-auth" className="form-select form-select-sm" value={d.authType} onChange={(e) => put({ authType: e.target.value })}>{[["API_KEY", "API key"], ["BEARER", "Bearer token"], ["BASIC", "User name and password"], ["NONE", "None"]].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>
          {d.authType === "API_KEY" && input("authHeader", "Header name", { hint: "X-API-Key if left empty" })}
          {d.authType === "BASIC" && input("authUser", "User name", { required: true })}
          {d.authType !== "NONE" && <div className="col-md-6"><Field label={d.authType === "BASIC" ? "Password" : d.authType === "BEARER" ? "Token" : "Key"} htmlFor="er-secret" required={!c?.hasSecret} hint={c?.hasSecret ? "One is stored. Enter a new one only to replace it." : "Stored encrypted and never shown again."}><input id="er-secret" type="password" autoComplete="new-password" className="form-control form-control-sm" value={d.secret} onChange={(e) => put({ secret: e.target.value })} /></Field></div>}
          {input("itemsPath", "Where the list is in the answer", { hint: "For example data.employees. Empty if the answer is the list." })}
          {input("sinceParam", "Parameter for changes only", { hint: "For example updated_since. Empty: every sync reads everyone." })}
          <div className="col-md-6"><Field label="Read in the background" htmlFor="er-every"><select id="er-every" className="form-select form-select-sm" value={d.everyHours} onChange={(e) => put({ everyHours: Number(e.target.value) })}>{[...new Set([0, 1, 6, 12, 24, 168, d.everyHours ?? 0])].sort((a, b) => a - b).map((h) => <option key={h} value={h}>{h === 0 ? "Only when started by hand" : h === 24 ? "Every day" : h === 168 ? "Every week" : `Every ${h} ${h === 1 ? "hour" : "hours"}`}</option>)}</select></Field></div>
          <div className="col-md-6"><Field label="Pages" htmlFor="er-paging"><select id="er-paging" className="form-select form-select-sm" value={paging.mode} onChange={(e) => put({ paging: { ...paging, mode: e.target.value } })}>{[["NONE", "One answer with everyone"], ["PAGE", "Page number"], ["OFFSET", "Offset"], ["CURSOR", "Cursor"]].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>
          {paging.mode !== "NONE" && ([["param", "Paging parameter"], ["sizeParam", "Page size parameter"], ["size", "Page size"], ...(paging.mode === "CURSOR" ? [["cursorPath", "Where the next cursor is"]] : [])] as Array<["param" | "sizeParam" | "size" | "cursorPath", string]>).map(([k, l]) => (
            <div className="col-md-3" key={k}><Field label={l} htmlFor={`er-p-${k}`}><input id={`er-p-${k}`} type={k === "size" ? "number" : "text"} className="form-control form-control-sm" value={paging[k] ?? ""} onChange={(e) => put({ paging: { ...paging, [k]: k === "size" ? Number(e.target.value) || undefined : e.target.value } })} /></Field></div>
          ))}
        </>}
        {d.transport === "PUSH" && <p className="small text-muted col-12">The other system sends JSON with an API key made under Integrations ({d.purpose === "PAYROLL" ? "Payroll references" : "Staff accounts"} scope).{c ? <> Address: <code className="text-break">{`${API_BASE_URL}/t/${getInstitutionCode()}/erp/v1/connections/${c._id}/commit`}</code></> : " The address is shown here after saving."}</p>}
      </div>
      <h3 className="h6 fw-bold mt-3">Columns</h3>
      <p className="form-text mt-0">Enter the name of each column in the other system{d.transport === "FILE" ? "" : ", or its path such as job.title"}. Columns you leave empty are never read.</p>
      <div className="table-responsive"><table className="table table-sm align-middle small"><thead><tr><th scope="col">FacultyCore field</th><th scope="col">Column there</th>{d.purpose === "HRMS" && <th scope="col">Who decides</th>}</tr></thead>
        <tbody>{fields.map((f) => (
          <tr key={f.key}>
            <td><label htmlFor={`er-m-${f.key}`} className="mb-0">{f.label}{f.required && <span className="text-danger"> *</span>}</label>{f.help && <div className="text-muted">{f.help}</div>}</td>
            <td><input id={`er-m-${f.key}`} maxLength={120} className="form-control form-control-sm" style={{ minWidth: 130 }} value={d.map[f.key] ?? ""} onChange={(e) => put({ map: { ...d.map, [f.key]: e.target.value } })} /></td>
            {d.purpose === "HRMS" && <td>{f.owner && <Pick label={`Who decides ${f.label}`} value={d.owners?.[f.key] ?? f.owner} onChange={(v) => put({ owners: { ...d.owners, [f.key]: v } })} options={f.key === "employmentStatus" ? OWNER.filter(([k]) => k !== "HRMS") : OWNER} />}</td>}
          </tr>
        ))}</tbody></table></div>
      {d.purpose === "HRMS" && <p className="form-text mt-0">Whatever you choose, a value that comes from an approved service record or a verified profile is never overwritten. The difference waits under "To decide".</p>}
      <Field label="Other names for the same thing" htmlFor="er-values" hint="One on each line, as: their value = our code. For example COMP = CSE"><textarea id="er-values" rows={3} className="form-control form-control-sm" value={d.values} onChange={(e) => put({ values: e.target.value })} /></Field>
      {d.purpose === "HRMS" && <div className="form-check"><input id="er-create" type="checkbox" className="form-check-input" checked={Boolean(d.createPeople)} onChange={(e) => put({ createPeople: e.target.checked })} /><label className="form-check-label small" htmlFor="er-create">Create a faculty account for people who are not here yet (needs name, email and department)</label></div>}
    </Modal>
  );
};

const FileImport: React.FC<{ c: ErpConnection | null; onClose: () => void; onDone: () => void }> = ({ c, onClose, onDone }) => {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [p, setP] = useState<ErpPreview | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    setFile(null);
    setP(null);
    setError("");
  }, [c]);
  if (!c) return null;
  const run = async (what: "check" | "import") => {
    if (!file) return;
    setBusy(what);
    setError("");
    try {
      if (what === "check") setP(await erpApi.preview(c._id, file));
      else {
        const r = await erpApi.import(c._id, file);
        toast.addToast(`Import: ${tally(r.counts)}`, r.status === "SUCCESS" ? "success" : "warning");
        onDone();
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy("");
    }
  };
  return (
    <Modal isOpen onClose={onClose} size="lg" title={`Import a file: ${c.name}`} footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button variant="secondary" loading={busy === "check"} disabled={!file || !!busy} onClick={() => run("check")}>Check the file</Button><Button loading={busy === "import"} disabled={!p || !!busy} onClick={() => run("import")}>Import</Button></>}>
      <p className="small">Check the file first; nothing is saved until you import. <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => erpApi.template(c._id).catch((e) => setError(errorText(e)))}>Download an empty file with your columns</button></p>
      <Field label="CSV or Excel file" htmlFor="er-file"><input id="er-file" type="file" accept=".csv,.xlsx" className="form-control form-control-sm" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setP(null); setError(""); }} /></Field>
      {error && <p className="small text-danger" role="alert">{error}</p>}
      {p && <>
        <p className="small fw-semibold" role="status">{tally(p.counts)}</p>
        <div className="table-responsive" style={{ maxHeight: 320 }}><table className="table table-sm small"><thead><tr><th scope="col">Employee</th><th scope="col">Result</th><th scope="col">Changes</th></tr></thead>
          <tbody>{p.rows.filter((r) => r.outcome !== "unchanged").slice(0, 200).map((r, i) => <tr key={i}><td>{r.ref}</td><td>{r.outcome === "failed" ? <span className="text-danger">{r.error}</span> : { created: "Added", updated: "Updated", conflict: "To decide" }[r.outcome] ?? r.outcome}</td><td>{r.changes.map((x, j) => <div key={j}>{human(x.field.replace(/([A-Z])/g, "_$1").toUpperCase())}: {x.from || "empty"} → {x.to}{x.decision === "CONFLICT" ? " (to decide)" : x.decision === "IGNORED" ? " (ignored)" : ""}</div>)}</td></tr>)}</tbody></table></div>
      </>}
    </Modal>
  );
};

const Connections: React.FC<{ overview: ErpOverview; reload: () => void; goto: (t: string) => void }> = ({ overview, reload, goto }) => {
  const toast = useToast();
  const [editing, setEditing] = useState<{ c?: ErpConnection } | null>(null);
  const [importing, setImporting] = useState<ErpConnection | null>(null);
  const [busy, setBusy] = useState("");
  const act = async (key: string, fn: () => Promise<[string, "success" | "warning" | "error"]>) => {
    setBusy(key);
    try {
      const [m, k] = await fn();
      toast.addToast(m, k);
    } catch (e) {
      toast.addToast(errorText(e), "error");
    } finally {
      setBusy("");
      reload();
    }
  };
  const status = (c: ErpConnection, s: string) => {
    if (s === "REVOKED" && !window.confirm(`Revoke "${c.name}"? The stored key is destroyed and the connection cannot be used again. Its history stays.`)) return;
    act(`${s}:${c._id}`, async () => { await erpApi.status(c._id, s); return [`${c.name}: ${s === "ACTIVE" ? "switched on" : s === "DISABLED" ? "switched off" : "revoked"}`, "success"]; });
  };
  return (
    <Section title="Connections" subtitle="The institution's own HRMS, ERP or payroll system. Keys are stored encrypted and never shown." actions={<Button size="sm" onClick={() => setEditing({})}>Add a connection</Button>}>
      {!overview.connections.length ? <Empty icon="bi-hdd-network" text="No connection yet. Ask your HRMS or payroll provider for its address and key, or start with a file." /> : (
        <ul className="list-group list-group-flush">
          {overview.connections.map((c) => (
            <li key={c._id} className="list-group-item py-3">
              <div className="d-flex flex-wrap justify-content-between gap-2">
                <div>
                  <span className="fw-semibold">{c.name}</span> <StatusBadge status={c.status} /> {c.running && <Badge variant="info">Running</Badge>}
                  <div className="small text-muted">{c.purpose === "HRMS" ? "Staff details" : "Payroll references"}{c.provider ? ` from ${c.provider}` : ""} · {TRANSPORT[c.transport].toLowerCase()}{c.everyHours ? ` · every ${c.everyHours} h` : ""}</div>
                  <div className="small">{c.lastSyncAt ? <>Last sync {when(c.lastSyncAt)}{c.lastStatus ? `: ${human(c.lastStatus).toLowerCase()}` : ""}</> : "Never synced"}{c.nextSyncAt ? `; next ${when(c.nextSyncAt)}` : ""}</div>
                  {c.lastError && <div className="small text-danger">{c.lastError}</div>}
                  {c.openConflicts > 0 && <button type="button" className="btn btn-link btn-sm p-0" onClick={() => goto("conflicts")}>{c.openConflicts} {c.openConflicts === 1 ? "difference" : "differences"} to decide</button>}
                </div>
                <div className="d-flex flex-wrap gap-2 align-items-start">
                  {c.transport === "REST" && c.status !== "REVOKED" && <Button size="sm" variant="secondary" loading={busy === `test:${c._id}`} disabled={!!busy} onClick={() => act(`test:${c._id}`, async () => { const r = await erpApi.test(c._id); return [r.message + (r.fieldsMissing?.length ? ` Not found: ${r.fieldsMissing.map((k) => overview.fields[c.purpose].find((f) => f.key === k)?.label ?? k).join(", ")}.` : ""), r.ok ? "success" : "error"]; })}>Test</Button>}
                  {c.transport === "REST" && c.status === "ACTIVE" && <Button size="sm" loading={busy === `sync:${c._id}`} disabled={!!busy || c.running} onClick={() => act(`sync:${c._id}`, async () => { await erpApi.sync(c._id, "FULL"); return ["Sync started", "success"]; })}>Sync now</Button>}
                  {c.status === "ACTIVE" && c.transport !== "PUSH" && <Button size="sm" variant="secondary" onClick={() => setImporting(c)}>Import file</Button>}
                  {c.status !== "REVOKED" && <Button size="sm" variant="secondary" onClick={() => setEditing({ c })}>Edit</Button>}
                  {c.status !== "REVOKED" && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => status(c, c.status === "ACTIVE" ? "DISABLED" : "ACTIVE")}>{c.status === "ACTIVE" ? "Switch off" : "Switch on"}</Button>}
                  {c.status !== "REVOKED" && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => status(c, "REVOKED")}>Revoke</Button>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConnectionEditor target={editing} overview={overview} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      <FileImport c={importing} onClose={() => setImporting(null)} onDone={() => { setImporting(null); reload(); }} />
    </Section>
  );
};

const connectionPick = (o: ErpOverview): Array<[string, string]> => o.connections.map((c) => [c._id, c.name]);

const Runs: React.FC<{ overview: ErpOverview; running: boolean }> = ({ overview, running }) => {
  const toast = useToast();
  const [p, setP] = useState<Params>({ page: 1, limit: 20 });
  const [openId, setOpenId] = useState<string | null>(null);
  const state = usePaged(erpApi.runs, p);
  const { reload } = state;
  const was = useRef(running);
  useEffect(() => {
    if (was.current !== running) reload();
    was.current = running;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
  const open = state.data?.items.find((r) => r._id === openId) ?? null;
  const columns: Column<ErpRun>[] = [
    { key: "at", label: "Started", cell: (r) => <span className="text-nowrap">{when(r.startedAt)}</span> },
    { key: "c", label: "Connection", cell: (r) => <>{r.connectionName}<div className="small text-muted">{{ MANUAL: "By hand", SCHEDULED: "Scheduled", PUSH: "Sent by the other system", FILE: "File", RETRY: "Retry" }[r.trigger] ?? r.trigger} · {r.byName}{r.fileName ? ` · ${r.fileName}` : ""}</div></> },
    { key: "n", label: "Result", cell: (r) => <span className="small">{tally(r.counts)}{r.error && <div className="text-danger">{r.error}</div>}</span> },
    { key: "s", label: "Status", cell: (r) => <StatusBadge status={r.status} /> },
  ];
  const retry = async (r: ErpRun) => {
    try {
      const out = await erpApi.retry(r._id);
      toast.addToast(`Tried again: ${tally(out.counts)}`, out.counts.failed ? "warning" : "success");
      reload();
    } catch (e) {
      toast.addToast(errorText(e), "error");
    }
  };
  return (
    <Section title="Sync history and errors">
      <div className="d-flex flex-wrap gap-2 p-3 border-bottom">
        <Pick label="Connection" all="Every connection" value={String(p.connectionId ?? "")} onChange={(v) => setP((x) => ({ ...x, connectionId: v, page: 1 }))} options={connectionPick(overview)} />
        <Pick label="Status" all="Every result" value={String(p.status ?? "")} onChange={(v) => setP((x) => ({ ...x, status: v, page: 1 }))} options={[["SUCCESS", "Finished"], ["PARTIAL", "Some rows failed"], ["FAILED", "Failed"], ["RUNNING", "Running"]]} />
        <Button size="sm" variant="secondary" onClick={reload}>Refresh</Button>
      </div>
      <DataTable columns={columns} state={state} params={p} setParams={setP} empty="Nothing has been synced yet." icon="bi-arrow-repeat" actions={(r) => <>{r.retryable && <Button size="sm" variant="secondary" onClick={() => retry(r)}>Try failed rows again</Button>} {r.failedRows.length > 0 && <Button size="sm" variant="ghost" onClick={() => setOpenId(r._id)}>Errors</Button>}</>} />
      <Modal isOpen={!!open} onClose={() => setOpenId(null)} size="lg" title="Rows that failed">
        {open && <div className="table-responsive"><table className="table table-sm small"><thead><tr><th scope="col">Employee</th><th scope="col">Problem</th><th scope="col">Tries</th><th scope="col">Solved</th></tr></thead><tbody>{open.failedRows.map((f, i) => <tr key={i}><td>{f.ref}</td><td>{f.error}</td><td>{f.attempts}</td><td>{f.resolvedAt ? when(f.resolvedAt) : "No"}</td></tr>)}</tbody></table></div>}
      </Modal>
    </Section>
  );
};

const Conflicts: React.FC<{ overview: ErpOverview; onChanged: () => void }> = ({ overview, onChanged }) => {
  const toast = useToast();
  const [p, setP] = useState<Params>({ page: 1, limit: 20, status: "OPEN" });
  const [deciding, setDeciding] = useState<ErpConflict | null>(null);
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const state = usePaged(erpApi.conflicts, p);
  const columns: Column<ErpConflict>[] = [
    { key: "who", label: "Faculty member", cell: (c) => <>{c.facultyName}<div className="small text-muted">{c.employeeId} · {c.connectionName}</div></> },
    { key: "f", label: "Field", cell: (c) => <>{c.label}<div className="small text-muted">{c.reason === "VERIFIED" ? "Approved here" : "You asked to decide"}</div></> },
    { key: "here", label: "Here", cell: (c) => c.current || "Empty" },
    { key: "there", label: "In the other system", cell: (c) => <>{c.incoming}{c.effectiveDate && <div className="small text-muted">from {fmtDate(c.effectiveDate)}</div>}</> },
  ];
  const decide = async (c: ErpConflict, action: "ACCEPT" | "KEEP") => {
    setError("");
    try {
      await erpApi.resolve(c._id, { action, ...(action === "ACCEPT" && date ? { effectiveDate: date } : {}), ...(note ? { note } : {}) });
      toast.addToast(action === "ACCEPT" ? "Accepted" : "Kept as it is here", "success");
      setDeciding(null);
      state.reload();
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Section title="To decide" subtitle="The other system has a different value. Nothing changes until you decide; each difference is listed once, however often it is sent.">
      <div className="d-flex flex-wrap gap-2 p-3 border-bottom">
        <SearchBox label="Name or employee ID" value={String(p.search ?? "")} onChange={(v) => setP((x) => ({ ...x, search: v, page: 1 }))} />
        <Pick label="Connection" all="Every connection" value={String(p.connectionId ?? "")} onChange={(v) => setP((x) => ({ ...x, connectionId: v, page: 1 }))} options={connectionPick(overview)} />
        <Pick label="Status" value={String(p.status)} onChange={(v) => setP((x) => ({ ...x, status: v, page: 1 }))} options={[["OPEN", "Open"], ["ACCEPTED", "Accepted"], ["KEPT", "Kept"], ["WITHDRAWN", "No longer different"]]} />
      </div>
      <DataTable columns={columns} state={state} params={p} setParams={setP} empty="Nothing to decide." icon="bi-check2-circle" actions={(c) => p.status === "OPEN" && <Button size="sm" variant="secondary" aria-label={`Decide ${c.label} of ${c.facultyName}`} onClick={() => { setDeciding(c); setDate(c.effectiveDate?.slice(0, 10) ?? ""); setNote(""); setError(""); }}>Decide</Button>} />
      <Modal isOpen={!!deciding} onClose={() => setDeciding(null)} title={deciding ? `${deciding.label}: ${deciding.facultyName}` : ""} footer={deciding && <><Button variant="secondary" onClick={() => decide(deciding, "KEEP")}>Keep ours</Button><Button disabled={!!deciding.blocked || (deciding.needsDate && !date)} onClick={() => decide(deciding, "ACCEPT")}>Accept theirs</Button></>}>
        {deciding && <>
          <p className="small">Here: <strong>{deciding.current || "empty"}</strong>. In {deciding.connectionName}: <strong>{deciding.incoming}</strong>.</p>
          {deciding.blocked && <p className="small alert alert-warning py-2">{deciding.blocked}</p>}
          {deciding.needsDate && !deciding.blocked && <Field label="Takes effect on" htmlFor="ec-date" required hint="Accepting adds a service record with this date to the person's history."><input id="ec-date" type="date" className="form-control form-control-sm" value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
          <Field label="Note" htmlFor="ec-note"><input id="ec-note" maxLength={500} className="form-control form-control-sm" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          {error && <p className="small text-danger" role="alert">{error}</p>}
        </>}
      </Modal>
    </Section>
  );
};

const Payroll: React.FC = () => {
  const [p, setP] = useState<Params>({ page: 1, limit: 20 });
  const state = usePaged(erpApi.payroll, p);
  const text = (key: keyof PayrollRef, label: string): Column<PayrollRef> => ({ key, label, cell: (r) => String(r[key] ?? "—") });
  return (
    <Section title="Payroll references" subtitle="References into the payroll system, never amounts, bank or tax details. Opening this list is recorded in the audit log.">
      <div className="p-3 border-bottom d-flex"><SearchBox label="Name or employee ID" value={String(p.search ?? "")} onChange={(v) => setP((x) => ({ ...x, search: v, page: 1 }))} /></div>
      <DataTable columns={[{ key: "who", label: "Faculty member", cell: (r) => <>{r.facultyName}<div className="small text-muted">{r.employeeId}</div></> }, text("payrollReference", "Reference"), text("payGrade", "Grade"), text("employmentCategory", "Category"), text("payrollStatus", "Status"), { key: "d", label: "Designation from", cell: (r) => fmtDate(r.designationEffectiveDate) }, text("reconciliationReference", "Reconciliation")]} state={state} params={p} setParams={setP} empty="No payroll references yet." icon="bi-receipt" actions={() => null} />
    </Section>
  );
};

export const ErpTab: React.FC = () => {
  const [o, setO] = useState<ErpOverview | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("connections");
  const load = useCallback(() => erpApi.list().then((x) => { setO(x); setError(""); }, (e) => setError(errorText(e))), []);
  useEffect(() => {
    load();
  }, [load]);
  const running = Boolean(o?.connections.some((c) => c.running));
  useEffect(() => {
    if (!running) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [running, load]);
  if (error) return <Empty icon="bi-exclamation-triangle" text={error} />;
  if (!o) return <p className="text-muted" role="status">Loading…</p>;
  const waiting = o.connections.reduce((n, c) => n + c.openConflicts, 0);
  return (
    <>
      <Tabs tabs={[{ id: "connections", label: "Connections" }, { id: "runs", label: "Sync history" }, { id: "conflicts", label: "To decide", badge: waiting || undefined }, { id: "payroll", label: "Payroll references" }]} activeTab={tab} onChange={setTab} aria-label="ERP and HRMS sections" />
      <div className="mt-3">
        {tab === "connections" && <Connections overview={o} reload={load} goto={setTab} />}
        {tab === "runs" && <Runs overview={o} running={running} />}
        {tab === "conflicts" && <Conflicts overview={o} onChanged={load} />}
        {tab === "payroll" && <Payroll />}
      </div>
    </>
  );
};
