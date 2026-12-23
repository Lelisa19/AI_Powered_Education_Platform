import type { PaginationMeta } from '../../../types/api.types';
import type { AcademicCalendarStatus } from '../../academic/types/academic-structure.types';
import type {
    EnrollmentLifecycleStatus,
    EnrollmentType,
} from '../../enrollment/types/enrollment.types';
import type {
    OfferingLifecycleStatus,
    ProgramType,
    TeacherAssignmentScope,
    TeacherCourseAssignment,
} from '../../programs-courses/types/programs-courses.types';

/**
 * Frontend contracts for the Teacher Portal (Step 7.2).
 * These models extend and reuse existing Academic, Programs/Courses, and Enrollment contracts
 * and remain awaiting backend `/teacher/*` and `/lms/*` endpoint implementation.
 *
 * Strictly excludes financial records, fee assignments, balances, receipt evidence,
 * School Admin staff management controls, and sensitive personal credentials.
 */

// ==================== Assigned Courses, Classes & Sections ====================

/**
 * Self-scoped teaching assignment returned by `GET /teacher/assignments` and `GET /teacher/assignments/:id`.
 * Reuses canonical `TeacherCourseAssignment` shape with optional read-only instructional context.
 */
export interface TeacherAssignedCourseRecord extends TeacherCourseAssignment {
    academicClassId?: string | null;
    academicClassName?: string | null;
    academicYearStatus?: AcademicCalendarStatus | null;
    termStatus?: AcademicCalendarStatus | null;
    courseStatus?: OfferingLifecycleStatus | null;
    enrolledStudentCount?: number;
}

export interface ListTeacherOwnAssignmentsQuery {
    scope?: TeacherAssignmentScope;
    programId?: string;
    courseId?: string;
    academicYearId?: string;
    termId?: string;
    sectionId?: string;
    search?: string;
    page?: number;
    limit?: number;
}

export interface TeacherOwnAssignmentListResponse {
    tenantId?: string;
    items: TeacherAssignedCourseRecord[];
    pagination?: PaginationMeta;
}

// ==================== Assignment-Scoped Student Roster ====================

/**
 * Minimal student identity and enrollment context returned by `GET /teacher/assignments/:id/students`.
 * Deliberately excludes fee balances, payment records, guardian PII, and school-wide staff metadata.
 */
export interface TeacherRosterStudentSummary {
    studentId: string;
    tenantId: string;
    firstName: string;
    lastName: string;
    email?: string | null;
    studentCode?: string | null;
    enrollmentId: string;
    enrollmentType: EnrollmentType;
    enrollmentStatus: EnrollmentLifecycleStatus;
    programId?: string | null;
    programName?: string | null;
    academicClassId?: string | null;
    academicClassName?: string | null;
    sectionId?: string | null;
    sectionName?: string | null;
    enrolledAt?: string | null;
}

export interface ListAssignmentRosterQuery {
    search?: string;
    page?: number;
    limit?: number;
}

export interface TeacherAssignmentRosterResponse {
    tenantId?: string;
    assignmentId: string;
    teacherId?: string;
    items: TeacherRosterStudentSummary[];
    pagination?: PaginationMeta;
}

// ==================== Future Release 1 LMS Contracts (Awaiting Backend) ====================

export type TeacherCourseworkStatus = 'DRAFT' | 'PUBLISHED' | 'CLOSED';

export type TeacherSubmissionStatus =
    | 'NOT_SUBMITTED'
    | 'SUBMITTED'
    | 'LATE'
    | 'GRADED'
    | 'RETURNED';

/**
 * Coursework assignment contract targeting one of the Teacher's assigned course/section scopes.
 */
export interface TeacherCourseworkAssignmentSummary {
    id: string;
    tenantId: string;
    teacherId?: string | null;
    teacherAssignmentId: string;
    courseId: string;
    courseTitle: string;
    programId?: string | null;
    sectionId?: string | null;
    academicYearId?: string | null;
    termId?: string | null;
    title: string;
    description?: string | null;
    status: TeacherCourseworkStatus;
    dueAt?: string | null; // ISO 8601
    maxScore?: number | null;
    submissionCount?: number;
    gradedCount?: number;
    createdAt?: string | null;
    updatedAt?: string | null;
}

