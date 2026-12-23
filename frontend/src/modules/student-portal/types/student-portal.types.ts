import type { PaginationMeta } from '../../../types/api.types';
import type { AcademicCalendarStatus } from '../../academic/types/academic-structure.types';
import type {
    FeeAssignmentStatus,
    FeeCategory,
} from '../../accountants/types/accountant.types';
import type {
    EnrollmentLifecycleStatus,
    EnrollmentType,
} from '../../enrollment/types/enrollment.types';
import type {
    OfferingLifecycleStatus,
    ProgramType,
    TeacherAssignmentScope,
} from '../../programs-courses/types/programs-courses.types';
import type {
    StudentAccountStatus,
    StudentGender,
    StudentRegistrationSource,
} from '../../students/types/student-management.types';
import type {
    TeacherAssessmentKind,
    TeacherAssessmentScoreEntryStatus,
    TeacherAttendanceStatus,
    TeacherSubmissionStatus,
} from '../../teachers/types/teacher-portal.types';

/**
 * Frontend Student Portal contracts (Step 7.10 — awaiting backend `/student/*` implementation).
 *
 * Security & Ownership Rules:
 * - Self-scoped only: backend derives `tenantId` and `studentId` from the authenticated server session.
 * - Excludes School Admin internal `notes`, staff approval metadata, Accountant verification `decisionNote`/storage keys,
 *   Teacher authoring controls, per-teacher `teacherAssignmentId` authority, unpublished assessment scores,
 *   and peer student records.
 */

// ==================== Access Evaluation & Session Policy ====================

export type StudentPortalAccessMode =
    | 'FULL_PORTAL'
    | 'RESTRICTED_PENDING'
    | 'DENIED_PENDING'
    | 'DENIED_SUSPENDED'
    | 'DENIED_REJECTED'
    | 'DENIED_MISSING_STATUS'
    | 'DENIED_SESSION';

export interface StudentPortalAccessEvaluation {
    mode: StudentPortalAccessMode;
    canAccessPortal: boolean;
    canAccessProtectedResources: boolean;
    accountStatus: StudentAccountStatus | null;
    allowPendingPolicy: boolean;
    title: string;
    message: string;
}

// ==================== Student Profile (Read-Only Self View) ====================

export interface StudentSelfProfileSummary {
    id: string;
    tenantId: string;
    firstName: string;
    lastName: string;
    email: string;
    status: StudentAccountStatus;
    schoolName?: string | null;
    programName?: string | null;
    academicClassName?: string | null;
    sectionName?: string | null;
    registrationSource?: StudentRegistrationSource | null;
    studentCode?: string | null;
    phone?: string | null;
    dateOfBirth?: string | null; // YYYY-MM-DD
    gender?: StudentGender | (string & {}) | null;
    address?: string | null;
    emergencyContactName?: string | null;
    emergencyContactPhone?: string | null;
    emergencyContactRelation?: string | null;
    activatedAt?: string | null;
    updatedAt?: string | null;
}

// ==================== Student Programs & Enrollments (Read-Only) ====================

export interface StudentSelfEnrollmentSummary {
    id: string;
    tenantId: string;
    studentId: string;
    enrollmentType: EnrollmentType;
    status: EnrollmentLifecycleStatus;
    programId?: string | null;
    programName?: string | null;
    programCode?: string | null;
    programType?: ProgramType | null;
    courseId?: string | null;
    courseTitle?: string | null;
    courseCode?: string | null;
    academicYearId?: string | null;
    academicYearName?: string | null;
    academicYearStatus?: AcademicCalendarStatus | null;
    termId?: string | null;
    termName?: string | null;
    termStatus?: AcademicCalendarStatus | null;
    academicClassId?: string | null;
    academicClassName?: string | null;
    sectionId?: string | null;
    sectionName?: string | null;
    enrolledAt?: string | null;
    completedAt?: string | null;
    replacesEnrollmentId?: string | null;
}

