import {
  apiClient,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiPut,
} from "../api/client";

/**
 * Phase 1 foundations: delegated verification, reporting periods, faculty categories and
 * programme affiliations, the minimal student master and the partner institution master.
 */

export const DELEGABLE_RECORD_TYPES = [
  "PUBLICATION",
  "PROJECT",
  "ACADEMIC_ACTIVITY",
  "PATENT",
  "COPYRIGHT",
  "CONSULTANCY",
  "STUDENT_PROJECT",
  "PROTOTYPE",
  "ORGANISED_EVENT",
  "STUDENT_FEEDBACK",
  "CONTRIBUTION",
] as const;
export type DelegableRecordType = (typeof DELEGABLE_RECORD_TYPES)[number];

export const RECORD_TYPE_LABELS: Record<string, string> = {
  PUBLICATION: "Publications",
  PROJECT: "Research projects",
  ACADEMIC_ACTIVITY: "Conferences, FDPs and events",
  PATENT: "Patents",
  COPYRIGHT: "Copyrights",
  CONSULTANCY: "Consultancy",
  STUDENT_PROJECT: "Student projects",
  PROTOTYPE: "Prototypes and products",
  ORGANISED_EVENT: "Organised events",
  STUDENT_FEEDBACK: "Student feedback scores",
  CONTRIBUTION: "Institutional contributions",
};

export interface DeptRef {
  _id: string;
  name: string;
  code: string;
}

export interface Delegation {
  _id: string;
  delegateUserId: string;
  delegateName: string;
  delegateEmployeeId?: string;
  departmentIds: DeptRef[];
  recordTypes: DelegableRecordType[];
  capability?: "VERIFY_RECORDS" | "ACCREDITATION_REPORTS";
  startsAt: string;
  endsAt: string;
  reason: string;
  grantedByName: string;
  grantedByRole: string;
  status: "ACTIVE" | "REVOKED";
  state: "ACTIVE" | "SCHEDULED" | "EXPIRED" | "REVOKED";
  revokedByName?: string;
  revokeReason?: string;
  revokedAt?: string;
  createdAt: string;
}

export interface MyDelegations {
  delegations: Delegation[];
  coordinatorDepartments?: string[];
  departments: DeptRef[];
  recordTypes: DelegableRecordType[];
}

export interface DelegationCandidate {
  _id: string;
  name: string;
  employeeId: string;
  email: string;
  designation?: string;
  departmentId?: DeptRef;
}

export type PeriodType =
  | "MONTH"
  | "QUARTER"
  | "HALF_YEAR"
  | "ACADEMIC_YEAR"
  | "CALENDAR_YEAR"
  | "CUSTOM";
export type PeriodScheme = "ACADEMIC" | "CALENDAR";

export const PERIOD_TYPE_LABELS: Record<PeriodType, string> = {
  MONTH: "Month",
  QUARTER: "Quarter",
  HALF_YEAR: "Half-year",
  ACADEMIC_YEAR: "Academic year",
  CALENDAR_YEAR: "Calendar year",
  CUSTOM: "Custom",
};

export interface ReportingPeriod {
  _id: string;
  name: string;
  type: PeriodType;
  scheme?: PeriodScheme;
  academicYear?: string;
  startDate: string;
  endDate: string;
  reportDueDate: string | null;
  status: "OPEN" | "CLOSED";
  note?: string;
}

export interface FacultyCategory {
  _id: string;
  code: string;
  name: string;
  description?: string;
}

export interface FacultyAffiliations {
  facultyId: string;
  facultyCategory: string | null;
  programmeAffiliations: Array<{
    programId: string;
    isPrimary: boolean;
    program: { _id: string; code: string; name: string } | null;
  }>;
}

export type StudentStatus = "ACTIVE" | "GRADUATED" | "LEFT";

export interface Student {
  _id: string;
  registerNumber: string;
  name: string;
  email?: string;
  programId: string;
  programCode: string;
  departmentId: DeptRef | string;
  batch: string;
  admissionYear: number;
  section?: string;
  status: StudentStatus;
}

