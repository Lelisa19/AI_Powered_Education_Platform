import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, AuthProvider, type AuthContextType } from '../app/providers/AuthProvider';
import * as tenantProviderModule from '../app/providers/TenantProvider';
import { TenantProvider } from '../app/providers/TenantProvider';
import { PERMISSIONS } from '../constants/permissions';
import { useAssignmentRoster } from '../modules/teachers/hooks/useAssignmentRoster';
import { useCourseworkSubmissions } from '../modules/teachers/hooks/useCourseworkSubmissions';
import { useTeacherAnnouncements } from '../modules/teachers/hooks/useTeacherAnnouncements';
import { useTeacherAssessments } from '../modules/teachers/hooks/useTeacherAssessments';
import { useTeacherAssignments } from '../modules/teachers/hooks/useTeacherAssignments';
import { useTeacherAttendance } from '../modules/teachers/hooks/useTeacherAttendance';
import { useTeacherClasses } from '../modules/teachers/hooks/useTeacherClasses';
import { useTeacherDashboard } from '../modules/teachers/hooks/useTeacherDashboard';
import { API_ENDPOINTS } from '../services/api/api-endpoints';
import * as tenantService from '../services/api/tenant-service';
import type { AuthenticatedUser, SchoolAuthenticatedUser } from '../types/auth';
import {
    TEST_TENANT_ALPHA,
    TEST_TENANT_BETA,
    buildTestPlatformAdminUser,
    buildTestSchoolUser,
    configureTestUrl,
    installApiTestBoundary,
    resetTestUrl,
} from './http-test-boundary';

type TenantContextValue = ReturnType<typeof tenantProviderModule.useTenantContext>;

interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function buildTenantState(overrides: Partial<TenantContextValue> = {}): TenantContextValue {
    const resolvedTenantId =
        'tenantId' in overrides ? (overrides.tenantId ?? null) : TEST_TENANT_ALPHA;
    const resolvedClassification =
        'classification' in overrides ? (overrides.classification ?? 'SCHOOL') : 'SCHOOL';

    return {
        hostname: resolvedClassification === 'SCHOOL' ? 'alpha.school.test' : 'localhost',
        classification: resolvedClassification,
        tenantId: resolvedTenantId,
        schoolName: 'Alpha Test School',
        schoolLogoUrl: null,
        schoolFaviconUrl: null,
        schoolBranding: null,
        isResolving: false,
        allowsPublicRegistration: false,
        allowPendingStudentPortalAccess: false,
        ...overrides,
    };
}

function buildTeacherUser(
    teacherId: string,
    tenantId: string = TEST_TENANT_ALPHA,
    permissions: string[] = [
        PERMISSIONS.COURSES.READ,
        PERMISSIONS.STUDENTS.READ,
        PERMISSIONS.ASSIGNMENTS.READ,
        PERMISSIONS.ASSIGNMENTS.CREATE,
        PERMISSIONS.ASSIGNMENTS.UPDATE,
        PERMISSIONS.ATTENDANCE.READ,
        PERMISSIONS.ATTENDANCE.CREATE,
        PERMISSIONS.ATTENDANCE.UPDATE,
        PERMISSIONS.ASSESSMENTS.READ,
        PERMISSIONS.ASSESSMENTS.CREATE,
        PERMISSIONS.ASSESSMENTS.UPDATE,
        PERMISSIONS.ASSESSMENTS.DELETE,
        PERMISSIONS.ASSESSMENTS.GRADE,
        PERMISSIONS.ANNOUNCEMENTS.READ,
        PERMISSIONS.ANNOUNCEMENTS.CREATE,
        PERMISSIONS.ANNOUNCEMENTS.UPDATE,
        PERMISSIONS.ANNOUNCEMENTS.DELETE,
        PERMISSIONS.ANNOUNCEMENTS.PUBLISH,
    ]
): SchoolAuthenticatedUser {
    return buildTestSchoolUser('TEACHER', {
        id: teacherId,
        email: `${teacherId}@school.test`,
        firstName: 'Teacher',
        lastName: teacherId,
        tenantId,
        permissions,
    });
}

function buildTeachingAssignmentPayload(
    id: string,
    teacherId: string,
    tenantId = TEST_TENANT_ALPHA,
    courseTitle = `Course ${id}`
) {
    return {
        id,
        tenantId,
        scope: 'STANDALONE_COURSE' as const,
        programCourseId: null,
        programId: null,
        programName: null,
        programType: null,
        courseId: `course-${id}`,
        courseTitle,
        courseCode: `CODE-${id}`,
        teacherId,
        teacherName: `Teacher ${teacherId}`,
        teacherEmail: null,
        teacherDepartment: null,
        academicYearId: 'ay-1',
        academicYearName: '2026',
        academicYearStatus: 'ACTIVE' as const,
        termId: 'term-1',
        termName: 'Term 1',
        termStatus: 'ACTIVE' as const,
        sectionId: null,
        sectionName: null,
        academicClassId: null,
        academicClassName: null,
        courseStatus: 'ACTIVE' as const,
        isPrimaryInstructor: true,
        enrolledStudentCount: 1,
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
    };
}

function buildRosterStudentPayload(
    studentId: string,
    tenantId = TEST_TENANT_ALPHA,
    firstName = 'Abebe'
) {
    return {
        studentId,
        tenantId,
        firstName,
        lastName: studentId,
        email: null,
        studentCode: `STU-${studentId}`,
        enrollmentId: `enr-${studentId}`,
        enrollmentType: 'STANDALONE_COURSE' as const,
        enrollmentStatus: 'ACTIVE' as const,
        programId: null,
        programName: null,
        academicClassId: null,
        academicClassName: null,
        sectionId: null,
        sectionName: null,
        enrolledAt: '2026-01-10T00:00:00.000Z',
    };
}

function buildCourseworkAssignmentPayload(
    id: string,
    teacherAssignmentId: string,
    teacherId: string,
    tenantId = TEST_TENANT_ALPHA,
    title = `Homework ${id}`
) {
    return {
        id,
        tenantId,
        teacherId,
        teacherAssignmentId,
        courseId: `course-${teacherAssignmentId}`,
        courseTitle: `Course ${teacherAssignmentId}`,
        programId: null,
        sectionId: null,
        academicYearId: 'ay-1',
        termId: 'term-1',
        title,
        description: `Instructions for ${title}`,
        status: 'PUBLISHED' as const,
        dueAt: '2026-06-01T23:59:59.000Z',
        maxScore: 100,
        submissionCount: 1,
        gradedCount: 0,
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
    };
}

function buildSubmissionPayload(
    id: string,
    assignmentId: string,
    studentId: string,
    tenantId = TEST_TENANT_ALPHA
) {
    return {
        id,
        tenantId,
        courseworkAssignmentId: assignmentId,
        studentId,
        studentName: `Student ${studentId}`,
        studentCode: `STU-${studentId}`,
        status: 'SUBMITTED' as const,
        submittedAt: '2026-03-10T10:00:00.000Z',
        score: null,
        maxScore: 100,
        feedback: null,
        gradedAt: null,
    };
}

function buildOfferingSummaryPayload(
    offeringId: string,
    teacherId: string,
    tenantId = TEST_TENANT_ALPHA,
    options: {
        schoolTimezone?: string | null;
        schoolToday?: string | null;
        termStatus?: 'ACTIVE' | 'COMPLETED';
        isPeriodLocked?: boolean;
    } = {}
) {
    return {
        offeringId,
        tenantId,
        authorizedTeacherId: teacherId,
        instructorTeacherAssignmentId: `ta-${offeringId}`,
        scope: 'STANDALONE_COURSE' as const,
        programType: null,
        programId: null,
        programName: null,
        academicClassId: null,
        academicClassName: null,
        sectionId: null,
        sectionName: null,
        courseId: `course-${offeringId}`,
        courseTitle: `Offering ${offeringId}`,
        courseCode: `OFF-${offeringId}`,
        academicYearId: 'ay-1',
        academicYearName: '2026',
        academicYearStatus: 'ACTIVE' as const,
        termId: 'term-1',
        termName: 'Term 1',
        termStatus: options.termStatus ?? ('ACTIVE' as const),
        schoolTimezone: options.schoolTimezone ?? 'Africa/Addis_Ababa',
        schoolToday: options.schoolToday ?? '2026-04-01',
        ...(options.isPeriodLocked !== undefined ? { isPeriodLocked: options.isPeriodLocked } : {}),
        lockReason: options.isPeriodLocked ? 'Period locked' : null,
    };
}

function buildAttendanceSheetPayload(
    offeringId: string,
    attendanceDate: string,
    teacherId: string,
    tenantId = TEST_TENANT_ALPHA,
    options: {
        withRecordedSession?: boolean;
        schoolTimezone?: string | null;
        schoolToday?: string | null;
        studentId?: string;
    } = {}
) {
    const studentId = options.studentId ?? 'stu-att-1';
    const sessionId = `sess-${offeringId}-${attendanceDate}`;
    return {
        tenantId,
        offeringId,
        attendanceDate,
        authorizedTeacherId: teacherId,
        schoolTimezone: options.schoolTimezone ?? 'Africa/Addis_Ababa',
        schoolToday: options.schoolToday ?? attendanceDate,
        academicYearStatus: 'ACTIVE' as const,
        termStatus: 'ACTIVE' as const,
        session: options.withRecordedSession
            ? {
                  id: sessionId,
                  tenantId,
                  offeringId,
                  attendanceDate,
                  createdByTeacherId: teacherId,
                  createdByTeacherName: `Teacher ${teacherId}`,
                  submittedAt: `${attendanceDate}T08:00:00.000Z`,
                  updatedAt: `${attendanceDate}T08:05:00.000Z`,
                  updatedByTeacherId: null,
                  updatedByTeacherName: null,
                  isEditable: true,
                  lockReason: null,
              }
            : null,
        eligibleStudents: [
            {
                studentId,
                tenantId,
                enrollmentId: `enr-${studentId}`,
                enrollmentType: 'STANDALONE_COURSE' as const,
                enrollmentStatus: 'ACTIVE' as const,
                firstName: 'Selam',
                lastName: studentId,
                studentCode: `CODE-${studentId}`,
                programName: null,
                academicClassName: null,
                sectionName: null,
            },
        ],
        records: options.withRecordedSession
            ? [
                  {
                      id: `rec-${studentId}`,
                      sessionId,
                      tenantId,
                      offeringId,
                      attendanceDate,
                      studentId,
                      enrollmentId: `enr-${studentId}`,
                      studentName: `Selam ${studentId}`,
                      studentCode: `CODE-${studentId}`,
                      status: 'PRESENT' as const,
                      note: null,
                      recordedByTeacherId: teacherId,
                      recordedAt: `${attendanceDate}T08:00:00.000Z`,
                      updatedByTeacherId: null,
                      updatedAt: null,
                      correctionReason: null,
                  },
              ]
            : [],
    };
}

function buildAttendanceHistoryItemPayload(
    sessionId: string,
    offeringId: string,
    attendanceDate: string,
    teacherId: string,
    tenantId = TEST_TENANT_ALPHA
) {
    return {
        sessionId,
        tenantId,
        offeringId,
        courseTitle: `Offering ${offeringId}`,
        courseCode: `OFF-${offeringId}`,
        scope: 'STANDALONE_COURSE' as const,
        programType: null,
        programName: null,
        sectionName: null,
        attendanceDate,
        submittedAt: `${attendanceDate}T08:00:00.000Z`,
        createdByTeacherId: teacherId,
        createdByTeacherName: `Teacher ${teacherId}`,
        updatedAt: null,
        updatedByTeacherName: null,
        isEditable: true,
        lockReason: null,
        counts: {
            presentCount: 1,
            absentCount: 0,
            lateCount: 0,
            excusedCount: 0,
            totalEligibleCount: 1,
        },
    };
}

