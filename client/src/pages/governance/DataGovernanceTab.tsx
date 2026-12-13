import React, { useCallback, useEffect, useState } from "react";
import { Badge, Button, Modal, useToast } from "../../components";
import {
  governanceApi,
  bytes,
  when,
  type DataPolicy,
  type ErasureCandidate,
  type StudentErasureCandidate,
  type GovernanceOverview,
} from "../../services/governance.service";
import { useAuthStore } from "../../stores/authStore";
import { Empty, Field, Section, errorText, fmtDate } from "../setup/shared";

const POLICY_FIELDS: Array<{
  key: keyof DataPolicy;
  label: string;
  hint: string;
  floor?: string;
}> = [
  {
    key: "readNotificationsDays",
    label: "Read notifications kept (days)",
    hint: "Removed after this many days once read.",
    floor: "readNotificationsDays",
  },
  {
    key: "allNotificationsDays",
    label: "All notifications kept (days)",
    hint: "Even unread ones are removed after this.",
    floor: "allNotificationsDays",
  },
  {
    key: "reminderLogDays",
    label: "Reminder log kept (days)",
    hint: "The record of which reminders went to whom.",
    floor: "reminderLogDays",
  },
  {
    key: "exportFilesDays",
    label: "Data export files kept (days)",
    hint: "Prepared exports can be downloaded for this long.",
    floor: "exportFilesDays",
  },
  {
    key: "personalDataYearsAfterExit",
    label: "Erase personal details after leaving (years)",
    hint: "A guide: departed members past it are flagged. Erasure always needs two people. 0: no guide.",
  },
];

const COUNT_LABELS: Record<string, string> = {
  notifications: "notifications",
  reminderLog: "reminder log lines",
  exportFiles: "expired export files",
};