export interface StudentImportResult {
  committed: boolean;
  mode: "CREATE_ONLY" | "UPSERT";
  summary: {
    total: number;
    create: number;
    update: number;
    skip: number;
    error: number;
  };
  rows: Array<{
    row: number;
    registerNumber: string;
    name: string;
    action: "CREATE" | "UPDATE" | "SKIP" | "ERROR";
    errors: string[];
  }>;
}

export const PARTNER_TYPES = [
  "IIT",
  "NIT",
  "IISC",
  "IISER",
  "IIIT",
  "IIM",
  "CSIR",
  "DRDO",
  "ISRO",
  "CENTRAL_UNIVERSITY",
  "STATE_UNIVERSITY",
  "DEEMED_UNIVERSITY",
  "PRIVATE_UNIVERSITY",
  "COLLEGE",
  "RESEARCH_INSTITUTE",
  "FOREIGN_UNIVERSITY",
  "INDUSTRY",
  "GOVERNMENT",
  "OTHER",
] as const;
export type PartnerType = (typeof PARTNER_TYPES)[number];

export const PARTNER_TYPE_LABELS: Record<PartnerType, string> = {
  IIT: "IIT",
  NIT: "NIT",
  IISC: "IISc",
  IISER: "IISER",
  IIIT: "IIIT",
  IIM: "IIM",
  CSIR: "CSIR laboratory",
  DRDO: "DRDO laboratory",
  ISRO: "ISRO centre",
  CENTRAL_UNIVERSITY: "Central university",
  STATE_UNIVERSITY: "State university",
  DEEMED_UNIVERSITY: "Deemed university",
  PRIVATE_UNIVERSITY: "Private university",
  COLLEGE: "College",
  RESEARCH_INSTITUTE: "Other research institute",
  FOREIGN_UNIVERSITY: "Foreign university",
  INDUSTRY: "Industry",
  GOVERNMENT: "Government body",
  OTHER: "Other",
};

export const QS_TIER_LABELS: Record<string, string> = {
  TOP_50: "QS Top 50",
  TOP_100: "QS Top 100",
  TOP_200: "QS Top 200",
  TOP_500: "QS Top 500",
  TOP_1000: "QS Top 1000",
  RANKED: "QS ranked (beyond 1000)",
  UNRANKED: "Not QS ranked",
};

export interface QsRanking {
  edition: number;
  rank?: number;
  band?: string;
}

export interface PartnerInstitution {
  _id: string;
  name: string;
  aliases: string[];
  type: PartnerType;
  country: string;
  city?: string;
  state?: string;
  rorId?: string;
  website?: string;
  qsRankings: QsRanking[];
  latestQs: QsRanking | null;
  qsTier: string;
  mou: {
    hasMou: boolean;
    reference?: string;
    validFrom?: string;
    validTo?: string;
  };
  notes?: string;
  isActive: boolean;
}

export interface RorResult {
  rorId: string;
  name: string;
  aliases: string[];
  country: string;
  city: string;
  state: string;
  website: string;
}

interface Paged<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const qs = (
  params: Record<string, string | number | boolean | undefined | null>,
) => {
  const s = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  });
  const str = s.toString();
  return str ? `?${str}` : "";
};