export interface ListStudentEnrollmentsQuery {
    status?: EnrollmentLifecycleStatus;
    enrollmentType?: EnrollmentType;
    search?: string;
    page?: number;
    limit?: number;
}

export interface StudentEnrollmentListResponse {
    tenantId?: string;
    studentId?: string;
    items: StudentSelfEnrollmentSummary[];
    pagination?: PaginationMeta;
}

export interface StudentSectionTransferEvent {
    id: string;
    tenantId: string;
    enrollmentId: string;
    studentId: string;
    fromSectionName?: string | null;
    toSectionName: string;
    transferredAt: string;
}

export interface StudentSelfEnrollmentHistoryResponse {
    tenantId: string;
    studentId: string;
    enrollmentId: string;
    sectionTransfers: StudentSectionTransferEvent[];
}

// ==================== Enrolled Courses & Canonical Offerings ====================

/**
 * Student course/offering summary bound strictly to a canonical `offeringId` derived on the server
 * from an eligible `ACTIVE` enrollment. Never derived from per-teacher `teacherAssignmentId`.
 */
export interface StudentEnrolledCourseOffering {
    offeringId: string;
    tenantId: string;
    studentId?: string;
    enrollmentId: string;
    enrollmentType: EnrollmentType;
    enrollmentStatus: EnrollmentLifecycleStatus;
    scope: TeacherAssignmentScope;
    programType?: ProgramType | null;
    programId?: string | null;
    programName?: string | null;
    courseId: string;
    courseTitle: string;
    courseCode?: string | null;
    courseDescription?: string | null;
    courseStatus?: OfferingLifecycleStatus | null;
    academicClassName?: string | null;
    sectionName?: string | null;
    academicYearId?: string | null;
    academicYearName?: string | null;
    academicYearStatus?: AcademicCalendarStatus | null;
    termId?: string | null;
    termName?: string | null;
    termStatus?: AcademicCalendarStatus | null;
    instructorNames?: string[];
}

export interface ListStudentCoursesQuery {
    enrollmentId?: string;
    scope?: TeacherAssignmentScope;
    search?: string;
    page?: number;
    limit?: number;
}

export interface StudentCourseListResponse {
    tenantId?: string;
    studentId?: string;
    items: StudentEnrolledCourseOffering[];
    pagination?: PaginationMeta;
}

// ==================== Course Announcements (Published Only, Plain Text) ====================

export type StudentAnnouncementStatus = 'PUBLISHED';

export interface StudentPublishedAnnouncementSummary {
    id: string;
    tenantId: string;
    offeringId: string;
    courseId: string;
    courseTitle: string;
    courseCode?: string | null;
    programName?: string | null;
    academicClassName?: string | null;
    sectionName?: string | null;
    academicYearName?: string | null;
    termName?: string | null;
    title: string;
    body: string;
    status: StudentAnnouncementStatus;
    publishedAt: string;
    updatedAt?: string | null;
    isEdited: boolean;
    publishedByTeacherName?: string | null;
}

export type StudentPublishedAnnouncementDetail = StudentPublishedAnnouncementSummary;

export interface ListStudentAnnouncementsQuery {
    offeringId?: string;
    search?: string;
    page?: number;
    limit?: number;
}

export interface StudentAnnouncementListResponse {
    tenantId?: string;
    studentId?: string;
    items: StudentPublishedAnnouncementSummary[];
    pagination?: PaginationMeta;
}

// ==================== Assignments & Plain-Text Submissions ====================

export type StudentAssignmentStatus = 'PUBLISHED' | 'CLOSED';

export interface StudentAssignmentSummary {
    id: string;
    tenantId: string;
    offeringId: string;
    courseId: string;
    courseTitle: string;
    courseCode?: string | null;
    programName?: string | null;
    academicClassName?: string | null;
    sectionName?: string | null;
    academicYearName?: string | null;
    termName?: string | null;
    title: string;
    description?: string | null;
    status: StudentAssignmentStatus;
    dueAt?: string | null;
    schoolTimezone?: string | null;
    maxScore?: number | null;
    submissionStatus?: TeacherSubmissionStatus | null;
    submittedAt?: string | null;
    isGradePublished?: boolean | null;
    score?: number | null;
    publishedAt?: string | null;
    canSubmit?: boolean | null;
    canResubmit?: boolean | null;
    isPastDue?: boolean | null;
    lockReason?: string | null;
}

