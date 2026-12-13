import { apiClient } from "../api/client";

export type ImportKind =
  | "PUBLICATION"
  | "PROJECT"
  | "PATENT"
  | "COPYRIGHT"
  | "CONSULTANCY"
  | "ACTIVITY"
  | "WORKLOAD";
export interface ImportTemplate {
  kind: ImportKind;
  label: string;
  columns: Array<{ header: string; required: boolean; help?: string }>;
}
export interface RecordsImportResult {
  kind: ImportKind;
  committed: boolean;
  summary: {
    total: number;
    valid: number;
    errors: number;
    saved: number;
    failed: number;
  };
  rows: Array<{
    row: number;
    employeeId: string;
    facultyName?: string;
    title: string;
    action: "SAVE" | "ERROR" | "SAVED" | "FAILED";
    errors: string[];
    recordId?: string;
  }>;
}

export const recordsImportService = {
  templates: async (): Promise<ImportTemplate[]> =>
    (await apiClient.get("/records-import/templates")).data.data,
  downloadTemplate: async (kind: ImportKind) => {
    const res = await apiClient.get(`/records-import/${kind}/template`, {
      responseType: "blob",
    });
    const url = URL.createObjectURL(res.data as Blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${kind.toLowerCase()}-import-template.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  },
  importFile: async (
    kind: ImportKind,
    file: File,
    commit: boolean,
  ): Promise<RecordsImportResult> => {
    const form = new FormData();
    form.append("file", file);
    const res = await apiClient.post(
      `/records-import/${kind}/${commit ? "commit" : "preview"}`,
      form,
      { headers: { "Content-Type": "multipart/form-data" }, timeout: 0 },
    );
    return res.data.data;
  },
};