export const DataGovernanceTab: React.FC = () => {
  const toast = useToast();
  const me = useAuthStore((s) => s.user?.id);
  const [data, setData] = useState<GovernanceOverview | null>(null);
  const [policy, setPolicy] = useState<DataPolicy | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [purgeCounts, setPurgeCounts] = useState<Record<string, number> | null>(
    null,
  );
  const [exportOpen, setExportOpen] = useState(false);
  const [exportReason, setExportReason] = useState("");
  const [includeFiles, setIncludeFiles] = useState(false);
  const [candidates, setCandidates] = useState<ErasureCandidate[] | null>(null);
  const [students, setStudents] = useState<StudentErasureCandidate[] | null>(null);
  // Whose erasure is being requested: a departed staff member or a graduated student
  const [erase, setErase] = useState<{ kind: "FACULTY" | "STUDENT"; id: string; name: string } | null>(null);
  const [eraseReason, setEraseReason] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await governanceApi.overview();
      setData(d);
      setPolicy(d.policy);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (key: string, fn: () => Promise<unknown>, msg?: string) => {
    setBusy(key);
    try {
      await fn();
      if (msg) toast.addToast(msg, "success");
      await load();
      return true;
    } catch (e) {
      toast.addToast(errorText(e), "error");
      return false;
    } finally {
      setBusy("");
    }
  };

  if (error) return <Empty icon="bi-shield-lock" text={error} />;
  if (!data || !policy) return <p className="text-muted">Loading…</p>;
  const dirty = JSON.stringify(policy) !== JSON.stringify(data.policy);

  return (
    <>
      <Section
        title="Retention"
        subtitle="How long passing data is kept. Research and activity records are never purged, and the audit log is append-only and kept permanently."
        actions={
          <Button
            size="sm"
            disabled={!dirty}
            loading={busy === "policy"}
            onClick={() =>
              act(
                "policy",
                () => governanceApi.savePolicy(policy),
                "Retention saved",
              )
            }
          >
            Save
          </Button>
        }
      >
        <div className="p-3">
          <div className="row g-2">
            {POLICY_FIELDS.map((f) => (
              <div key={f.key} className="col-sm-6 col-lg-4">
                <Field
                  label={f.label}
                  htmlFor={`pol-${f.key}`}
                  hint={`${f.hint}${f.floor ? ` At least ${data.floors[f.floor]}.` : ""}`}
                >
                  <input
                    id={`pol-${f.key}`}
                    type="number"
                    min={f.floor ? data.floors[f.floor] : 0}
                    className="form-control form-control-sm"
                    value={policy[f.key] as number}
                    onChange={(e) =>
                      setPolicy({ ...policy, [f.key]: Number(e.target.value) })
                    }
                  />
                </Field>
              </div>
            ))}
          </div>
          <div className="form-check form-switch">
            <input
              id="pol-auto"
              className="form-check-input"
              type="checkbox"
              role="switch"
              checked={policy.autoPurge}
              onChange={(e) =>
                setPolicy({ ...policy, autoPurge: e.target.checked })
              }
            />
            <label className="form-check-label" htmlFor="pol-auto">
              Remove expired data automatically once a day
            </label>
          </div>
          <div className="d-flex flex-wrap gap-2 align-items-center mt-3">
            <Button
              size="sm"
              variant="outline"
              loading={busy === "pp"}
              onClick={() =>
                act("pp", async () =>
                  setPurgeCounts((await governanceApi.purgePreview()).counts),
                )
              }
            >
              See what has expired
            </Button>
            {purgeCounts && (
              <>
                <span className="small" role="status">
                  {Object.entries(purgeCounts)
                    .map(([k, v]) => `${v} ${COUNT_LABELS[k] ?? k}`)
                    .join(", ")}
                </span>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={!Object.values(purgeCounts).some(Boolean)}
                  loading={busy === "purge"}
                  onClick={() =>
                    window.confirm(
                      "Remove this expired data now? It cannot be brought back (backups are not affected).",
                    ) &&
                    act(
                      "purge",
                      async () => {
                        await governanceApi.purge();
                        setPurgeCounts(null);
                      },
                      "Expired data removed",
                    )
                  }
                >
                  Remove it now
                </Button>
              </>
            )}
          </div>
          {data.lastPurge?.lastRunAt && (
            <p className="small text-muted mt-2 mb-0">
              Last removal {when(data.lastPurge.lastRunAt)}:{" "}
              {data.lastPurge.lastSummary}
            </p>
          )}
        </div>
      </Section>

      <Section
        title="Export all institution data"
        subtitle="Your institution owns its data. An export holds every record as JSON (passwords, two-factor secrets, sign-in tokens and stored API keys are left out), optionally with uploaded files."
        actions={
          <Button size="sm" onClick={() => setExportOpen(true)}>
            Prepare an export
          </Button>
        }
      >
        {data.exports.length === 0 ? (
          <Empty icon="bi-box-arrow-down" text="No exports yet." />
        ) : (
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr>
                  <th scope="col">Prepared</th>
                  <th scope="col">By and why</th>
                  <th scope="col">Contents</th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="visually-hidden">Download</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.exports.map((e) => (
                  <tr key={e._id}>
                    <td className="small text-nowrap">{when(e.createdAt)}</td>
                    <td className="small">
                      {e.requestedByName}
                      <div className="text-muted">{e.reason}</div>
                    </td>
                    <td className="small">
                      {e.collections.length} collections, {bytes(e.size)}
                      {e.includeFiles && `, ${e.filesIncluded} files`}
                      {e.downloads.length > 0 && (
                        <div className="text-muted">
                          Downloaded {e.downloads.length}×
                        </div>
                      )}
                    </td>
                    <td>
                      {e.status === "READY" ? (
                        <Badge variant="success">
                          Until {fmtDate(e.expiresAt)}
                        </Badge>
                      ) : (
                        <Badge variant="neutral">Expired</Badge>
                      )}
                    </td>
                    <td>
                      {e.status === "READY" && (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={busy === `dl-${e._id}`}
                          onClick={() =>
                            act(`dl-${e._id}`, () =>
                              governanceApi.download(e._id),
                            )
                          }
                        >
                          Download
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

      <Section
        title="Erase a departed member's personal details"
        subtitle="Clears date of birth, PAN, Aadhaar, phone numbers, addresses, photo and email, and ends their sessions. Their name and research records stay as the institution's scholarly record. One person asks, a second approves."
        actions={
          <Button
            size="sm"
            variant="outline"
            loading={busy === "cand"}
            onClick={() =>
              act("cand", async () =>
                setCandidates(await governanceApi.candidates()),
              )
            }
          >
            List departed members
          </Button>
        }
      >
        {candidates && (
          <div className="p-3 border-bottom">
            {candidates.length === 0 ? (
              <p className="small text-muted mb-0">
                No inactive faculty accounts.
              </p>
            ) : (
              <ul className="list-unstyled mb-0">
                {candidates.map((c) => (
                  <li
                    key={c.facultyId}
                    className="d-flex flex-wrap justify-content-between align-items-center gap-2 py-1 border-bottom"
                  >
                    <span className="small">
                      <strong>{c.name || "Name not recorded"}</strong>{" "}
                      {c.employeeId} {c.department && `· ${c.department}`} ·
                      inactive since {fmtDate(c.inactiveSince)}
                      {c.pastGuide && (
                        <Badge variant="warning">
                          Past the retention guide
                        </Badge>
                      )}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={c.hasRequest}
                      onClick={() => setErase({ kind: "FACULTY", id: c.facultyId, name: c.name })}
                    >
                      {c.hasRequest ? "Already requested" : "Request erasure"}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="p-3 border-bottom">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
            <span className="small">
              <strong>Graduated and departed students.</strong> Clears the student's name (shown afterwards as "Former student" with the last digits of the register number), email, section and the mentoring notes held about them. Names printed on published papers and patents stay, and the register number is kept so records stay linked.
            </span>
            <Button
              size="sm"
              variant="outline"
              loading={busy === "stud"}
              onClick={() => act("stud", async () => setStudents(await governanceApi.studentCandidates()))}
            >
              List students
            </Button>
          </div>
          {students &&
            (students.length === 0 ? (
              <p className="small text-muted mb-0 mt-2">No graduated or departed students left to erase.</p>
            ) : (
              <ul className="list-unstyled mb-0 mt-2" style={{ maxHeight: 280, overflowY: "auto" }}>
                {students.map((s) => (
                  <li key={s.studentId} className="d-flex flex-wrap justify-content-between align-items-center gap-2 py-1 border-bottom">
                    <span className="small">
                      <strong>{s.name}</strong> {s.registerNumber} · {s.batch} {s.department && `· ${s.department}`} · {s.status === "GRADUATED" ? "graduated" : "left"}
                      {s.pastGuide && <Badge variant="warning">Past the retention guide</Badge>}
                    </span>
                    <Button size="sm" variant="ghost" disabled={s.hasRequest} onClick={() => setErase({ kind: "STUDENT", id: s.studentId, name: `${s.name} (${s.registerNumber})` })}>
                      {s.hasRequest ? "Already requested" : "Request erasure"}
                    </Button>
                  </li>
                ))}
              </ul>
            ))}
        </div>
        {data.erasures.length === 0 ? (
          <Empty icon="bi-eraser" text="No erasure requests." />
        ) : (
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  <th scope="col">Asked by</th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="visually-hidden">Decision</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.erasures.map((r) => (
                  <tr key={r._id}>
                    <td className="small">
                      {r.subjectType === "STUDENT" ? `Student ${r.registerNumber}` : `${r.facultyName} (${r.employeeId})`}
                      <div className="text-muted">{r.reason}</div>
                    </td>
                    <td className="small">
                      {r.requestedByName}
                      <div className="text-muted">{when(r.createdAt)}</div>
                    </td>
                    <td className="small">
                      <Badge
                        variant={
                          r.status === "APPLIED"
                            ? "success"
                            : r.status === "REQUESTED"
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {r.status === "APPLIED"
                          ? "Erased"
                          : r.status === "REQUESTED"
                            ? "Waiting for approval"
                            : "Cancelled"}
                      </Badge>
                      {r.decidedByName && (
                        <div className="text-muted">by {r.decidedByName}</div>
                      )}
                    </td>
                    <td className="text-nowrap">
                      {r.status === "REQUESTED" &&
                        (r.requestedBy === me ? (
                          <span className="small text-muted">
                            A second person must approve
                          </span>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              variant="danger"
                              loading={busy === `ok-${r._id}`}
                              onClick={() =>
                                window.confirm(
                                  `Erase the personal details of ${r.subjectType === "STUDENT" ? `student ${r.registerNumber}` : r.facultyName}? This cannot be undone.`,
                                ) &&
                                act(
                                  `ok-${r._id}`,
                                  () => governanceApi.decide(r._id, true),
                                  "Personal details erased",
                                )
                              }
                            >
                              Approve and erase
                            </Button>{" "}
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                act(
                                  `no-${r._id}`,
                                  () => governanceApi.decide(r._id, false),
                                  "Request cancelled",
                                )
                              }
                            >
                              Cancel
                            </Button>
                          </>
                        ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <ul className="small text-muted">
        {data.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>

      <Modal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        title="Prepare an export"
        footer={
          <>
            <Button variant="secondary" onClick={() => setExportOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={exportReason.trim().length < 5}
              loading={busy === "export"}
              onClick={async () => {
                if (
                  await act(
                    "export",
                    () =>
                      governanceApi.createExport(
                        exportReason.trim(),
                        includeFiles,
                      ),
                    "Export ready to download",
                  )
                ) {
                  setExportOpen(false);
                  setExportReason("");
                }
              }}
            >
              Prepare
            </Button>
          </>
        }
      >
        <Field
          label="Why it is needed"
          htmlFor="exp-reason"
          hint="Kept in the audit log with every download."
          required
        >
          <input
            id="exp-reason"
            className="form-control"
            value={exportReason}
            onChange={(e) => setExportReason(e.target.value)}
          />
        </Field>
        <div className="form-check">
          <input
            id="exp-files"
            className="form-check-input"
            type="checkbox"
            checked={includeFiles}
            onChange={(e) => setIncludeFiles(e.target.checked)}
          />
          <label className="form-check-label" htmlFor="exp-files">
            Include uploaded files (up to 500 MB)
          </label>
        </div>
      </Modal>

      <Modal
        isOpen={!!erase}
        onClose={() => setErase(null)}
        title={`Request erasure for ${erase?.name ?? ""}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setErase(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={eraseReason.trim().length < 10}
              loading={busy === "erase"}
              onClick={async () => {
                if (
                  erase &&
                  (await act(
                    "erase",
                    () =>
                      erase.kind === "STUDENT"
                        ? governanceApi.requestStudentErasure(erase.id, eraseReason.trim())
                        : governanceApi.requestErasure(erase.id, eraseReason.trim()),
                    "Requested; a second person must approve it",
                  ))
                ) {
                  setErase(null);
                  setEraseReason("");
                  if (erase.kind === "STUDENT") setStudents(await governanceApi.studentCandidates());
                  else setCandidates(await governanceApi.candidates());
                }
              }}
            >
              Request
            </Button>
          </>
        }
      >
        <Field
          label="Reason"
          htmlFor="erase-reason"
          hint="At least 10 characters, e.g. the date they left and the request received."
          required
        >
          <textarea
            id="erase-reason"
            className="form-control"
            rows={3}
            value={eraseReason}
            onChange={(e) => setEraseReason(e.target.value)}
          />
        </Field>
      </Modal>
    </>
  );
};