export interface ListStudentAssignmentsQuery {
    offeringId?: string;
    status?: StudentAssignmentStatus;
    search?: string;
    page?: number;
    limit?: number;
}

export interface StudentAssignmentListResponse {
    tenantId?: string;
    studentId?: string;
    items: StudentAssignmentSummary[];
    pagination?: PaginationMeta;
}

export interface StudentPlainTextSubmission {
    id: string;
    tenantId: string;
    assignmentId: string;
    offeringId: string;
    studentId: string;
    textResponse: string;
    status: TeacherSubmissionStatus;
    submittedAt: string;
    gradedAt?: string | null;
    isGradePublished?: boolean | null;
    score?: number | null;
    maxScore?: number | null;
    feedback?: string | null;
    canResubmit?: boolean | null;
}

/**
 * Approved plain-text submission contract (Step 7.10 / Step 7.14):
 * excludes client identity fields, client timestamps, and file uploads.
 */
export interface SubmitPlainTextAssignmentRequest {
    textResponse: string;
}

export interface SubmitPlainTextAssignmentOptions {
    idempotencyKey: string;
    signal?: AbortSignal;
}

// ==================== Assessments & Published Results Only ====================

export type StudentAssessmentStatus = 'PUBLISHED' | 'CLOSED';

export interface StudentPublishedAssessmentResult {
    studentId?: string;
    enrollmentId?: string | null;
    entryStatus: TeacherAssessmentScoreEntryStatus;
    score: number | null;
    maxScore: number;
    remarks?: string | null;
    publishedAt?: string | null;
    gradedAt?: string | null;
}

export interface StudentAssessmentSummary {
    id: string;
    tenantId: string;
    offeringId: string;
    courseId: string;
    courseTitle: string;
    courseCode?: string | null;
    programName?: string | null;
    academicClassName?: string | null;
    sectionName?: string | null;
    academicYearName?: string | null;
    termName?: string | null;
    schoolTimezone?: string | null;
    title: string;
    kind: TeacherAssessmentKind;
    description?: string | null;
    status: StudentAssessmentStatus;
    scheduledDate?: string | null; // YYYY-MM-DD
    dueAt?: string | null; // Optional ISO timestamp
    maxScore: number;
    resultsPublished: boolean;
    resultsPublishedAt?: string | null;
    ownResult: StudentPublishedAssessmentResult | null;
}

export interface ListStudentAssessmentsQuery {
    offeringId?: string;
    status?: StudentAssessmentStatus;
    kind?: TeacherAssessmentKind;
    resultsPublished?: boolean;
    search?: string;
    page?: number;
    limit?: number;
}

export interface StudentAssessmentListResponse {
    tenantId?: string;
    studentId?: string;
    items: StudentAssessmentSummary[];
    pagination?: PaginationMeta;
}

// ==================== Attendance History (Self-Scoped) ====================

export interface StudentAttendanceRecordSummary {
    id: string;
    sessionId?: string | null;
    tenantId: string;
    studentId: string;
    offeringId: string;
    courseId: string;
    courseTitle: string;
    courseCode?: string | null;
    programName?: string | null;
    academicClassName?: string | null;
    sectionName?: string | null;
    academicYearName?: string | null;
    termName?: string | null;
    attendanceDate: string; // YYYY-MM-DD (school-local calendar date)
    status: TeacherAttendanceStatus;
    recordedAt?: string | null;
    updatedAt?: string | null;
    schoolTimezone?: string | null;
}

export interface StudentAttendanceOverviewSummary {
    totalSessions: number;
    presentCount: number;
    absentCount: number;
    lateCount: number;
    excusedCount: number;
    isSummaryComplete?: boolean;
}

