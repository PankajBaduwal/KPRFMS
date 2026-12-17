import React, { useState, useEffect, useRef, useMemo } from "react";
import { Outlet, Link, useLocation, useNavigate } from "react-router-dom";
import { useUIStore } from "../stores/uiStore";
import { useAuthStore } from "../stores/authStore";
import { Badge, GlobalSearchModal, NotificationDropdown } from "../components";
import { ChangePasswordModal } from "../components/ChangePasswordModal";
import { useInstallPrompt } from "../hooks/useInstallPrompt";
import { ROLE_LABELS } from "../constants/roles";
import { ROUTES } from "../constants/routes";
import { FEATURES, isHiddenPath } from "../constants/features";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useAcademicYears } from "../hooks/useAcademicYears";
import {
  PRODUCT_NAME,
  PRODUCT_TAGLINE,
  PORTAL_NAME,
  PRODUCT_FULL_NAME,
  DEVELOPER_NAME,
  DEVELOPER_URL,
} from "../config/brand";
import { BrandMark } from "../components/BrandMark";
import { useInstitution } from "../hooks/useInstitution";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../api/client";

export const AppLayout: React.FC = () => {
  const inst = useInstitution();
  const {
    sidebarOpen,
    sidebarCollapsed: compactPreference,
    toggleSidebar,
    setSidebarOpen,
    toggleSidebarCollapsed,
  } = useUIStore();
  // On tablets and phones the sidebar is a full-width drawer, so the desktop compact mode does not apply there
  const [isDrawerViewport, setIsDrawerViewport] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 1023px)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const onChange = () => setIsDrawerViewport(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const sidebarCollapsed = compactPreference && !isDrawerViewport;
  const { user, logout } = useAuthStore();
  // Whether this account has a faculty profile (Dean, Principal and Admin accounts may not)
  const { data: hasFacultyProfile } = useQuery({
    queryKey: ["has-faculty-profile", user?.id],
    queryFn: async () =>
      Boolean((await apiClient.get("/auth/me")).data.data?.hasFacultyProfile),
    enabled: !!user,
    staleTime: Infinity,
  });
  // A faculty member sees Approvals only while someone has delegated verification to them
  const { data: myDelegation } = useQuery({
    queryKey: ["my-delegations", user?.id],
    queryFn: async () => {
      const d = (await apiClient.get("/delegations/mine")).data.data;
      return {
        verifier: (d?.delegations?.length ?? 0) > 0,
        coordinator: (d?.coordinatorDepartments?.length ?? 0) > 0,
      };
    },
    enabled: user?.role === "FACULTY",
    staleTime: 5 * 60 * 1000,
  });
  const isDelegate = myDelegation?.verifier;
  // A faculty member named accreditation coordinator sees the accreditation reports
  const isCoordinator = myDelegation?.coordinator;
  const navigate = useNavigate();
  const location = useLocation();
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const installPrompt = useInstallPrompt();
  const profileDropdownRef = useRef<HTMLDivElement>(null);

  // Dynamic Academic Year from server
  const { currentYear } = useAcademicYears();

  // Ref-locked sign-out to prevent concurrent logout calls
  const signOut = useAsyncAction(async () => {
    setProfileDropdownOpen(false);
    await logout();
    navigate(ROUTES.LOGIN);
  });

  // Close profile dropdown on outside click or ESC
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        profileDropdownRef.current &&
        !profileDropdownRef.current.contains(e.target as Node)
      ) {
        setProfileDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && profileDropdownOpen) {
        setProfileDropdownOpen(false);
      }
    };

    if (profileDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [profileDropdownOpen]);

  // Global search shortcut listener (Ctrl+K, Cmd+K, or / when outside inputs)
  useEffect(() => {
    const handleSearchKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput =
        ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName) ||
        target?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchModalOpen((prev) => !prev);
      } else if (e.key === "/" && !isInput && !searchModalOpen) {
        e.preventDefault();
        setSearchModalOpen(true);
      }
    };

    window.addEventListener("keydown", handleSearchKey);
    return () => window.removeEventListener("keydown", handleSearchKey);
  }, [searchModalOpen]);

  const getRoleBadgeVariant = (role?: string) => {
    switch (role) {
      case "ADMIN":
        return "primary";
      case "PRINCIPAL":
        return "warning";
      case "DEAN":
        return "info";
      case "HOD":
        return "success";
      default:
        return "neutral";
    }
  };

  interface NavSubItem {
    to: string;
    label: string;
    icon: string;
    roles?: string[];
    /** Personal pages (My Profile, My Dossier …) need a faculty profile behind the account */
    personal?: boolean;
  }

  interface NavGroup {
    id: string;
    label: string;
    icon: string;
    to?: string;
    isAction?: boolean;
    roles: string[];
    subItems?: NavSubItem[];
  }

  interface NavSection {
    sectionTitle?: string;
    groups: NavGroup[];
  }

  // Structured Institutional Navigation Sections
  const allNavSections: NavSection[] = [
    {
      sectionTitle: "Overview",
      groups: [
        {
          id: "dashboard",
          label: "Dashboard",
          icon: "bi-grid-1x2",
          to: ROUTES.PORTAL,
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
        },
        {
          id: "notifications",
          label: "Notifications",
          icon: "bi-bell",
          to: ROUTES.NOTIFICATIONS,
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
        },
      ],
    },
    {
      sectionTitle: FEATURES.TEACHING ? "Academic & Teaching" : "Academic",
      groups: [
        {
          id: "faculty",
          label: "Faculty",
          icon: "bi-person-badge",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
          subItems: [
            {
              to: ROUTES.FACULTY_PROFILE,
              label: "My Profile",
              icon: "bi-person",
              roles: ["HOD", "DEAN", "FACULTY"],
              personal: true,
            },
            {
              to: ROUTES.DOSSIER,
              label: "My Dossier",
              icon: "bi-folder2-open",
              roles: ["HOD", "DEAN", "FACULTY"],
              personal: true,
            },
            {
              to: `${ROUTES.DOSSIER}#submissions`,
              label: "My Submissions",
              icon: "bi-send-check",
              roles: ["HOD", "DEAN", "FACULTY"],
              personal: true,
            },
            {
              to: ROUTES.FACULTY_DIRECTORY,
              label: "Faculty Directory",
              icon: "bi-people",
            },
            {
              to: ROUTES.FACULTY_PROFILE,
              label: "Faculty Profile",
              icon: "bi-person",
              roles: ["ADMIN", "PRINCIPAL"],
              personal: true,
            },
            {
              to: `${ROUTES.FACULTY_PROFILE}?tab=qualifications`,
              label: "Qualifications",
              icon: "bi-mortarboard",
              personal: true,
            },
            {
              to: `${ROUTES.FACULTY_PROFILE}?tab=experience`,
              label: "Experience",
              icon: "bi-briefcase",
              personal: true,
            },
            {
              to: ROUTES.DOCUMENTS,
              label: "Documents",
              icon: "bi-file-earmark-lock",
            },
            {
              to: ROUTES.OTHER_ACTIVITIES,
              label: "Other Activities",
              icon: "bi-ui-radios",
            },
            {
              to: ROUTES.IMPORT_RECORDS,
              label: "Import from Excel",
              icon: "bi-file-earmark-spreadsheet",
            },
          ],
        },
        {
          id: "service",
          label: "Service & Contributions",
          icon: "bi-person-vcard",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
          subItems: [
            {
              to: `${ROUTES.SERVICE}?tab=mine`,
              label: "My Appointment & Service",
              icon: "bi-person-vcard",
              roles: ["HOD", "DEAN", "FACULTY"],
              personal: true,
            },
            {
              to: `${ROUTES.CONTRIBUTIONS}?tab=mine`,
              label: "My Institutional Contributions",
              icon: "bi-person-check",
              roles: ["HOD", "DEAN", "FACULTY"],
              personal: true,
            },
            {
              to: `${ROUTES.SERVICE}?tab=overview`,
              label: "Faculty Service Overview",
              icon: "bi-people",
              roles: ["DEAN"],
            },
            {
              to: `${ROUTES.SERVICE}?tab=overview`,
              label: "Institutional Faculty Strength",
              icon: "bi-people",
              roles: ["PRINCIPAL"],
            },
            {
              to: `${ROUTES.SERVICE}?tab=records`,
              label: "Department Faculty Service Records",
              icon: "bi-folder2-open",
              roles: ["HOD"],
            },
            {
              to: `${ROUTES.SERVICE}?tab=records&group=promotions`,
              label: "Appointment & Promotion Overview",
              icon: "bi-graph-up-arrow",
              roles: ["PRINCIPAL"],
            },
            {
              to: `${ROUTES.SERVICE}?tab=records&group=appointments`,
              label: "Appointment Management",
              icon: "bi-file-earmark-person",
              roles: ["ADMIN"],
            },
            {
              to: `${ROUTES.SERVICE}?tab=records&group=all`,
              label: "Service Records",
              icon: "bi-folder2-open",
              roles: ["ADMIN"],
            },
            {
              to: `${ROUTES.SERVICE}?tab=classifications`,
              label: "Faculty Classification",
              icon: "bi-tags",
              roles: ["ADMIN"],
            },
            {
              to: `${ROUTES.SERVICE}?tab=queue`,
              label: "Service Orders to Decide",
              icon: "bi-hourglass-split",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: `${ROUTES.CONTRIBUTIONS}?tab=overview`,
              label: "Contribution Dashboard",
              icon: "bi-bar-chart-line",
              roles: ["PRINCIPAL"],
            },
            {
              to: `${ROUTES.CONTRIBUTIONS}?tab=queue`,
              label: "Contribution Verification",
              icon: "bi-clipboard-check",
              roles: ["HOD"],
            },
            {
              to: `${ROUTES.CONTRIBUTIONS}?tab=queue`,
              label: "Institutional Contribution Review",
              icon: "bi-clipboard-check",
              roles: ["DEAN"],
            },
            {
              to: `${ROUTES.CONTRIBUTIONS}?tab=records`,
              label: "Department Institutional Activities",
              icon: "bi-building-check",
              roles: ["HOD"],
            },
            {
              to: `${ROUTES.CONTRIBUTIONS}?tab=records`,
              label: "Institutional Contributions",
              icon: "bi-building-check",
              roles: ["ADMIN"],
            },
            {
              to: `${ROUTES.CONTRIBUTIONS}?tab=records&category=ACCREDITATION`,
              label: "Accreditation Contributions",
              icon: "bi-shield-check",
              roles: ["DEAN"],
            },
            {
              to: `${ROUTES.CONTRIBUTIONS}?tab=units`,
              label: "Centre & Lab Overview",
              icon: "bi-building-gear",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
            },
          ],
        },
        {
          id: "teaching",
          label: "Teaching",
          icon: "bi-book",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
          subItems: [
            {
              to: `${ROUTES.SUBJECTS}?tab=catalog`,
              label: "Subjects",
              icon: "bi-journals",
            },
            {
              to: `${ROUTES.SUBJECTS}?tab=allocations`,
              label: "Subject Allocation",
              icon: "bi-diagram-3",
            },
            { to: ROUTES.WORKLOAD, label: "Workload", icon: "bi-speedometer2" },
            {
              to: `${ROUTES.TIMETABLE}?tab=faculty`,
              label: "Timetable",
              icon: "bi-calendar3",
            },
            {
              to: `${ROUTES.TIMETABLE}?tab=substitutions`,
              label: "Substitution",
              icon: "bi-arrow-left-right",
            },
          ],
        },
        {
          id: "students",
          label: "Students",
          icon: "bi-people",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
          subItems: [
            {
              to: ROUTES.MENTORING,
              label: "Mentoring",
              icon: "bi-person-hearts",
            },
            {
              to: ROUTES.STUDENT_PROJECTS,
              label: "Student Projects",
              icon: "bi-kanban",
            },
            {
              to: ROUTES.PHD_SCHOLARS,
              label: "PhD Scholars",
              icon: "bi-mortarboard",
            },
          ],
        },
      ],
    },
    {
      sectionTitle: "Research & Professional",
      groups: [
        {
          id: "research",
          label: "Research",
          icon: "bi-lightbulb",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
          subItems: [
            {
              to: ROUTES.PUBLICATIONS,
              label: "Publications",
              icon: "bi-journal-bookmark",
            },
            {
              to: ROUTES.PROJECTS,
              label: "Research Projects",
              icon: "bi-folder2-open",
            },
            {
              to: ROUTES.FUNDING,
              label: "Grants & Funding",
              icon: "bi-cash-coin",
            },
            {
              to: `${ROUTES.IPR_CONSULTANCY}?tab=PATENTS`,
              label: "Patents",
              icon: "bi-lightbulb",
            },
            {
              to: `${ROUTES.IPR_CONSULTANCY}?tab=COPYRIGHTS`,
              label: "Copyrights",
              icon: "bi-c-circle",
            },
            {
              to: `${ROUTES.IPR_CONSULTANCY}?tab=CONSULTANCY`,
              label: "Consultancy",
              icon: "bi-briefcase-fill",
            },
            {
              to: ROUTES.PROTOTYPES,
              label: "Prototypes & Products",
              icon: "bi-cpu",
            },
            {
              to: `${ROUTES.RESEARCH_OUTPUTS}?tab=summary`,
              label: "Research Summary",
              icon: "bi-bar-chart",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: `${ROUTES.RESEARCH_OUTPUTS}?tab=funding`,
              label: "Funding Summary",
              icon: "bi-cash-coin",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: `${ROUTES.RESEARCH_OUTPUTS}?tab=confirm`,
              label: "Papers That List Me",
              icon: "bi-person-check",
              roles: ["PRINCIPAL", "DEAN", "HOD", "FACULTY"],
            },
            {
              to: `${ROUTES.RESEARCH_OUTPUTS}?tab=duplicates`,
              label: "Duplicate Review",
              icon: "bi-files",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: `${ROUTES.RESEARCH_OUTPUTS}?tab=citations`,
              label: "Citation Metrics",
              icon: "bi-graph-up",
            },
          ],
        },
        {
          id: "academic_activities",
          label: "Professional Development",
          icon: "bi-mortarboard",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
          subItems: [
            {
              to: `${ROUTES.ACTIVITIES}?type=CONFERENCE`,
              label: "Conferences",
              icon: "bi-mic",
            },
            {
              to: `${ROUTES.ACTIVITIES}?type=WORKSHOP`,
              label: "Workshops",
              icon: "bi-tools",
            },
            {
              to: `${ROUTES.ACTIVITIES}?type=SEMINAR`,
              label: "Seminars",
              icon: "bi-easel2",
            },
            {
              to: `${ROUTES.ACTIVITIES}?type=FDP`,
              label: "FDP",
              icon: "bi-mortarboard-fill",
            },
            {
              to: `${ROUTES.ACTIVITIES}?type=STTP`,
              label: "STTP",
              icon: "bi-clock-history",
            },
            {
              to: `${ROUTES.ACTIVITIES}?type=WEBINAR`,
              label: "Webinars",
              icon: "bi-camera-video",
            },
            {
              to: `${ROUTES.ACTIVITIES}?type=TRAINING`,
              label: "Training",
              icon: "bi-person-workspace",
            },
            {
              to: `${ROUTES.ACTIVITIES}?type=TECHNICAL_EVENT`,
              label: "Technical Events",
              icon: "bi-cpu",
            },
            {
              to: `${ROUTES.ACTIVITIES}?type=INVITED_TALK`,
              label: "Invited Talks (as speaker)",
              icon: "bi-megaphone-fill",
            },
            {
              to: ROUTES.ORGANISED_EVENTS,
              label: "Organised Events",
              icon: "bi-calendar2-event",
            },
            {
              to: ROUTES.COURSES,
              label: "Courses & Certifications",
              icon: "bi-patch-check",
            },
            {
              to: ROUTES.COMMITTEES,
              label: "Committee Service",
              icon: "bi-people",
            },
            {
              to: ROUTES.STUDENT_FEEDBACK,
              label: "Student Feedback",
              icon: "bi-chat-square-quote",
            },
          ],
        },
        {
          id: "achievements",
          label: "Achievements",
          icon: "bi-trophy",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
          subItems: [
            {
              to: `${ROUTES.ACHIEVEMENTS}?category=AWARD`,
              label: "Awards & Honours",
              icon: "bi-trophy",
            },
            {
              to: `${ROUTES.ACHIEVEMENTS}?category=INVITED_TALK`,
              label: "Invited Talks",
              icon: "bi-megaphone",
            },
            {
              to: ROUTES.ACHIEVEMENTS,
              label: "All Achievements",
              icon: "bi-stars",
            },
          ],
        },
      ],
    },
    {
      sectionTitle: "Operations & Performance",
      groups: [
        {
          id: "attendance_leave",
          label: "Attendance & Leave",
          icon: "bi-calendar-check",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
          subItems: [
            {
              to: ROUTES.ATTENDANCE,
              label: "Attendance",
              icon: "bi-calendar-check",
            },
            { to: ROUTES.LEAVES, label: "Leave", icon: "bi-calendar2-range" },
            {
              to: `${ROUTES.ATTENDANCE}?tab=monthly`,
              label: "Monthly Summary",
              icon: "bi-calendar3-event",
            },
            {
              to: `${ROUTES.ATTENDANCE}?tab=corrections`,
              label: "Correction Requests",
              icon: "bi-pencil-square",
            },
          ],
        },
        {
          id: "performance",
          label: "Performance",
          icon: "bi-graph-up",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
          subItems: [
            {
              to: ROUTES.APPRAISALS,
              label: "My Appraisal",
              icon: "bi-award",
              roles: ["HOD", "DEAN", "FACULTY"],
              personal: true,
            },
            {
              to: `${ROUTES.APPRAISALS}?tab=review`,
              label: "Review Appraisals",
              icon: "bi-clipboard-check",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: `${ROUTES.APPRAISALS}?tab=analytics`,
              label: "Appraisal Progress",
              icon: "bi-bar-chart-line",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: ROUTES.MY_SCORECARD,
              label: "My Scorecard",
              icon: "bi-speedometer2",
              roles: ["HOD", "DEAN", "FACULTY"],
              personal: true,
            },
            {
              to: ROUTES.SCORECARDS,
              label: "Review Scorecards",
              icon: "bi-list-check",
              roles: ["PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: ROUTES.APPRAISAL_POLICIES,
              label: "Appraisal Policies",
              icon: "bi-sliders",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
            },
            {
              to: ROUTES.PERFORMANCE_TRACKER,
              label: "Targets & Tracking",
              icon: "bi-bullseye",
              roles: isCoordinator
                ? ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"]
                : ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
          ],
        },
      ],
    },
    {
      sectionTitle: "Governance & Analytics",
      groups: [
        {
          id: "approvals",
          label: "Approvals",
          icon: "bi-check2-square",
          roles: isDelegate
            ? ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"]
            : ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
          subItems: [
            {
              to: `${ROUTES.APPROVALS}?status=PENDING&sort=oldest`,
              label: "Pending Approvals",
              icon: "bi-hourglass-split",
            },
            {
              to: `${ROUTES.APPROVALS}?status=APPROVED`,
              label: "Approved",
              icon: "bi-check-circle",
            },
            {
              to: `${ROUTES.APPROVALS}?status=REJECTED`,
              label: "Rejected",
              icon: "bi-x-circle",
            },
            {
              to: `${ROUTES.APPROVALS}?status=RETURNED_FOR_CORRECTION`,
              label: "Returned",
              icon: "bi-arrow-counterclockwise",
            },
          ],
        },
        {
          id: "records-setup",
          label: "Records Setup",
          icon: "bi-sliders",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
          subItems: [
            {
              to: `${ROUTES.RECORDS_SETUP}?tab=delegations`,
              label: "Delegated Verification",
              icon: "bi-person-check",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: `${ROUTES.RECORDS_SETUP}?tab=periods`,
              label: "Reporting Periods",
              icon: "bi-calendar-range",
            },
            {
              to: `${ROUTES.RECORDS_SETUP}?tab=affiliations`,
              label: "Faculty Categories",
              icon: "bi-person-vcard",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: `${ROUTES.RECORDS_SETUP}?tab=students`,
              label: "Students",
              icon: "bi-mortarboard",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: `${ROUTES.RECORDS_SETUP}?tab=partners`,
              label: "Partner Institutions",
              icon: "bi-buildings",
            },
          ],
        },
        {
          id: "analytics",
          label: "Analytics",
          icon: "bi-bar-chart-line",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
          subItems: [
            {
              to: ROUTES.PRINCIPAL_CONSOLE,
              label: "Principal Console",
              icon: "bi-bank",
              roles: ["ADMIN", "PRINCIPAL"],
            },
            {
              to: ROUTES.DEAN_CONSOLE,
              label: "Dean Console",
              icon: "bi-mortarboard",
              roles: ["ADMIN", "PRINCIPAL", "DEAN"],
            },
            {
              to: ROUTES.HOD_CONSOLE,
              label: "Department",
              icon: "bi-building-gear",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: ROUTES.INSTITUTION_ANALYTICS,
              label: "Institution",
              icon: "bi-graph-up-arrow",
              roles: ["ADMIN", "PRINCIPAL", "DEAN"],
            },
            {
              to: `${ROUTES.INSTITUTION_ANALYTICS}?tab=publications`,
              label: "Research",
              icon: "bi-bar-chart",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: ROUTES.WORKLOAD,
              label: "Teaching",
              icon: "bi-speedometer2",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: ROUTES.FACULTY_INSIGHTS,
              label: "Faculty Performance",
              icon: "bi-people",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: `${ROUTES.FACULTY_INSIGHTS}?tab=rankings`,
              label: "Rankings",
              icon: "bi-sort-numeric-down",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: ROUTES.FACULTY_COMPARISON,
              label: "Comparison Matrix",
              icon: "bi-bar-chart-steps",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
          ],
        },
        {
          id: "ai_assistant",
          label: "AI Assistant",
          icon: "bi-stars",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
          subItems: [
            {
              to: `${ROUTES.AI_ASSISTANT}?tab=ask`,
              label: "Ask the data",
              icon: "bi-chat-square-text",
            },
            {
              to: `${ROUTES.AI_ASSISTANT}?tab=naac`,
              label: "NAAC Criterion III",
              icon: "bi-file-earmark-richtext",
            },
          ],
        },
        {
          id: "reports",
          label: "Reports",
          icon: "bi-file-earmark-text",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
          subItems: [
            {
              to: `${ROUTES.REPORTS}?type=FACULTY_PROFILE`,
              label: "Faculty Reports",
              icon: "bi-person-lines-fill",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
            },
            {
              to: `${ROUTES.REPORTS}?type=PUBLICATIONS`,
              label: "Research Reports",
              icon: "bi-journal-text",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"],
            },
            {
              to: `${ROUTES.REPORTS}?type=APPRAISAL`,
              label: "Appraisal Reports",
              icon: "bi-award",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: `${ROUTES.REPORTS}?framework=NAAC`,
              label: "NAAC / NBA (Accreditation)",
              icon: "bi-shield-check",
              roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: ROUTES.ACCREDITATION,
              label: "Accreditation Mappings",
              icon: "bi-diagram-3",
              roles: isCoordinator
                ? ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"]
                : ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
            {
              to: ROUTES.REPORT_SNAPSHOTS,
              label: "Approved Snapshots",
              icon: "bi-safe",
              roles: isCoordinator
                ? ["ADMIN", "PRINCIPAL", "DEAN", "HOD", "FACULTY"]
                : ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
            },
          ],
        },
      ],
    },
    {
      sectionTitle: "System Administration",
      groups: [
        {
          id: "governance",
          label: "Integrations & Governance",
          icon: "bi-shield-lock",
          roles: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"],
          subItems: [
            {
              to: `${ROUTES.GOVERNANCE}?tab=integrations`,
              label: "Integrations",
              icon: "bi-plug",
              roles: ["ADMIN", "PRINCIPAL"],
            },
            {
              to: `${ROUTES.GOVERNANCE}?tab=erp`,
              label: "ERP & HRMS",
              icon: "bi-hdd-network",
              roles: ["ADMIN", "PRINCIPAL"],
            },
            {
              to: `${ROUTES.GOVERNANCE}?tab=reminders`,
              label: "Reminders",
              icon: "bi-bell",
              roles: ["ADMIN", "PRINCIPAL", "DEAN"],
            },
            {
              to: `${ROUTES.GOVERNANCE}?tab=data`,
              label: "Data Governance",
              icon: "bi-database-lock",
              roles: ["ADMIN", "PRINCIPAL"],
            },
            {
              to: `${ROUTES.GOVERNANCE}?tab=permissions`,
              label: "Role Permissions",
              icon: "bi-person-lock",
              roles: ["ADMIN", "PRINCIPAL"],
            },
            {
              to: `${ROUTES.GOVERNANCE}?tab=builder`,
              label: "Custom Fields & Reports",
              icon: "bi-ui-checks-grid",
            },
          ],
        },
        {
          id: "administration",
          label: "Administration",
          icon: "bi-gear-wide-connected",
          roles: ["ADMIN"], // Strictly ADMIN only! Never expose to other roles.
          subItems: [
            {
              to: `${ROUTES.ADMIN_CONSOLE}?tab=users`,
              label: "Users",
              icon: "bi-people-fill",
            },
            {
              to: `${ROUTES.ADMIN_CONSOLE}?tab=users&sub=roles`,
              label: "Roles",
              icon: "bi-shield-lock-fill",
            },
            {
              to: `${ROUTES.ADMIN_CONSOLE}?tab=departments`,
              label: "Departments",
              icon: "bi-buildings",
            },
            ...(FEATURES.TEACHING
              ? [
                  {
                    to: `${ROUTES.ADMIN_CONSOLE}?tab=curriculum`,
                    label: "Subjects",
                    icon: "bi-book-half",
                  },
                ]
              : []),
            {
              to: `${ROUTES.ADMIN_CONSOLE}?tab=academic_calendar`,
              label: "Academic Years",
              icon: "bi-calendar-event",
            },
            {
              to: `${ROUTES.ADMIN_CONSOLE}?tab=masters`,
              label: "Master Data",
              icon: "bi-database-gear",
            },
            {
              to: `${ROUTES.ADMIN_CONSOLE}?tab=settings&sub=appraisal`,
              label: "Appraisal",
              icon: "bi-award",
            },
            {
              to: ROUTES.AUDIT_LOGS,
              label: "Audit Logs",
              icon: "bi-journal-text",
            },
          ],
        },
      ],
    },
  ];

  // Drop links into switched-off modules (constants/features.ts and the institution's Settings); empty groups disappear
  const navSections: NavSection[] = allNavSections.map((section) => ({
    ...section,
    groups: section.groups
      .filter((group) =>
        group.to ? !isHiddenPath(group.to, inst.enabledModules) : true,
      )
      .filter(
        (group) =>
          !group.subItems ||
          group.subItems.some(
            (sub) => !isHiddenPath(sub.to, inst.enabledModules),
          ),
      )
      .map((group) => ({
        ...group,
        subItems: group.subItems?.filter(
          (sub) => !isHiddenPath(sub.to, inst.enabledModules),
        ),
      })),
  }));

  // Accordion open groups state
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  // A link is active when the path matches, each of its query values is present, and its #section (if any) matches
  const isSubActive = (to: string) => {
    const [beforeHash, hash] = to.split("#");
    const [path, search] = beforeHash.split("?");
    if (location.pathname !== path) return false;
    if ((hash ? `#${hash}` : "") !== (location.hash || "")) return false;
    if (search) {
      const current = new URLSearchParams(location.search);
      return [...new URLSearchParams(search).entries()].every(
        ([k, v]) => current.get(k) === v,
      );
    }
    return !location.search;
  };

  const isGroupActive = (group: NavGroup) => {
    if (group.to) return location.pathname === group.to;
    if (group.subItems)
      return group.subItems.some((sub) => isSubActive(sub.to));
    return false;
  };

  // Auto-expand group if current route is within it
  useEffect(() => {
    navSections.forEach((section) => {
      section.groups.forEach((group) => {
        if (group.subItems && isGroupActive(group)) {
          setOpenGroups((prev) => ({ ...prev, [group.id]: true }));
        }
      });
    });
  }, [location.pathname, location.search]);

  const toggleGroup = (groupId: string) => {
    setOpenGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  };

  // Dynamic institutional breadcrumb derivation
  const currentCrumb = useMemo(() => {
    const p = location.pathname;
    if (p === ROUTES.PORTAL) return { section: "Overview", page: "Dashboard" };
    if (p.includes("/profile")) return { section: "Faculty", page: "Profile" };
    if (p.includes("/directory"))
      return { section: "Faculty", page: "Directory" };
    if (p.includes("/subjects"))
      return { section: "Teaching", page: "Subjects" };
    if (p.includes("/workload"))
      return { section: "Teaching", page: "Workload" };
    if (p.includes("/timetable"))
      return { section: "Teaching", page: "Timetable" };
    if (p.includes("/publications"))
      return { section: "Research", page: "Publications" };
    if (p.includes("/projects"))
      return { section: "Research", page: "Projects" };
    if (p.includes("/ipr-consultancy"))
      return { section: "Research", page: "IPR & Consultancy" };
    if (p.includes("/activities"))
      return { section: "Activities", page: "Conferences & FDP" };
    if (p.includes("/mentoring"))
      return { section: "Students", page: "Mentoring" };
    if (p.includes("/student-projects"))
      return { section: "Students", page: "Projects" };
    if (p.includes("/phd-scholars"))
      return { section: "Students", page: "PhD Scholars" };
    if (p.includes("/attendance"))
      return { section: "Operations", page: "Attendance" };
    if (p.includes("/leaves"))
      return { section: "Operations", page: "Leave Management" };
    if (p.includes("/appraisals"))
      return { section: "Performance", page: "Appraisals" };
    if (p.includes("/approvals"))
      return { section: "Governance", page: "Approvals" };
    if (p === ROUTES.SERVICE)
      return { section: "Faculty", page: "Appointment & Service" };
    if (p === ROUTES.CONTRIBUTIONS)
      return { section: "Faculty", page: "Institutional Contributions" };
    if (p === ROUTES.RECORDS_SETUP)
      return { section: "Governance", page: "Records Setup" };
    if (p === ROUTES.RESEARCH_OUTPUTS)
      return { section: "Research", page: "Research Outputs" };
    if (p === ROUTES.PROTOTYPES)
      return { section: "Research", page: "Prototypes & Products" };
    if (p === ROUTES.ORGANISED_EVENTS)
      return { section: "Professional Development", page: "Organised Events" };
    if (p === ROUTES.STUDENT_FEEDBACK)
      return { section: "Professional Development", page: "Student Feedback" };
    if (p === ROUTES.COMMITTEES)
      return { section: "Professional Development", page: "Committee Service" };
    if (p === ROUTES.APPRAISAL_POLICIES)
      return { section: "Performance", page: "Appraisal Policies" };
    if (p === ROUTES.GOVERNANCE)
      return { section: "Administration", page: "Integrations & Governance" };
    if (p === ROUTES.PERFORMANCE_TRACKER)
      return { section: "Performance", page: "Targets & Tracking" };
    if (p === ROUTES.ACCREDITATION)
      return { section: "Reports", page: "Accreditation Mappings" };
    if (p === ROUTES.REPORT_SNAPSHOTS)
      return { section: "Reports", page: "Approved Snapshots" };
    if (p === ROUTES.MY_SCORECARD)
      return { section: "Performance", page: "My Scorecard" };
    if (p === ROUTES.SCORECARDS)
      return { section: "Performance", page: "Review Scorecards" };
    if (p.startsWith(`${ROUTES.SCORECARDS}/`))
      return { section: "Performance", page: "Scorecard" };
    if (p.includes("/department-console"))
      return { section: "Governance", page: "Department Console" };
    if (p.includes("/dean-console"))
      return { section: "Governance", page: "Dean Console" };
    if (p.includes("/principal-console"))
      return { section: "Governance", page: "Principal Console" };
    if (p.includes("/analytics"))
      return { section: "Governance", page: "Analytics" };
    if (p.includes("/faculty-comparison"))
      return { section: "Governance", page: "Faculty Comparison" };
    if (p.includes("/reports"))
      return { section: "Governance", page: "Reports" };
    if (p.includes("/notifications"))
      return { section: "Overview", page: "Notifications" };
    if (p.includes("/ai-assistant"))
      return { section: "Governance", page: "AI Assistant" };
    if (p.includes("/security"))
      return { section: "Overview", page: "Account & Security" };
    if (p.includes("/documents"))
      return { section: "Operations", page: "Documents" };
    if (p.includes("/other-activities"))
      return { section: "Faculty", page: "Other Activities" };
    if (p.includes("/import-records"))
      return { section: "Faculty", page: "Import from Excel" };
    if (p.includes("/admin-console"))
      return { section: "Administration", page: "System Console" };
    if (p.includes("/audit-logs"))
      return { section: "Administration", page: "Audit Logs" };
    if (p.includes("/funding"))
      return { section: "Research", page: "Grants & Funding" };
    if (p.includes("/dossier")) return { section: "Faculty", page: "Dossier" };
    if (p.includes("/courses"))
      return {
        section: "Professional Development",
        page: "Courses & Certifications",
      };
    if (p.includes("/achievements"))
      return { section: "Achievements", page: "Achievements" };
    if (p.includes("/faculty-insights"))
      return { section: "Performance", page: "Faculty Performance" };
    if (p.includes("/faculty/"))
      return { section: "Faculty", page: "Faculty Profile" };
    if (p.includes("/design-system"))
      return { section: "Developer", page: "Design System" };
    return { section: "Portal", page: "System Module" };
  }, [location.pathname]);

  // Slide-out navigation (tablet & phone): the page behind does not scroll, Escape closes it,
  // and it closes itself if the window grows back to the desktop layout
  useEffect(() => {
    if (!sidebarOpen) return;
    const drawer = window.matchMedia("(max-width: 1023px)");
    const { overflow } = document.body.style;
    if (drawer.matches) document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSidebarOpen(false);
    };
    const onResize = () => {
      if (!drawer.matches) setSidebarOpen(false);
    };
    document.addEventListener("keydown", onKey);
    drawer.addEventListener("change", onResize);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
      drawer.removeEventListener("change", onResize);
    };
  }, [sidebarOpen, setSidebarOpen]);

  return (
    <div
      className={`app-layout ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}
    >
      {/* Skip to Main Content Link for Keyboard Accessibility (WCAG 2.4.1) */}
      <a href="#main-content" className="skip-to-content">
        Skip to main content
      </a>

      {/* Mobile/Tablet Backdrop */}
      <div
        className={`sidebar-backdrop ${sidebarOpen ? "active" : ""}`}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />

      {/* Compact Institutional Sidebar */}
      <aside
        id="app-sidebar"
        className={`app-sidebar ${sidebarOpen ? "sidebar-open" : ""} ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}
        role="navigation"
        aria-label="Main navigation"
      >
        {/* Sidebar Header with Institutional Seal */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "var(--space-3) var(--space-4)",
            borderBottom: "1px solid var(--color-border)",
            minHeight: "var(--header-height)",
          }}
        >
          {/* Brand: emblem tile + readable wordmark (the full logo is unreadable at sidebar size) */}
          <Link
            to={ROUTES.PORTAL}
            className={`sidebar-brand ${sidebarCollapsed ? "is-collapsed" : ""}`}
            aria-label={`${PRODUCT_FULL_NAME} — go to dashboard`}
            title={inst.name || PRODUCT_FULL_NAME}
          >
            <span className="sidebar-brand-emblem">
              <BrandMark size={36} />
            </span>
            {!sidebarCollapsed && (
              <span className="sidebar-brand-text">
                {/* The institution's own identity; FacultyCore appears as "Powered by" in the footer */}
                <span className="sidebar-brand-name">
                  {inst.name || PRODUCT_NAME}
                </span>
                <span className="sidebar-brand-sub">
                  {inst.name ? PORTAL_NAME : PRODUCT_TAGLINE}
                </span>
              </span>
            )}
          </Link>

          {/* Mobile close button */}
          <button
            className="sidebar-close-btn"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
          >
            <i className="bi bi-x-lg" />
          </button>
        </div>

        {/* Sidebar Navigation Area with Section Groupings */}
        <nav
          aria-label="Modules"
          style={{
            flex: 1,
            padding: sidebarCollapsed
              ? "var(--space-3) var(--space-2)"
              : "var(--space-3)",
            overflowY: "auto",
          }}
        >
          {navSections.map((section, secIdx) => {
            // Filter groups by user's authorized role
            const authorizedGroups = section.groups.filter(
              (group) => user && group.roles.includes(user.role),
            );
            if (authorizedGroups.length === 0) return null;

            return (
              <div
                key={section.sectionTitle || secIdx}
                style={{ marginBottom: "var(--space-3)" }}
              >
                {!sidebarCollapsed && section.sectionTitle && (
                  <div className="sidebar-section-title">
                    {section.sectionTitle}
                  </div>
                )}

                {sidebarCollapsed && secIdx > 0 && (
                  <div
                    style={{
                      height: "1px",
                      backgroundColor: "var(--color-border-light)",
                      margin: "var(--space-2) 0",
                    }}
                  />
                )}

                {authorizedGroups.map((group) => {
                  const hasSubItems =
                    !!group.subItems && group.subItems.length > 0;
                  const visibleSubItems = hasSubItems
                    ? group.subItems!.filter(
                        (sub) =>
                          (!sub.roles ||
                            (user && sub.roles.includes(user.role))) &&
                          !(sub.personal && hasFacultyProfile === false),
                      )
                    : [];

                  if (hasSubItems && visibleSubItems.length === 0) return null;

                  const isGrpActive = isGroupActive(group);
                  const isOpen = !!openGroups[group.id];

                  // Collapsed View
                  if (sidebarCollapsed) {
                    const targetTo =
                      group.to ||
                      (visibleSubItems.length > 0
                        ? visibleSubItems[0].to
                        : ROUTES.PORTAL);
                    return (
                      <Link
                        key={group.id}
                        to={targetTo}
                        onClick={() => setSidebarOpen(false)}
                        title={group.label}
                        aria-current={isGrpActive ? "page" : undefined}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          padding: "8px",
                          borderRadius: "var(--radius-md)",
                          color: isGrpActive
                            ? "var(--color-primary)"
                            : "var(--color-text)",
                          background: isGrpActive
                            ? "var(--color-primary-50)"
                            : "transparent",
                          textDecoration: "none",
                          marginBottom: "2px",
                          transition: "all var(--transition-fast)",
                        }}
                      >
                        <i
                          className={`bi ${group.icon}`}
                          style={{ fontSize: "1.05rem" }}
                          aria-hidden="true"
                        />
                      </Link>
                    );
                  }

                  // Expanded View - Direct Link
                  if (!hasSubItems) {
                    const isActive = location.pathname === group.to;
                    return (
                      <Link
                        key={group.id}
                        to={group.to!}
                        onClick={() => setSidebarOpen(false)}
                        aria-current={isActive ? "page" : undefined}
                        className={`sidebar-nav-item ${isActive ? "is-active" : ""}`}
                      >
                        <i
                          className={`bi ${group.icon}`}
                          style={{
                            fontSize: "1rem",
                            color: isActive
                              ? "var(--color-primary)"
                              : "var(--color-text-secondary)",
                          }}
                          aria-hidden="true"
                        />
                        <span>{group.label}</span>
                      </Link>
                    );
                  }

                  // Expanded View - Accordion Group with SubItems
                  return (
                    <div key={group.id} style={{ marginBottom: "2px" }}>
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        aria-expanded={isOpen}
                        className={`sidebar-nav-item ${isGrpActive ? "is-active" : ""}`}
                        style={{ justifyContent: "space-between" }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "var(--space-2)",
                          }}
                        >
                          <i
                            className={`bi ${group.icon}`}
                            style={{
                              fontSize: "1rem",
                              color: isGrpActive
                                ? "var(--color-primary)"
                                : "var(--color-text-secondary)",
                            }}
                            aria-hidden="true"
                          />
                          <span>{group.label}</span>
                        </div>
                        <i
                          className={`bi bi-chevron-down`}
                          style={{
                            fontSize: "0.7rem",
                            color: "var(--color-text-muted)",
                            transform: isOpen
                              ? "rotate(180deg)"
                              : "rotate(0deg)",
                            transition: "transform 180ms ease",
                          }}
                          aria-hidden="true"
                        />
                      </button>

                      {isOpen && (
                        <div
                          className="sidebar-subnav-group"
                          style={{
                            marginTop: "1px",
                            display: "flex",
                            flexDirection: "column",
                          }}
                        >
                          {visibleSubItems.map((sub) => {
                            const isSubItmActive = isSubActive(sub.to);
                            return (
                              <Link
                                key={sub.to}
                                to={sub.to}
                                onClick={() => setSidebarOpen(false)}
                                aria-current={
                                  isSubItmActive ? "page" : undefined
                                }
                                className={`sidebar-subnav-item ${isSubItmActive ? "is-active" : ""}`}
                              >
                                <i
                                  className={`bi ${sub.icon}`}
                                  style={{ fontSize: "0.8125rem" }}
                                  aria-hidden="true"
                                />
                                <span>{sub.label}</span>
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* User Identity Micro-Footer in Sidebar */}
        {user && (
          <div
            style={{
              padding: sidebarCollapsed
                ? "var(--space-3) var(--space-2)"
                : "var(--space-3) var(--space-4)",
              borderTop: "1px solid var(--color-border)",
              backgroundColor: "var(--color-background)",
              textAlign: sidebarCollapsed ? "center" : "left",
            }}
          >
            {sidebarCollapsed ? (
              <div
                style={{
                  width: "30px",
                  height: "30px",
                  margin: "0 auto",
                  borderRadius: "var(--radius-md)",
                  background: "var(--color-primary-50)",
                  color: "var(--color-primary)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "11px",
                  fontWeight: 700,
                }}
                title={`${user.name} (${user.role})`}
              >
                {user.name.charAt(0).toUpperCase()}
              </div>
            ) : (
              <div
                style={{ display: "flex", alignItems: "center", gap: "8px" }}
              >
                <div
                  style={{
                    width: "30px",
                    height: "30px",
                    borderRadius: "var(--radius-sm)",
                    backgroundColor: "var(--color-primary-50)",
                    color: "var(--color-primary)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "12px",
                    fontWeight: 700,
                    flexShrink: 0,
                  }}
                >
                  {user.name.charAt(0).toUpperCase()}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      fontSize: "var(--font-size-xs)",
                      fontWeight: 600,
                      color: "var(--color-text)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {user.name}
                  </div>
                  <div
                    style={{
                      fontSize: "10px",
                      color: "var(--color-text-secondary)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {user.employeeId} &bull;{" "}
                    {ROLE_LABELS[user.role] || user.role}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </aside>

      {/* Main Container */}
      <div className="app-main">
        {/* Top Header Bar */}
        <header className="app-header">
          {/* Header Left: Navigation toggles and Dynamic Breadcrumbs */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "var(--space-3)",
              flex: 1,
              minWidth: 0,
            }}
          >
            {/* Mobile / Tablet Hamburger Toggle */}
            <button
              className="sidebar-toggle-btn"
              onClick={toggleSidebar}
              aria-label="Toggle navigation"
              aria-controls="app-sidebar"
              aria-expanded={sidebarOpen}
              title="Open Navigation"
            >
              <i className="bi bi-list" aria-hidden="true" />
            </button>

            {/* Desktop Compact Sidebar Toggle */}
            <button
              className="sidebar-collapse-btn"
              onClick={toggleSidebarCollapsed}
              aria-label={
                sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
              }
              aria-controls="app-sidebar"
              aria-expanded={!sidebarCollapsed}
              title={
                sidebarCollapsed
                  ? "Expand sidebar"
                  : "Collapse sidebar (compact mode)"
              }
            >
              <i
                className={`bi ${sidebarCollapsed ? "bi-layout-sidebar-reverse" : "bi-layout-sidebar"}`}
                aria-hidden="true"
              />
            </button>

            {/* Dynamic Breadcrumbs */}
            <div className="header-breadcrumbs-path">
              <span>{currentCrumb.section}</span>
              <i
                className="bi bi-chevron-right"
                style={{ fontSize: "9px", color: "var(--color-text-muted)" }}
                aria-hidden="true"
              />
              <span className="crumb-current">{currentCrumb.page}</span>
            </div>

            {/* Global Search Quick Trigger Bar */}
            <button
              onClick={() => setSearchModalOpen(true)}
              className="global-search-trigger"
              title="Quick search across all institutional modules (Ctrl+K)"
            >
              <i className="bi bi-search" style={{ fontSize: "12px" }} />
              <span className="search-placeholder-text">
                {FEATURES.TEACHING
                  ? "Search faculty, publications, subjects..."
                  : "Search faculty, publications, projects..."}
              </span>
              <kbd className="search-kbd-shortcut">Ctrl K</kbd>
            </button>
          </div>

          {/* Header Right: Academic Year, Notifications, and User Profile Dropdown */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "var(--space-3)",
              flexShrink: 0,
            }}
          >
            {/* Academic Year Active Context Badge */}
            <div
              className="header-academic-year-badge"
              title="Active Academic Calendar Year"
            >
              <i className="bi bi-calendar3" aria-hidden="true" />
              <span>AY {currentYear || "2026-2027"}</span>
            </div>

            {/* Internal Notification Dropdown */}
            <NotificationDropdown />

            {/* User Profile Dropdown Menu */}
            {user && (
              <div className="header-profile-wrapper" ref={profileDropdownRef}>
                <button
                  type="button"
                  className="header-profile-trigger"
                  onClick={() => setProfileDropdownOpen((prev) => !prev)}
                  aria-expanded={profileDropdownOpen}
                  aria-label="User account menu"
                  title={`${user.name} (${user.role})`}
                >
                  <div className="header-profile-avatar">
                    {user.name.charAt(0).toUpperCase()}
                    <span className="status-dot" aria-hidden="true" />
                  </div>
                  <div
                    style={{
                      textAlign: "left",
                      display: "flex",
                      flexDirection: "column",
                    }}
                    className="d-none d-md-flex"
                  >
                    <span
                      style={{
                        fontSize: "var(--font-size-xs)",
                        fontWeight: 600,
                        color: "var(--color-text)",
                        lineHeight: 1.2,
                      }}
                    >
                      {user.name}
                    </span>
                    <span
                      style={{
                        fontSize: "10px",
                        color: "var(--color-text-secondary)",
                        lineHeight: 1.1,
                      }}
                    >
                      {ROLE_LABELS[user.role] || user.role}
                    </span>
                  </div>
                  <i
                    className="bi bi-chevron-down"
                    style={{
                      fontSize: "10px",
                      color: "var(--color-text-muted)",
                      transform: profileDropdownOpen
                        ? "rotate(180deg)"
                        : "rotate(0)",
                      transition: "transform 160ms ease",
                    }}
                    aria-hidden="true"
                  />
                </button>

                {/* Profile Dropdown Panel */}
                {profileDropdownOpen && (
                  <div className="header-profile-dropdown" role="menu">
                    <div className="header-profile-dropdown-header">
                      <div className="header-profile-dropdown-name">
                        {user.name}
                      </div>
                      <div className="header-profile-dropdown-email">
                        {user.email}
                      </div>
                      <div className="header-profile-dropdown-meta">
                        <span
                          style={{
                            fontSize: "11px",
                            color: "var(--color-text-muted)",
                          }}
                        >
                          ID: {user.employeeId}
                        </span>
                        <Badge variant={getRoleBadgeVariant(user.role)}>
                          {ROLE_LABELS[user.role] || user.role}
                        </Badge>
                      </div>
                    </div>

                    <Link
                      to={ROUTES.FACULTY_PROFILE}
                      className="header-profile-dropdown-item"
                      role="menuitem"
                      onClick={() => setProfileDropdownOpen(false)}
                    >
                      <i className="bi bi-person-circle" aria-hidden="true" />
                      <span>My Faculty Profile</span>
                    </Link>

                    <Link
                      to={ROUTES.DOCUMENTS}
                      className="header-profile-dropdown-item"
                      role="menuitem"
                      onClick={() => setProfileDropdownOpen(false)}
                    >
                      <i
                        className="bi bi-file-earmark-lock"
                        aria-hidden="true"
                      />
                      <span>My documents</span>
                    </Link>

                    <Link
                      to={ROUTES.NOTIFICATIONS}
                      className="header-profile-dropdown-item"
                      role="menuitem"
                      onClick={() => setProfileDropdownOpen(false)}
                    >
                      <i className="bi bi-bell" aria-hidden="true" />
                      <span>Notification Center</span>
                    </Link>

                    {user.role === "ADMIN" && (
                      <Link
                        to={ROUTES.AUDIT_LOGS}
                        className="header-profile-dropdown-item"
                        role="menuitem"
                        onClick={() => setProfileDropdownOpen(false)}
                      >
                        <i className="bi bi-journal-text" aria-hidden="true" />
                        <span>System Audit Logs</span>
                      </Link>
                    )}

                    <button
                      type="button"
                      className="header-profile-dropdown-item"
                      role="menuitem"
                      onClick={() => {
                        setProfileDropdownOpen(false);
                        setChangePasswordOpen(true);
                      }}
                    >
                      <i className="bi bi-key" aria-hidden="true" />
                      <span>Change Password</span>
                    </button>

                    <Link
                      to={ROUTES.ACCOUNT_SECURITY}
                      className="header-profile-dropdown-item"
                      role="menuitem"
                      onClick={() => setProfileDropdownOpen(false)}
                    >
                      <i className="bi bi-shield-lock" aria-hidden="true" />
                      <span>Account &amp; Security</span>
                    </Link>

                    {installPrompt.canInstall && (
                      <button
                        type="button"
                        className="header-profile-dropdown-item"
                        role="menuitem"
                        onClick={() => {
                          setProfileDropdownOpen(false);
                          void installPrompt.install();
                        }}
                      >
                        <i className="bi bi-phone" aria-hidden="true" />
                        <span>Install App</span>
                      </button>
                    )}

                    <div className="header-profile-dropdown-divider" />

                    <button
                      type="button"
                      className="header-profile-dropdown-item danger-item"
                      role="menuitem"
                      onClick={() => {
                        void signOut.run();
                      }}
                      disabled={signOut.isPending}
                    >
                      <i className="bi bi-box-arrow-right" aria-hidden="true" />
                      <span>
                        {signOut.isPending ? "Signing out..." : "Sign out"}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        {/* Content Viewport */}
        <main id="main-content" className="app-content" tabIndex={-1}>
          {/* Letterhead on printed pages (dossiers, reports): the institution's logo and name */}
          <div className="print-letterhead" aria-hidden="true">
            {inst.logoUrl && <img src={inst.logoUrl} alt="" />}
            <div>
              <strong>{inst.name}</strong>
              <span>
                {[inst.address, inst.city, inst.state]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </div>
            <span className="print-letterhead-date">
              Printed{" "}
              {new Date().toLocaleDateString(
                undefined,
                inst.timezone ? { timeZone: inst.timezone } : undefined,
              )}
            </span>
          </div>
          <Outlet />
        </main>

        <ChangePasswordModal
          isOpen={changePasswordOpen}
          onClose={() => setChangePasswordOpen(false)}
        />

        {/* Institutional ERP Footer */}
        <footer className="app-footer" role="contentinfo">
          <div className="app-footer-inner">
            <div className="app-footer-brand">
              <span className="app-footer-college">
                {inst.name || PRODUCT_FULL_NAME}
              </span>
              {(inst.tagline || inst.affiliation) && (
                <span className="app-footer-accreditation">
                  {[inst.tagline, inst.affiliation].filter(Boolean).join(" • ")}
                </span>
              )}
            </div>
            <div className="app-footer-meta">
              <span>
                Academic Year: <strong>{currentYear || "2026-2027"}</strong>
              </span>
              <span className="app-footer-divider">&bull;</span>
              <span>
                Powered by <strong>{PRODUCT_NAME}</strong>
              </span>
              <span className="app-footer-divider">&bull;</span>
              <span>
                Developed by{" "}
                <a
                  href={DEVELOPER_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dev-credit-link"
                >
                  {DEVELOPER_NAME}
                </a>
              </span>
              <span className="app-footer-divider">&bull;</span>
              <span className="app-footer-status">
                <span className="status-dot" aria-hidden="true" />
                <span>Operational</span>
              </span>
            </div>
          </div>
        </footer>
      </div>

      {/* Global Search Spotlight Palette */}
      <GlobalSearchModal
        isOpen={searchModalOpen}
        onClose={() => setSearchModalOpen(false)}
      />
    </div>
  );
};
