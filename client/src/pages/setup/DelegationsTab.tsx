import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Modal, useToast } from "../../components";
import {
  DELEGABLE_RECORD_TYPES,
  RECORD_TYPE_LABELS,
  foundationsService,
  listDepartments,
  type DelegableRecordType,
  type Delegation,
  type DelegationCandidate,
  type DeptRef,
} from "../../services/foundations.service";
import { Empty, Field, Section, errorText, fmtDate, isoDay } from "./shared";

const STATE_VARIANT = {
  ACTIVE: "success",
  SCHEDULED: "info",
  EXPIRED: "neutral",
  REVOKED: "danger",
} as const;

interface Props {
  role: string;
  departmentId?: string;
}

/** Leadership lets a named faculty member verify submitted records for a limited time. */
export const DelegationsTab: React.FC<Props> = ({ role, departmentId }) => {
  const { addToast } = useToast();
  const [rows, setRows] = useState<Delegation[]>([]);
  const [filter, setFilter] = useState<
    "ALL" | "ACTIVE" | "EXPIRED" | "REVOKED"
  >("ACTIVE");
  const [loading, setLoading] = useState(true);
  const [policy, setPolicy] = useState<{
    allowHodDelegation: boolean;
    maxDays: number;
  } | null>(null);
  const [departments, setDepartments] = useState<DeptRef[]>([]);
  const [grantOpen, setGrantOpen] = useState(false);
  const [revoking, setRevoking] = useState<Delegation | null>(null);
  const isHod = role === "HOD";
  const canEditPolicy = role === "ADMIN" || role === "PRINCIPAL";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await foundationsService.delegations(filter));
    } catch (e) {
      addToast(errorText(e), "error");
    } finally {
      setLoading(false);
    }
  }, [filter, addToast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    foundationsService
      .delegationPolicy()
      .then(setPolicy)
      .catch(() => undefined);
    listDepartments()
      .then(setDepartments)
      .catch(() => undefined);
  }, []);

  const hodBlocked = isHod && policy && !policy.allowHodDelegation;

  return (
    <>
      <Section
        title="Delegated verification"
        subtitle="Let a faculty member verify submitted research and activity records for a limited time, for example while you are away. Leave, attendance and appraisals are never delegated. Every decision they make is recorded under this delegation."
        actions={
          <Button
            size="sm"
            icon={<i className="bi bi-person-plus" />}
            onClick={() => setGrantOpen(true)}
            disabled={!!hodBlocked}
          >
            Delegate verification
          </Button>
        }
      >
        {hodBlocked && (
          <div className="alert alert-warning m-3 mb-0 small">
            Your institution does not allow HODs to delegate verification. Ask
            the Dean or Principal.
          </div>
        )}
        <div
          className="d-flex gap-2 px-3 pt-3"
          role="group"
          aria-label="Filter delegations"
        >
          {(["ACTIVE", "EXPIRED", "REVOKED", "ALL"] as const).map((f) => (
            <button
              key={f}
              type="button"
              className={`btn btn-sm ${filter === f ? "btn-primary" : "btn-outline-secondary"}`}
              onClick={() => setFilter(f)}
              aria-pressed={filter === f}
            >
              {f === "ALL"
                ? "All"
                : f === "ACTIVE"
                  ? "In force"
                  : f.charAt(0) + f.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
        {loading ? (
          <div className="p-4 text-muted small">Loading…</div>
        ) : rows.length === 0 ? (
          <Empty
            icon="bi-person-check"
            text={
              filter === "ACTIVE"
                ? "Nobody is verifying records on your behalf right now."
                : "No delegations here."
            }
          />
        ) : (
          <div className="table-responsive p-3">
            <table className="table table-sm table-hover align-middle mb-0">
              <thead>
                <tr className="small text-muted">
                  <th>Delegate</th>
                  <th>Departments</th>
                  <th>May verify</th>
                  <th>Period</th>
                  <th>Granted by</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d._id}>
                    <td>
                      <div className="fw-semibold">{d.delegateName}</div>
                      <div className="small text-muted">
                        {d.delegateEmployeeId}
                      </div>
                    </td>
                    <td className="small">
                      {d.departmentIds.map((x) => x.code).join(", ")}
                    </td>
                    <td className="small">
                      {d.capability === "ACCREDITATION_REPORTS" ? (
                        <span>
                          Accreditation coordinator (prepares and exports
                          reports; does not verify)
                        </span>
                      ) : d.recordTypes.length ? (
                        d.recordTypes
                          .map((t) => RECORD_TYPE_LABELS[t])
                          .join(", ")
                      ) : (
                        "All research and activity records"
                      )}
                    </td>
                    <td className="small text-nowrap">
                      {fmtDate(d.startsAt)} – {fmtDate(d.endsAt)}
                    </td>
                    <td className="small">
                      {d.grantedByName}
                      <div className="text-muted" title={d.reason}>
                        {d.reason.length > 40
                          ? `${d.reason.slice(0, 40)}…`
                          : d.reason}
                      </div>
                    </td>
                    <td>
                      <Badge variant={STATE_VARIANT[d.state]}>
                        {d.state === "ACTIVE"
                          ? "In force"
                          : d.state.charAt(0) + d.state.slice(1).toLowerCase()}
                      </Badge>
                      {d.state === "REVOKED" && d.revokedByName && (
                        <div className="small text-muted">
                          by {d.revokedByName}
                        </div>
                      )}
                    </td>
                    <td className="text-end">
                      {(d.state === "ACTIVE" || d.state === "SCHEDULED") && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setRevoking(d)}
                        >
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {policy && (role === "ADMIN" || role === "PRINCIPAL") && (
        <PolicyCard
          policy={policy}
          editable={canEditPolicy}
          onSaved={setPolicy}
        />
      )}

      {grantOpen && (
        <GrantModal
          departments={
            isHod
              ? departments.filter((d) => d._id === departmentId)
              : departments
          }
          lockDepartment={isHod}
          maxDays={policy?.maxDays ?? 180}
          onClose={() => setGrantOpen(false)}
          onGranted={() => {
            setGrantOpen(false);
            setFilter("ACTIVE");
            void load();
          }}
        />
      )}
      {revoking && (
        <RevokeModal
          delegation={revoking}
          onClose={() => setRevoking(null)}
          onDone={() => {
            setRevoking(null);
            void load();
          }}
        />
      )}
    </>
  );
};

const PolicyCard: React.FC<{
  policy: { allowHodDelegation: boolean; maxDays: number };
  editable: boolean;
  onSaved: (p: { allowHodDelegation: boolean; maxDays: number }) => void;
}> = ({ policy, editable, onSaved }) => {
  const { addToast } = useToast();
  const [form, setForm] = useState(policy);
  const [saving, setSaving] = useState(false);
  const dirty =
    form.allowHodDelegation !== policy.allowHodDelegation ||
    form.maxDays !== policy.maxDays;
  return (
    <Section
      title="Delegation policy"
      subtitle="Applies to the whole institution. The Dean, Principal and Administrator can always delegate."
    >
      <div className="p-3">
        <div className="form-check form-switch mb-3">
          <input
            id="pol-hod"
            className="form-check-input"
            type="checkbox"
            role="switch"
            checked={form.allowHodDelegation}
            disabled={!editable}
            onChange={(e) =>
              setForm({ ...form, allowHodDelegation: e.target.checked })
            }
          />
          <label className="form-check-label" htmlFor="pol-hod">
            HODs may delegate verification for their own department
          </label>
        </div>
        <Field label="Longest delegation (days)" htmlFor="pol-days">
          <input
            id="pol-days"
            type="number"
            min={1}
            max={730}
            className="form-control form-control-sm"
            style={{ maxWidth: 140 }}
            value={form.maxDays}
            disabled={!editable}
            onChange={(e) =>
              setForm({ ...form, maxDays: Number(e.target.value) })
            }
          />
        </Field>
        {editable && (
          <Button
            size="sm"
            disabled={!dirty || form.maxDays < 1 || form.maxDays > 730}
            loading={saving}
            onClick={async () => {
              setSaving(true);
              try {
                onSaved(await foundationsService.saveDelegationPolicy(form));
                addToast("Delegation policy saved.", "success");
              } catch (e) {
                addToast(errorText(e), "error");
              } finally {
                setSaving(false);
              }
            }}
          >
            Save policy
          </Button>
        )}
      </div>
    </Section>
  );
};

const GrantModal: React.FC<{
  departments: DeptRef[];
  lockDepartment: boolean;
  maxDays: number;
  onClose: () => void;
  onGranted: () => void;
}> = ({ departments, lockDepartment, maxDays, onClose, onGranted }) => {
  const { addToast } = useToast();
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<DelegationCandidate[]>([]);
  const [delegate, setDelegate] = useState<DelegationCandidate | null>(null);
  const [deptIds, setDeptIds] = useState<string[]>(
    lockDepartment && departments[0] ? [departments[0]._id] : [],
  );
  const [allTypes, setAllTypes] = useState(true);
  const [coordinator, setCoordinator] = useState(false);
  const [types, setTypes] = useState<DelegableRecordType[]>(["PUBLICATION"]);
  const today = isoDay(new Date());
  const [startsAt, setStartsAt] = useState(today);
  const [endsAt, setEndsAt] = useState(
    isoDay(new Date(Date.now() + 14 * 86400000)),
  );
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      foundationsService
        .delegationCandidates(search)
        .then(setCandidates)
        .catch(() => setCandidates([]));
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const latestEnd = useMemo(
    () =>
      isoDay(
        new Date(
          new Date(`${startsAt}T00:00:00`).getTime() + maxDays * 86400000,
        ),
      ),
    [startsAt, maxDays],
  );
  const valid =
    delegate &&
    deptIds.length > 0 &&
    (coordinator || allTypes || types.length > 0) &&
    endsAt > startsAt &&
    endsAt <= latestEnd &&
    reason.trim().length >= 5;

  const submit = async () => {
    if (!delegate) return;
    setSaving(true);
    try {
      const startNow = startsAt === today;
      await foundationsService.grantDelegation({
        delegateUserId: delegate._id,
        departmentIds: deptIds,
        recordTypes: allTypes || coordinator ? [] : types,
        capability: coordinator ? "ACCREDITATION_REPORTS" : "VERIFY_RECORDS",
        startsAt: startNow
          ? undefined
          : new Date(`${startsAt}T00:00:00`).toISOString(),
        endsAt: new Date(`${endsAt}T23:59:59`).toISOString(),
        reason: reason.trim(),
      });
      addToast(
        `${delegate.name} can now ${coordinator ? "prepare accreditation reports" : "verify records"} until ${new Date(`${endsAt}T00:00:00`).toLocaleDateString()}.`,
        "success",
      );
      onGranted();
    } catch (e) {
      addToast(errorText(e), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={
        coordinator
          ? "Name an accreditation coordinator"
          : "Delegate verification"
      }
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!valid} loading={saving}>
            {coordinator ? "Name coordinator" : "Delegate"}
          </Button>
        </>
      }
    >
      <Field
        label="Faculty member"
        htmlFor="dg-search"
        hint="Only active faculty members can receive a delegation."
        required
      >
        {delegate ? (
          <div className="d-flex align-items-center justify-content-between border rounded px-3 py-2">
            <span>
              <strong>{delegate.name}</strong>{" "}
              <span className="text-muted small">
                {delegate.employeeId} · {delegate.departmentId?.code}
              </span>
            </span>
            <Button size="sm" variant="ghost" onClick={() => setDelegate(null)}>
              Change
            </Button>
          </div>
        ) : (
          <>
            <input
              id="dg-search"
              className="form-control"
              placeholder="Search by name, employee ID or email"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoComplete="off"
            />
            <div
              className="list-group mt-1"
              style={{ maxHeight: 200, overflowY: "auto" }}
            >
              {candidates.map((c) => (
                <button
                  key={c._id}
                  type="button"
                  className="list-group-item list-group-item-action small"
                  onClick={() => setDelegate(c)}
                >
                  <strong>{c.name}</strong>{" "}
                  <span className="text-muted">
                    {c.employeeId} · {c.departmentId?.code} · {c.designation}
                  </span>
                </button>
              ))}
              {candidates.length === 0 && (
                <div className="small text-muted px-1 py-2">
                  No matching faculty.
                </div>
              )}
            </div>
          </>
        )}
      </Field>

      <Field
        label="Departments"
        required
        hint={
          lockDepartment
            ? "As HOD you can delegate for your own department only."
            : undefined
        }
      >
        <div className="d-flex flex-wrap gap-2">
          {departments.map((d) => {
            const on = deptIds.includes(d._id);
            return (
              <button
                key={d._id}
                type="button"
                className={`btn btn-sm ${on ? "btn-primary" : "btn-outline-secondary"}`}
                aria-pressed={on}
                disabled={lockDepartment}
                onClick={() =>
                  setDeptIds(
                    on
                      ? deptIds.filter((x) => x !== d._id)
                      : [...deptIds, d._id],
                  )
                }
              >
                {d.code}
              </button>
            );
          })}
        </div>
      </Field>

      <Field label="What they may do" required>
        <div className="form-check">
          <input
            id="dg-cap-verify"
            className="form-check-input"
            type="radio"
            name="dg-cap"
            checked={!coordinator}
            onChange={() => setCoordinator(false)}
          />
          <label className="form-check-label" htmlFor="dg-cap-verify">
            Verify submitted records
          </label>
        </div>
        <div className="form-check">
          <input
            id="dg-cap-coord"
            className="form-check-input"
            type="radio"
            name="dg-cap"
            checked={coordinator}
            onChange={() => setCoordinator(true)}
          />
          <label className="form-check-label" htmlFor="dg-cap-coord">
            Act as accreditation coordinator: prepare and export accreditation
            reports with their evidence (no verification)
          </label>
        </div>
      </Field>

      {!coordinator && (
        <Field label="Records they may verify" required>
          <div className="form-check">
            <input
              id="dg-all"
              className="form-check-input"
              type="radio"
              checked={allTypes}
              onChange={() => setAllTypes(true)}
            />
            <label className="form-check-label" htmlFor="dg-all">
              All research and activity records (institutional contributions are chosen below)
            </label>
          </div>
          <div className="form-check">
            <input
              id="dg-some"
              className="form-check-input"
              type="radio"
              checked={!allTypes}
              onChange={() => setAllTypes(false)}
            />
            <label className="form-check-label" htmlFor="dg-some">
              Only these:
            </label>
          </div>
          {!allTypes && (
            <div className="d-flex flex-wrap gap-3 ms-4 mt-1">
              {DELEGABLE_RECORD_TYPES.map((t) => (
                <div className="form-check" key={t}>
                  <input
                    id={`dg-t-${t}`}
                    className="form-check-input"
                    type="checkbox"
                    checked={types.includes(t)}
                    onChange={(e) =>
                      setTypes(
                        e.target.checked
                          ? [...types, t]
                          : types.filter((x) => x !== t),
                      )
                    }
                  />
                  <label
                    className="form-check-label small"
                    htmlFor={`dg-t-${t}`}
                  >
                    {RECORD_TYPE_LABELS[t]}
                  </label>
                </div>
              ))}
            </div>
          )}
        </Field>
      )}

      <div className="row g-3">
        <div className="col-sm-6">
          <Field label="From" htmlFor="dg-from" required>
            <input
              id="dg-from"
              type="date"
              className="form-control"
              min={today}
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
            />
          </Field>
        </div>
        <div className="col-sm-6">
          <Field
            label="Until (inclusive)"
            htmlFor="dg-to"
            hint={`At most ${maxDays} days.`}
            required
          >
            <input
              id="dg-to"
              type="date"
              className="form-control"
              min={startsAt}
              max={latestEnd}
              value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
            />
          </Field>
        </div>
      </div>

      <Field
        label="Reason"
        htmlFor="dg-reason"
        hint="Shown in the approval history of every record they verify."
        required
      >
        <textarea
          id="dg-reason"
          className="form-control"
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. HOD on conference leave 12–20 January"
        />
      </Field>
    </Modal>
  );
};

const RevokeModal: React.FC<{
  delegation: Delegation;
  onClose: () => void;
  onDone: () => void;
}> = ({ delegation, onClose, onDone }) => {
  const { addToast } = useToast();
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Revoke ${delegation.delegateName}'s delegation`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={reason.trim().length < 5}
            loading={saving}
            onClick={async () => {
              setSaving(true);
              try {
                await foundationsService.revokeDelegation(
                  delegation._id,
                  reason.trim(),
                );
                addToast("Delegation revoked.", "success");
                onDone();
              } catch (e) {
                addToast(errorText(e), "error");
              } finally {
                setSaving(false);
              }
            }}
          >
            Revoke
          </Button>
        </>
      }
    >
      <p className="small">
        They will stop seeing the approval queue straight away. Records they
        have already verified stay verified.
      </p>
      <Field label="Reason" htmlFor="rv-reason" required>
        <textarea
          id="rv-reason"
          className="form-control"
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
    </Modal>
  );
};
