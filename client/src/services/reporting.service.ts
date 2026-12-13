import { apiClient, apiDelete, apiGet, apiPost, apiPut } from "../api/client";
import type { Metric } from "./appraisal-engine.service";

/**
 * Phase 6: accreditation mappings and reports, approved report snapshots, and live targets.
 */

const qs = (o: Record<string, string | undefined | null>) => {
  const p = Object.entries(o).filter(
    ([, v]) => v !== undefined && v !== null && v !== "",
  );
  return p.length
    ? `?${p.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&")}`
    : "";
};

export type Framework = "NBA" | "NIRF" | "ABET" | "NAAC" | "OTHER";
export type Aggregate =
  | "COUNT_UNIQUE"
  | "COUNT_CLAIMS"
  | "FACULTY_WITH"
  | "SUM_AMOUNT"
  | "SUM_HOURS"
  | "AVERAGE_VALUE"
  | "MAX_VALUE"
  | "SUM_VALUE";
export type OwnerKind = "HOD" | "DEAN" | "PRINCIPAL" | "COORDINATOR" | "NAMED";
export type ExportFormat = "csv" | "xlsx" | "doc" | "pdf" | "zip";

export const FRAMEWORK_LABELS: Record<Framework, string> = {
  NBA: "NBA",
  NIRF: "NIRF",
  ABET: "ABET",
  NAAC: "NAAC",
  OTHER: "Other",
};
export const OWNER_LABELS: Record<OwnerKind, string> = {
  HOD: "Head of department",
  DEAN: "Dean",
  PRINCIPAL: "Principal",
  COORDINATOR: "Accreditation coordinator",
  NAMED: "A named person or cell",
};
export const TEMPLATE_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Draft",
  ACTIVE: "In use",
  RETIRED: "Retired",
};
export const SNAPSHOT_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Draft",
  APPROVED: "Approved",
  SUPERSEDED: "Superseded",
};
export const EXPORT_LABELS: Record<ExportFormat, string> = {
  csv: "CSV",
  xlsx: "Excel",
  doc: "Word",
  pdf: "PDF (print)",
  zip: "Evidence ZIP",
};

export interface TemplateItem {
  key: string;
  code: string;
  label: string;
  guidance?: string;
  metric: Metric;
  filter: Record<string, unknown>;
  aggregate: Aggregate;
  eligibility?: { designations?: string[] };
  years: number;
  required: boolean;
  owner: { kind: OwnerKind; name?: string };
  dueDate?: string | null;
}

export interface TemplateInput {
  framework: Framework;
  name: string;
  edition: string;
  description?: string;
  changeSummary?: string;
  programmeIds: string[];
  dueDate?: string | null;
  items: TemplateItem[];
}

export interface TemplateSummary {
  _id: string;
  framework: Framework;
  name: string;
  edition: string;
  version: number;
  status: "DRAFT" | "ACTIVE" | "RETIRED";
  lineageId: string;
  itemCount: number;
  updatedAt: string;
  activatedAt?: string;
}

export interface TemplateDetail extends TemplateInput {
  _id: string;
  version: number;
  status: "DRAFT" | "ACTIVE" | "RETIRED";
  lineageId: string;
  starterKey?: string;
  activatedAt?: string;
  history: Array<{
    at: string;
    byName: string;
    role: string;
    action: string;
    comment?: string;
  }>;
  versions: Array<{
    _id: string;
    version: number;
    status: string;
    edition: string;
    activatedAt?: string;
    createdAt: string;
  }>;
  programmes: Array<{ _id: string; name: string; code: string }>;
  access: {
    canEdit: boolean;
    canActivate: boolean;
    canRetire: boolean;
    canRevise: boolean;
    canDelete: boolean;
  };
}