function buildAssessmentPayload(
    id: string,
    offeringId: string,
    teacherId: string,
    tenantId = TEST_TENANT_ALPHA,
    title = `Assessment ${id}`
) {
    return {
        id,
        tenantId,
        offeringId,
        authorizedTeacherId: teacherId,
        instructorTeacherAssignmentId: `ta-${offeringId}`,
        courseId: `course-${offeringId}`,
        courseTitle: `Offering ${offeringId}`,
        courseCode: `OFF-${offeringId}`,
        scope: 'STANDALONE_COURSE' as const,
        academicYearId: 'ay-1',
        academicYearName: '2026',
        academicYearStatus: 'ACTIVE' as const,
        termId: 'term-1',
        termName: 'Term 1',
        termStatus: 'ACTIVE' as const,
        title,
        kind: 'QUIZ' as const,
        description: null,
        status: 'DRAFT' as const,
        scheduledDate: '2026-04-15',
        maxScore: 100,
        participantCount: 1,
        scoredCount: 0,
        ungradedCount: 1,
        absentCount: 0,
        exemptCount: 0,
        resultsPublished: false,
        hasResultsEverBeenPublished: false,
        resultsPublishedAt: null,
        resultsPublishedByTeacherId: null,
        resultsPublishedByTeacherName: null,
        createdByTeacherId: teacherId,
        createdByTeacherName: `Teacher ${teacherId}`,
        updatedByTeacherId: null,
        updatedByTeacherName: null,
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
        isMetadataEditable: true,
        isGradesEditable: true,
        canDelete: true,
        canPublishResults: false,
        lockReason: null,
    };
}

function buildAnnouncementPayload(
    id: string,
    offeringId: string,
    teacherId: string,
    tenantId = TEST_TENANT_ALPHA,
    options: {
        title?: string;
        termStatus?: 'ACTIVE' | 'COMPLETED';
        canDelete?: boolean;
        status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
    } = {}
) {
    const status = options.status ?? 'DRAFT';
    return {
        id,
        tenantId,
        offeringId,
        authorizedTeacherId: teacherId,
        instructorTeacherAssignmentId: `ta-${offeringId}`,
        courseId: `course-${offeringId}`,
        courseTitle: `Offering ${offeringId}`,
        courseCode: `OFF-${offeringId}`,
        scope: 'STANDALONE_COURSE' as const,
        academicYearId: 'ay-1',
        academicYearName: '2026',
        academicYearStatus: 'ACTIVE' as const,
        termId: 'term-1',
        termName: 'Term 1',
        termStatus: options.termStatus ?? ('ACTIVE' as const),
        title: options.title ?? `Notice ${id}`,
        body: `Announcement body for ${id}`,
        status,
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
        publishedAt: status === 'PUBLISHED' ? '2026-03-02T00:00:00.000Z' : null,
        archivedAt: status === 'ARCHIVED' ? '2026-03-03T00:00:00.000Z' : null,
        createdByTeacherId: teacherId,
        createdByTeacherName: `Teacher ${teacherId}`,
        publishedByTeacherId: status === 'PUBLISHED' ? teacherId : null,
        publishedByTeacherName: status === 'PUBLISHED' ? `Teacher ${teacherId}` : null,
        updatedByTeacherId: null,
        updatedByTeacherName: null,
        archivedByTeacherId: status === 'ARCHIVED' ? teacherId : null,
        archivedByTeacherName: status === 'ARCHIVED' ? `Teacher ${teacherId}` : null,
        isEdited: false,
        supportsRevisionHistory: true,
        isEditable: status === 'DRAFT',
        canPublish: status === 'DRAFT',
        canArchive: status === 'PUBLISHED',
        canDelete: options.canDelete ?? status === 'DRAFT',
        lockReason: null,
    };
}

function buildAuthValue(user: AuthenticatedUser | null): AuthContextType {
    return {
        user,
        isAuthenticated: user !== null,
        isLoading: false,
        authError: null,
        suppressReturnRedirect: false,
        login: async () => {
            throw new Error('Unexpected login call in context harness');
        },
        register: async () => {
            throw new Error('Unexpected register call in context harness');
        },
        logout: async () => {},
    };
}

function createControlledHookHarness(
    initialUser: AuthenticatedUser | null,
    initialTenant: TenantContextValue = buildTenantState()
) {
    let currentTenant = initialTenant;
    vi.spyOn(tenantProviderModule, 'useTenantContext').mockImplementation(() => currentTenant);

    let renderResult: ReturnType<typeof render> | null = null;
    let currentNode: React.ReactElement | null = null;

    return {
        mount(node: React.ReactElement) {
            currentNode = node;
            renderResult = render(
                <AuthContext.Provider value={buildAuthValue(initialUser)}>
                    {node}
                </AuthContext.Provider>
            );
            return renderResult;
        },
        transition(
            nextUser: AuthenticatedUser | null,
            nextTenant?: Partial<TenantContextValue>,
            nextNode?: React.ReactElement
        ) {
            if (nextTenant) {
                currentTenant = buildTenantState({
                    ...currentTenant,
                    ...nextTenant,
                });
            }
            if (nextNode) {
                currentNode = nextNode;
            }
            if (!renderResult || !currentNode) {
                throw new Error('Harness must be mounted before transitioning');
            }
            renderResult.rerender(
                <AuthContext.Provider value={buildAuthValue(nextUser)}>
                    {currentNode}
                </AuthContext.Provider>
            );
        },
        unmount() {
            renderResult?.unmount();
        },
    };
}

// ==================== Probe Components ====================