export interface ListTeacherCourseworkAssignmentsQuery {
    teacherAssignmentId?: string;
    status?: TeacherCourseworkStatus;
    search?: string;
    page?: number;
    limit?: number;
}

export interface TeacherCourseworkAssignmentListResponse {
    tenantId?: string;
    teacherId?: string;
    items: TeacherCourseworkAssignmentSummary[];
    pagination?: PaginationMeta;
}

export type TeacherCourseworkCreateStatus = 'DRAFT' | 'PUBLISHED';

export interface CreateTeacherCourseworkAssignmentRequest {
    teacherAssignmentId: string;
    title: string;
    description?: string | null;
    status: TeacherCourseworkCreateStatus;
    dueAt?: string | null;
    maxScore?: number | null;
}

export interface UpdateTeacherCourseworkAssignmentRequest {
    title: string;
    description?: string | null;
    status: TeacherCourseworkStatus;
    dueAt?: string | null;
    maxScore?: number | null;
}

export interface TeacherCourseworkFormValues {
    teacherAssignmentId: string;
    title: string;
    description: string;
    status: TeacherCourseworkStatus;
    dueDateLocal: string;
    maxScore: string;
}

export type TeacherCourseworkFieldName = keyof TeacherCourseworkFormValues;
export type TeacherCourseworkFieldErrors = Partial<Record<TeacherCourseworkFieldName, string>>;

export interface TeacherCourseworkMutationResponse {
    assignment: TeacherCourseworkAssignmentSummary;
    message?: string;
}

export interface TeacherSubmissionSummary {
    id: string;
    tenantId: string;
    courseworkAssignmentId: string;
    studentId: string;
    studentName?: string | null;
    studentCode?: string | null;
    status: TeacherSubmissionStatus;
    submittedAt?: string | null;
    score?: number | null;
    maxScore?: number | null;
    feedback?: string | null;
    gradedAt?: string | null;
}

export interface ListAssignmentSubmissionsQuery {
    status?: TeacherSubmissionStatus;
    search?: string;
    page?: number;
    limit?: number;
}

export interface TeacherAssignmentSubmissionsResponse {
    tenantId?: string;
    teacherId?: string;
    courseworkAssignmentId: string;
    assignment?: TeacherCourseworkAssignmentSummary;
    items: TeacherSubmissionSummary[];
    pagination?: PaginationMeta;
}

// ==================== Step 7.6B Assessment Contracts (Awaiting Backend) ====================

export type TeacherAssessmentKind = 'QUIZ' | 'EXAM' | 'TEST' | 'PROJECT' | 'PRACTICAL';

export type TeacherAssessmentStatus = 'DRAFT' | 'PUBLISHED' | 'CLOSED' | 'CANCELLED';

export type TeacherAssessmentCreateStatus = 'DRAFT' | 'PUBLISHED';

export type TeacherAssessmentScoreEntryStatus = 'UNGRADED' | 'SCORED' | 'ABSENT' | 'EXEMPT';

export type TeacherAssessmentDetailTab = 'overview' | 'scorebook' | 'history';

/**
 * Canonical offering summary authorized for Teacher Assessments (`GET /lms/assessments/offerings`).
 * Co-instructors sharing the same course/program/section/period offering resolve to the
 * same stable `offeringId` rather than using per-teacher `teacherAssignmentId`.
 */
export interface TeacherAssessmentOfferingSummary {
    offeringId: string;
    tenantId: string;
    authorizedTeacherId?: string | null;
    instructorTeacherAssignmentId?: string | null;
    scope: TeacherAssignmentScope;
    programType?: ProgramType | null;
    programId?: string | null;
    programName?: string | null;
    academicClassId?: string | null;
    academicClassName?: string | null;
    sectionId?: string | null;
    sectionName?: string | null;
    courseId: string;
    courseTitle: string;
    courseCode?: string | null;
    academicYearId?: string | null;
    academicYearName?: string | null;
    academicYearStatus?: AcademicCalendarStatus | null;
    termId?: string | null;
    termName?: string | null;
    termStatus?: AcademicCalendarStatus | null;
    schoolTimezone?: string | null;
    schoolToday?: string | null; // YYYY-MM-DD
    isPeriodLocked?: boolean;
    lockReason?: string | null;
}