export interface AccreditationOptions {
  frameworks: Framework[];
  owners: OwnerKind[];
  metrics: Metric[];
  aggregates: Aggregate[];
  aggregateLabels: Record<Aggregate, string>;
  metricAggregates: Record<Metric, Aggregate[]>;
  filters: Record<string, string[]>;
  filterValueLabels?: Record<string, Record<string, string>>;
  metricFilters: Record<Metric, string[]>;
  starters: Array<{
    key: string;
    framework: Framework;
    name: string;
    edition: string;
    description: string;
    items: number;
  }>;
  disclaimer: string;
}

export interface DrillRecord {
  type: string;
  id: string;
  title: string;
  date?: string;
  status: string;
  verified: boolean;
  academicYear: string;
  facultyId: string;
  facultyName: string;
  employeeId?: string;
  amount?: number;
  hours?: number;
  value?: number;
  evidence: string[];
  key: string;
}

export interface ReportAlert {
  kind: "NO_DATA" | "AWAITING_VERIFICATION" | "NO_EVIDENCE";
  itemKey: string;
  code: string;
  label: string;
  year?: string;
  message: string;
  owner: string;
  dueDate?: string;
  overdue: boolean;
  count: number;
  faculty: string[];
}

export interface AccreditationReport {
  template: {
    id: string;
    framework: Framework;
    name: string;
    edition: string;
    version: number;
    status: string;
  };
  scope: {
    departmentId?: string;
    departmentName: string;
    programmeId?: string;
    programmeName?: string;
    via: "ROLE" | "COORDINATOR";
    academicYear: string;
    years: string[];
    facultyCount: number;
  };
  items: Array<{
    key: string;
    code: string;
    label: string;
    guidance?: string;
    metric: Metric;
    aggregate: Aggregate;
    aggregateLabel: string;
    required: boolean;
    owner: string;
    dueDate?: string;
    years: Array<{
      year: string;
      verified: number;
      provisional: number;
      pending: number;
      withoutEvidence: number;
      records: number;
    }>;
    records: DrillRecord[];
  }>;
  alerts: ReportAlert[];
  summary: {
    items: number;
    noData: number;
    awaitingVerification: number;
    withoutEvidence: number;
    overdue: number;
  };
  notes: string[];
  generatedAt: string;
  generatedBy: { id: string; name: string; role: string; via: string };
}

export interface PeriodSection {
  type: string;
  label: string;
  verified: number;
  pending: number;
  entries: number;
  amountVerified?: number;
  byDepartment: Array<{ code: string; verified: number; pending: number }>;
  records: Array<{
    id: string;
    title: string;
    date?: string;
    status: string;
    verified: boolean;
    faculty: string[];
    departments: string[];
    amount?: number;
  }>;
}
export interface PeriodReportData {
  period?: {
    id: string;
    name: string;
    type: string;
    academicYear?: string;
    startDate?: string;
    endDate?: string;
    reportDueDate?: string;
  };
  scope?: { departmentId?: string; departmentName: string };
  from: string;
  to: string;
  facultyCount: number;
  sections: PeriodSection[];
  totals: { verified: number; pending: number };
  notes: string[];
}

export interface SnapshotSummary {
  _id: string;
  kind: "PERIOD" | "ACCREDITATION";
  title: string;
  version: number;
  status: "DRAFT" | "APPROVED" | "SUPERSEDED";
  periodName?: string;
  academicYear?: string;
  scopeName: string;
  dataHash: string;
  generatedAt: string;
  generatedByName: string;
  approvedAt?: string;
  approvedByName?: string;
  correctionReason?: string;
  updatedAt: string;
}
export interface SnapshotDetail extends SnapshotSummary {
  data: PeriodReportData | AccreditationReport;
  history: Array<{
    at: string;
    byName: string;
    role: string;
    action: string;
    comment?: string;
  }>;
  versions: Array<{
    _id: string;
    version: number;
    status: string;
    generatedAt: string;
    approvedAt?: string;
    approvedByName?: string;
    correctionReason?: string;
    dataHash: string;
  }>;
  access: {
    canRefresh: boolean;
    canApprove: boolean;
    canCorrect: boolean;
    canDelete: boolean;
  };
}