export const foundationsService = {
  // Delegations
  async myDelegations() {
    return (await apiGet<MyDelegations>("/delegations/mine")).data;
  },
  async delegationPolicy() {
    return (
      await apiGet<{ allowHodDelegation: boolean; maxDays: number }>(
        "/delegations/policy",
      )
    ).data;
  },
  async saveDelegationPolicy(p: {
    allowHodDelegation: boolean;
    maxDays: number;
  }) {
    return (
      await apiPut<{ allowHodDelegation: boolean; maxDays: number }>(
        "/delegations/policy",
        p,
      )
    ).data;
  },
  async delegations(status: "ALL" | "ACTIVE" | "REVOKED" | "EXPIRED" = "ALL") {
    return (await apiGet<Delegation[]>(`/delegations${qs({ status })}`)).data;
  },
  async delegationCandidates(search = "") {
    return (
      await apiGet<DelegationCandidate[]>(
        `/delegations/candidates${qs({ search })}`,
      )
    ).data;
  },
  async grantDelegation(body: {
    delegateUserId: string;
    departmentIds: string[];
    recordTypes: DelegableRecordType[];
    capability?: "VERIFY_RECORDS" | "ACCREDITATION_REPORTS";
    startsAt?: string;
    endsAt: string;
    reason: string;
  }) {
    return (await apiPost<Delegation>("/delegations", body)).data;
  },
  async revokeDelegation(id: string, reason: string) {
    return (await apiPost<Delegation>(`/delegations/${id}/revoke`, { reason }))
      .data;
  },

  // Reporting periods
  async periods(
    f: {
      type?: PeriodType;
      academicYear?: string;
      year?: number;
      status?: "OPEN" | "CLOSED";
    } = {},
  ) {
    return (await apiGet<ReportingPeriod[]>(`/reporting-periods${qs(f)}`)).data;
  },
  async currentPeriods() {
    return (await apiGet<ReportingPeriod[]>("/reporting-periods/current")).data;
  },
  async generatePeriods(body: {
    scheme: PeriodScheme;
    academicYear?: string;
    year?: number;
    types: PeriodType[];
    reportDueDays?: number;
  }) {
    return (
      await apiPost<{ created: number; skipped: number; conflicts: string[] }>(
        "/reporting-periods/generate",
        body,
      )
    ).data;
  },
  async createPeriod(body: {
    name: string;
    type: PeriodType;
    scheme?: PeriodScheme;
    startDate: string;
    endDate: string;
    reportDueDate?: string | null;
    note?: string;
  }) {
    return (await apiPost<ReportingPeriod>("/reporting-periods", body)).data;
  },
  async updatePeriod(
    id: string,
    body: Partial<
      Pick<
        ReportingPeriod,
        "name" | "startDate" | "endDate" | "reportDueDate" | "note"
      >
    >,
  ) {
    return (await apiPut<ReportingPeriod>(`/reporting-periods/${id}`, body))
      .data;
  },
  async setPeriodStatus(id: string, status: "OPEN" | "CLOSED") {
    return (
      await apiPatch<ReportingPeriod>(`/reporting-periods/${id}/status`, {
        status,
      })
    ).data;
  },
  async deletePeriod(id: string) {
    await apiDelete(`/reporting-periods/${id}`);
  },

  // Faculty categories and programme affiliations
  async facultyCategories() {
    return (await apiGet<FacultyCategory[]>("/faculty-affiliations/categories"))
      .data;
  },
  async loadDefaultCategories() {
    return (
      await apiPost<{ added: number }>(
        "/faculty-affiliations/categories/defaults",
      )
    ).data;
  },
  async affiliations(facultyId: string) {
    return (
      await apiGet<FacultyAffiliations>(`/faculty-affiliations/${facultyId}`)
    ).data;
  },
  async saveAffiliations(
    facultyId: string,
    body: {
      facultyCategory?: string | null;
      programmeAffiliations?: Array<{ programId: string; isPrimary?: boolean }>;
    },
  ) {
    return (
      await apiPut<FacultyAffiliations>(
        `/faculty-affiliations/${facultyId}`,
        body,
      )
    ).data;
  },

  // Students
  async students(f: {
    search?: string;
    programId?: string;
    departmentId?: string;
    batch?: string;
    status?: StudentStatus;
    page?: number;
    limit?: number;
  }) {
    return (
      await apiGet<Paged<Student> & { batches: string[] }>(`/students${qs(f)}`)
    ).data;
  },
  async lookupStudents(q: string) {
    return (
      await apiGet<
        Array<
          Pick<
            Student,
            | "_id"
            | "registerNumber"
            | "name"
            | "programCode"
            | "batch"
            | "status"
          > & { departmentCode?: string }
        >
      >(`/students/lookup${qs({ q })}`)
    ).data;
  },
  async createStudent(body: Partial<Student> & { programId: string }) {
    return (await apiPost<Student>("/students", body)).data;
  },
  async updateStudent(id: string, body: Partial<Student>) {
    return (await apiPut<Student>(`/students/${id}`, body)).data;
  },
  async deleteStudent(id: string) {
    await apiDelete(`/students/${id}`);
  },
  async studentTemplate(): Promise<Blob> {
    const res = await apiClient.get("/students/import/template", {
      responseType: "blob",
    });
    return res.data as Blob;
  },
  async importStudents(
    file: File,
    mode: "CREATE_ONLY" | "UPSERT",
    commit: boolean,
  ) {
    const form = new FormData();
    form.append("file", file);
    form.append("mode", mode);
    const res = await apiClient.post(
      `/students/import/${commit ? "commit" : "preview"}`,
      form,
      { headers: { "Content-Type": "multipart/form-data" } },
    );
    return res.data.data as StudentImportResult;
  },

  // Partner institutions
  async partners(f: {
    search?: string;
    type?: PartnerType;
    country?: string;
    tier?: string;
    page?: number;
    limit?: number;
  }) {
    return (
      await apiGet<Paged<PartnerInstitution> & { countries: string[] }>(
        `/partner-institutions${qs(f)}`,
      )
    ).data;
  },
  async partnerMatches(name: string) {
    return (
      await apiGet<
        Array<
          Pick<
            PartnerInstitution,
            "_id" | "name" | "aliases" | "country" | "type"
          >
        >
      >(`/partner-institutions/matches${qs({ name })}`)
    ).data;
  },
  async rorSearch(q: string) {
    return (
      await apiGet<RorResult[]>(`/partner-institutions/ror-search${qs({ q })}`)
    ).data;
  },
  async createPartner(body: Partial<PartnerInstitution>) {
    return (await apiPost<PartnerInstitution>("/partner-institutions", body))
      .data;
  },
  async updatePartner(id: string, body: Partial<PartnerInstitution>) {
    return (
      await apiPut<PartnerInstitution>(`/partner-institutions/${id}`, body)
    ).data;
  },
  async deletePartner(id: string) {
    await apiDelete(`/partner-institutions/${id}`);
  },
};