export interface TeacherAssessmentOfferingsResponse {
    tenantId?: string;
    teacherId?: string;
    schoolTimezone?: string | null;
    schoolToday?: string | null; // YYYY-MM-DD
    items: TeacherAssessmentOfferingSummary[];
}

export interface TeacherAssessmentSummary {
    id: string;
    tenantId: string;
    offeringId: string;
    authorizedTeacherId?: string | null;
    instructorTeacherAssignmentId?: string | null;
    courseId: string;
    courseTitle: string;
    courseCode?: string | null;
    scope?: TeacherAssignmentScope | null;
    programType?: ProgramType | null;
    programId?: string | null;
    programName?: string | null;
    academicClassId?: string | null;
    academicClassName?: string | null;
    sectionId?: string | null;
    sectionName?: string | null;
    academicYearId?: string | null;
    academicYearName?: string | null;
    academicYearStatus?: AcademicCalendarStatus | null;
    termId?: string | null;
    termName?: string | null;
    termStatus?: AcademicCalendarStatus | null;
    title: string;
    kind: TeacherAssessmentKind;
    description?: string | null;
    status: TeacherAssessmentStatus;
    scheduledDate?: string | null; // YYYY-MM-DD
    maxScore: number;
    participantCount?: number;
    scoredCount?: number;
    ungradedCount?: number;
    absentCount?: number;
    exemptCount?: number;
    resultsPublished: boolean;
    /**
     * Mandatory server-persisted latch tracking whether results have EVER been published
     * for this assessment (`false` when newly created, permanently `true` once published
     * even if `resultsPublished` is later hidden back to `false`). Backend must include this
     * boolean on every assessment response; missing/invalid values fail closed.
     */
    hasResultsEverBeenPublished: boolean;
    resultsPublishedAt?: string | null;
    resultsPublishedByTeacherId?: string | null;
    resultsPublishedByTeacherName?: string | null;
    createdByTeacherId?: string | null;
    createdByTeacherName?: string | null;
    updatedByTeacherId?: string | null;
    updatedByTeacherName?: string | null;
    createdAt?: string | null;
    updatedAt?: string | null;
    isMetadataEditable: boolean;
    isGradesEditable: boolean;
    canDelete: boolean;
    canPublishResults: boolean;
    lockReason?: string | null;
}

export interface ListTeacherAssessmentsQuery {
    search?: string;
    status?: TeacherAssessmentStatus;
    kind?: TeacherAssessmentKind;
    offeringId?: string;
    page?: number;
    limit?: number;
}

export interface TeacherAssessmentListResponse {
    tenantId?: string;
    teacherId?: string;
    items: TeacherAssessmentSummary[];
    pagination?: PaginationMeta;
}

export interface CreateTeacherAssessmentRequest {
    offeringId: string;
    title: string;
    kind: TeacherAssessmentKind;
    description?: string | null;
    scheduledDate?: string | null; // YYYY-MM-DD
    maxScore: number;
    status: TeacherAssessmentCreateStatus;
}

export interface UpdateTeacherAssessmentRequest {
    title?: string;
    kind?: TeacherAssessmentKind;
    description?: string | null;
    scheduledDate?: string | null; // YYYY-MM-DD
    maxScore?: number;
    status?: TeacherAssessmentStatus;
}

export interface PublishAssessmentResultsRequest {
    resultsPublished: boolean;
}

export interface TeacherAssessmentFormValues {
    offeringId: string;
    title: string;
    kind: TeacherAssessmentKind;
    description: string;
    scheduledDate: string;
    maxScoreInput: string;
    status: TeacherAssessmentStatus;
}

export type TeacherAssessmentFieldErrors = Partial<
    Record<
        'offeringId' | 'title' | 'kind' | 'description' | 'scheduledDate' | 'maxScoreInput' | 'status',
        string
    >
>;