export interface TargetInput {
  academicYear: string;
  departmentId?: string | null;
  label: string;
  metric: Metric;
  filter: Record<string, unknown>;
  aggregate: Aggregate;
  eligibility?: { designations?: string[] };
  target: number;
  note?: string;
}
export interface TrackerFigure {
  verified: number;
  provisional: number;
  pending: number;
  records: DrillRecord[];
}
export interface TrackerData {
  scope: {
    departmentId?: string;
    departmentName: string;
    academicYear: string;
    facultyCount: number;
  };
  appraisalVisible: boolean;
  headlines: Array<
    TrackerFigure & {
      key: string;
      label: string;
      note?: string;
      aggregate: Aggregate;
    }
  >;
  targets: Array<
    TrackerFigure & {
      _id: string;
      label: string;
      metric: Metric;
      filter: Record<string, unknown>;
      aggregate: Aggregate;
      aggregateLabel: string;
      eligibility?: { designations?: string[] };
      note?: string;
      target: number;
      gap: number;
      gapIfPendingVerified: number;
      met: boolean;
      progress: number;
    }
  >;
  faculty: Array<{
    facultyId: string;
    name: string;
    employeeId?: string;
    designation?: string;
    publications: { verified: number; provisional: number };
    indexed: { verified: number; provisional: number };
    funding: { verified: number; provisional: number };
    activities: { verified: number; provisional: number };
    appraisal: null | {
      policy: string;
      verified: number;
      provisional: number;
      final: number;
      target?: number;
      remaining?: number;
      status: string;
      signedOff?: number;
    };
  }>;
  overdue: {
    verifyWithinDays: number;
    awaitingVerification: Array<{
      type: string;
      count: number;
      oldest?: string;
    }>;
    periodReports: Array<{ periodId: string; name: string; dueDate: string }>;
    scorecards?: { awaitingReview: number };
  };
  notes: string[];
  generatedAt: string;
}

/** Downloads (or, for the printable page, opens) an export */
async function download(url: string, format: ExportFormat) {
  try {
    const res = await apiClient.get(url, { responseType: "blob" });
    const cd = String(res.headers["content-disposition"] ?? "");
    const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? `report.${format}`;
    const blob = new Blob([res.data], {
      type: String(res.headers["content-type"] ?? "application/octet-stream"),
    });
    const href = URL.createObjectURL(blob);
    if (format === "pdf") {
      window.open(href, "_blank", "noopener");
    } else {
      const a = document.createElement("a");
      a.href = href;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(href), 60000);
  } catch (e) {
    // Errors come back as a blob: read the server's message out of it
    const data = (e as { response?: { data?: Blob } }).response?.data;
    if (data instanceof Blob) {
      let message = "The export failed.";
      try {
        message = JSON.parse(await data.text()).message ?? message;
      } catch {
        /* keep the default */
      }
      throw new Error(message);
    }
    throw e;
  }
}