/** Country name for an ISO code, in the browser's language. */
export function countryName(code?: string): string {
  if (!code) return "";
  try {
    return (
      new Intl.DisplayNames(undefined, { type: "region" }).of(
        code.toUpperCase(),
      ) ?? code
    );
  } catch {
    return code;
  }
}

/** Every ISO 3166-1 alpha-2 region the browser can name, sorted by name. */
export function countryOptions(): Array<{ code: string; name: string }> {
  const out: Array<{ code: string; name: string }> = [];
  const dn = new Intl.DisplayNames(undefined, { type: "region" });
  for (let i = 65; i <= 90; i++) {
    for (let j = 65; j <= 90; j++) {
      const code = String.fromCharCode(i) + String.fromCharCode(j);
      let name: string | undefined;
      try {
        name = dn.of(code);
      } catch {
        name = undefined;
      }
      // Unknown codes come back unchanged; skip those and the private-use / grouping codes
      if (
        name &&
        name !== code &&
        !/^(EU|EZ|UN|QO|XA|XB|ZZ|AA|QM|QN|QP|QQ|QR|QS|QT|QU|QV|QW|QX|QY|QZ)$/.test(
          code,
        )
      )
        out.push({ code, name });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export interface ProgramRef {
  _id: string;
  name: string;
  code: string;
  degreeLevel: string;
  departmentId: string;
  departmentCode: string;
}

export async function listPrograms(): Promise<ProgramRef[]> {
  return (await apiGet<ProgramRef[]>("/departments/programs")).data;
}

export async function listDepartments(): Promise<DeptRef[]> {
  return (await apiGet<DeptRef[]>("/departments")).data;
}