export interface TeacherAssessmentParticipantGrade {
    id?: string | null;
    tenantId: string;
    assessmentId: string;
    offeringId?: string | null;
    studentId: string;
    enrollmentId: string;
    studentCode?: string | null;
    studentName: string;
    enrollmentType?: EnrollmentType | null;
    enrollmentStatus?: EnrollmentLifecycleStatus | null;
    isHistoricalParticipant?: boolean;
    entryStatus: TeacherAssessmentScoreEntryStatus;
    score: number | null;
    maxScore: number;
    remarks?: string | null;
    recordedAt?: string | null;
    recordedByTeacherId?: string | null;
    recordedByTeacherName?: string | null;
    updatedAt?: string | null;
    updatedByTeacherId?: string | null;
    updatedByTeacherName?: string | null;
    lastCorrectionReason?: string | null;
}

export interface TeacherAssessmentScorebookCounts {
    totalParticipants: number;
    scoredCount: number;
    ungradedCount: number;
    absentCount: number;
    exemptCount: number;
}

export interface TeacherAssessmentGradebookResponse {
    tenantId: string;
    authorizedTeacherId?: string | null;
    assessment: TeacherAssessmentSummary;
    participants: TeacherAssessmentParticipantGrade[];
    counts: TeacherAssessmentScorebookCounts;
}

export interface TeacherAssessmentGradeEntryInput {
    studentId: string;
    enrollmentId: string;
    entryStatus: TeacherAssessmentScoreEntryStatus;
    score: number | null;
    remarks?: string | null;
}

export interface SaveTeacherAssessmentGradesRequest {
    correctionReason?: string | null;
    entries: TeacherAssessmentGradeEntryInput[];
}

export interface TeacherAssessmentGradeRevision {
    id: string;
    tenantId: string;
    assessmentId: string;
    studentId: string;
    studentName: string;
    studentCode?: string | null;
    previousEntryStatus?: TeacherAssessmentScoreEntryStatus | null;
    previousScore: number | null;
    newEntryStatus: TeacherAssessmentScoreEntryStatus;
    newScore: number | null;
    previousRemarks?: string | null;
    newRemarks?: string | null;
    correctionReason?: string | null;
    changedAt: string;
    changedByTeacherId?: string | null;
    changedByTeacherName?: string | null;
    wasPostPublicationCorrection: boolean;
}

export interface TeacherAssessmentGradeHistoryResponse {
    tenantId?: string;
    teacherId?: string;
    assessmentId: string;
    items: TeacherAssessmentGradeRevision[];
    pagination?: PaginationMeta;
}

export type TeacherAttendanceStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';

export interface TeacherAttendanceRecordSummary {
    id?: string;
    tenantId: string;
    teacherAssignmentId: string;
    studentId: string;
    studentName?: string | null;
    studentCode?: string | null;
    attendanceDate: string; // YYYY-MM-DD
    status: TeacherAttendanceStatus;
    note?: string | null;
    recordedAt?: string | null;
}

export interface TeacherAttendanceSheetSummary {
    tenantId?: string;
    teacherAssignmentId: string;
    attendanceDate: string; // YYYY-MM-DD
    records: TeacherAttendanceRecordSummary[];
    presentCount?: number;
    absentCount?: number;
    lateCount?: number;
    excusedCount?: number;
}

// ==================== Step 7.5B Release 1 Attendance Session Contracts (Awaiting Backend) ====================

/**
 * Canonical offering summary authorized for attendance (`GET /lms/attendance/offerings`).
 * Co-instructors sharing the same course/program/section/period offering resolve to the
 * same stable `offeringId` rather than using per-teacher `teacherAssignmentId`.
 */
export interface TeacherAttendanceOfferingSummary {
    offeringId: string;
    tenantId: string;
    authorizedTeacherId?: string | null;
    instructorTeacherAssignmentId?: string | null;
    scope: TeacherAssignmentScope;
    programType?: ProgramType | null;
    programId?: string | null;
    programName?: string | null;
    academicClassId?: string | null;
    academicClassName?: string | null;
    sectionId?: string | null;
    sectionName?: string | null;
    courseId: string;
    courseTitle: string;
    courseCode?: string | null;
    academicYearId?: string | null;
    academicYearName?: string | null;
    academicYearStatus?: AcademicCalendarStatus | null;
    termId?: string | null;
    termName?: string | null;
    termStatus?: AcademicCalendarStatus | null;
    schoolTimezone?: string | null;
    schoolToday?: string | null; // YYYY-MM-DD
}