export interface ListStudentAttendanceQuery {
    offeringId?: string;
    status?: TeacherAttendanceStatus;
    fromDate?: string;
    toDate?: string;
    page?: number;
    limit?: number;
}

export interface StudentAttendanceHistoryResponse {
    tenantId?: string;
    studentId?: string;
    schoolTimezone?: string | null;
    summary: StudentAttendanceOverviewSummary | null;
    isSummaryComplete: boolean;
    items: StudentAttendanceRecordSummary[];
    pagination?: PaginationMeta;
}

// ==================== Financial Overview & Payment History (Strictly Read-Only) ====================

export type StudentFinancialPaymentStatus =
    | 'PENDING_VERIFICATION'
    | 'VERIFIED'
    | 'REJECTED';

export type StudentFinancialPaymentMethod =
    | 'TELEBIRR'
    | 'CBE_BIRR'
    | 'PAGUME'
    | 'CASH'
    | 'BANK_TRANSFER';

export interface StudentReadOnlyBalanceSummary {
    tenantId: string;
    studentId: string;
    currency: string;
    totalAssignedFeesMinor: number;
    totalVerifiedPaymentsMinor: number;
    totalPendingPaymentsMinor: number;
    totalRejectedPaymentsMinor: number;
    outstandingBalanceMinor: number;
    nextDueDate?: string | null; // YYYY-MM-DD
    isOverdue: boolean;
}

export interface StudentAssignedFeeSummary {
    id: string;
    tenantId: string;
    studentId: string;
    enrollmentId?: string | null;
    programName?: string | null;
    courseTitle?: string | null;
    academicYearName?: string | null;
    category: FeeCategory;
    title: string;
    description?: string | null;
    totalAmountMinor: number;
    currency: string;
    dueDate?: string | null; // YYYY-MM-DD
    allowPartialPayments: boolean;
    status: FeeAssignmentStatus;
}

export type StudentFeeObligationItem = StudentAssignedFeeSummary;

export interface StudentFinancialOverview extends StudentReadOnlyBalanceSummary {
    feeObligations: StudentAssignedFeeSummary[];
}

export interface StudentFinanceOverviewResponse {
    tenantId: string;
    studentId: string;
    currency: string;
    balanceSummary: StudentReadOnlyBalanceSummary;
    feeObligations: StudentAssignedFeeSummary[];
}

export interface StudentFinancialPaymentSummary {
    id: string;
    tenantId: string;
    studentId: string;
    feeAssignmentId?: string | null;
    feeTitle?: string | null;
    amountMinor: number;
    currency: string;
    paymentMethod: StudentFinancialPaymentMethod;
    status: StudentFinancialPaymentStatus;
    paymentDate: string; // YYYY-MM-DD
    submittedAt: string;
    transactionReference?: string | null;
    hasReceiptAttachment?: boolean;
}

export type StudentPaymentHistoryItem = StudentFinancialPaymentSummary;

export interface ListStudentPaymentsQuery {
    status?: StudentFinancialPaymentStatus;
    paymentMethod?: StudentFinancialPaymentMethod;
    page?: number;
    limit?: number;
}

export interface ListStudentFinancialPaymentsResponse {
    tenantId?: string;
    studentId?: string;
    currency?: string;
    items: StudentFinancialPaymentSummary[];
    pagination?: PaginationMeta;
}

export type StudentPaymentHistoryResponse = ListStudentFinancialPaymentsResponse;

// ==================== Student Dashboard Summary ====================

export interface StudentDashboardOverview {
    tenantId: string;
    studentId: string;
    accountStatus: StudentAccountStatus;
    schoolName?: string | null;
    currentAcademicYearName?: string | null;
    currentTermName?: string | null;
    activeEnrollmentCount?: number | null;
    totalEnrollmentCount?: number | null;
    enrolledCourseCount?: number | null;
    activePrograms?: StudentSelfEnrollmentSummary[];
    recentCourses?: StudentEnrolledCourseOffering[];
    publishedAnnouncementCount?: number | null;
    openAssignmentCount?: number | null;
    upcomingAssessmentCount?: number | null;
}