function TeacherDashboardProbe() {
    const { login, logout, user } = React.useContext(AuthContext) ?? {
        login: async () => {},
        logout: async () => {},
        user: null,
    };
    const state = useTeacherDashboard();
    return (
        <div>
            <span data-testid="dash-user">{user?.id ?? 'NONE'}</span>
            <span data-testid="dash-valid">{String(state.isSchoolSessionValid)}</span>
            <span data-testid="dash-auth-err">{state.authOrTenantError ?? 'NONE'}</span>
            <span data-testid="dash-tenant">{state.tenantId ?? 'NONE'}</span>
            <span data-testid="dash-school">{state.schoolName ?? 'NONE'}</span>
            <span data-testid="dash-courses-loading">{String(state.isLoading)}</span>
            <span data-testid="dash-courses">
                {state.assignments.length > 0
                    ? state.assignments.map((c) => `${c.id}:${c.teacherId}`).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="dash-courses-error">{state.error ?? 'NONE'}</span>
            <button
                type="button"
                onClick={() => void login({ email: 'teacher-2@school.test', password: 'pw' })}
            >
                Login Teacher 2
            </button>
            <button type="button" onClick={() => void logout().catch(() => {})}>
                Logout Teacher
            </button>
        </div>
    );
}

function TeacherClassesProbe({ selectedAssignmentId }: { selectedAssignmentId?: string | null }) {
    const state = useTeacherClasses({ selectedAssignmentId });
    return (
        <div>
            <span data-testid="cls-loading">{String(state.isLoading)}</span>
            <span data-testid="cls-error">{state.error ?? 'NONE'}</span>
            <span data-testid="cls-auth-err">{state.authOrTenantError ?? 'NONE'}</span>
            <span data-testid="cls-ids">
                {state.assignments.length > 0
                    ? state.assignments.map((a) => `${a.id}:${a.courseTitle}`).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="cls-page">{String(state.filters.page)}</span>
            <span data-testid="cls-pagination-page">
                {state.pagination ? String(state.pagination.page) : 'NONE'}
            </span>
            <span data-testid="cls-search-input">{state.searchInput || 'EMPTY'}</span>
            <span data-testid="cls-filter-search">{state.filters.search || 'EMPTY'}</span>
            <span data-testid="cls-filter-scope">{state.filters.scope}</span>
            <span data-testid="cls-detail-loading">{String(state.isDetailLoading)}</span>
            <span data-testid="cls-detail-id">{state.selectedAssignmentDetail?.id ?? 'NONE'}</span>
            <span data-testid="cls-detail-err">{state.detailError ?? 'NONE'}</span>
            <button type="button" onClick={() => state.setSearchInput('SecretClassQuery')}>
                Type Class Search
            </button>
            <button type="button" onClick={() => state.setScopeFilter('STANDALONE_COURSE')}>
                Set Standalone Scope
            </button>
            <button type="button" onClick={() => state.setPage(2)}>
                Next Class Page
            </button>
            <button type="button" onClick={() => state.retryAssignmentDetail()}>
                Retry Class Detail
            </button>
        </div>
    );
}

function AssignmentRosterProbe({
    assignmentId,
    isAssignmentVerified = true,
}: {
    assignmentId: string | null;
    isAssignmentVerified?: boolean;
}) {
    const state = useAssignmentRoster({ assignmentId, isAssignmentVerified });
    return (
        <div>
            <span data-testid="ros-loading">{String(state.isLoading)}</span>
            <span data-testid="ros-students">
                {state.students.length > 0
                    ? state.students.map((s) => `${s.studentId}:${s.firstName}`).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="ros-error">{state.error ?? 'NONE'}</span>
            <span data-testid="ros-search-input">{state.searchInput || 'EMPTY'}</span>
            <span data-testid="ros-filter-search">{state.filters.search || 'EMPTY'}</span>
            <button type="button" onClick={() => state.setSearchInput('SecretStudent')}>
                Search Student
            </button>
        </div>
    );
}

function CourseworkSubmissionsProbe({
    assignmentId,
    isAssignmentVerified = true,
}: {
    assignmentId: string | null;
    isAssignmentVerified?: boolean;
}) {
    const state = useCourseworkSubmissions({ assignmentId, isAssignmentVerified });
    return (
        <div>
            <span data-testid="sub-loading">{String(state.isLoading)}</span>
            <span data-testid="sub-assignment">{state.verifiedAssignment?.id ?? 'NONE'}</span>
            <span data-testid="sub-items">
                {state.submissions.length > 0
                    ? state.submissions.map((s) => `${s.id}:${s.studentId}`).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="sub-error">{state.error ?? 'NONE'}</span>
            <span data-testid="sub-search-input">{state.searchInput || 'EMPTY'}</span>
            <span data-testid="sub-status">{state.filters.status}</span>
            <button type="button" onClick={() => state.setSearchInput('SecretSubmission')}>
                Search Submissions
            </button>
            <button type="button" onClick={() => state.setStatusFilter('SUBMITTED')}>
                Filter Submitted
            </button>
        </div>
    );
}

function TeacherAssignmentsProbe({
    selectedAssignmentId,
}: {
    selectedAssignmentId?: string | null;
}) {
    const state = useTeacherAssignments({ selectedAssignmentId });
    const [verifyResult, setVerifyResult] = React.useState<string>('NONE');

    return (
        <div>
            <span data-testid="asg-loading">{String(state.isLoading)}</span>
            <span data-testid="asg-items">
                {state.assignments.length > 0
                    ? state.assignments.map((a) => `${a.id}:${a.title}`).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="asg-error">{state.error ?? 'NONE'}</span>
            <span data-testid="asg-auth-err">{state.authOrTenantError ?? 'NONE'}</span>
            <span data-testid="asg-teaching-items">
                {state.teachingAssignments.length > 0
                    ? state.teachingAssignments.map((t) => t.id).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="asg-can-courses">{String(state.canReadCourses)}</span>
            <span data-testid="asg-can-read">{String(state.canReadAssignments)}</span>
            <span data-testid="asg-selected-id">{state.selectedAssignmentId ?? 'NONE'}</span>
            <span data-testid="asg-detail-id">{state.selectedAssignmentDetail?.id ?? 'NONE'}</span>
            <span data-testid="asg-detail-verified">
                {String(state.isDetailOwnershipVerified)}
            </span>
            <span data-testid="asg-search-input">{state.searchInput || 'EMPTY'}</span>
            <span data-testid="asg-filter-status">{state.filters.status}</span>
            <span data-testid="asg-verifying-edit">{String(state.isVerifyingEdit)}</span>
            <span data-testid="asg-verify-result">{verifyResult}</span>
            <button type="button" onClick={() => state.setSearchInput('SecretHomework')}>
                Type Assignment Search
            </button>
            <button type="button" onClick={() => state.setStatusFilter('DRAFT')}>
                Filter Assignment Draft
            </button>
            <button type="button" onClick={state.reload}>
                Reload Assignments
            </button>
            <button
                type="button"
                onClick={() => {
                    void state
                        .verifyAssignmentForEdit(selectedAssignmentId ?? 'cw-1')
                        .then((r) => setVerifyResult(r.ok ? 'OK' : `ERR:${r.errorMessage}`));
                }}
            >
                Verify Assignment Edit
            </button>
        </div>
    );
}

function TeacherAssessmentsProbe({
    selectedAssessmentId,
}: {
    selectedAssessmentId?: string | null;
}) {
    const state = useTeacherAssessments({ selectedAssessmentId });
    const [verifyMsg, setVerifyMsg] = React.useState('NONE');
    return (
        <div>
            <span data-testid="assm-valid">{String(state.isSchoolSessionValid)}</span>
            <span data-testid="assm-auth-err">{state.authOrTenantError ?? 'NONE'}</span>
            <span data-testid="assm-tenant">{state.tenantId ?? 'NONE'}</span>
            <span data-testid="assm-loading">{String(state.isLoading)}</span>
            <span data-testid="assm-items">
                {state.assessments.length > 0
                    ? state.assessments.map((a) => `${a.id}:${a.title}`).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="assm-offerings">
                {state.offerings.length > 0
                    ? state.offerings.map((o) => o.offeringId).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="assm-selected-id">{state.selectedAssessmentId ?? 'NONE'}</span>
            <span data-testid="assm-detail-id">
                {state.selectedAssessmentDetail?.id ?? 'NONE'}
            </span>
            <span data-testid="assm-detail-verified">
                {String(state.isDetailOwnershipVerified)}
            </span>
            <span data-testid="assm-search-input">{state.searchInput || 'EMPTY'}</span>
            <span data-testid="assm-filter-status">{state.filters.status}</span>
            <span data-testid="assm-submitting">{String(state.isSubmitting)}</span>
            <span data-testid="assm-verifying">{String(state.isVerifyingEdit)}</span>
            <span data-testid="assm-verify-msg">{verifyMsg}</span>
            <span data-testid="assm-can-update">{String(state.canUpdateAssessments)}</span>
            <button type="button" onClick={() => state.setSearchInput('SecretQuiz')}>
                Search Assessments
            </button>
            <button type="button" onClick={() => state.setStatusFilter('PUBLISHED')}>
                Filter Published Assessments
            </button>
            <button
                type="button"
                onClick={() => {
                    void state.submitCreateAssessment({
                        offeringId: 'off-1',
                        title: 'Pop Quiz',
                        kind: 'QUIZ',
                        description: '',
                        scheduledDate: '2026-04-20',
                        maxScore: 50,
                        status: 'DRAFT',
                    });
                }}
            >
                Create Draft Assessment
            </button>
            <button
                type="button"
                onClick={() => {
                    void state
                        .verifyAssessmentForEdit(selectedAssessmentId ?? 'assm-verify-1')
                        .then((res) => setVerifyMsg(res.ok ? 'OK' : `ERR:${res.errorMessage}`));
                }}
            >
                Verify Assessment Edit
            </button>
        </div>
    );
}

function TeacherAnnouncementsProbe({
    selectedAnnouncementId,
}: {
    selectedAnnouncementId?: string | null;
}) {
    const state = useTeacherAnnouncements({ selectedAnnouncementId });
    const [deleteResult, setDeleteResult] = React.useState('NONE');
    return (
        <div>
            <span data-testid="ann-valid">{String(state.isSchoolSessionValid)}</span>
            <span data-testid="ann-auth-err">{state.authOrTenantError ?? 'NONE'}</span>
            <span data-testid="ann-tenant">{state.tenantId ?? 'NONE'}</span>
            <span data-testid="ann-loading">{String(state.isLoading)}</span>
            <span data-testid="ann-items">
                {state.announcements.length > 0
                    ? state.announcements.map((a) => `${a.id}:${a.title}`).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="ann-offerings">
                {state.offerings.length > 0
                    ? state.offerings.map((o) => o.offeringId).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="ann-selected-id">{state.selectedAnnouncementId ?? 'NONE'}</span>
            <span data-testid="ann-detail-id">
                {state.selectedAnnouncementDetail?.id ?? 'NONE'}
            </span>
            <span data-testid="ann-detail-verified">
                {String(state.isDetailOwnershipVerified)}
            </span>
            <span data-testid="ann-search-input">{state.searchInput || 'EMPTY'}</span>
            <span data-testid="ann-can-delete">{String(state.canDeleteAnnouncements)}</span>
            <span data-testid="ann-delete-res">{deleteResult}</span>
            <button type="button" onClick={() => state.setSearchInput('SecretNotice')}>
                Search Announcements
            </button>
            <button
                type="button"
                onClick={() => {
                    void state
                        .submitDeleteDraftAnnouncement(selectedAnnouncementId ?? 'ann-draft-locked')
                        .then((r) => setDeleteResult(r.ok ? `DELETED:${r.deletedId}` : 'FAILED'));
                }}
            >
                Delete Draft Announcement
            </button>
        </div>
    );
}

function TeacherAttendanceProbe() {
    const state = useTeacherAttendance();
    return (
        <div>
            <span data-testid="att-valid">{String(state.isSchoolSessionValid)}</span>
            <span data-testid="att-auth-err">{state.authOrTenantError ?? 'NONE'}</span>
            <span data-testid="att-tab">{state.activeTab}</span>
            <span data-testid="att-offerings">
                {state.offerings.length > 0
                    ? state.offerings.map((o) => o.offeringId).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="att-selected-offering">{state.selectedOfferingId ?? 'NONE'}</span>
            <span data-testid="att-tz">{state.schoolTimezone ?? 'NONE'}</span>
            <span data-testid="att-today">{state.schoolTodayIso}</span>
            <span data-testid="att-selected-date">{state.selectedDate}</span>
            <span data-testid="att-sheet-offering">{state.sheet?.offeringId ?? 'NONE'}</span>
            <span data-testid="att-rows">
                {state.rows.length > 0
                    ? state.rows.map((r) => `${r.studentId}:${r.status ?? 'UNMARKED'}`).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="att-dirty">{String(state.hasUnsavedChanges)}</span>
            <span data-testid="att-correction-mode">{String(state.isCorrectionMode)}</span>
            <span data-testid="att-correction-reason">{state.correctionReason || 'EMPTY'}</span>
            <span data-testid="att-review-open">{String(state.isReviewModalOpen)}</span>
            <span data-testid="att-notice">{state.actionNotice?.message ?? 'NONE'}</span>
            <span data-testid="att-submit-err">{state.submitError ?? 'NONE'}</span>
            <span data-testid="att-history-ids">
                {state.historyItems.length > 0
                    ? state.historyItems.map((h) => h.sessionId).join(',')
                    : 'NONE'}
            </span>
            <button type="button" onClick={() => state.enterCorrectionMode()}>
                Enter Correction
            </button>
            <button type="button" onClick={() => state.setCorrectionReason('Updated medical note')}>
                Type Correction Reason
            </button>
            <button type="button" onClick={() => state.setStudentStatus('stu-att-1', 'LATE')}>
                Mark Late
            </button>
            <button type="button" onClick={() => state.markAllPresentExplicit()}>
                Mark All Present
            </button>
            <button type="button" onClick={() => state.openSubmissionReview()}>
                Open Review
            </button>
            <button type="button" onClick={() => void state.confirmSubmitAttendance()}>
                Confirm Submit Attendance
            </button>
            <button type="button" onClick={() => state.requestTabChange('HISTORY')}>
                Open History Tab
            </button>
        </div>
    );
}

function AllInvalidFailClosedProbe() {
    const dash = useTeacherDashboard();
    const cls = useTeacherClasses({ selectedAssignmentId: 'ta-1' });
    const roster = useAssignmentRoster({ assignmentId: 'ta-1', isAssignmentVerified: true });
    const subs = useCourseworkSubmissions({ assignmentId: 'cw-1', isAssignmentVerified: true });
    const asg = useTeacherAssignments({ selectedAssignmentId: 'cw-1' });
    const assm = useTeacherAssessments({ selectedAssessmentId: 'assm-1' });
    const ann = useTeacherAnnouncements({ selectedAnnouncementId: 'ann-1' });
    const att = useTeacherAttendance();

    const anyValid =
        dash.isSchoolSessionValid ||
        cls.isSchoolSessionValid ||
        roster.isSchoolSessionValid ||
        subs.isSchoolSessionValid ||
        asg.isSchoolSessionValid ||
        assm.isSchoolSessionValid ||
        ann.isSchoolSessionValid ||
        att.isSchoolSessionValid;

    const anyData =
        dash.assignments.length +
        cls.assignments.length +
        roster.students.length +
        subs.submissions.length +
        asg.assignments.length +
        assm.assessments.length +
        ann.announcements.length +
        att.offerings.length;

    return (
        <div>
            <span data-testid="inv-any-valid">{String(anyValid)}</span>
            <span data-testid="inv-any-data">{String(anyData)}</span>
        </div>
    );
}

describe('Teacher Portal Owner-Key State Isolation (Step 8.5C - ISOL-03)', () => {
    let restoreApi: (() => void) | null = null;

    beforeEach(() => {
        vi.stubEnv('VITE_ENABLE_SCHOOL_DEV_AUTH', 'false');
        vi.stubEnv('VITE_ENABLE_PLATFORM_ADMIN_DEV_AUTH', 'false');
    });

    afterEach(() => {
        restoreApi?.();
        restoreApi = null;
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
        window.sessionStorage.clear();
        resetTestUrl();
    });

    it('Test A (E2E real AuthProvider + TenantProvider): clears dashboard data on logout and prevents prior teacher data appearing while next teacher login is pending', async () => {
        configureTestUrl('https://alpha.school.test/teacher');
        vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
            isValid: true,
            tenantId: TEST_TENANT_ALPHA,
            schoolName: 'Alpha Test School',
        });

        const teacher1 = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA);
        const teacher2 = buildTeacherUser('teacher-2', TEST_TENANT_ALPHA);
        let activeSessionUser: AuthenticatedUser | null = teacher1;
        const teacher2CoursesDeferred = createDeferred<unknown>();

        const api = installApiTestBoundary(async (req) => {
            if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
                return activeSessionUser
                    ? { status: 200, data: activeSessionUser }
                    : { status: 401, data: { message: 'Unauthenticated' } };
            }
            if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGOUT) {
                activeSessionUser = null;
                return { status: 200, data: { ok: true } };
            }
            if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGIN) {
                activeSessionUser = teacher2;
                return { status: 200, data: { user: teacher2 } };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.TEACHER.ASSIGNMENTS) {
                if (activeSessionUser?.id === 'teacher-1') {
                    return {
                        status: 200,
                        data: {
                            tenantId: TEST_TENANT_ALPHA,
                            items: [
                                buildTeachingAssignmentPayload(
                                    'ta-t1',
                                    'teacher-1',
                                    TEST_TENANT_ALPHA,
                                    'Physics Alpha'
                                ),
                            ],
                        },
                    };
                }
                const deferredResult = await teacher2CoursesDeferred.promise;
                return { status: 200, data: deferredResult };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.LMS.ASSIGNMENTS) {
                const tid = activeSessionUser?.id ?? 'unknown';
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        teacherId: tid,
                        items: [
                            buildCourseworkAssignmentPayload(
                                `cw-${tid}`,
                                `ta-${tid}`,
                                tid,
                                TEST_TENANT_ALPHA,
                                `Lab ${tid}`
                            ),
                        ],
                    },
                };
            }
            return { status: 404, data: { message: 'Not found' } };
        });
        restoreApi = api.restore;

        const user = userEvent.setup();
        render(
            <TenantProvider>
                <AuthProvider>
                    <TeacherDashboardProbe />
                </AuthProvider>
            </TenantProvider>
        );

        await waitFor(() => {
            expect(screen.getByTestId('dash-courses')).toHaveTextContent('ta-t1:teacher-1');
        });

        await user.click(screen.getByRole('button', { name: 'Logout Teacher' }));
        await waitFor(() => {
            expect(screen.getByTestId('dash-user')).toHaveTextContent('NONE');
        });
        expect(screen.getByTestId('dash-valid')).toHaveTextContent('false');
        expect(screen.getByTestId('dash-courses')).toHaveTextContent('NONE');
        expect(screen.getByTestId('dash-tenant')).toHaveTextContent('NONE');
        expect(screen.getByTestId('dash-school')).toHaveTextContent('NONE');

        await user.click(screen.getByRole('button', { name: 'Login Teacher 2' }));
        await waitFor(() => {
            expect(screen.getByTestId('dash-user')).toHaveTextContent('teacher-2');
        });

        // While Teacher 2's course fetch is pending, Teacher 1 courses must NEVER appear.
        expect(screen.getByTestId('dash-courses-loading')).toHaveTextContent('true');
        expect(screen.getByTestId('dash-courses')).toHaveTextContent('NONE');

        await act(async () => {
            teacher2CoursesDeferred.resolve({
                tenantId: TEST_TENANT_ALPHA,
                items: [
                    buildTeachingAssignmentPayload(
                        'ta-t2',
                        'teacher-2',
                        TEST_TENANT_ALPHA,
                        'Chemistry Alpha'
                    ),
                ],
            });
            await teacher2CoursesDeferred.promise;
        });

        await waitFor(() => {
            expect(screen.getByTestId('dash-courses')).toHaveTextContent('ta-t2:teacher-2');
            expect(screen.getByTestId('dash-courses-loading')).toHaveTextContent('false');
        });
    });

    it('Test B (useTeacherClasses): isolates classes, selected detail, filters, debounced search, and rejects stale late responses across Teacher A -> Teacher B transition', async () => {
        const teacherA = buildTeacherUser('teacher-a', TEST_TENANT_ALPHA);
        const teacherB = buildTeacherUser('teacher-b', TEST_TENANT_ALPHA);

        const teacherAListDelayed = createDeferred<unknown>();
        const teacherADetailDelayed = createDeferred<unknown>();
        const teacherBListPending = createDeferred<unknown>();
        const teacherBDetailPending = createDeferred<unknown>();

        let listCallIndex = 0;
        let detailCallIndex = 0;

        const api = installApiTestBoundary(async (req) => {
            if (req.url === API_ENDPOINTS.TEACHER.ASSIGNMENTS) {
                listCallIndex += 1;
                if (listCallIndex === 1) {
                    return {
                        status: 200,
                        data: {
                            tenantId: TEST_TENANT_ALPHA,
                            items: [
                                buildTeachingAssignmentPayload(
                                    'ta-shared',
                                    'teacher-a',
                                    TEST_TENANT_ALPHA,
                                    'Algebra A'
                                ),
                            ],
                            pagination: { page: 1, limit: 12, total: 1, totalPages: 1 },
                        },
                    };
                }
                if (listCallIndex === 2) {
                    const lateData = await teacherAListDelayed.promise;
                    return { status: 200, data: lateData };
                }
                const nextData = await teacherBListPending.promise;
                return { status: 200, data: nextData };
            }
            if (req.url === API_ENDPOINTS.TEACHER.ASSIGNMENT_BY_ID('ta-shared')) {
                detailCallIndex += 1;
                if (detailCallIndex === 1) {
                    return {
                        status: 200,
                        data: buildTeachingAssignmentPayload(
                            'ta-shared',
                            'teacher-a',
                            TEST_TENANT_ALPHA,
                            'Algebra A'
                        ),
                    };
                }
                if (detailCallIndex === 2) {
                    const lateDetail = await teacherADetailDelayed.promise;
                    return { status: 200, data: lateDetail };
                }
                const nextDetail = await teacherBDetailPending.promise;
                return { status: 200, data: nextDetail };
            }
            return { status: 404, data: { message: 'Not found' } };
        });
        restoreApi = api.restore;

        const user = userEvent.setup();
        const harness = createControlledHookHarness(teacherA);
        harness.mount(<TeacherClassesProbe selectedAssignmentId="ta-shared" />);

        await waitFor(() => {
            expect(screen.getByTestId('cls-ids')).toHaveTextContent('ta-shared:Algebra A');
            expect(screen.getByTestId('cls-detail-id')).toHaveTextContent('ta-shared');
        });

        await user.click(screen.getByRole('button', { name: 'Set Standalone Scope' }));
        await user.click(screen.getByRole('button', { name: 'Next Class Page' }));
        await user.click(screen.getByRole('button', { name: 'Retry Class Detail' }));
        await user.click(screen.getByRole('button', { name: 'Type Class Search' }));
        expect(screen.getByTestId('cls-search-input')).toHaveTextContent('SecretClassQuery');
        expect(screen.getByTestId('cls-page')).toHaveTextContent('2');

        // Immediately transition Teacher A -> Teacher B before Teacher A's page-2 & debounce settle.
        act(() => {
            harness.transition(teacherB);
        });

        expect(screen.getByTestId('cls-ids')).toHaveTextContent('NONE');
        expect(screen.getByTestId('cls-detail-id')).toHaveTextContent('NONE');
        expect(screen.getByTestId('cls-search-input')).toHaveTextContent('EMPTY');
        expect(screen.getByTestId('cls-filter-search')).toHaveTextContent('EMPTY');
        expect(screen.getByTestId('cls-filter-scope')).toHaveTextContent('ALL');
        expect(screen.getByTestId('cls-page')).toHaveTextContent('1');
        expect(screen.getByTestId('cls-pagination-page')).toHaveTextContent('NONE');
        expect(screen.getByTestId('cls-loading')).toHaveTextContent('true');
        expect(screen.getByTestId('cls-detail-loading')).toHaveTextContent('true');

        // Stale delayed Teacher A responses resolve -> MUST be ignored.
        await act(async () => {
            teacherAListDelayed.resolve({
                tenantId: TEST_TENANT_ALPHA,
                items: [
                    buildTeachingAssignmentPayload(
                        'ta-shared',
                        'teacher-a',
                        TEST_TENANT_ALPHA,
                        'Stale Teacher A Page 2'
                    ),
                ],
                pagination: { page: 2, limit: 12, total: 20, totalPages: 2 },
            });
            teacherADetailDelayed.resolve(
                buildTeachingAssignmentPayload(
                    'ta-shared',
                    'teacher-a',
                    TEST_TENANT_ALPHA,
                    'Stale Detail'
                )
            );
            await teacherAListDelayed.promise;
        });

        expect(screen.getByTestId('cls-ids')).toHaveTextContent('NONE');
        expect(screen.getByTestId('cls-detail-id')).toHaveTextContent('NONE');

        // Wait past debounce window to ensure Teacher A's debounce timer was cancelled cleanly.
        await new Promise((r) => setTimeout(r, 300));
        expect(screen.getByTestId('cls-filter-search')).toHaveTextContent('EMPTY');

        await act(async () => {
            teacherBListPending.resolve({
                tenantId: TEST_TENANT_ALPHA,
                items: [
                    buildTeachingAssignmentPayload(
                        'ta-shared',
                        'teacher-b',
                        TEST_TENANT_ALPHA,
                        'Calculus B'
                    ),
                ],
                pagination: { page: 1, limit: 12, total: 1, totalPages: 1 },
            });
            teacherBDetailPending.resolve(
                buildTeachingAssignmentPayload('ta-shared', 'teacher-b', TEST_TENANT_ALPHA, 'Calculus B')
            );
            await teacherBDetailPending.promise;
        });

        await waitFor(() => {
            expect(screen.getByTestId('cls-ids')).toHaveTextContent('ta-shared:Calculus B');
            expect(screen.getByTestId('cls-detail-id')).toHaveTextContent('ta-shared');
            expect(screen.getByTestId('cls-loading')).toHaveTextContent('false');
        });
    });

    it('Test C (useTeacherAttendance): clears offerings, timezone, sheet, unsaved draft, correction mode, history, and blocks mid-flight submit across Tenant Alpha -> Tenant Beta transition', async () => {
        const teacherAlpha = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA);
        const teacherBeta = buildTeacherUser('teacher-1', TEST_TENANT_BETA);
        const betaOfferingsDeferred = createDeferred<unknown>();
        const alphaSubmitDeferred = createDeferred<unknown>();

        let currentServedTenant = TEST_TENANT_ALPHA;

        const api = installApiTestBoundary(async (req) => {
            if (req.method === 'GET' && req.url === API_ENDPOINTS.LMS.ATTENDANCE_OFFERINGS) {
                if (currentServedTenant === TEST_TENANT_ALPHA) {
                    return {
                        status: 200,
                        data: {
                            tenantId: TEST_TENANT_ALPHA,
                            teacherId: 'teacher-1',
                            schoolTimezone: 'Africa/Addis_Ababa',
                            schoolToday: '2026-04-01',
                            items: [
                                buildOfferingSummaryPayload(
                                    'off-alpha',
                                    'teacher-1',
                                    TEST_TENANT_ALPHA,
                                    { schoolTimezone: 'Africa/Addis_Ababa', schoolToday: '2026-04-01' }
                                ),
                            ],
                        },
                    };
                }
                const data = await betaOfferingsDeferred.promise;
                return { status: 200, data };
            }
            if (req.method === 'GET' && req.url.startsWith(API_ENDPOINTS.LMS.ATTENDANCE)) {
                if (req.url.startsWith(API_ENDPOINTS.LMS.ATTENDANCE_HISTORY)) {
                    return {
                        status: 200,
                        data: {
                            tenantId: currentServedTenant,
                            teacherId: 'teacher-1',
                            items: [
                                buildAttendanceHistoryItemPayload(
                                    currentServedTenant === TEST_TENANT_ALPHA
                                        ? 'hist-alpha'
                                        : 'hist-beta',
                                    currentServedTenant === TEST_TENANT_ALPHA
                                        ? 'off-alpha'
                                        : 'off-beta',
                                    currentServedTenant === TEST_TENANT_ALPHA
                                        ? '2026-04-01'
                                        : '2026-03-31',
                                    'teacher-1',
                                    currentServedTenant
                                ),
                            ],
                            pagination: { page: 1, limit: 15, total: 1, totalPages: 1 },
                        },
                    };
                }
                return {
                    status: 200,
                    data: buildAttendanceSheetPayload(
                        currentServedTenant === TEST_TENANT_ALPHA ? 'off-alpha' : 'off-beta',
                        currentServedTenant === TEST_TENANT_ALPHA ? '2026-04-01' : '2026-03-31',
                        'teacher-1',
                        currentServedTenant,
                        {
                            withRecordedSession: currentServedTenant === TEST_TENANT_ALPHA,
                            schoolTimezone:
                                currentServedTenant === TEST_TENANT_ALPHA
                                    ? 'Africa/Addis_Ababa'
                                    : 'America/New_York',
                            schoolToday:
                                currentServedTenant === TEST_TENANT_ALPHA
                                    ? '2026-04-01'
                                    : '2026-03-31',
                            studentId:
                                currentServedTenant === TEST_TENANT_ALPHA ? 'stu-att-1' : 'stu-beta-1',
                        }
                    ),
                };
            }
            if (req.method === 'PATCH' && req.url.startsWith('/lms/attendance/')) {
                const result = await alphaSubmitDeferred.promise;
                return { status: 200, data: result };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        const user = userEvent.setup();
        const harness = createControlledHookHarness(teacherAlpha);
        harness.mount(<TeacherAttendanceProbe />);

        await waitFor(() => {
            expect(screen.getByTestId('att-sheet-offering')).toHaveTextContent('off-alpha');
            expect(screen.getByTestId('att-tz')).toHaveTextContent('Africa/Addis_Ababa');
            expect(screen.getByTestId('att-selected-date')).toHaveTextContent('2026-04-01');
        });

        await user.click(screen.getByRole('button', { name: 'Enter Correction' }));
        await user.click(screen.getByRole('button', { name: 'Type Correction Reason' }));
        await user.click(screen.getByRole('button', { name: 'Mark Late' }));
        expect(screen.getByTestId('att-correction-mode')).toHaveTextContent('true');
        expect(screen.getByTestId('att-correction-reason')).toHaveTextContent('Updated medical note');
        expect(screen.getByTestId('att-dirty')).toHaveTextContent('true');

        await user.click(screen.getByRole('button', { name: 'Open Review' }));
        expect(screen.getByTestId('att-review-open')).toHaveTextContent('true');

        // Start mid-flight attendance correction submit for Tenant Alpha
        await user.click(screen.getByRole('button', { name: 'Confirm Submit Attendance' }));

        // Transition immediately to Tenant Beta while submit + new offerings are pending!
        currentServedTenant = TEST_TENANT_BETA;
        act(() => {
            harness.transition(teacherBeta, {
                tenantId: TEST_TENANT_BETA,
                schoolName: 'Beta Test School',
            });
        });

        // Verify Tenant Alpha offerings, timezone, date, sheet, dirty draft, correction mode & modal clear immediately
        expect(screen.getByTestId('att-offerings')).toHaveTextContent('NONE');
        expect(screen.getByTestId('att-selected-offering')).toHaveTextContent('NONE');
        expect(screen.getByTestId('att-sheet-offering')).toHaveTextContent('NONE');
        expect(screen.getByTestId('att-tz')).not.toHaveTextContent('Africa/Addis_Ababa');
        expect(screen.getByTestId('att-dirty')).toHaveTextContent('false');
        expect(screen.getByTestId('att-correction-mode')).toHaveTextContent('false');
        expect(screen.getByTestId('att-correction-reason')).toHaveTextContent('EMPTY');
        expect(screen.getByTestId('att-review-open')).toHaveTextContent('false');
        expect(screen.getByTestId('att-notice')).toHaveTextContent('NONE');
        expect(screen.getByTestId('att-submit-err')).toHaveTextContent('NONE');

        // Stale Tenant Alpha PATCH resolves late -> must NEVER overwrite Tenant Beta sheet or notice!
        await act(async () => {
            alphaSubmitDeferred.resolve(
                buildAttendanceSheetPayload('off-alpha', '2026-04-01', 'teacher-1', TEST_TENANT_ALPHA, {
                    withRecordedSession: true,
                })
            );
            await alphaSubmitDeferred.promise;
        });
        expect(screen.getByTestId('att-notice')).toHaveTextContent('NONE');
        expect(screen.getByTestId('att-sheet-offering')).toHaveTextContent('NONE');

        // Resolve Tenant Beta offerings -> Beta loads its own timezone & offering
        await act(async () => {
            betaOfferingsDeferred.resolve({
                tenantId: TEST_TENANT_BETA,
                teacherId: 'teacher-1',
                schoolTimezone: 'America/New_York',
                schoolToday: '2026-03-31',
                items: [
                    buildOfferingSummaryPayload('off-beta', 'teacher-1', TEST_TENANT_BETA, {
                        schoolTimezone: 'America/New_York',
                        schoolToday: '2026-03-31',
                    }),
                ],
            });
            await betaOfferingsDeferred.promise;
        });

        await waitFor(() => {
            expect(screen.getByTestId('att-sheet-offering')).toHaveTextContent('off-beta');
            expect(screen.getByTestId('att-tz')).toHaveTextContent('America/New_York');
            expect(screen.getByTestId('att-selected-date')).toHaveTextContent('2026-03-31');
            expect(screen.getByTestId('att-rows')).toHaveTextContent('stu-beta-1:UNMARKED');
        });
    });

    it('Test D (Logout & Same-Teacher Re-login across useTeacherAssignments, useTeacherAssessments, useTeacherAnnouncements): resets everything synchronously on logout without flashing pre-logout state on re-login', async () => {
        const teacherA = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA);
        let serveStalePhase = false;
        const reLoginAssignmentsDeferred = createDeferred<unknown>();

        const api = installApiTestBoundary(async (req) => {
            if (req.url.startsWith(API_ENDPOINTS.TEACHER.ASSIGNMENTS)) {
                return {
                    status: 200,
                    data:
                        req.url === API_ENDPOINTS.TEACHER.ASSIGNMENTS
                            ? {
                                  tenantId: TEST_TENANT_ALPHA,
                                  items: [buildTeachingAssignmentPayload('ta-1', 'teacher-1')],
                              }
                            : buildTeachingAssignmentPayload('ta-1', 'teacher-1'),
                };
            }
            if (req.url === API_ENDPOINTS.LMS.ASSIGNMENT_BY_ID('cw-1')) {
                return {
                    status: 200,
                    data: buildCourseworkAssignmentPayload('cw-1', 'ta-1', 'teacher-1'),
                };
            }
            if (req.url.startsWith(API_ENDPOINTS.LMS.ASSIGNMENTS)) {
                if (serveStalePhase) {
                    return { status: 200, data: await reLoginAssignmentsDeferred.promise };
                }
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        teacherId: 'teacher-1',
                        items: [
                            buildCourseworkAssignmentPayload(
                                'cw-1',
                                'ta-1',
                                'teacher-1',
                                TEST_TENANT_ALPHA,
                                'Before Logout Homework'
                            ),
                        ],
                    },
                };
            }
            if (req.url === API_ENDPOINTS.LMS.ASSESSMENT_OFFERINGS) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        teacherId: 'teacher-1',
                        items: [buildOfferingSummaryPayload('off-1', 'teacher-1')],
                    },
                };
            }
            if (req.url === API_ENDPOINTS.LMS.ASSESSMENT_BY_ID('assm-1')) {
                return {
                    status: 200,
                    data: buildAssessmentPayload('assm-1', 'off-1', 'teacher-1'),
                };
            }
            if (req.url.startsWith(API_ENDPOINTS.LMS.ASSESSMENTS)) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        teacherId: 'teacher-1',
                        items: [buildAssessmentPayload('assm-1', 'off-1', 'teacher-1')],
                    },
                };
            }
            if (req.url === API_ENDPOINTS.LMS.ANNOUNCEMENT_OFFERINGS) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        authorizedTeacherId: 'teacher-1',
                        items: [buildOfferingSummaryPayload('off-1', 'teacher-1')],
                    },
                };
            }
            if (req.url === API_ENDPOINTS.LMS.ANNOUNCEMENT_BY_ID('ann-1')) {
                return {
                    status: 200,
                    data: buildAnnouncementPayload('ann-1', 'off-1', 'teacher-1'),
                };
            }
            if (req.url.startsWith(API_ENDPOINTS.LMS.ANNOUNCEMENTS)) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        authorizedTeacherId: 'teacher-1',
                        items: [buildAnnouncementPayload('ann-1', 'off-1', 'teacher-1')],
                    },
                };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        const user = userEvent.setup();
        const harness = createControlledHookHarness(teacherA);
        harness.mount(
            <>
                <TeacherAssignmentsProbe selectedAssignmentId="cw-1" />
                <TeacherAssessmentsProbe selectedAssessmentId="assm-1" />
                <TeacherAnnouncementsProbe selectedAnnouncementId="ann-1" />
            </>
        );

        await waitFor(() => {
            expect(screen.getByTestId('asg-items')).toHaveTextContent('cw-1:Before Logout Homework');
            expect(screen.getByTestId('asg-detail-verified')).toHaveTextContent('true');
            expect(screen.getByTestId('assm-items')).toHaveTextContent('assm-1:Assessment assm-1');
            expect(screen.getByTestId('assm-detail-verified')).toHaveTextContent('true');
            expect(screen.getByTestId('ann-items')).toHaveTextContent('ann-1:Notice ann-1');
            expect(screen.getByTestId('ann-detail-verified')).toHaveTextContent('true');
        });

        await user.click(screen.getByRole('button', { name: 'Type Assignment Search' }));
        expect(screen.getByTestId('asg-search-input')).toHaveTextContent('SecretHomework');

        // Logout -> everything must clear synchronously
        await act(async () => {
            harness.transition(null);
            await Promise.resolve();
        });

        expect(screen.getByTestId('asg-items')).toHaveTextContent('NONE');
        expect(screen.getByTestId('asg-detail-id')).toHaveTextContent('NONE');
        expect(screen.getByTestId('asg-detail-verified')).toHaveTextContent('false');
        expect(screen.getByTestId('asg-search-input')).toHaveTextContent('EMPTY');
        expect(screen.getByTestId('assm-items')).toHaveTextContent('NONE');
        expect(screen.getByTestId('assm-offerings')).toHaveTextContent('NONE');
        expect(screen.getByTestId('assm-detail-verified')).toHaveTextContent('false');
        expect(screen.getByTestId('assm-tenant')).toHaveTextContent('NONE');
        expect(screen.getByTestId('ann-items')).toHaveTextContent('NONE');
        expect(screen.getByTestId('ann-offerings')).toHaveTextContent('NONE');
        expect(screen.getByTestId('ann-detail-verified')).toHaveTextContent('false');
        expect(screen.getByTestId('ann-tenant')).toHaveTextContent('NONE');

        // Re-login as SAME Teacher 1 while assignments list is pending: must NOT flash pre-logout items
        serveStalePhase = true;
        act(() => {
            harness.transition(teacherA);
        });
        expect(screen.getByTestId('asg-loading')).toHaveTextContent('true');
        expect(screen.getByTestId('asg-items')).toHaveTextContent('NONE');

        await act(async () => {
            reLoginAssignmentsDeferred.resolve({
                tenantId: TEST_TENANT_ALPHA,
                teacherId: 'teacher-1',
                items: [
                    buildCourseworkAssignmentPayload(
                        'cw-1',
                        'ta-1',
                        'teacher-1',
                        TEST_TENANT_ALPHA,
                        'Fresh Login Homework'
                    ),
                ],
            });
            await reLoginAssignmentsDeferred.promise;
        });

        await waitFor(() => {
            expect(screen.getByTestId('asg-items')).toHaveTextContent('cw-1:Fresh Login Homework');
            expect(screen.getByTestId('asg-loading')).toHaveTextContent('false');
        });
    });

    it('Test E (useTeacherAssignments): selective permission revocation hides teachingAssignments when courses.read revoked while keeping assignments intact, then revoking assignments.read clears all', async () => {
        const fullTeacher = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA);
        const noCoursesTeacher = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA, [
            PERMISSIONS.ASSIGNMENTS.READ,
            PERMISSIONS.ASSIGNMENTS.CREATE,
            PERMISSIONS.ASSIGNMENTS.UPDATE,
        ]);
        const noReadTeacher = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA, []);

        const api = installApiTestBoundary(async (req) => {
            if (req.url === API_ENDPOINTS.TEACHER.ASSIGNMENTS) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        items: [buildTeachingAssignmentPayload('ta-1', 'teacher-1')],
                    },
                };
            }
            if (req.url === API_ENDPOINTS.TEACHER.ASSIGNMENT_BY_ID('ta-1')) {
                return {
                    status: 200,
                    data: buildTeachingAssignmentPayload('ta-1', 'teacher-1'),
                };
            }
            if (req.url === API_ENDPOINTS.LMS.ASSIGNMENT_BY_ID('cw-1')) {
                return {
                    status: 200,
                    data: buildCourseworkAssignmentPayload('cw-1', 'ta-1', 'teacher-1'),
                };
            }
            if (req.url.startsWith(API_ENDPOINTS.LMS.ASSIGNMENTS)) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        teacherId: 'teacher-1',
                        items: [buildCourseworkAssignmentPayload('cw-1', 'ta-1', 'teacher-1')],
                    },
                };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        const user = userEvent.setup();
        const harness = createControlledHookHarness(fullTeacher);
        harness.mount(<TeacherAssignmentsProbe selectedAssignmentId="cw-1" />);

        await waitFor(() => {
            expect(screen.getByTestId('asg-teaching-items')).toHaveTextContent('ta-1');
            expect(screen.getByTestId('asg-items')).toHaveTextContent('cw-1');
        });

        const requestsBeforeRevokeCourses = api.requests.length;

        // Revoke only courses.read: teachingAssignments must clear synchronously, assignments stay!
        act(() => {
            harness.transition(noCoursesTeacher);
        });
        expect(screen.getByTestId('asg-can-courses')).toHaveTextContent('false');
        expect(screen.getByTestId('asg-teaching-items')).toHaveTextContent('NONE');
        expect(screen.getByTestId('asg-items')).toHaveTextContent('cw-1');

        await user.click(screen.getByRole('button', { name: 'Reload Assignments' }));
        await waitFor(() => {
            expect(screen.getByTestId('asg-loading')).toHaveTextContent('false');
        });
        const teachingRequestsAfter = api.requests
            .slice(requestsBeforeRevokeCourses)
            .filter((r) => r.url === API_ENDPOINTS.TEACHER.ASSIGNMENTS);
        expect(teachingRequestsAfter).toHaveLength(0);

        // Revoke assignments.read: everything clears and zero /lms/assignments requests fire on reload
        const requestsBeforeRevokeRead = api.requests.length;
        act(() => {
            harness.transition(noReadTeacher);
        });
        expect(screen.getByTestId('asg-can-read')).toHaveTextContent('false');
        expect(screen.getByTestId('asg-items')).toHaveTextContent('NONE');
        expect(screen.getByTestId('asg-selected-id')).toHaveTextContent('NONE');
        expect(screen.getByTestId('asg-detail-verified')).toHaveTextContent('false');

        await user.click(screen.getByRole('button', { name: 'Reload Assignments' }));
        expect(api.requests.slice(requestsBeforeRevokeRead)).toHaveLength(0);
    });

    it('Test F (useTeacherAssessments & useTeacherAnnouncements): permission revocation clears read data and aborts verification while preserving Step 7.8F locked-period draft deletion', async () => {
        const teacherFull = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA);
        const teacherNoAssessRead = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA, [
            PERMISSIONS.ANNOUNCEMENTS.READ,
            PERMISSIONS.ANNOUNCEMENTS.DELETE,
        ]);
        const teacherNoAnnouncementsRead = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA, []);

        const verifyDeferred = createDeferred<unknown>();

        const api = installApiTestBoundary(async (req, config) => {
            if (req.url === API_ENDPOINTS.LMS.ASSESSMENT_OFFERINGS) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        teacherId: 'teacher-1',
                        items: [buildOfferingSummaryPayload('off-1', 'teacher-1')],
                    },
                };
            }
            if (req.url === API_ENDPOINTS.LMS.ASSESSMENT_BY_ID('assm-verify-1')) {
                return await new Promise((resolve) => {
                    config.signal?.addEventListener?.('abort', () => {
                        resolve({ status: 499 });
                    });
                    void verifyDeferred.promise.then((data) => resolve({ status: 200, data }));
                });
            }
            if (req.url.startsWith(API_ENDPOINTS.LMS.ASSESSMENTS)) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        teacherId: 'teacher-1',
                        items: [buildAssessmentPayload('assm-1', 'off-1', 'teacher-1')],
                    },
                };
            }
            if (req.url === API_ENDPOINTS.LMS.ANNOUNCEMENT_OFFERINGS) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        authorizedTeacherId: 'teacher-1',
                        items: [
                            buildOfferingSummaryPayload('off-1', 'teacher-1', TEST_TENANT_ALPHA, {
                                termStatus: 'COMPLETED',
                                isPeriodLocked: true,
                            }),
                        ],
                    },
                };
            }
            if (
                req.method === 'GET' &&
                req.url === API_ENDPOINTS.LMS.ANNOUNCEMENT_BY_ID('ann-draft-locked')
            ) {
                return {
                    status: 200,
                    data: buildAnnouncementPayload('ann-draft-locked', 'off-1', 'teacher-1', TEST_TENANT_ALPHA, {
                        termStatus: 'COMPLETED',
                        canDelete: true,
                        status: 'DRAFT',
                    }),
                };
            }
            if (
                req.method === 'DELETE' &&
                req.url === API_ENDPOINTS.LMS.ANNOUNCEMENT_BY_ID('ann-draft-locked')
            ) {
                return {
                    status: 200,
                    data: { deletedId: 'ann-draft-locked' },
                };
            }
            if (req.url.startsWith(API_ENDPOINTS.LMS.ANNOUNCEMENTS)) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        authorizedTeacherId: 'teacher-1',
                        items: [
                            buildAnnouncementPayload(
                                'ann-draft-locked',
                                'off-1',
                                'teacher-1',
                                TEST_TENANT_ALPHA,
                                { termStatus: 'COMPLETED', canDelete: true, status: 'DRAFT' }
                            ),
                        ],
                    },
                };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        const user = userEvent.setup();
        const harness = createControlledHookHarness(teacherFull);
        harness.mount(
            <>
                <TeacherAssessmentsProbe />
                <TeacherAnnouncementsProbe selectedAnnouncementId="ann-draft-locked" />
            </>
        );

        await waitFor(() => {
            expect(screen.getByTestId('assm-items')).toHaveTextContent('assm-1');
            expect(screen.getByTestId('ann-items')).toHaveTextContent('ann-draft-locked');
        });

        // Start verifyAssessmentForEdit in-flight, then revoke assessments.read + assessments.update
        await user.click(screen.getByRole('button', { name: 'Verify Assessment Edit' }));
        expect(screen.getByTestId('assm-verifying')).toHaveTextContent('true');

        act(() => {
            harness.transition(teacherNoAssessRead);
        });

        expect(screen.getByTestId('assm-valid')).toHaveTextContent('false');
        expect(screen.getByTestId('assm-items')).toHaveTextContent('NONE');
        expect(screen.getByTestId('assm-offerings')).toHaveTextContent('NONE');
        expect(screen.getByTestId('assm-verifying')).toHaveTextContent('false');
        // Announcements remain intact because announcements.read + announcements.delete are still held!
        expect(screen.getByTestId('ann-valid')).toHaveTextContent('true');
        expect(screen.getByTestId('ann-items')).toHaveTextContent('ann-draft-locked');

        // Step 7.8F: DRAFT deletion with canDelete=true succeeds even when termStatus is COMPLETED
        await user.click(screen.getByRole('button', { name: 'Delete Draft Announcement' }));
        await waitFor(() => {
            expect(screen.getByTestId('ann-delete-res')).toHaveTextContent('DELETED:ann-draft-locked');
        });

        // Now revoke announcements.read -> clears announcements immediately
        act(() => {
            harness.transition(teacherNoAnnouncementsRead);
        });
        expect(screen.getByTestId('ann-valid')).toHaveTextContent('false');
        expect(screen.getByTestId('ann-items')).toHaveTextContent('NONE');
        expect(screen.getByTestId('ann-offerings')).toHaveTextContent('NONE');
        expect(screen.getByTestId('ann-detail-verified')).toHaveTextContent('false');

        verifyDeferred.resolve(buildAssessmentPayload('assm-verify-1', 'off-1', 'teacher-1'));
    });

    it('Test G (useTeacherAttendance): revoking attendance.update exits correction mode, clears correctionReason and closes review modal synchronously', async () => {
        const fullTeacher = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA);
        const readOnlyTeacher = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA, [
            PERMISSIONS.ATTENDANCE.READ,
        ]);
        const noAccessTeacher = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA, []);

        const api = installApiTestBoundary(async (req) => {
            if (req.url === API_ENDPOINTS.LMS.ATTENDANCE_OFFERINGS) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        teacherId: 'teacher-1',
                        items: [buildOfferingSummaryPayload('off-1', 'teacher-1')],
                    },
                };
            }
            if (req.url.startsWith(API_ENDPOINTS.LMS.ATTENDANCE)) {
                return {
                    status: 200,
                    data: buildAttendanceSheetPayload('off-1', '2026-04-01', 'teacher-1', TEST_TENANT_ALPHA, {
                        withRecordedSession: true,
                    }),
                };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        const user = userEvent.setup();
        const harness = createControlledHookHarness(fullTeacher);
        harness.mount(<TeacherAttendanceProbe />);

        await waitFor(() => {
            expect(screen.getByTestId('att-sheet-offering')).toHaveTextContent('off-1');
        });

        await user.click(screen.getByRole('button', { name: 'Enter Correction' }));
        await user.click(screen.getByRole('button', { name: 'Type Correction Reason' }));
        await user.click(screen.getByRole('button', { name: 'Mark Late' }));
        await user.click(screen.getByRole('button', { name: 'Open Review' }));

        expect(screen.getByTestId('att-correction-mode')).toHaveTextContent('true');
        expect(screen.getByTestId('att-correction-reason')).toHaveTextContent('Updated medical note');
        expect(screen.getByTestId('att-review-open')).toHaveTextContent('true');

        // Revoke attendance.update while preserving attendance.read
        act(() => {
            harness.transition(readOnlyTeacher);
        });
        expect(screen.getByTestId('att-valid')).toHaveTextContent('true');
        expect(screen.getByTestId('att-sheet-offering')).toHaveTextContent('off-1');
        expect(screen.getByTestId('att-correction-mode')).toHaveTextContent('false');
        expect(screen.getByTestId('att-correction-reason')).toHaveTextContent('EMPTY');
        expect(screen.getByTestId('att-review-open')).toHaveTextContent('false');

        // Revoke attendance.read -> clears offerings, sheet, rows
        act(() => {
            harness.transition(noAccessTeacher);
        });
        expect(screen.getByTestId('att-offerings')).toHaveTextContent('NONE');
        expect(screen.getByTestId('att-sheet-offering')).toHaveTextContent('NONE');
        expect(screen.getByTestId('att-rows')).toHaveTextContent('NONE');
    });

    it('Test H (useAssignmentRoster & useCourseworkSubmissions): isolates same resource ID across Teacher A -> Teacher B transition AND assignmentId switch (A1 -> A2)', async () => {
        const teacherA = buildTeacherUser('teacher-a', TEST_TENANT_ALPHA);
        const teacherB = buildTeacherUser('teacher-b', TEST_TENANT_ALPHA);

        const ta1LateRoster = createDeferred<unknown>();
        const cw1LateSubs = createDeferred<unknown>();
        let phase: 'TEACHER_A_INIT' | 'TEACHER_A_R2' | 'TEACHER_B' = 'TEACHER_A_INIT';

        const api = installApiTestBoundary(async (req) => {
            if (req.url === API_ENDPOINTS.TEACHER.ASSIGNMENT_BY_ID('ta-shared')) {
                return {
                    status: 200,
                    data: buildTeachingAssignmentPayload(
                        'ta-shared',
                        phase === 'TEACHER_B' ? 'teacher-b' : 'teacher-a'
                    ),
                };
            }
            if (req.url === API_ENDPOINTS.TEACHER.ASSIGNMENT_BY_ID('ta-other')) {
                return {
                    status: 200,
                    data: buildTeachingAssignmentPayload('ta-other', 'teacher-b'),
                };
            }
            if (req.url === API_ENDPOINTS.TEACHER.ASSIGNMENT_ROSTER('ta-shared')) {
                if (phase === 'TEACHER_A_INIT') {
                    return {
                        status: 200,
                        data: {
                            tenantId: TEST_TENANT_ALPHA,
                            assignmentId: 'ta-shared',
                            items: [buildRosterStudentPayload('stu-alpha', TEST_TENANT_ALPHA, 'AlphaKid')],
                        },
                    };
                }
                const delayed = await ta1LateRoster.promise;
                return { status: 200, data: delayed };
            }
            if (req.url === API_ENDPOINTS.TEACHER.ASSIGNMENT_ROSTER('ta-other')) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        assignmentId: 'ta-other',
                        items: [buildRosterStudentPayload('stu-other', TEST_TENANT_ALPHA, 'OtherKid')],
                    },
                };
            }
            if (req.url === API_ENDPOINTS.LMS.ASSIGNMENT_SUBMISSIONS('cw-shared')) {
                if (phase === 'TEACHER_A_INIT') {
                    return {
                        status: 200,
                        data: {
                            tenantId: TEST_TENANT_ALPHA,
                            teacherId: 'teacher-a',
                            courseworkAssignmentId: 'cw-shared',
                            assignment: buildCourseworkAssignmentPayload('cw-shared', 'ta-shared', 'teacher-a'),
                            submissions: [buildSubmissionPayload('sub-alpha', 'cw-shared', 'stu-alpha')],
                        },
                    };
                }
                const delayed = await cw1LateSubs.promise;
                return { status: 200, data: delayed };
            }
            if (req.url === API_ENDPOINTS.LMS.ASSIGNMENT_SUBMISSIONS('cw-other')) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        teacherId: 'teacher-b',
                        courseworkAssignmentId: 'cw-other',
                        assignment: buildCourseworkAssignmentPayload('cw-other', 'ta-other', 'teacher-b'),
                        submissions: [buildSubmissionPayload('sub-other', 'cw-other', 'stu-other')],
                    },
                };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        const user = userEvent.setup();
        const harness = createControlledHookHarness(teacherA);
        harness.mount(
            <>
                <AssignmentRosterProbe assignmentId="ta-shared" />
                <CourseworkSubmissionsProbe assignmentId="cw-shared" />
            </>
        );

        await waitFor(() => {
            expect(screen.getByTestId('ros-students')).toHaveTextContent('stu-alpha:AlphaKid');
            expect(screen.getByTestId('sub-items')).toHaveTextContent('sub-alpha:stu-alpha');
        });

        await user.click(screen.getByRole('button', { name: 'Search Student' }));
        await user.click(screen.getByRole('button', { name: 'Search Submissions' }));

        // Switch to Teacher B using the EXACT SAME assignmentId ('ta-shared' & 'cw-shared')
        phase = 'TEACHER_B';
        act(() => {
            harness.transition(teacherB);
        });

        expect(screen.getByTestId('ros-students')).toHaveTextContent('NONE');
        expect(screen.getByTestId('ros-search-input')).toHaveTextContent('EMPTY');
        expect(screen.getByTestId('sub-items')).toHaveTextContent('NONE');
        expect(screen.getByTestId('sub-assignment')).toHaveTextContent('NONE');
        expect(screen.getByTestId('sub-search-input')).toHaveTextContent('EMPTY');

        // Resolve Teacher B response with Teacher B's records
        await act(async () => {
            ta1LateRoster.resolve({
                tenantId: TEST_TENANT_ALPHA,
                assignmentId: 'ta-shared',
                items: [buildRosterStudentPayload('stu-beta', TEST_TENANT_ALPHA, 'BetaKid')],
            });
            cw1LateSubs.resolve({
                tenantId: TEST_TENANT_ALPHA,
                teacherId: 'teacher-b',
                courseworkAssignmentId: 'cw-shared',
                assignment: buildCourseworkAssignmentPayload('cw-shared', 'ta-shared', 'teacher-b'),
                submissions: [buildSubmissionPayload('sub-beta', 'cw-shared', 'stu-beta')],
            });
            await cw1LateSubs.promise;
        });

        await waitFor(() => {
            expect(screen.getByTestId('ros-students')).toHaveTextContent('stu-beta:BetaKid');
            expect(screen.getByTestId('sub-items')).toHaveTextContent('sub-beta:stu-beta');
        });

        // Switch resource ID for same Teacher B ('ta-shared' -> 'ta-other', 'cw-shared' -> 'cw-other')
        act(() => {
            harness.transition(
                teacherB,
                undefined,
                <>
                    <AssignmentRosterProbe assignmentId="ta-other" />
                    <CourseworkSubmissionsProbe assignmentId="cw-other" />
                </>
            );
        });

        await waitFor(() => {
            expect(screen.getByTestId('ros-students')).toHaveTextContent('stu-other:OtherKid');
            expect(screen.getByTestId('sub-assignment')).toHaveTextContent('cw-other');
            expect(screen.getByTestId('sub-items')).toHaveTextContent('sub-other:stu-other');
        });
    });

    it('Test I (useTeacherAssignments): switching selectedAssignmentId clears verified detail synchronously and switching owner cancels verifyAssignmentForEdit', async () => {
        const teacherA = buildTeacherUser('teacher-a', TEST_TENANT_ALPHA);
        const teacherB = buildTeacherUser('teacher-b', TEST_TENANT_ALPHA);
        const cw1VerifyDeferred = createDeferred<unknown>();

        const api = installApiTestBoundary(async (req, config) => {
            if (req.url === API_ENDPOINTS.TEACHER.ASSIGNMENTS) {
                return {
                    status: 200,
                    data: { tenantId: TEST_TENANT_ALPHA, items: [] },
                };
            }
            if (req.url === API_ENDPOINTS.TEACHER.ASSIGNMENT_BY_ID('ta-1')) {
                return {
                    status: 200,
                    data: buildTeachingAssignmentPayload('ta-1', 'teacher-a'),
                };
            }
            if (req.url === API_ENDPOINTS.LMS.ASSIGNMENT_BY_ID('cw-1')) {
                return await new Promise((resolve) => {
                    config.signal?.addEventListener?.('abort', () => resolve({ status: 499 }));
                    void cw1VerifyDeferred.promise.then((data) => resolve({ status: 200, data }));
                });
            }
            if (req.url === API_ENDPOINTS.LMS.ASSIGNMENT_BY_ID('cw-2')) {
                return {
                    status: 200,
                    data: buildCourseworkAssignmentPayload('cw-2', 'ta-1', 'teacher-a', TEST_TENANT_ALPHA, 'HW 2'),
                };
            }
            if (req.url.startsWith(API_ENDPOINTS.LMS.ASSIGNMENTS)) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        teacherId: 'teacher-a',
                        items: [
                            buildCourseworkAssignmentPayload('cw-1', 'ta-1', 'teacher-a', TEST_TENANT_ALPHA, 'HW 1'),
                            buildCourseworkAssignmentPayload('cw-2', 'ta-1', 'teacher-a', TEST_TENANT_ALPHA, 'HW 2'),
                        ],
                    },
                };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        const user = userEvent.setup();
        const harness = createControlledHookHarness(teacherA);
        harness.mount(<TeacherAssignmentsProbe selectedAssignmentId="cw-2" />);

        await waitFor(() => {
            expect(screen.getByTestId('asg-detail-id')).toHaveTextContent('cw-2');
            expect(screen.getByTestId('asg-detail-verified')).toHaveTextContent('true');
        });

        // Switch selectedAssignmentId cw-2 -> cw-1 while cw-1 is pending: cw-2 must clear synchronously
        act(() => {
            harness.transition(
                teacherA,
                undefined,
                <TeacherAssignmentsProbe selectedAssignmentId="cw-1" />
            );
        });
        expect(screen.getByTestId('asg-detail-id')).toHaveTextContent('NONE');
        expect(screen.getByTestId('asg-detail-verified')).toHaveTextContent('false');

        // Start manual verifyAssignmentForEdit on cw-1 then transition Teacher A -> Teacher B
        await user.click(screen.getByRole('button', { name: 'Verify Assignment Edit' }));
        expect(screen.getByTestId('asg-verifying-edit')).toHaveTextContent('true');

        act(() => {
            harness.transition(
                teacherB,
                undefined,
                <TeacherAssignmentsProbe selectedAssignmentId="cw-1" />
            );
        });
        expect(screen.getByTestId('asg-verifying-edit')).toHaveTextContent('false');
        expect(screen.getByTestId('asg-detail-verified')).toHaveTextContent('false');

        cw1VerifyDeferred.resolve(
            buildCourseworkAssignmentPayload('cw-1', 'ta-1', 'teacher-a', TEST_TENANT_ALPHA, 'HW 1')
        );
    });

    it('Test J (All 8 hooks): invalid/blank user.id, blank tenantId, mismatched tenantId, PLATFORM_ADMIN, non-TEACHER role, and non-SCHOOL classification fail closed with zero API requests', () => {
        const api = installApiTestBoundary(async () => ({ status: 500 }));
        restoreApi = api.restore;

        const blankIdUser = buildTeacherUser('   ', TEST_TENANT_ALPHA);
        const validTeacher = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA);
        const studentUser = buildTestSchoolUser('STUDENT', { id: 'stu-1', tenantId: TEST_TENANT_ALPHA });
        const platformUser = buildTestPlatformAdminUser();

        const harness = createControlledHookHarness(blankIdUser);
        harness.mount(<AllInvalidFailClosedProbe />);
        expect(screen.getByTestId('inv-any-valid')).toHaveTextContent('false');
        expect(screen.getByTestId('inv-any-data')).toHaveTextContent('0');

        act(() => {
            harness.transition(validTeacher, { tenantId: '   ', classification: 'SCHOOL' });
        });
        expect(screen.getByTestId('inv-any-valid')).toHaveTextContent('false');
        expect(screen.getByTestId('inv-any-data')).toHaveTextContent('0');

        act(() => {
            harness.transition(validTeacher, { tenantId: TEST_TENANT_BETA, classification: 'SCHOOL' });
        });
        expect(screen.getByTestId('inv-any-valid')).toHaveTextContent('false');
        expect(screen.getByTestId('inv-any-data')).toHaveTextContent('0');

        act(() => {
            harness.transition(studentUser, { tenantId: TEST_TENANT_ALPHA, classification: 'SCHOOL' });
        });
        expect(screen.getByTestId('inv-any-valid')).toHaveTextContent('false');

        act(() => {
            harness.transition(platformUser, { tenantId: TEST_TENANT_ALPHA, classification: 'SCHOOL' });
        });
        expect(screen.getByTestId('inv-any-valid')).toHaveTextContent('false');

        act(() => {
            harness.transition(validTeacher, { tenantId: TEST_TENANT_ALPHA, classification: 'PLATFORM' });
        });
        expect(screen.getByTestId('inv-any-valid')).toHaveTextContent('false');

        expect(api.requests).toHaveLength(0);
    });

    it('Test K (AbortController unmount cancellation & same-owner pagination preservation)', async () => {
        const teacherA = buildTeacherUser('teacher-1', TEST_TENANT_ALPHA);
        const capturedSignals: Array<{ aborted?: boolean }> = [];

        const api = installApiTestBoundary(async (req, config) => {
            if (config.signal) {
                capturedSignals.push(config.signal);
            }
            if (req.url.startsWith(API_ENDPOINTS.TEACHER.ASSIGNMENTS)) {
                const params = config.params as { page?: number } | undefined;
                const isPage2 = params?.page === 2 || req.url.includes('page=2');
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        items: [
                            buildTeachingAssignmentPayload(
                                isPage2 ? 'ta-p2' : 'ta-p1',
                                'teacher-1',
                                TEST_TENANT_ALPHA,
                                isPage2 ? 'Page 2 Course' : 'Page 1 Course'
                            ),
                        ],
                        pagination: {
                            page: isPage2 ? 2 : 1,
                            limit: 12,
                            total: 24,
                            totalPages: 2,
                        },
                    },
                };
            }
            return { status: 200, data: { tenantId: TEST_TENANT_ALPHA, items: [] } };
        });
        restoreApi = api.restore;

        const user = userEvent.setup();
        const harness = createControlledHookHarness(teacherA);
        harness.mount(<TeacherClassesProbe />);

        await waitFor(() => {
            expect(screen.getByTestId('cls-ids')).toHaveTextContent('ta-p1:Page 1 Course');
        });

        await user.click(screen.getByRole('button', { name: 'Next Class Page' }));
        expect(screen.getByTestId('cls-page')).toHaveTextContent('2');

        harness.unmount();
        expect(capturedSignals.length).toBeGreaterThan(0);
        expect(capturedSignals.every((s) => s.aborted)).toBe(true);
    });

    it('Test L (useTeacherAssessments & useTeacherAnnouncements): Teacher A -> Teacher B transition rejects stale delayed responses, clears filters/search, and prevents cross-owner mutation leakage', async () => {
        const teacherA = buildTeacherUser('teacher-a', TEST_TENANT_ALPHA);
        const teacherB = buildTeacherUser('teacher-b', TEST_TENANT_ALPHA);

        const teacherALateList = createDeferred<unknown>();
        const teacherACreatePending = createDeferred<unknown>();
        const teacherBAssessPending = createDeferred<unknown>();
        const teacherBAnnPending = createDeferred<unknown>();

        let listCallsAssess = 0;
        let currentActorId = 'teacher-a';

        const api = installApiTestBoundary(async (req) => {
            if (req.url === API_ENDPOINTS.LMS.ASSESSMENT_OFFERINGS) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        teacherId: currentActorId,
                        items: [
                            buildOfferingSummaryPayload(
                                currentActorId === 'teacher-a' ? 'off-a' : 'off-b',
                                currentActorId
                            ),
                        ],
                    },
                };
            }
            if (req.method === 'POST' && req.url === API_ENDPOINTS.LMS.ASSESSMENTS) {
                return { status: 201, data: await teacherACreatePending.promise };
            }
            if (req.url === API_ENDPOINTS.LMS.ASSESSMENT_BY_ID('assm-shared')) {
                return {
                    status: 200,
                    data: buildAssessmentPayload(
                        'assm-shared',
                        currentActorId === 'teacher-a' ? 'off-a' : 'off-b',
                        currentActorId,
                        TEST_TENANT_ALPHA,
                        `Detail ${currentActorId}`
                    ),
                };
            }
            if (req.url.startsWith(API_ENDPOINTS.LMS.ASSESSMENTS)) {
                listCallsAssess += 1;
                if (listCallsAssess === 1) {
                    return {
                        status: 200,
                        data: {
                            tenantId: TEST_TENANT_ALPHA,
                            teacherId: 'teacher-a',
                            items: [
                                buildAssessmentPayload(
                                    'assm-shared',
                                    'off-a',
                                    'teacher-a',
                                    TEST_TENANT_ALPHA,
                                    'Quiz A'
                                ),
                            ],
                        },
                    };
                }
                if (listCallsAssess === 2) {
                    return { status: 200, data: await teacherALateList.promise };
                }
                return { status: 200, data: await teacherBAssessPending.promise };
            }
            if (req.url === API_ENDPOINTS.LMS.ANNOUNCEMENT_OFFERINGS) {
                return {
                    status: 200,
                    data: {
                        tenantId: TEST_TENANT_ALPHA,
                        authorizedTeacherId: currentActorId,
                        items: [
                            buildOfferingSummaryPayload(
                                currentActorId === 'teacher-a' ? 'off-a' : 'off-b',
                                currentActorId
                            ),
                        ],
                    },
                };
            }
            if (req.url === API_ENDPOINTS.LMS.ANNOUNCEMENT_BY_ID('ann-shared')) {
                return {
                    status: 200,
                    data: buildAnnouncementPayload(
                        'ann-shared',
                        currentActorId === 'teacher-a' ? 'off-a' : 'off-b',
                        currentActorId
                    ),
                };
            }
            if (req.url.startsWith(API_ENDPOINTS.LMS.ANNOUNCEMENTS)) {
                if (currentActorId === 'teacher-a') {
                    return {
                        status: 200,
                        data: {
                            tenantId: TEST_TENANT_ALPHA,
                            authorizedTeacherId: 'teacher-a',
                            items: [
                                buildAnnouncementPayload('ann-shared', 'off-a', 'teacher-a', TEST_TENANT_ALPHA, {
                                    title: 'Notice A',
                                }),
                            ],
                        },
                    };
                }
                return { status: 200, data: await teacherBAnnPending.promise };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        const user = userEvent.setup();
        const harness = createControlledHookHarness(teacherA);
        harness.mount(
            <>
                <TeacherAssessmentsProbe selectedAssessmentId="assm-shared" />
                <TeacherAnnouncementsProbe selectedAnnouncementId="ann-shared" />
            </>
        );

        await waitFor(() => {
            expect(screen.getByTestId('assm-items')).toHaveTextContent('assm-shared:Quiz A');
            expect(screen.getByTestId('ann-items')).toHaveTextContent('ann-shared:Notice A');
            expect(screen.getByTestId('assm-detail-verified')).toHaveTextContent('true');
            expect(screen.getByTestId('ann-detail-verified')).toHaveTextContent('true');
        });

        await user.click(screen.getByRole('button', { name: 'Search Assessments' }));
        await user.click(screen.getByRole('button', { name: 'Filter Published Assessments' }));
        await user.click(screen.getByRole('button', { name: 'Search Announcements' }));
        await user.click(screen.getByRole('button', { name: 'Create Draft Assessment' }));
        expect(screen.getByTestId('assm-submitting')).toHaveTextContent('true');

        // Transition Teacher A -> Teacher B while Teacher A filter refetch & POST are in flight
        currentActorId = 'teacher-b';
        act(() => {
            harness.transition(teacherB);
        });

        expect(screen.getByTestId('assm-items')).toHaveTextContent('NONE');
        expect(screen.getByTestId('assm-offerings')).toHaveTextContent('NONE');
        expect(screen.getByTestId('assm-detail-id')).toHaveTextContent('NONE');
        expect(screen.getByTestId('assm-detail-verified')).toHaveTextContent('false');
        expect(screen.getByTestId('assm-search-input')).toHaveTextContent('EMPTY');
        expect(screen.getByTestId('assm-filter-status')).toHaveTextContent('ALL');
        expect(screen.getByTestId('assm-submitting')).toHaveTextContent('false');

        expect(screen.getByTestId('ann-items')).toHaveTextContent('NONE');
        expect(screen.getByTestId('ann-offerings')).toHaveTextContent('NONE');
        expect(screen.getByTestId('ann-detail-id')).toHaveTextContent('NONE');
        expect(screen.getByTestId('ann-detail-verified')).toHaveTextContent('false');
        expect(screen.getByTestId('ann-search-input')).toHaveTextContent('EMPTY');

        // Stale delayed Teacher A responses & create finish late -> must not corrupt Teacher B state
        await act(async () => {
            teacherALateList.resolve({
                tenantId: TEST_TENANT_ALPHA,
                teacherId: 'teacher-a',
                items: [
                    buildAssessmentPayload(
                        'assm-shared',
                        'off-a',
                        'teacher-a',
                        TEST_TENANT_ALPHA,
                        'Stale Teacher A Filter Result'
                    ),
                ],
            });
            teacherACreatePending.resolve(
                buildAssessmentPayload('assm-new-a', 'off-a', 'teacher-a')
            );
            await Promise.all([teacherALateList.promise, teacherACreatePending.promise]);
        });
        expect(screen.getByTestId('assm-items')).toHaveTextContent('NONE');

        await act(async () => {
            teacherBAssessPending.resolve({
                tenantId: TEST_TENANT_ALPHA,
                teacherId: 'teacher-b',
                items: [
                    buildAssessmentPayload(
                        'assm-shared',
                        'off-b',
                        'teacher-b',
                        TEST_TENANT_ALPHA,
                        'Quiz B'
                    ),
                ],
            });
            teacherBAnnPending.resolve({
                tenantId: TEST_TENANT_ALPHA,
                authorizedTeacherId: 'teacher-b',
                items: [
                    buildAnnouncementPayload('ann-shared', 'off-b', 'teacher-b', TEST_TENANT_ALPHA, {
                        title: 'Notice B',
                    }),
                ],
            });
            await Promise.all([teacherBAssessPending.promise, teacherBAnnPending.promise]);
        });

        await waitFor(() => {
            expect(screen.getByTestId('assm-items')).toHaveTextContent('assm-shared:Quiz B');
            expect(screen.getByTestId('assm-offerings')).toHaveTextContent('off-b');
            expect(screen.getByTestId('ann-items')).toHaveTextContent('ann-shared:Notice B');
            expect(screen.getByTestId('ann-offerings')).toHaveTextContent('off-b');
        });
    });
});