export interface TeacherAttendanceOfferingsResponse {
    tenantId?: string;
    teacherId?: string;
    schoolTimezone?: string | null;
    schoolToday?: string | null; // YYYY-MM-DD
    items: TeacherAttendanceOfferingSummary[];
}

export interface TeacherAttendanceEligibleStudent {
    studentId: string;
    tenantId: string;
    enrollmentId: string;
    enrollmentType: EnrollmentType;
    enrollmentStatus: EnrollmentLifecycleStatus;
    firstName: string;
    lastName: string;
    studentCode?: string | null;
    programName?: string | null;
    academicClassName?: string | null;
    sectionName?: string | null;
}

export interface TeacherAttendanceSessionMetadata {
    id: string;
    tenantId: string;
    offeringId: string;
    attendanceDate: string; // YYYY-MM-DD
    createdByTeacherId: string;
    createdByTeacherName?: string | null;
    submittedAt: string;
    updatedAt?: string | null;
    updatedByTeacherId?: string | null;
    updatedByTeacherName?: string | null;
    isEditable: boolean;
    lockReason?: string | null;
}

export interface TeacherAttendanceSessionRecord {
    id: string;
    sessionId: string;
    tenantId: string;
    offeringId: string;
    attendanceDate: string; // YYYY-MM-DD
    studentId: string;
    enrollmentId: string;
    enrollmentType?: EnrollmentType;
    enrollmentStatus?: EnrollmentLifecycleStatus;
    studentName: string;
    studentCode?: string | null;
    status: TeacherAttendanceStatus;
    note?: string | null;
    recordedByTeacherId?: string | null;
    recordedAt?: string | null;
    updatedByTeacherId?: string | null;
    updatedAt?: string | null;
    correctionReason?: string | null;
}

export interface TeacherAttendanceSessionCounts {
    presentCount: number;
    absentCount: number;
    lateCount: number;
    excusedCount: number;
    totalEligibleCount?: number;
}

export interface TeacherAttendanceSessionResponse {
    tenantId: string;
    offeringId: string;
    attendanceDate: string; // YYYY-MM-DD
    authorizedTeacherId: string;
    schoolTimezone?: string | null;
    schoolToday?: string | null; // YYYY-MM-DD
    academicYearStatus?: AcademicCalendarStatus | null;
    termStatus?: AcademicCalendarStatus | null;
    session: TeacherAttendanceSessionMetadata | null;
    eligibleStudents: TeacherAttendanceEligibleStudent[];
    records: TeacherAttendanceSessionRecord[];
    counts: TeacherAttendanceSessionCounts;
}

export interface TeacherAttendanceEntryInput {
    studentId: string;
    enrollmentId: string;
    status: TeacherAttendanceStatus;
    note?: string | null;
}

export interface CreateTeacherAttendanceSessionRequest {
    offeringId: string;
    attendanceDate: string; // YYYY-MM-DD
    entries: TeacherAttendanceEntryInput[];
}

export interface UpdateTeacherAttendanceSessionRequest {
    correctionReason: string;
    entries: TeacherAttendanceEntryInput[];
}

export interface ListTeacherAttendanceHistoryQuery {
    offeringId?: string;
    fromDate?: string;
    toDate?: string;
    page?: number;
    limit?: number;
}

export interface TeacherAttendanceHistoryItem {
    sessionId: string;
    tenantId: string;
    offeringId: string;
    courseTitle: string;
    courseCode?: string | null;
    scope: TeacherAssignmentScope;
    programType?: ProgramType | null;
    programName?: string | null;
    sectionName?: string | null;
    attendanceDate: string; // YYYY-MM-DD
    submittedAt: string;
    createdByTeacherId?: string | null;
    createdByTeacherName?: string | null;
    updatedAt?: string | null;
    updatedByTeacherName?: string | null;
    isEditable: boolean;
    lockReason?: string | null;
    counts: TeacherAttendanceSessionCounts;
}

export interface TeacherAttendanceHistoryResponse {
    tenantId?: string;
    teacherId?: string;
    items: TeacherAttendanceHistoryItem[];
    pagination?: PaginationMeta;
}