export const accreditationService = {
  async options() {
    return (await apiGet<AccreditationOptions>("/accreditation/options")).data;
  },
  async departments() {
    return (
      await apiGet<{
        departments: Array<{ _id: string; name: string; code: string }>;
        wholeInstitution: boolean;
      }>("/accreditation/departments")
    ).data;
  },
  async list() {
    return (await apiGet<TemplateSummary[]>("/accreditation/templates")).data;
  },
  async get(id: string) {
    return (await apiGet<TemplateDetail>(`/accreditation/templates/${id}`))
      .data;
  },
  async create(t: TemplateInput) {
    return (await apiPost<TemplateDetail>("/accreditation/templates", t)).data;
  },
  async fromStarter(starterKey: string) {
    return (
      await apiPost<TemplateDetail>("/accreditation/templates/from-starter", {
        starterKey,
      })
    ).data;
  },
  async update(id: string, t: TemplateInput) {
    return (await apiPut<TemplateDetail>(`/accreditation/templates/${id}`, t))
      .data;
  },
  async activate(id: string, comment?: string) {
    return (
      await apiPost<TemplateDetail>(`/accreditation/templates/${id}/activate`, {
        comment,
      })
    ).data;
  },
  async retire(id: string, comment?: string) {
    return (
      await apiPost<TemplateDetail>(`/accreditation/templates/${id}/retire`, {
        comment,
      })
    ).data;
  },
  async revise(id: string) {
    return (
      await apiPost<TemplateDetail>(`/accreditation/templates/${id}/revise`, {})
    ).data;
  },
  async remove(id: string) {
    return (
      await apiDelete<{ deleted: boolean }>(`/accreditation/templates/${id}`)
    ).data;
  },
  async report(id: string, q: { academicYear: string; departmentId?: string }) {
    return (
      await apiGet<AccreditationReport>(
        `/accreditation/templates/${id}/report${qs(q)}`,
      )
    ).data;
  },
  exportReport(
    id: string,
    q: { academicYear: string; departmentId?: string },
    format: ExportFormat,
  ) {
    return download(
      `/accreditation/templates/${id}/export${qs({ ...q, format })}`,
      format,
    );
  },
};

export const snapshotService = {
  async list(f: { kind?: string; status?: string; periodId?: string } = {}) {
    return (await apiGet<SnapshotSummary[]>(`/report-snapshots${qs(f)}`)).data;
  },
  async get(id: string) {
    return (await apiGet<SnapshotDetail>(`/report-snapshots/${id}`)).data;
  },
  async preview(periodId: string, departmentId?: string) {
    return (
      await apiGet<PeriodReportData>(
        `/report-snapshots/period-preview${qs({ periodId, departmentId })}`,
      )
    ).data;
  },
  async generate(
    body:
      | { kind: "PERIOD"; periodId: string; departmentId?: string }
      | {
          kind: "ACCREDITATION";
          templateId: string;
          academicYear: string;
          departmentId?: string;
        },
  ) {
    return (await apiPost<SnapshotDetail>("/report-snapshots", body)).data;
  },
  async refresh(id: string) {
    return (
      await apiPost<SnapshotDetail>(`/report-snapshots/${id}/refresh`, {})
    ).data;
  },
  async approve(id: string, comment?: string) {
    return (
      await apiPost<SnapshotDetail>(`/report-snapshots/${id}/approve`, {
        comment,
      })
    ).data;
  },
  async correct(id: string, reason: string) {
    return (
      await apiPost<SnapshotDetail>(`/report-snapshots/${id}/correct`, {
        reason,
      })
    ).data;
  },
  async verify(id: string) {
    return (
      await apiGet<{
        intact: boolean;
        storedHash: string;
        computedHash: string;
      }>(`/report-snapshots/${id}/verify`)
    ).data;
  },
  async remove(id: string) {
    return (await apiDelete<{ deleted: boolean }>(`/report-snapshots/${id}`))
      .data;
  },
  exportSnapshot(id: string, format: ExportFormat) {
    return download(`/report-snapshots/${id}/export${qs({ format })}`, format);
  },
};

export const trackerService = {
  async tracker(academicYear: string, departmentId?: string) {
    return (
      await apiGet<TrackerData>(
        `/performance/tracker${qs({ academicYear, departmentId })}`,
      )
    ).data;
  },
  async createTarget(t: TargetInput) {
    return (await apiPost<unknown>("/performance/targets", t)).data;
  },
  async updateTarget(id: string, t: TargetInput) {
    return (await apiPut<unknown>(`/performance/targets/${id}`, t)).data;
  },
  async removeTarget(id: string) {
    return (await apiDelete<unknown>(`/performance/targets/${id}`)).data;
  },
};

export const money = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
export const isMoney = (a: Aggregate) => a === "SUM_AMOUNT";
export const figure = (n: number, a: Aggregate) =>
  isMoney(a)
    ? money(n)
    : Number.isInteger(n)
      ? n.toLocaleString("en-IN")
      : n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
