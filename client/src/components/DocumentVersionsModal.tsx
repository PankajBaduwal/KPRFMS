import React, { useEffect, useState } from "react";
import { Modal, Button, useToast } from ".";
import { documentService } from "../services/document.service";
import type { DocumentItem } from "../types/document";
import { formatErrorMessage } from "../utils/errorHandler";

type Usage = Awaited<ReturnType<typeof documentService.usage>>;

/** Versions of one piece of evidence, the records it serves, and (for its owner) a new version upload */
export const DocumentVersionsModal: React.FC<{
  doc: DocumentItem | null;
  canAddVersion: boolean;
  onClose: () => void;
  onChanged: () => void;
}> = ({ doc, canAddVersion, onClose, onChanged }) => {
  const toast = useToast();
  const [versions, setVersions] = useState<DocumentItem[] | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setVersions(null);
    setUsage(null);
    setFile(null);
    setNote("");
    setError("");
    if (!doc) return;
    Promise.all([
      documentService.versions(doc._id),
      documentService.usage(doc._id),
    ]).then(
      ([v, u]) => {
        setVersions(v);
        setUsage(u);
      },
      (e) =>
        setError(formatErrorMessage(e, "The history could not be loaded.")),
    );
  }, [doc]);

  const latest = versions?.[0];
  const upload = async () => {
    if (!latest || !file) return;
    setBusy(true);
    try {
      const r = await documentService.addVersion(
        latest._id,
        file,
        note.trim() || undefined,
      );
      toast.addToast(
        `Version ${r.document.version} saved.${r.recordsMoved.length ? ` ${r.recordsMoved.length} record(s) now use it.` : ""}${r.verifiedRecordsKept.length ? ` ${r.verifiedRecordsKept.length} verified record(s) keep the earlier version.` : ""}`,
        "success",
      );
      onChanged();
      onClose();
    } catch (e) {
      setError(formatErrorMessage(e, "The new version could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={!!doc}
      onClose={onClose}
      title={`Versions: ${doc?.title ?? ""}`}
      size="lg"
    >
      {error && (
        <p className="text-danger small" role="alert">
          {error}
        </p>
      )}
      {!versions && !error && <p className="text-muted">Loading…</p>}
      {versions && (
        <>
          <h3 className="h6">Versions</h3>
          <ul className="list-group mb-3">
            {versions.map((v) => (
              <li
                key={v._id}
                className="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2"
              >
                <span className="small">
                  <strong>Version {v.version ?? 1}</strong>
                  {v.isLatest !== false && (
                    <span className="badge text-bg-success ms-2">Current</span>
                  )}{" "}
                  · {v.originalFilename} ·{" "}
                  {new Date(v.createdAt).toLocaleString()}
                  {v.versionNote && (
                    <span className="d-block text-muted">{v.versionNote}</span>
                  )}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    documentService.downloadDocument(v._id, v.originalFilename)
                  }
                  aria-label={`Download version ${v.version ?? 1}`}
                >
                  Download
                </Button>
              </li>
            ))}
          </ul>
          <h3 className="h6">Used as evidence by</h3>
          {!usage?.length ? (
            <p className="small text-muted">
              No dossier record lists this document yet.
            </p>
          ) : (
            <ul className="small">
              {usage.map((u) => (
                <li key={`${u.kind}-${u.recordId}`}>
                  {u.kind}: {u.title}
                  {u.academicYear && ` (${u.academicYear})`} ·{" "}
                  {u.status.toLowerCase().replace(/_/g, " ")} · uses version{" "}
                  {u.version}
                </li>
              ))}
            </ul>
          )}
          {canAddVersion && latest && (
            <fieldset className="border rounded p-2 mt-3">
              <legend className="float-none w-auto px-1 fs-6 mb-0">
                Upload a new version
              </legend>
              <p className="small text-muted mb-2">
                Records still being prepared switch to the new version. Verified
                records keep the version they were verified with.
              </p>
              <label className="form-label small mb-1" htmlFor="dv-file">
                File
              </label>
              <input
                id="dv-file"
                type="file"
                className="form-control form-control-sm mb-2"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <label className="form-label small mb-1" htmlFor="dv-note">
                What changed (optional)
              </label>
              <input
                id="dv-note"
                className="form-control form-control-sm mb-2"
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <Button
                size="sm"
                disabled={!file}
                loading={busy}
                onClick={upload}
              >
                Save new version
              </Button>
            </fieldset>
          )}
        </>
      )}
    </Modal>
  );
};