// ==================== Step 7.8 Course Announcement Contracts (Awaiting Backend) ====================

export type TeacherAnnouncementStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export type TeacherAnnouncementCreateStatus = 'DRAFT' | 'PUBLISHED';

/**
 * Canonical offering summary authorized for Teacher Course Announcements
 * (`GET /lms/announcements/offerings`). Shared across co-instructors rather than
 * using per-teacher `teacherAssignmentId`.
 */
export interface TeacherAnnouncementOfferingSummary {
    offeringId: string;
    tenantId: string;
    authorizedTeacherId?: string | null;
    instructorTeacherAssignmentId?: string | null;
    scope: TeacherAssignmentScope;
    programType?: ProgramType | null;
    programId?: string | null;
    programName?: string | null;
    academicClassId?: string | null;
    academicClassName?: string | null;
    sectionId?: string | null;
    sectionName?: string | null;
    courseId: string;
    courseTitle: string;
    courseCode?: string | null;
    academicYearId?: string | null;
    academicYearName?: string | null;
    academicYearStatus?: AcademicCalendarStatus | null;
    termId?: string | null;
    termName?: string | null;
    termStatus?: AcademicCalendarStatus | null;
    schoolTimezone?: string | null;
    schoolToday?: string | null; // YYYY-MM-DD
    isPeriodLocked?: boolean;
    lockReason?: string | null;
}

export interface TeacherAnnouncementOfferingsResponse {
    tenantId?: string;
    teacherId?: string;
    schoolTimezone?: string | null;
    schoolToday?: string | null; // YYYY-MM-DD
    items: TeacherAnnouncementOfferingSummary[];
}

export interface TeacherAnnouncementSummary {
    id: string;
    tenantId: string;
    offeringId: string;
    authorizedTeacherId?: string | null;
    instructorTeacherAssignmentId?: string | null;
    courseId: string;
    courseTitle: string;
    courseCode?: string | null;
    scope?: TeacherAssignmentScope | null;
    programType?: ProgramType | null;
    programId?: string | null;
    programName?: string | null;
    academicClassId?: string | null;
    academicClassName?: string | null;
    sectionId?: string | null;
    sectionName?: string | null;
    academicYearId?: string | null;
    academicYearName?: string | null;
    academicYearStatus?: AcademicCalendarStatus | null;
    termId?: string | null;
    termName?: string | null;
    termStatus?: AcademicCalendarStatus | null;
    title: string;
    body: string;
    status: TeacherAnnouncementStatus;
    createdAt?: string | null;
    updatedAt?: string | null;
    publishedAt?: string | null;
    archivedAt?: string | null;
    createdByTeacherId?: string | null;
    createdByTeacherName?: string | null;
    publishedByTeacherId?: string | null;
    publishedByTeacherName?: string | null;
    updatedByTeacherId?: string | null;
    updatedByTeacherName?: string | null;
    archivedByTeacherId?: string | null;
    archivedByTeacherName?: string | null;
    isEdited: boolean;
    /**
     * Explicit backend guarantee that immutable revision history is enabled for published edits.
     * Fails closed to `false` when omitted so published editing cannot occur without revision tracking.
     */
    supportsRevisionHistory: boolean;
    isEditable: boolean;
    canPublish: boolean;
    canArchive: boolean;
    canDelete: boolean;
    lockReason?: string | null;
}

export interface ListTeacherAnnouncementsQuery {
    search?: string;
    status?: TeacherAnnouncementStatus;
    offeringId?: string;
    page?: number;
    limit?: number;
}

export interface TeacherAnnouncementListResponse {
    tenantId?: string;
    teacherId?: string;
    items: TeacherAnnouncementSummary[];
    pagination?: PaginationMeta;
}

export interface CreateTeacherAnnouncementRequest {
    offeringId: string;
    title: string;
    body: string;
    status?: TeacherAnnouncementCreateStatus;
}

export interface UpdateTeacherAnnouncementRequest {
    title?: string;
    body?: string;
}

export interface TeacherAnnouncementFormValues {
    offeringId: string;
    title: string;
    body: string;
}

export type TeacherAnnouncementFieldErrors = Partial<
    Record<'offeringId' | 'title' | 'body', string>
>;
