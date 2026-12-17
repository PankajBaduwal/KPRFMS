import React, { useCallback, useEffect, useState } from "react";
import { Badge, Button, useToast } from "../../components";
import {
  apiKeysApi,
  integrationsApi,
  when,
  type ApiKeyRecord,
  type ApiKeyScope,
  type Integration,
  type IntegrationUpdate,
  type QsResult,
} from "../../services/governance.service";
import { Empty, Field, Section, errorText } from "../setup/shared";

const KIND_LABELS = {
  PUBLIC: "Public source",
  LICENSED_API: "Needs your licence",
  LICENSED_FILE: "Licensed file import",
} as const;

const ProviderCard: React.FC<{
  item: Integration;
  onSaved: (i: Integration) => void;
  onReload: () => void;
}> = ({ item, onSaved, onReload }) => {
  const toast = useToast();
  const [form, setForm] = useState<IntegrationUpdate & { apiKey: string }>({
    enabled: item.enabled,
    apiKey: "",
    licenceReference: item.licenceReference ?? "",
    licenceExpires: item.licenceExpires?.slice(0, 10) ?? "",
    dailyLimit: item.dailyLimit,
    autoSyncDays: item.autoSyncDays,
  });
  const [busy, setBusy] = useState("");
  const id = item.provider.toLowerCase();

  const save = async (patch: Partial<IntegrationUpdate> = {}) => {
    setBusy("save");
    try {
      const body: IntegrationUpdate = {
        enabled: form.enabled,
        licenceReference: form.licenceReference,
        licenceExpires: form.licenceExpires || null,
        dailyLimit: Number(form.dailyLimit) || 0,
        ...(item.kind === "LICENSED_API"
          ? { autoSyncDays: Number(form.autoSyncDays) || 0 }
          : {}),
        ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
        ...patch,
      };
      const saved = await integrationsApi.update(item.provider, body);
      setForm((f) => ({ ...f, apiKey: "", enabled: saved.enabled }));
      onSaved(saved);
      toast.addToast(`${item.label} saved`, "success");
    } catch (e) {
      toast.addToast(errorText(e), "error");
    } finally {
      setBusy("");
    }
  };

  const sync = async () => {
    setBusy("sync");
    try {
      const r = await integrationsApi.sync(item.provider as "SCOPUS" | "WOS");
      toast.addToast(
        r.summary,
        r.failed.length || r.stopped ? "warning" : "success",
      );
      onReload();
    } catch (e) {
      toast.addToast(errorText(e), "error");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="col-lg-6">
      <div className="card h-100">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-start gap-2">
            <div>
              <h3 className="h6 mb-1">{item.label}</h3>
              <div className="small text-muted">{item.use}</div>
            </div>
            <Badge variant={item.enabled ? "success" : "neutral"}>
              {item.enabled ? "On" : "Off"}
            </Badge>
          </div>
          <div className="small mt-2">
            <span className="badge text-bg-light border me-2">
              {KIND_LABELS[item.kind]}
            </span>
            {item.usedToday > 0 && (
              <span className="text-muted">
                {item.usedToday} call{item.usedToday === 1 ? "" : "s"} today
                {item.dailyLimit ? ` of ${item.dailyLimit}` : ""}
              </span>
            )}
          </div>
          <div className="form-check form-switch mt-3">
            <input
              id={`${id}-on`}
              className="form-check-input"
              type="checkbox"
              role="switch"
              checked={form.enabled}
              onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            />
            <label className="form-check-label" htmlFor={`${id}-on`}>
              Use {item.label}
            </label>
          </div>
          {item.needsKey && (
            <Field
              label="API key"
              htmlFor={`${id}-key`}
              hint={
                item.hasKey
                  ? `Stored key ${item.keyHint}. It is never shown again; enter a new one only to replace it.`
                  : "Your institution’s own key from its licence. It is stored sealed and never shown again."
              }
            >
              <input
                id={`${id}-key`}
                type="password"
                autoComplete="off"
                className="form-control form-control-sm"
                value={form.apiKey}
                onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
              />
            </Field>
          )}
          {item.kind !== "PUBLIC" && (
            <div className="row g-2">
              <div className="col-sm-7">
                <Field label="Licence reference" htmlFor={`${id}-lic`}>
                  <input
                    id={`${id}-lic`}
                    className="form-control form-control-sm"
                    value={form.licenceReference ?? ""}
                    onChange={(e) =>
                      setForm({ ...form, licenceReference: e.target.value })
                    }
                  />
                </Field>
              </div>
              <div className="col-sm-5">
                <Field label="Licence ends" htmlFor={`${id}-exp`}>
                  <input
                    id={`${id}-exp`}
                    type="date"
                    className="form-control form-control-sm"
                    value={form.licenceExpires ?? ""}
                    onChange={(e) =>
                      setForm({ ...form, licenceExpires: e.target.value })
                    }
                  />
                </Field>
              </div>
            </div>
          )}
          <div className="row g-2">
            <div className="col-sm-6">
              <Field
                label="Calls allowed per day"
                htmlFor={`${id}-limit`}
                hint="0 sets no limit here; your licence may still have one."
              >
                <input
                  id={`${id}-limit`}
                  type="number"
                  min={0}
                  className="form-control form-control-sm"
                  value={form.dailyLimit}
                  onChange={(e) =>
                    setForm({ ...form, dailyLimit: Number(e.target.value) })
                  }
                />
              </Field>
            </div>
            {item.kind === "LICENSED_API" && (
              <div className="col-sm-6">
                <Field
                  label="Sync automatically every (days)"
                  htmlFor={`${id}-auto`}
                  hint="0: only when you run it."
                >
                  <input
                    id={`${id}-auto`}
                    type="number"
                    min={0}
                    max={365}
                    className="form-control form-control-sm"
                    value={form.autoSyncDays}
                    onChange={(e) =>
                      setForm({ ...form, autoSyncDays: Number(e.target.value) })
                    }
                  />
                </Field>
              </div>
            )}
          </div>
          {(item.lastSyncAt || item.lastError) && (
            <div className="small mb-2">
              {item.lastSyncAt && (
                <div>
                  Last run {when(item.lastSyncAt)}: {item.lastSyncSummary}
                </div>
              )}
              {item.lastError && (
                <div className="text-danger">
                  Last problem: {item.lastError}
                </div>
              )}
            </div>
          )}
          <div className="d-flex flex-wrap gap-2">
            <Button size="sm" loading={busy === "save"} onClick={() => save()}>
              Save
            </Button>
            {item.kind === "LICENSED_API" && (
              <Button
                size="sm"
                variant="outline"
                loading={busy === "sync"}
                disabled={!item.enabled || !item.hasKey}
                onClick={sync}
              >
                Sync now
              </Button>
            )}
            {item.hasKey && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  window.confirm(
                    `Remove the stored ${item.label} key? The source is switched off too.`,
                  ) && save({ enabled: false, clearApiKey: true })
                }
              >
                Remove key
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const QsImport: React.FC<{ enabled: boolean; onDone: () => void }> = ({
  enabled,
  onDone,
}) => {
  const toast = useToast();
  const [edition, setEdition] = useState(new Date().getFullYear() + 1);
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState<QsResult | null>(null);
  const [busy, setBusy] = useState(false);

  const read = async (apply: boolean) => {
    setBusy(true);
    try {
      const r = await integrationsApi.importQs(edition, csv, apply);
      setResult(r);
      if (apply) {
        toast.addToast(
          `QS ${edition}: ${r.matched.length} partner institutions updated`,
          "success",
        );
        onDone();
      }
    } catch (e) {
      toast.addToast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title="Import QS rankings"
      subtitle="From your institution's licensed QS export, saved as CSV with columns for institution name and rank (or band such as 601-650). Rows are matched to partner institutions by name or alias; earlier editions are kept."
    >
      <div className="p-3">
        {!enabled && (
          <p className="small text-warning-emphasis">
            Switch on QS above before importing.
          </p>
        )}
        <div className="row g-2 align-items-end">
          <div className="col-sm-3">
            <Field label="Edition" htmlFor="qs-edition">
              <input
                id="qs-edition"
                type="number"
                min={2004}
                max={2100}
                className="form-control form-control-sm"
                value={edition}
                onChange={(e) => setEdition(Number(e.target.value))}
              />
            </Field>
          </div>
          <div className="col-sm-6">
            <Field label="CSV file" htmlFor="qs-file">
              <input
                id="qs-file"
                type="file"
                accept=".csv,text/csv"
                className="form-control form-control-sm"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  setResult(null);
                  if (!f) return;
                  if (f.size > 2_000_000) {
                    toast.addToast(
                      "The file is over 2 MB. Split it and import the parts.",
                      "error",
                    );
                    return;
                  }
                  setFileName(f.name);
                  setCsv(await f.text());
                }}
              />
            </Field>
          </div>
          <div className="col-sm-3 d-flex gap-2 mb-3">
            <Button
              size="sm"
              variant="outline"
              disabled={!enabled || !csv}
              loading={busy && !result}
              onClick={() => read(false)}
            >
              Check file
            </Button>
          </div>
        </div>
        {result && (
          <div>
            <p className="small mb-2" role="status">
              {fileName}: {result.rows} rows. {result.matched.length} match
              partner institutions, {result.unmatched} do not,{" "}
              {result.problems.length} have problems.
              {result.applied && (
                <strong className="text-success"> Imported.</strong>
              )}
            </p>
            {result.matched.length > 0 && (
              <div className="table-responsive" style={{ maxHeight: 280 }}>
                <table className="table table-sm">
                  <thead>
                    <tr>
                      <th scope="col">Partner institution</th>
                      <th scope="col">In the file as</th>
                      <th scope="col">{result.edition}</th>
                      <th scope="col">Replaces</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.matched.map((m) => (
                      <tr key={m.partnerId}>
                        <td>{m.partner}</td>
                        <td className="small">{m.sourceName}</td>
                        <td>{m.rank ?? m.band}</td>
                        <td className="small text-muted">
                          {m.previous ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {result.problems.length > 0 && (
              <ul className="small text-danger">
                {result.problems.slice(0, 20).map((p) => (
                  <li key={`${p.row}-${p.name}`}>
                    Row {p.row} ({p.name}): {p.problem}
                  </li>
                ))}
              </ul>
            )}
            {!result.applied && result.matched.length > 0 && (
              <Button size="sm" loading={busy} onClick={() => read(true)}>
                Import {result.matched.length} ranking
                {result.matched.length === 1 ? "" : "s"}
              </Button>
            )}
          </div>
        )}
      </div>
    </Section>
  );
};

const SCOPE_LABELS: Record<ApiKeyScope, string> = {
  STAFF: "Staff accounts",
  WORKLOAD: "Teaching workload",
  FEEDBACK: "Student feedback scores",
  RECORDS: "Research and event records",
  PAYROLL: "Payroll references",
};

/** Keys an ERP or HRMS uses to send data in; each key is shown once and acts with its creator's rights */
const ApiKeys: React.FC = () => {
  const toast = useToast();
  const [keys, setKeys] = useState<ApiKeyRecord[] | null>(null);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<ApiKeyScope[]>([]);
  const [days, setDays] = useState("365");
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    apiKeysApi.list().then(setKeys, (e) => setError(errorText(e)));
  }, []);
  useEffect(load, [load]);

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await apiKeysApi.create({
        name: name.trim(),
        scopes,
        expiresInDays: days ? Number(days) : undefined,
      });
      setShown(r.key);
      setName("");
      setScopes([]);
      load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (k: ApiKeyRecord) => {
    try {
      await apiKeysApi.revoke(k._id);
      toast.addToast(`Key "${k.name}" revoked`, "info");
      load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Section
      title="ERP / HRMS API keys"
      subtitle="Let your ERP or HRMS send staff, workload, feedback scores or records in directly, using the same columns as the Excel templates. A key acts with your rights and no more, stops working if you lose them, and every call is recorded in the audit log."
    >
      <div className="p-3">
        {shown && (
          <div className="alert alert-warning" role="status">
            <strong>Copy this key now; it will not be shown again.</strong>
            <code className="d-block my-2 text-break user-select-all">{shown}</code>
            <span className="small">
              Send it in the <code>X-API-Key</code> header to <code>/api/t/&lt;your institution&gt;/erp/v1/…</code>.
            </span>
            <div className="mt-2">
              <Button size="sm" variant="ghost" onClick={() => navigator.clipboard?.writeText(shown)}>
                Copy
              </Button>{" "}
              <Button size="sm" variant="ghost" onClick={() => setShown(null)}>
                I have saved it
              </Button>
            </div>
          </div>
        )}
        <div className="row g-2 align-items-end">
          <div className="col-md-4">
            <Field label="Name" htmlFor="ak-name" hint="Which system uses it, e.g. Campus ERP.">
              <input id="ak-name" className="form-control form-control-sm" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
          <div className="col-md-5">
            <fieldset className="mb-3">
              <legend className="form-label small fw-semibold mb-1">May send</legend>
              {(Object.keys(SCOPE_LABELS) as ApiKeyScope[]).map((s) => (
                <div className="form-check form-check-inline" key={s}>
                  <input
                    id={`ak-${s}`}
                    className="form-check-input"
                    type="checkbox"
                    checked={scopes.includes(s)}
                    onChange={(e) => setScopes((x) => (e.target.checked ? [...x, s] : x.filter((y) => y !== s)))}
                  />
                  <label className="form-check-label small" htmlFor={`ak-${s}`}>
                    {SCOPE_LABELS[s]}
                  </label>
                </div>
              ))}
            </fieldset>
          </div>
          <div className="col-md-2">
            <Field label="Expires after" htmlFor="ak-days">
              <select id="ak-days" className="form-select form-select-sm" value={days} onChange={(e) => setDays(e.target.value)}>
                <option value="90">90 days</option>
                <option value="365">1 year</option>
                <option value="730">2 years</option>
                <option value="">Never</option>
              </select>
            </Field>
          </div>
          <div className="col-md-1 mb-3">
            <Button size="sm" disabled={name.trim().length < 2 || !scopes.length} loading={busy} onClick={create}>
              Create
            </Button>
          </div>
        </div>
        {error && (
          <p className="text-danger small" role="alert">
            {error}
          </p>
        )}
        {keys && !keys.length && <p className="small text-muted mb-0">No keys yet.</p>}
        {keys && keys.length > 0 && (
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Key starts</th>
                  <th scope="col">May send</th>
                  <th scope="col">Last used</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => {
                  const expired = k.expiresAt && new Date(k.expiresAt) < new Date();
                  return (
                    <tr key={k._id}>
                      <td>
                        {k.name}
                        <span className="d-block small text-muted">by {k.createdByName ?? "—"}, {when(k.createdAt)}</span>
                      </td>
                      <td><code>{k.prefix}…</code></td>
                      <td className="small">{k.scopes.map((s) => SCOPE_LABELS[s]).join(", ")}</td>
                      <td className="small">{k.lastUsedAt ? `${when(k.lastUsedAt)} (${k.useCount} calls)` : "Never"}</td>
                      <td>
                        {k.revokedAt ? <Badge variant="neutral">Revoked</Badge> : expired ? <Badge variant="warning">Expired</Badge> : <Badge variant="success">Active</Badge>}
                      </td>
                      <td className="text-end">
                        {!k.revokedAt && (
                          <Button size="sm" variant="ghost" onClick={() => revoke(k)} aria-label={`Revoke key ${k.name}`}>
                            Revoke
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Section>
  );
};

export const IntegrationsTab: React.FC = () => {
  const [items, setItems] = useState<Integration[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(
    () => integrationsApi.list().then(setItems, (e) => setError(errorText(e))),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);
  if (error) return <Empty icon="bi-plug" text={error} />;
  if (!items) return <p className="text-muted">Loading…</p>;
  const groups: Array<[string, Integration[]]> = [
    ["Public scholarly sources", items.filter((i) => i.kind === "PUBLIC")],
    ["Licensed sources", items.filter((i) => i.kind !== "PUBLIC")],
  ];
  return (
    <>
      {groups.map(([title, list]) => (
        <Section
          key={title}
          title={title}
          subtitle={
            title.startsWith("Public")
              ? "Free registries used when faculty look up a DOI, an ORCID record or a partner institution. Only the search text is sent."
              : "Scopus and Web of Science need your institution’s own licence and key; their figures are kept separately and never added together. Entering figures by hand with proof always stays available."
          }
        >
          <div className="row g-3 p-3">
            {list.map((i) => (
              <ProviderCard
                key={i.provider}
                item={i}
                onSaved={(s) =>
                  setItems(
                    (cur) =>
                      cur?.map((x) => (x.provider === s.provider ? s : x)) ??
                      null,
                  )
                }
                onReload={load}
              />
            ))}
          </div>
        </Section>
      ))}
      <QsImport
        enabled={items.find((i) => i.provider === "QS")?.enabled ?? false}
        onDone={load}
      />
      <ApiKeys />
    </>
  );
};
