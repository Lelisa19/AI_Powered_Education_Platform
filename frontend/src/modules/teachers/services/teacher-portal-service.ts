import { PERMISSIONS, SCHOOL_TEACHER_ROUTE_PERMISSIONS } from '../../../constants/permissions';
import { apiClient } from '../../../services/api/api-client';
import { API_ENDPOINTS } from '../../../services/api/api-endpoints';
import { ApiError, normalizeApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import type { AuthenticatedUser } from '../../../types/auth';
import { hasAllPermissions, hasAnyPermission, hasPermission, hasRole } from '../../../utils/authorization';
import type { AcademicCalendarStatus } from '../../academic/types/academic-structure.types';
import type { OfferingLifecycleStatus } from '../../programs-courses/types/programs-courses.types';
import {
    hasDisallowedAnnouncementControlChars,
    isAcademicCalendarStatus,
    isAcademicPeriodOpenForInstruction,
    isEnrollmentLifecycleStatus,
    isEnrollmentType,
    isOfferingLifecycleStatus,
    isTeacherAnnouncementStatus,
    isTeacherAssessmentKind,
    isTeacherAssessmentStatus,
    isTeacherAssignmentScope,
    isTeacherAttendanceStatus,
    isTeacherCourseworkStatus,
    isTeacherProgramType,
    isTeacherScoreEntryStatus,
    isTeacherSubmissionStatus,
    isValidTeacherCalendarDate,
    parseDecimalScoreToHundredths,
    TEACHER_PORTAL_LIMITS,
    validateAnnouncementBodyText,
    validateAnnouncementTitleText,
} from '../schemas/teacher-portal-schema';
import type {
    CreateTeacherAnnouncementRequest,
    CreateTeacherAssessmentRequest,
    CreateTeacherAttendanceSessionRequest,
    CreateTeacherCourseworkAssignmentRequest,
    ListAssignmentRosterQuery,
    ListAssignmentSubmissionsQuery,
    ListTeacherAnnouncementsQuery,
    ListTeacherAssessmentsQuery,
    ListTeacherAttendanceHistoryQuery,
    ListTeacherCourseworkAssignmentsQuery,
    ListTeacherOwnAssignmentsQuery,
    PublishAssessmentResultsRequest,
    SaveTeacherAssessmentGradesRequest,
    TeacherAnnouncementListResponse,
    TeacherAnnouncementOfferingsResponse,
    TeacherAnnouncementOfferingSummary,
    TeacherAnnouncementSummary,
    TeacherAssessmentGradebookResponse,
    TeacherAssessmentGradeHistoryResponse,
    TeacherAssessmentGradeRevision,
    TeacherAssessmentListResponse,
    TeacherAssessmentOfferingsResponse,
    TeacherAssessmentOfferingSummary,
    TeacherAssessmentParticipantGrade,
    TeacherAssessmentScorebookCounts,
    TeacherAssessmentSummary,
    TeacherAssignedCourseRecord,
    TeacherAssignmentRosterResponse,
    TeacherAssignmentSubmissionsResponse,
    TeacherAttendanceEligibleStudent,
    TeacherAttendanceHistoryItem,
    TeacherAttendanceHistoryResponse,
    TeacherAttendanceOfferingsResponse,
    TeacherAttendanceOfferingSummary,
    TeacherAttendanceSessionCounts,
    TeacherAttendanceSessionMetadata,
    TeacherAttendanceSessionRecord,
    TeacherAttendanceSessionResponse,
    TeacherCourseworkAssignmentListResponse,
    TeacherCourseworkAssignmentSummary,
    TeacherCourseworkMutationResponse,
    TeacherOwnAssignmentListResponse,
    TeacherRosterStudentSummary,
    TeacherSubmissionSummary,
    UpdateTeacherAnnouncementRequest,
    UpdateTeacherAssessmentRequest,
    UpdateTeacherAttendanceSessionRequest,
    UpdateTeacherCourseworkAssignmentRequest,
} from '../types/teacher-portal.types';

/**
 * Secret, credential, storage, or financial keys that must never appear in any Teacher Portal
 * API response (prevents credential leakage and cross-role financial data exposure).
 */
const FORBIDDEN_TEACHER_PORTAL_KEYS = [
    'token',
    'secret',
    'apiKey',
    'apiSecret',
    'privateKey',
    'rawToken',
    'tokenHash',
    'refreshToken',
    'invitationToken',
    'activationToken',
    'password',
    'passwordHash',
    'storagePath',
    'diskPath',
    'localPath',
    'filePath',
    'bucket',
    'bucketName',
    'objectKey',
    's3Key',
    'storageUrl',
    'signedToken',
    'totalAssignedFees',
    'outstandingBalance',
    'totalVerifiedPayments',
    'totalPendingPayments',
    'evidenceReference',
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNoExposedRestrictedFields(
    obj: Record<string, unknown>,
    context: string
): void {
    for (const key of FORBIDDEN_TEACHER_PORTAL_KEYS) {
        if (key in obj && obj[key] !== undefined && obj[key] !== null) {
            throw new ApiError(
                `Security violation: ${context} response exposed restricted credential or financial metadata.`,
                502
            );
        }
    }
}

/**
 * Validates that the active session belongs to a verified SCHOOL tenant matching
 * `expectedTenantId` and holds the canonical `TEACHER` role.
 * Derives `tenantId` and `teacherId` solely from the authenticated session.
 */
function assertTeacherPortalSession(
    actor: AuthenticatedUser | null,
    expectedTenantId: string | null | undefined
): { cleanTenantId: string; teacherId: string } {
    if (typeof expectedTenantId !== 'string' || expectedTenantId.trim() === '') {
        throw new ApiError('Verified school tenant context is required.', 400);
    }
    const cleanExpectedTenantId = expectedTenantId.trim();

    if (
        !actor ||
        actor.accountType !== 'SCHOOL' ||
        typeof actor.tenantId !== 'string' ||
        actor.tenantId.trim() === '' ||
        actor.tenantId.trim() !== cleanExpectedTenantId
    ) {
        throw new ApiError(
            'Forbidden: Verified school session matching the active tenant is required.',
            403
        );
    }

    if (!hasRole(actor, 'TEACHER')) {
        throw new ApiError('Forbidden: TEACHER role is required for Teacher Portal access.', 403);
    }

    const cleanTeacherId = typeof actor.id === 'string' ? actor.id.trim() : '';
    if (!cleanTeacherId) {
        throw new ApiError('Forbidden: Valid authenticated teacher identity is required.', 403);
    }

    return { cleanTenantId: actor.tenantId.trim(), teacherId: cleanTeacherId };
}

function assertTeacherAuthorizedAny(
    actor: AuthenticatedUser | null,
    expectedTenantId: string | null | undefined,
    requiredPermissions: readonly string[]
): { cleanTenantId: string; teacherId: string } {
    const identity = assertTeacherPortalSession(actor, expectedTenantId);

    if (requiredPermissions.length === 0 || !hasAnyPermission(actor, [...requiredPermissions])) {
        throw new ApiError(
            `Forbidden: Requires one of [${requiredPermissions.join(', ')}].`,
            403
        );
    }

    return identity;
}

function assertTeacherAuthorizedAll(
    actor: AuthenticatedUser | null,
    expectedTenantId: string | null | undefined,
    requiredPermissions: readonly string[]
): { cleanTenantId: string; teacherId: string } {
    const identity = assertTeacherPortalSession(actor, expectedTenantId);

    if (requiredPermissions.length === 0 || !hasAllPermissions(actor, [...requiredPermissions])) {
        throw new ApiError(
            `Forbidden: Requires all of [${requiredPermissions.join(', ')}].`,
            403
        );
    }

    return identity;
}

function assertMatchingTenantId(
    actualTenantId: string,
    expectedTenantId: string,
    contextLabel: string
): void {
    if (actualTenantId !== expectedTenantId) {
        throw new ApiError(
            `Security violation: ${contextLabel} belongs to a different school tenant.`,
            502
        );
    }
}

function assertMatchingTeacherOwnership(
    actualTeacherId: string,
    expectedTeacherId: string,
    contextLabel: string
): void {
    if (actualTeacherId !== expectedTeacherId) {
        throw new ApiError(
            `Security violation: ${contextLabel} does not belong to the authenticated teacher.`,
            502
        );
    }
}

function parseRequiredString(value: unknown, fieldName: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new ApiError(`Invalid backend teacher portal payload: missing '${fieldName}'.`, 502);
    }
    return value.trim();
}

function parseOptionalNullableString(
    value: unknown,
    fieldName: string
): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'string') {
        throw new ApiError(
            `Invalid backend teacher portal payload: '${fieldName}' must be string or null.`,
            502
        );
    }
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
}

function parseOptionalNonNegativeCount(value: unknown): number | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        return undefined;
    }
    return value;
}

function parseOptionalCalendarStatus(
    value: unknown,
    fieldName: string
): AcademicCalendarStatus | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (!isAcademicCalendarStatus(value)) {
        throw new ApiError(
            `Invalid backend teacher portal payload: unrecognized '${fieldName}'.`,
            502
        );
    }
    return value;
}

function parseOptionalOfferingStatus(
    value: unknown,
    fieldName: string
): OfferingLifecycleStatus | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (!isOfferingLifecycleStatus(value)) {
        throw new ApiError(
            `Invalid backend teacher portal payload: unrecognized '${fieldName}'.`,
            502
        );
    }
    return value;
}

function parsePaginationMeta(
    raw: unknown,
    fallbackTotal: number,
    fallbackPage = 1,
    fallbackLimit = 20
): PaginationMeta | undefined {
    if (!isPlainObject(raw)) {
        return undefined;
    }

    const page =
        typeof raw.page === 'number' && Number.isInteger(raw.page) && raw.page >= 1
            ? raw.page
            : fallbackPage;
    const limit =
        typeof raw.limit === 'number' && Number.isInteger(raw.limit) && raw.limit >= 1
            ? raw.limit
            : fallbackLimit;
    const total =
        typeof raw.total === 'number' && Number.isInteger(raw.total) && raw.total >= 0
            ? raw.total
            : fallbackTotal;
    const totalPages =
        typeof raw.totalPages === 'number' &&
        Number.isInteger(raw.totalPages) &&
        raw.totalPages >= 1
            ? raw.totalPages
            : Math.max(1, Math.ceil(total / limit));

    return { page, limit, total, totalPages };
}

function parseTeacherAssignedCourseRecord(
    raw: unknown,
    expectedTenantId: string,
    expectedTeacherId: string
): TeacherAssignedCourseRecord {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend teaching assignment payload.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Teacher assignment');

    const id = parseRequiredString(raw.id, 'assignment.id');
    const tenantId = parseRequiredString(raw.tenantId, 'assignment.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'teaching assignment');

    const teacherId = parseRequiredString(raw.teacherId, 'assignment.teacherId');
    assertMatchingTeacherOwnership(teacherId, expectedTeacherId, 'teaching assignment');

    if (!isTeacherAssignmentScope(raw.scope)) {
        throw new ApiError(
            'Invalid backend teaching assignment payload: unrecognized scope.',
            502
        );
    }

    const courseId = parseRequiredString(raw.courseId, 'assignment.courseId');
    const courseTitle = parseRequiredString(raw.courseTitle, 'assignment.courseTitle');
    const teacherName = parseRequiredString(raw.teacherName, 'assignment.teacherName');

    const programCourseId = parseOptionalNullableString(
        raw.programCourseId,
        'assignment.programCourseId'
    ) ?? null;
    const programId =
        parseOptionalNullableString(raw.programId, 'assignment.programId') ?? null;
    const academicYearId =
        parseOptionalNullableString(raw.academicYearId, 'assignment.academicYearId') ?? null;
    const termId = parseOptionalNullableString(raw.termId, 'assignment.termId') ?? null;
    const sectionId =
        parseOptionalNullableString(raw.sectionId, 'assignment.sectionId') ?? null;

    const rawProgramType = raw.programType;
    const programType =
        rawProgramType === undefined || rawProgramType === null
            ? null
            : isTeacherProgramType(rawProgramType)
              ? rawProgramType
              : (() => {
                    throw new ApiError(
                        'Invalid backend teaching assignment payload: unrecognized programType.',
                        502
                    );
                })();

    if (raw.scope === 'PROGRAM_COURSE') {
        if (!programId || !programCourseId) {
            throw new ApiError(
                'Contract violation: PROGRAM_COURSE assignment requires programId and programCourseId.',
                502
            );
        }
        if (programType === 'SKILL_BASED' && sectionId) {
            throw new ApiError(
                'Contract violation: SKILL_BASED assignment must not bind a sectionId.',
                502
            );
        }
    } else if (programId || programCourseId || sectionId) {
        throw new ApiError(
            'Contract violation: STANDALONE_COURSE assignment must not bind programId, programCourseId, or sectionId.',
            502
        );
    }

    if (termId && !academicYearId) {
        throw new ApiError(
            'Contract violation: Term-scoped teaching assignment must also include academicYearId.',
            502
        );
    }

    return {
        id,
        tenantId,
        scope: raw.scope,
        programCourseId,
        programId,
        programName: parseOptionalNullableString(raw.programName, 'assignment.programName') ?? null,
        programType,
        courseId,
        courseTitle,
        courseCode: parseOptionalNullableString(raw.courseCode, 'assignment.courseCode') ?? null,
        teacherId,
        teacherName,
        teacherEmail:
            parseOptionalNullableString(raw.teacherEmail, 'assignment.teacherEmail') ?? null,
        teacherDepartment:
            parseOptionalNullableString(raw.teacherDepartment, 'assignment.teacherDepartment') ??
            null,
        academicYearId,
        academicYearName:
            parseOptionalNullableString(raw.academicYearName, 'assignment.academicYearName') ??
            null,
        termId,
        termName: parseOptionalNullableString(raw.termName, 'assignment.termName') ?? null,
        sectionId,
        sectionName:
            parseOptionalNullableString(raw.sectionName, 'assignment.sectionName') ?? null,
        academicClassId:
            parseOptionalNullableString(raw.academicClassId, 'assignment.academicClassId') ?? null,
        academicClassName:
            parseOptionalNullableString(raw.academicClassName, 'assignment.academicClassName') ??
            null,
        academicYearStatus: parseOptionalCalendarStatus(
            raw.academicYearStatus,
            'assignment.academicYearStatus'
        ),
        termStatus: parseOptionalCalendarStatus(raw.termStatus, 'assignment.termStatus'),
        courseStatus: parseOptionalOfferingStatus(raw.courseStatus, 'assignment.courseStatus'),
        isPrimaryInstructor:
            typeof raw.isPrimaryInstructor === 'boolean' ? raw.isPrimaryInstructor : undefined,
        enrolledStudentCount: parseOptionalNonNegativeCount(raw.enrolledStudentCount),
        createdAt: parseOptionalNullableString(raw.createdAt, 'assignment.createdAt') ?? null,
        updatedAt: parseOptionalNullableString(raw.updatedAt, 'assignment.updatedAt') ?? null,
    };
}

function parseTeacherRosterStudentSummary(
    raw: unknown,
    expectedTenantId: string
): TeacherRosterStudentSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend roster student payload.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Teacher roster student');

    const studentId = parseRequiredString(raw.studentId ?? raw.id, 'roster.studentId');
    const tenantId = parseRequiredString(raw.tenantId, 'roster.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'roster student');

    if (!isEnrollmentType(raw.enrollmentType)) {
        throw new ApiError(
            'Invalid backend roster student payload: unrecognized enrollmentType.',
            502
        );
    }

    if (!isEnrollmentLifecycleStatus(raw.enrollmentStatus)) {
        throw new ApiError(
            'Invalid backend roster student payload: unrecognized enrollmentStatus.',
            502
        );
    }

    return {
        studentId,
        tenantId,
        firstName: parseRequiredString(raw.firstName, 'roster.firstName'),
        lastName: parseRequiredString(raw.lastName, 'roster.lastName'),
        email: parseOptionalNullableString(raw.email, 'roster.email') ?? null,
        studentCode: parseOptionalNullableString(raw.studentCode, 'roster.studentCode') ?? null,
        enrollmentId: parseRequiredString(raw.enrollmentId, 'roster.enrollmentId'),
        enrollmentType: raw.enrollmentType,
        enrollmentStatus: raw.enrollmentStatus,
        programId: parseOptionalNullableString(raw.programId, 'roster.programId') ?? null,
        programName: parseOptionalNullableString(raw.programName, 'roster.programName') ?? null,
        academicClassId:
            parseOptionalNullableString(raw.academicClassId, 'roster.academicClassId') ?? null,
        academicClassName:
            parseOptionalNullableString(raw.academicClassName, 'roster.academicClassName') ?? null,
        sectionId: parseOptionalNullableString(raw.sectionId, 'roster.sectionId') ?? null,
        sectionName: parseOptionalNullableString(raw.sectionName, 'roster.sectionName') ?? null,
        enrolledAt: parseOptionalNullableString(raw.enrolledAt, 'roster.enrolledAt') ?? null,
    };
}

function rethrowNormalizedApiError(error: unknown): never {
    if (error instanceof ApiError) {
        throw error;
    }
    throw normalizeApiError(error);
}

const SECURITY_OR_CONTRACT_ERROR_PATTERN =
    /^(Security violation:|Contract violation:|Invalid backend|Backend .* did not contain)/i;

export function isTeacherPortalSecurityOrContractError(error: unknown): boolean {
    return (
        error instanceof ApiError &&
        typeof error.message === 'string' &&
        SECURITY_OR_CONTRACT_ERROR_PATTERN.test(error.message)
    );
}

export function isTeacherPortalBackendUnavailableError(error: unknown): boolean {
    if (error instanceof ApiError) {
        if (error.isCancellation || isTeacherPortalSecurityOrContractError(error)) {
            return false;
        }
        if (error.isNetworkError) {
            return true;
        }
        if (
            error.statusCode === 404 ||
            error.statusCode === 501 ||
            error.statusCode === 502 ||
            error.statusCode === 503
        ) {
            return true;
        }
        if (
            typeof error.message === 'string' &&
            /backend|not implemented|unavailable|network error|cannot connect|endpoint/i.test(
                error.message
            )
        ) {
            return true;
        }
    }
    return false;
}

export function formatTeacherPortalOperationError(
    error: unknown,
    fallbackMessage: string
): string {
    if (error instanceof ApiError) {
        if (error.statusCode === 404) {
            return error.message && error.message.trim() !== ''
                ? error.message
                : 'The requested teaching resource was not found.';
        }
        if (error.statusCode === 403) {
            return error.message && error.message.trim() !== ''
                ? error.message
                : 'Access Denied: You do not have permission to access this teaching resource.';
        }
        if (error.message && error.message.trim() !== '') {
            return error.message;
        }
    }
    if (error instanceof Error && error.message.trim() !== '') {
        return error.message;
    }
    return fallbackMessage;
}

// ==================== Public Self-Scoped Teacher Portal Services ====================

/**
 * Lists the authenticated Teacher's own course/section teaching assignments (`GET /teacher/assignments`).
 * Derives teacher identity from the authenticated session; never sends client `teacherId` or `tenantId`.
 * Requires `courses.read` permission.
 */
export async function listMyTeachingAssignments(
    query: ListTeacherOwnAssignmentsQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherOwnAssignmentListResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.COURSES.READ,
    ]);

    const params: Record<string, string | number> = {};
    if (query.scope) params.scope = query.scope;
    if (query.programId?.trim()) params.programId = query.programId.trim();
    if (query.courseId?.trim()) params.courseId = query.courseId.trim();
    if (query.academicYearId?.trim()) params.academicYearId = query.academicYearId.trim();
    if (query.termId?.trim()) params.termId = query.termId.trim();
    if (query.sectionId?.trim()) params.sectionId = query.sectionId.trim();
    if (query.search?.trim()) params.search = query.search.trim();
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.TEACHER.ASSIGNMENTS, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseTeacherAssignedCourseRecord(item, cleanTenantId, teacherId)
            );
            return {
                tenantId: cleanTenantId,
                items,
            };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend teacher assignment list response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Teacher assignment list');

        if (payload.tenantId !== undefined && payload.tenantId !== null) {
            const responseTenantId = parseRequiredString(
                payload.tenantId,
                'assignments.tenantId'
            );
            assertMatchingTenantId(responseTenantId, cleanTenantId, 'teacher assignment list');
        }

        const rawItems = Array.isArray(payload.assignments)
            ? payload.assignments
            : Array.isArray(payload.items)
              ? payload.items
              : null;

        if (!rawItems) {
            throw new ApiError(
                'Backend teacher assignment list response did not contain items array.',
                502
            );
        }

        const items = rawItems.map((item) =>
            parseTeacherAssignedCourseRecord(item, cleanTenantId, teacherId)
        );
        const pagination = parsePaginationMeta(
            payload.pagination,
            items.length,
            query.page,
            query.limit
        );

        return {
            tenantId: cleanTenantId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Retrieves details for a single teaching assignment belonging to the authenticated Teacher
 * (`GET /teacher/assignments/:assignmentId`).
 * Requires `courses.read` permission.
 */
export async function getMyTeachingAssignmentById(
    assignmentId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAssignedCourseRecord> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.COURSES.READ,
    ]);

    const cleanAssignmentId = assignmentId.trim();
    if (!cleanAssignmentId) {
        throw new ApiError('Teaching assignment identifier is required.', 400);
    }

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.TEACHER.ASSIGNMENT_BY_ID(cleanAssignmentId),
            { signal }
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend teaching assignment detail response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Teacher assignment detail');

        const candidate = isPlainObject(payload.assignment)
            ? payload.assignment
            : isPlainObject(payload.data)
              ? payload.data
              : payload;

        const record = parseTeacherAssignedCourseRecord(candidate, cleanTenantId, teacherId);
        if (record.id !== cleanAssignmentId) {
            throw new ApiError(
                'Security violation: Returned teaching assignment ID mismatch.',
                502
            );
        }
        return record;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Retrieves the enrolled student roster scoped strictly to a verified teaching assignment
 * (`GET /teacher/assignments/:assignmentId/students`).
 * Requires both `courses.read` and `students.read` permissions.
 */
export async function listAssignmentStudentRoster(
    assignmentId: string,
    query: ListAssignmentRosterQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAssignmentRosterResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        ...SCHOOL_TEACHER_ROUTE_PERMISSIONS.CLASSES_ROSTER,
    ]);

    const cleanAssignmentId = assignmentId.trim();
    if (!cleanAssignmentId) {
        throw new ApiError('Teaching assignment identifier is required.', 400);
    }

    const params: Record<string, string | number> = {};
    if (query.search?.trim()) params.search = query.search.trim();
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.TEACHER.ASSIGNMENT_ROSTER(cleanAssignmentId),
            {
                params: Object.keys(params).length > 0 ? params : undefined,
                signal,
            }
        );
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseTeacherRosterStudentSummary(item, cleanTenantId)
            );
            return {
                tenantId: cleanTenantId,
                assignmentId: cleanAssignmentId,
                teacherId,
                items,
            };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend assignment roster response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Teacher assignment roster');

        if (payload.tenantId !== undefined && payload.tenantId !== null) {
            const responseTenantId = parseRequiredString(payload.tenantId, 'roster.tenantId');
            assertMatchingTenantId(responseTenantId, cleanTenantId, 'teacher assignment roster');
        }

        if (payload.teacherId !== undefined && payload.teacherId !== null) {
            const responseTeacherId = parseRequiredString(payload.teacherId, 'roster.teacherId');
            assertMatchingTeacherOwnership(
                responseTeacherId,
                teacherId,
                'teacher assignment roster'
            );
        }

        if (payload.assignmentId !== undefined && payload.assignmentId !== null) {
            const responseAssignmentId = parseRequiredString(
                payload.assignmentId,
                'roster.assignmentId'
            );
            if (responseAssignmentId !== cleanAssignmentId) {
                throw new ApiError(
                    'Security violation: Returned roster assignment ID mismatch.',
                    502
                );
            }
        }

        const rawItems = Array.isArray(payload.students)
            ? payload.students
            : Array.isArray(payload.items)
              ? payload.items
              : null;

        if (!rawItems) {
            throw new ApiError(
                'Backend assignment roster response did not contain students array.',
                502
            );
        }

        const items = rawItems.map((item) =>
            parseTeacherRosterStudentSummary(item, cleanTenantId)
        );
        const pagination = parsePaginationMeta(
            payload.pagination,
            items.length,
            query.page,
            query.limit
        );

        return {
            tenantId: cleanTenantId,
            assignmentId: cleanAssignmentId,
            teacherId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

// ==================== Coursework Assignments & Read-Only Submissions (Step 7.4) ====================

function parseOptionalNullableFiniteNumber(
    value: unknown,
    fieldName: string
): number | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new ApiError(
            `Invalid backend teacher portal payload: '${fieldName}' must be a finite number or null.`,
            502
        );
    }
    return value;
}

function parseTeacherCourseworkAssignmentSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedTeacherId: string
): TeacherCourseworkAssignmentSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend coursework assignment payload.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Coursework assignment');

    const id = parseRequiredString(raw.id, 'coursework.id');
    const tenantId = parseRequiredString(raw.tenantId, 'coursework.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'coursework assignment');

    const optionalTeacherId = parseOptionalNullableString(raw.teacherId, 'coursework.teacherId');
    if (optionalTeacherId) {
        assertMatchingTeacherOwnership(
            optionalTeacherId,
            expectedTeacherId,
            'coursework assignment'
        );
    }

    if (!isTeacherCourseworkStatus(raw.status)) {
        throw new ApiError(
            'Invalid backend coursework assignment payload: unrecognized status.',
            502
        );
    }

    return {
        id,
        tenantId,
        ...(optionalTeacherId !== undefined ? { teacherId: optionalTeacherId } : {}),
        teacherAssignmentId: parseRequiredString(
            raw.teacherAssignmentId,
            'coursework.teacherAssignmentId'
        ),
        courseId: parseRequiredString(raw.courseId, 'coursework.courseId'),
        courseTitle: parseRequiredString(raw.courseTitle, 'coursework.courseTitle'),
        programId: parseOptionalNullableString(raw.programId, 'coursework.programId') ?? null,
        sectionId: parseOptionalNullableString(raw.sectionId, 'coursework.sectionId') ?? null,
        academicYearId:
            parseOptionalNullableString(raw.academicYearId, 'coursework.academicYearId') ?? null,
        termId: parseOptionalNullableString(raw.termId, 'coursework.termId') ?? null,
        title: parseRequiredString(raw.title, 'coursework.title'),
        description:
            parseOptionalNullableString(raw.description, 'coursework.description') ?? null,
        status: raw.status,
        dueAt: parseOptionalNullableString(raw.dueAt, 'coursework.dueAt') ?? null,
        maxScore: parseOptionalNullableFiniteNumber(raw.maxScore, 'coursework.maxScore') ?? null,
        submissionCount: parseOptionalNonNegativeCount(raw.submissionCount),
        gradedCount: parseOptionalNonNegativeCount(raw.gradedCount),
        createdAt: parseOptionalNullableString(raw.createdAt, 'coursework.createdAt') ?? null,
        updatedAt: parseOptionalNullableString(raw.updatedAt, 'coursework.updatedAt') ?? null,
    };
}

function parseTeacherSubmissionSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedAssignmentId: string
): TeacherSubmissionSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend submission payload.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Student submission');

    const id = parseRequiredString(raw.id, 'submission.id');
    const tenantId = parseRequiredString(raw.tenantId, 'submission.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'student submission');

    const courseworkAssignmentId = parseRequiredString(
        raw.courseworkAssignmentId ?? expectedAssignmentId,
        'submission.courseworkAssignmentId'
    );
    if (courseworkAssignmentId !== expectedAssignmentId) {
        throw new ApiError(
            'Security violation: Student submission belongs to a different assignment.',
            502
        );
    }

    if (!isTeacherSubmissionStatus(raw.status)) {
        throw new ApiError(
            'Invalid backend student submission payload: unrecognized status.',
            502
        );
    }

    return {
        id,
        tenantId,
        courseworkAssignmentId,
        studentId: parseRequiredString(raw.studentId, 'submission.studentId'),
        studentName: parseOptionalNullableString(raw.studentName, 'submission.studentName') ?? null,
        studentCode: parseOptionalNullableString(raw.studentCode, 'submission.studentCode') ?? null,
        status: raw.status,
        submittedAt: parseOptionalNullableString(raw.submittedAt, 'submission.submittedAt') ?? null,
        score: parseOptionalNullableFiniteNumber(raw.score, 'submission.score') ?? null,
        maxScore: parseOptionalNullableFiniteNumber(raw.maxScore, 'submission.maxScore') ?? null,
        feedback: parseOptionalNullableString(raw.feedback, 'submission.feedback') ?? null,
        gradedAt: parseOptionalNullableString(raw.gradedAt, 'submission.gradedAt') ?? null,
    };
}

/**
 * Lists coursework assignments scoped to the authenticated Teacher (`GET /lms/assignments`).
 * Derives teacher identity solely from the authenticated session; requires `assignments.read`.
 */
export async function listMyCourseworkAssignments(
    query: ListTeacherCourseworkAssignmentsQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherCourseworkAssignmentListResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ASSIGNMENTS.READ,
    ]);

    const params: Record<string, string | number> = {};
    if (query.teacherAssignmentId?.trim()) {
        params.teacherAssignmentId = query.teacherAssignmentId.trim();
    }
    if (query.status) params.status = query.status;
    if (query.search?.trim()) params.search = query.search.trim();
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.LMS.ASSIGNMENTS, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseTeacherCourseworkAssignmentSummary(item, cleanTenantId, teacherId)
            );
            return { tenantId: cleanTenantId, teacherId, items };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend coursework assignment list response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Coursework assignment list');

        if (payload.tenantId !== undefined && payload.tenantId !== null) {
            const responseTenantId = parseRequiredString(
                payload.tenantId,
                'courseworkList.tenantId'
            );
            assertMatchingTenantId(responseTenantId, cleanTenantId, 'coursework assignment list');
        }

        if (payload.teacherId !== undefined && payload.teacherId !== null) {
            const responseTeacherId = parseRequiredString(
                payload.teacherId,
                'courseworkList.teacherId'
            );
            assertMatchingTeacherOwnership(
                responseTeacherId,
                teacherId,
                'coursework assignment list'
            );
        }

        const rawItems = Array.isArray(payload.assignments)
            ? payload.assignments
            : Array.isArray(payload.items)
              ? payload.items
              : null;

        if (!rawItems) {
            throw new ApiError(
                'Backend coursework assignment list response did not contain items array.',
                502
            );
        }

        const items = rawItems.map((item) =>
            parseTeacherCourseworkAssignmentSummary(item, cleanTenantId, teacherId)
        );
        const pagination = parsePaginationMeta(
            payload.pagination,
            items.length,
            query.page,
            query.limit
        );

        return {
            tenantId: cleanTenantId,
            teacherId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Authoritatively verifies that a coursework assignment belongs to the authenticated Teacher
 * within `cleanTenantId` before allowing edit forms or student submission access.
 *
 * - Without `courses.read`: never attempts a parent `/teacher/assignments/:id` lookup and
 *   requires `record.teacherId` returned by the assignment response to match `actorTeacherId`.
 * - With `courses.read`: validates optional `record.teacherId` (if present) AND fails closed
 *   unless `getMyTeachingAssignmentById(record.teacherAssignmentId)` verifies parent ownership
 *   and matching `courseId`.
 */
async function verifyCourseworkAssignmentOwnership(
    record: TeacherCourseworkAssignmentSummary,
    cleanTenantId: string,
    actorTeacherId: string,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherCourseworkAssignmentSummary> {
    assertMatchingTenantId(record.tenantId, cleanTenantId, 'coursework assignment');

    const cleanDirectTeacherId =
        typeof record.teacherId === 'string' && record.teacherId.trim() !== ''
            ? record.teacherId.trim()
            : null;

    if (cleanDirectTeacherId) {
        assertMatchingTeacherOwnership(
            cleanDirectTeacherId,
            actorTeacherId,
            'coursework assignment'
        );
    }

    const canReadCourses = hasPermission(actor, PERMISSIONS.COURSES.READ);

    if (!canReadCourses) {
        if (!cleanDirectTeacherId) {
            throw new ApiError(
                "Contract violation: Assignment ownership could not be verified because backend omitted 'teacherId' and 'courses.read' is not granted to verify the parent teaching assignment.",
                502
            );
        }
        return record;
    }

    const parentTeachingAssignment = await getMyTeachingAssignmentById(
        record.teacherAssignmentId,
        cleanTenantId,
        actor,
        signal
    );

    if (parentTeachingAssignment.id !== record.teacherAssignmentId) {
        throw new ApiError(
            'Security violation: Parent teaching assignment ID mismatch.',
            502
        );
    }

    if (parentTeachingAssignment.courseId !== record.courseId) {
        throw new ApiError(
            'Security violation: Coursework assignment course does not match verified teaching assignment.',
            502
        );
    }

    return record;
}

/**
 * Retrieves details for a single coursework assignment (`GET /lms/assignments/:id`)
 * and enforces fail-closed Teacher ownership verification before resolving.
 * Requires `assignments.read`. Never queries `/teacher/assignments/:id` without `courses.read`.
 */
export async function getMyCourseworkAssignmentById(
    assignmentId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherCourseworkAssignmentSummary> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ASSIGNMENTS.READ,
    ]);

    const cleanAssignmentId = assignmentId.trim();
    if (!cleanAssignmentId) {
        throw new ApiError('Assignment identifier is required.', 400);
    }

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.LMS.ASSIGNMENT_BY_ID(cleanAssignmentId),
            { signal }
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend coursework assignment detail response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Coursework assignment detail');

        const candidate = isPlainObject(payload.assignment)
            ? payload.assignment
            : isPlainObject(payload.data)
              ? payload.data
              : payload;

        const record = parseTeacherCourseworkAssignmentSummary(candidate, cleanTenantId, teacherId);
        if (record.id !== cleanAssignmentId) {
            throw new ApiError(
                'Security violation: Returned coursework assignment ID mismatch.',
                502
            );
        }

        return await verifyCourseworkAssignmentOwnership(
            record,
            cleanTenantId,
            teacherId,
            actor,
            signal
        );
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Creates a coursework assignment scoped to one of the Teacher's own teaching assignments
 * (`POST /lms/assignments`). Never sends client `tenantId` or `teacherId`.
 * Requires `assignments.create`.
 */
export async function createMyCourseworkAssignment(
    payload: CreateTeacherCourseworkAssignmentRequest,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherCourseworkMutationResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ASSIGNMENTS.CREATE,
    ]);

    const cleanTeacherAssignmentId = payload.teacherAssignmentId.trim();
    const cleanTitle = payload.title.trim();
    if (!cleanTeacherAssignmentId || !cleanTitle) {
        throw new ApiError('Teaching assignment and assignment title are required.', 400);
    }

    const sanitizedBody: CreateTeacherCourseworkAssignmentRequest = {
        teacherAssignmentId: cleanTeacherAssignmentId,
        title: cleanTitle,
        description: payload.description ?? null,
        status: payload.status,
        dueAt: payload.dueAt ?? null,
        maxScore: payload.maxScore ?? null,
    };

    try {
        const response = await apiClient.post<unknown>(
            API_ENDPOINTS.LMS.ASSIGNMENTS,
            sanitizedBody,
            { signal }
        );
        const body = response.data;
        if (!isPlainObject(body)) {
            throw new ApiError('Invalid backend coursework creation response.', 502);
        }
        assertNoExposedRestrictedFields(body, 'Coursework assignment create');

        const candidate = isPlainObject(body.assignment)
            ? body.assignment
            : isPlainObject(body.data)
              ? body.data
              : body;

        const assignment = parseTeacherCourseworkAssignmentSummary(
            candidate,
            cleanTenantId,
            teacherId
        );
        if (assignment.teacherAssignmentId !== cleanTeacherAssignmentId) {
            throw new ApiError(
                'Security violation: Created assignment returned unexpected teaching assignment scope.',
                502
            );
        }

        const message =
            parseOptionalNullableString(body.message, 'courseworkCreate.message') ?? undefined;

        return {
            assignment,
            ...(message ? { message } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Updates editable metadata of an existing coursework assignment (`PATCH /lms/assignments/:id`).
 * Strictly omits immutable `teacherAssignmentId`, `courseId`, `tenantId`, and `teacherId`.
 * Requires `assignments.update`.
 */
export async function updateMyCourseworkAssignment(
    assignmentId: string,
    payload: UpdateTeacherCourseworkAssignmentRequest,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherCourseworkMutationResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ASSIGNMENTS.UPDATE,
    ]);

    const cleanAssignmentId = assignmentId.trim();
    const cleanTitle = payload.title.trim();
    if (!cleanAssignmentId || !cleanTitle) {
        throw new ApiError('Assignment identifier and title are required.', 400);
    }

    const sanitizedBody: UpdateTeacherCourseworkAssignmentRequest = {
        title: cleanTitle,
        description: payload.description ?? null,
        status: payload.status,
        dueAt: payload.dueAt ?? null,
        maxScore: payload.maxScore ?? null,
    };

    try {
        const response = await apiClient.patch<unknown>(
            API_ENDPOINTS.LMS.ASSIGNMENT_BY_ID(cleanAssignmentId),
            sanitizedBody,
            { signal }
        );
        const body = response.data;
        if (!isPlainObject(body)) {
            throw new ApiError('Invalid backend coursework update response.', 502);
        }
        assertNoExposedRestrictedFields(body, 'Coursework assignment update');

        const candidate = isPlainObject(body.assignment)
            ? body.assignment
            : isPlainObject(body.data)
              ? body.data
              : body;

        const assignment = parseTeacherCourseworkAssignmentSummary(
            candidate,
            cleanTenantId,
            teacherId
        );
        if (assignment.id !== cleanAssignmentId) {
            throw new ApiError(
                'Security violation: Updated coursework assignment ID mismatch.',
                502
            );
        }
        if (!hasPermission(actor, PERMISSIONS.COURSES.READ) && !assignment.teacherId) {
            throw new ApiError(
                "Contract violation: Updated coursework assignment response omitted 'teacherId' required to confirm ownership.",
                502
            );
        }

        const message =
            parseOptionalNullableString(body.message, 'courseworkUpdate.message') ?? undefined;

        return {
            assignment,
            ...(message ? { message } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Lists student submissions strictly scoped to a verified Teacher-owned assignment
 * (`GET /lms/assignments/:assignmentId/submissions`). Read-only; does not perform grading.
 * Requires `assignments.read`.
 */
export async function listCourseworkAssignmentSubmissions(
    assignmentId: string,
    query: ListAssignmentSubmissionsQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAssignmentSubmissionsResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ASSIGNMENTS.READ,
    ]);

    const cleanAssignmentId = assignmentId.trim();
    if (!cleanAssignmentId) {
        throw new ApiError('Assignment identifier is required.', 400);
    }

    const params: Record<string, string | number> = {};
    if (query.status) params.status = query.status;
    if (query.search?.trim()) params.search = query.search.trim();
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.LMS.ASSIGNMENT_SUBMISSIONS(cleanAssignmentId),
            {
                params: Object.keys(params).length > 0 ? params : undefined,
                signal,
            }
        );
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseTeacherSubmissionSummary(item, cleanTenantId, cleanAssignmentId)
            );
            return {
                tenantId: cleanTenantId,
                teacherId,
                courseworkAssignmentId: cleanAssignmentId,
                items,
            };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend assignment submissions response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Assignment submissions list');

        if (payload.tenantId !== undefined && payload.tenantId !== null) {
            const responseTenantId = parseRequiredString(
                payload.tenantId,
                'submissions.tenantId'
            );
            assertMatchingTenantId(responseTenantId, cleanTenantId, 'assignment submissions');
        }

        if (payload.teacherId !== undefined && payload.teacherId !== null) {
            const responseTeacherId = parseRequiredString(
                payload.teacherId,
                'submissions.teacherId'
            );
            assertMatchingTeacherOwnership(
                responseTeacherId,
                teacherId,
                'assignment submissions'
            );
        }

        if (
            payload.courseworkAssignmentId !== undefined &&
            payload.courseworkAssignmentId !== null
        ) {
            const responseAssignmentId = parseRequiredString(
                payload.courseworkAssignmentId,
                'submissions.courseworkAssignmentId'
            );
            if (responseAssignmentId !== cleanAssignmentId) {
                throw new ApiError(
                    'Security violation: Returned submissions assignment ID mismatch.',
                    502
                );
            }
        }

        const assignment = isPlainObject(payload.assignment)
            ? parseTeacherCourseworkAssignmentSummary(
                  payload.assignment,
                  cleanTenantId,
                  teacherId
              )
            : undefined;

        if (assignment && assignment.id !== cleanAssignmentId) {
            throw new ApiError(
                'Security violation: Embedded assignment detail ID mismatch.',
                502
            );
        }
        if (assignment && !hasPermission(actor, PERMISSIONS.COURSES.READ) && !assignment.teacherId) {
            throw new ApiError(
                "Contract violation: Embedded assignment in submissions response omitted 'teacherId' required to verify ownership.",
                502
            );
        }

        const rawItems = Array.isArray(payload.submissions)
            ? payload.submissions
            : Array.isArray(payload.items)
              ? payload.items
              : null;

        if (!rawItems) {
            throw new ApiError(
                'Backend assignment submissions response did not contain items array.',
                502
            );
        }

        const items = rawItems.map((item) =>
            parseTeacherSubmissionSummary(item, cleanTenantId, cleanAssignmentId)
        );
        const pagination = parsePaginationMeta(
            payload.pagination,
            items.length,
            query.page,
            query.limit
        );

        return {
            tenantId: cleanTenantId,
            teacherId,
            courseworkAssignmentId: cleanAssignmentId,
            ...(assignment ? { assignment } : {}),
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

// ==================== Step 7.5B Release 1 Attendance Services (Awaiting Backend) ====================

function parseRequiredCalendarDate(value: unknown, fieldName: string): string {
    const clean = parseRequiredString(value, fieldName);
    if (!isValidTeacherCalendarDate(clean)) {
        throw new ApiError(
            `Invalid backend attendance payload: '${fieldName}' must be YYYY-MM-DD.`,
            502
        );
    }
    return clean;
}

function parseOptionalNullableCalendarDate(
    value: unknown,
    fieldName: string
): string | null | undefined {
    const clean = parseOptionalNullableString(value, fieldName);
    if (clean === undefined || clean === null) return clean;
    if (!isValidTeacherCalendarDate(clean)) {
        throw new ApiError(
            `Invalid backend attendance payload: '${fieldName}' must be YYYY-MM-DD.`,
            502
        );
    }
    return clean;
}

function parseNonNegativeIntWithDefault(
    value: unknown,
    fallback: number,
    fieldName: string
): number {
    if (value === undefined || value === null) return fallback;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw new ApiError(
            `Invalid backend attendance payload: '${fieldName}' must be a non-negative integer.`,
            502
        );
    }
    return value;
}

function parseAuthorizedOfferingFields(
    raw: unknown,
    expectedTenantId: string,
    expectedTeacherId: string,
    prefix: 'attendanceOffering' | 'assessmentOffering' | 'announcementOffering',
    contextLabel: string
): TeacherAttendanceOfferingSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError(`Invalid backend ${contextLabel} payload.`, 502);
    }
    assertNoExposedRestrictedFields(raw, contextLabel);

    const offeringId = parseRequiredString(raw.offeringId ?? raw.id, `${prefix}.offeringId`);
    const tenantId = parseRequiredString(raw.tenantId, `${prefix}.tenantId`);
    assertMatchingTenantId(tenantId, expectedTenantId, contextLabel);

    const authorizedTeacherId = parseOptionalNullableString(
        raw.authorizedTeacherId ?? raw.teacherId,
        `${prefix}.authorizedTeacherId`
    );
    if (authorizedTeacherId) {
        assertMatchingTeacherOwnership(authorizedTeacherId, expectedTeacherId, contextLabel);
    }

    if (!isTeacherAssignmentScope(raw.scope)) {
        throw new ApiError(
            `Invalid backend ${contextLabel} payload: unrecognized scope.`,
            502
        );
    }

    const rawProgramType = raw.programType;
    const programType =
        rawProgramType === undefined || rawProgramType === null
            ? null
            : isTeacherProgramType(rawProgramType)
              ? rawProgramType
              : (() => {
                    throw new ApiError(
                        `Invalid backend ${contextLabel} payload: unrecognized programType.`,
                        502
                    );
                })();

    const programId = parseOptionalNullableString(raw.programId, `${prefix}.programId`) ?? null;
    const sectionId = parseOptionalNullableString(raw.sectionId, `${prefix}.sectionId`) ?? null;

    if (raw.scope === 'PROGRAM_COURSE') {
        if (!programId) {
            throw new ApiError(
                `Contract violation: PROGRAM_COURSE ${contextLabel} requires programId.`,
                502
            );
        }
        if (programType === 'SKILL_BASED' && sectionId) {
            throw new ApiError(
                `Contract violation: SKILL_BASED ${contextLabel} must not bind a sectionId.`,
                502
            );
        }
    } else if (programId || sectionId) {
        throw new ApiError(
            `Contract violation: STANDALONE_COURSE ${contextLabel} must not bind programId or sectionId.`,
            502
        );
    }

    return {
        offeringId,
        tenantId,
        ...(authorizedTeacherId !== undefined ? { authorizedTeacherId } : {}),
        instructorTeacherAssignmentId:
            parseOptionalNullableString(
                raw.instructorTeacherAssignmentId ?? raw.teacherAssignmentId,
                `${prefix}.instructorTeacherAssignmentId`
            ) ?? null,
        scope: raw.scope,
        programType,
        programId,
        programName:
            parseOptionalNullableString(raw.programName, `${prefix}.programName`) ?? null,
        academicClassId:
            parseOptionalNullableString(raw.academicClassId, `${prefix}.academicClassId`) ?? null,
        academicClassName:
            parseOptionalNullableString(raw.academicClassName, `${prefix}.academicClassName`) ??
            null,
        sectionId,
        sectionName:
            parseOptionalNullableString(raw.sectionName, `${prefix}.sectionName`) ?? null,
        courseId: parseRequiredString(raw.courseId, `${prefix}.courseId`),
        courseTitle: parseRequiredString(raw.courseTitle, `${prefix}.courseTitle`),
        courseCode:
            parseOptionalNullableString(raw.courseCode, `${prefix}.courseCode`) ?? null,
        academicYearId:
            parseOptionalNullableString(raw.academicYearId, `${prefix}.academicYearId`) ?? null,
        academicYearName:
            parseOptionalNullableString(raw.academicYearName, `${prefix}.academicYearName`) ??
            null,
        academicYearStatus: parseOptionalCalendarStatus(
            raw.academicYearStatus,
            `${prefix}.academicYearStatus`
        ),
        termId: parseOptionalNullableString(raw.termId, `${prefix}.termId`) ?? null,
        termName: parseOptionalNullableString(raw.termName, `${prefix}.termName`) ?? null,
        termStatus: parseOptionalCalendarStatus(raw.termStatus, `${prefix}.termStatus`),
        schoolTimezone:
            parseOptionalNullableString(raw.schoolTimezone, `${prefix}.schoolTimezone`) ?? null,
        schoolToday:
            parseOptionalNullableCalendarDate(raw.schoolToday, `${prefix}.schoolToday`) ?? null,
    };
}

function parseTeacherAttendanceOfferingSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedTeacherId: string
): TeacherAttendanceOfferingSummary {
    return parseAuthorizedOfferingFields(
        raw,
        expectedTenantId,
        expectedTeacherId,
        'attendanceOffering',
        'attendance offering'
    );
}

function parseTeacherAttendanceEligibleStudent(
    raw: unknown,
    expectedTenantId: string
): TeacherAttendanceEligibleStudent {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend attendance roster student payload.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Attendance eligible student');

    const tenantId = parseRequiredString(raw.tenantId, 'eligibleStudent.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'attendance eligible student');

    if (!isEnrollmentType(raw.enrollmentType)) {
        throw new ApiError(
            'Invalid backend attendance roster payload: unrecognized enrollmentType.',
            502
        );
    }
    if (!isEnrollmentLifecycleStatus(raw.enrollmentStatus)) {
        throw new ApiError(
            'Invalid backend attendance roster payload: unrecognized enrollmentStatus.',
            502
        );
    }
    if (raw.enrollmentStatus !== 'ACTIVE') {
        throw new ApiError(
            `Contract violation: Non-ACTIVE enrollment (${raw.enrollmentStatus}) must not appear on active attendance roster.`,
            502
        );
    }

    return {
        studentId: parseRequiredString(raw.studentId ?? raw.id, 'eligibleStudent.studentId'),
        tenantId,
        enrollmentId: parseRequiredString(raw.enrollmentId, 'eligibleStudent.enrollmentId'),
        enrollmentType: raw.enrollmentType,
        enrollmentStatus: raw.enrollmentStatus,
        firstName: parseRequiredString(raw.firstName, 'eligibleStudent.firstName'),
        lastName: parseRequiredString(raw.lastName, 'eligibleStudent.lastName'),
        studentCode:
            parseOptionalNullableString(raw.studentCode, 'eligibleStudent.studentCode') ?? null,
        programName:
            parseOptionalNullableString(raw.programName, 'eligibleStudent.programName') ?? null,
        academicClassName:
            parseOptionalNullableString(
                raw.academicClassName,
                'eligibleStudent.academicClassName'
            ) ?? null,
        sectionName:
            parseOptionalNullableString(raw.sectionName, 'eligibleStudent.sectionName') ?? null,
    };
}

function parseTeacherAttendanceSessionMetadata(
    raw: unknown,
    expectedTenantId: string,
    expectedOfferingId: string,
    expectedDate: string
): TeacherAttendanceSessionMetadata {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend attendance session metadata.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Attendance session metadata');

    const id = parseRequiredString(raw.id ?? raw.sessionId, 'session.id');
    const tenantId = parseRequiredString(raw.tenantId, 'session.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'attendance session');

    const offeringId = parseRequiredString(raw.offeringId, 'session.offeringId');
    if (offeringId !== expectedOfferingId) {
        throw new ApiError(
            'Security violation: Attendance session belongs to a different offering.',
            502
        );
    }

    const attendanceDate = parseRequiredCalendarDate(
        raw.attendanceDate,
        'session.attendanceDate'
    );
    if (attendanceDate !== expectedDate) {
        throw new ApiError(
            'Security violation: Attendance session date does not match requested date.',
            502
        );
    }

    // Fail closed to read-only if backend does not return an explicit boolean `isEditable` policy flag
    const hasExplicitEditableFlag = typeof raw.isEditable === 'boolean';
    const isEditable = hasExplicitEditableFlag ? (raw.isEditable as boolean) : false;
    const rawLockReason = parseOptionalNullableString(raw.lockReason, 'session.lockReason') ?? null;

    return {
        id,
        tenantId,
        offeringId,
        attendanceDate,
        createdByTeacherId: parseRequiredString(
            raw.createdByTeacherId,
            'session.createdByTeacherId'
        ),
        createdByTeacherName:
            parseOptionalNullableString(
                raw.createdByTeacherName,
                'session.createdByTeacherName'
            ) ?? null,
        submittedAt: parseRequiredString(raw.submittedAt, 'session.submittedAt'),
        updatedAt: parseOptionalNullableString(raw.updatedAt, 'session.updatedAt') ?? null,
        updatedByTeacherId:
            parseOptionalNullableString(
                raw.updatedByTeacherId,
                'session.updatedByTeacherId'
            ) ?? null,
        updatedByTeacherName:
            parseOptionalNullableString(
                raw.updatedByTeacherName,
                'session.updatedByTeacherName'
            ) ?? null,
        isEditable,
        lockReason:
            !isEditable && !rawLockReason
                ? hasExplicitEditableFlag
                    ? 'Attendance session is locked for edits.'
                    : 'Backend editability policy not provided; session is read-only.'
                : rawLockReason,
    };
}

function parseTeacherAttendanceSessionRecord(
    raw: unknown,
    expectedTenantId: string,
    expectedOfferingId: string,
    expectedDate: string,
    expectedSessionId: string | null
): TeacherAttendanceSessionRecord {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend attendance record payload.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Attendance record');

    const tenantId = parseRequiredString(raw.tenantId, 'attendanceRecord.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'attendance record');

    const offeringId = parseRequiredString(
        raw.offeringId ?? expectedOfferingId,
        'attendanceRecord.offeringId'
    );
    if (offeringId !== expectedOfferingId) {
        throw new ApiError(
            'Security violation: Attendance record offering ID mismatch.',
            502
        );
    }

    const attendanceDate = parseRequiredCalendarDate(
        raw.attendanceDate ?? expectedDate,
        'attendanceRecord.attendanceDate'
    );
    if (attendanceDate !== expectedDate) {
        throw new ApiError(
            'Security violation: Attendance record date mismatch.',
            502
        );
    }

    const sessionId = parseRequiredString(
        raw.sessionId ?? expectedSessionId,
        'attendanceRecord.sessionId'
    );
    if (expectedSessionId && sessionId !== expectedSessionId) {
        throw new ApiError(
            'Security violation: Attendance record session ID mismatch.',
            502
        );
    }

    if (!isTeacherAttendanceStatus(raw.status)) {
        throw new ApiError(
            'Invalid backend attendance record payload: unrecognized attendance status.',
            502
        );
    }

    let optionalEnrollmentType: TeacherAttendanceSessionRecord['enrollmentType'];
    if (raw.enrollmentType !== undefined && raw.enrollmentType !== null) {
        if (!isEnrollmentType(raw.enrollmentType)) {
            throw new ApiError(
                'Invalid backend attendance record payload: unrecognized enrollmentType.',
                502
            );
        }
        optionalEnrollmentType = raw.enrollmentType;
    }

    let optionalEnrollmentStatus: TeacherAttendanceSessionRecord['enrollmentStatus'];
    if (raw.enrollmentStatus !== undefined && raw.enrollmentStatus !== null) {
        if (!isEnrollmentLifecycleStatus(raw.enrollmentStatus)) {
            throw new ApiError(
                'Invalid backend attendance record payload: unrecognized enrollmentStatus.',
                502
            );
        }
        optionalEnrollmentStatus = raw.enrollmentStatus;
    }

    return {
        id: parseRequiredString(raw.id, 'attendanceRecord.id'),
        sessionId,
        tenantId,
        offeringId,
        attendanceDate,
        studentId: parseRequiredString(raw.studentId, 'attendanceRecord.studentId'),
        enrollmentId: parseRequiredString(
            raw.enrollmentId,
            'attendanceRecord.enrollmentId'
        ),
        ...(optionalEnrollmentType ? { enrollmentType: optionalEnrollmentType } : {}),
        ...(optionalEnrollmentStatus ? { enrollmentStatus: optionalEnrollmentStatus } : {}),
        studentName: parseRequiredString(raw.studentName, 'attendanceRecord.studentName'),
        studentCode:
            parseOptionalNullableString(raw.studentCode, 'attendanceRecord.studentCode') ?? null,
        status: raw.status,
        note: parseOptionalNullableString(raw.note, 'attendanceRecord.note') ?? null,
        recordedByTeacherId:
            parseOptionalNullableString(
                raw.recordedByTeacherId,
                'attendanceRecord.recordedByTeacherId'
            ) ?? null,
        recordedAt:
            parseOptionalNullableString(raw.recordedAt, 'attendanceRecord.recordedAt') ?? null,
        updatedByTeacherId:
            parseOptionalNullableString(
                raw.updatedByTeacherId,
                'attendanceRecord.updatedByTeacherId'
            ) ?? null,
        updatedAt:
            parseOptionalNullableString(raw.updatedAt, 'attendanceRecord.updatedAt') ?? null,
        correctionReason:
            parseOptionalNullableString(
                raw.correctionReason,
                'attendanceRecord.correctionReason'
            ) ?? null,
    };
}

function parseTeacherAttendanceSessionResponse(
    payload: unknown,
    expectedTenantId: string,
    expectedTeacherId: string,
    expectedOfferingId?: string,
    expectedDate?: string,
    expectedSessionId?: string
): TeacherAttendanceSessionResponse {
    if (!isPlainObject(payload)) {
        throw new ApiError('Invalid backend attendance sheet response.', 502);
    }
    assertNoExposedRestrictedFields(payload, 'Attendance sheet response');

    const rootCandidate = isPlainObject(payload.sheet)
        ? payload.sheet
        : isPlainObject(payload.data)
          ? payload.data
          : payload;
    assertNoExposedRestrictedFields(rootCandidate, 'Attendance sheet payload');

    const tenantId = parseRequiredString(rootCandidate.tenantId, 'attendanceSheet.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'attendance sheet');

    const authorizedTeacherId = parseRequiredString(
        rootCandidate.authorizedTeacherId ?? rootCandidate.teacherId,
        'attendanceSheet.authorizedTeacherId'
    );
    assertMatchingTeacherOwnership(
        authorizedTeacherId,
        expectedTeacherId,
        'attendance sheet'
    );

    const offeringId = parseRequiredString(
        rootCandidate.offeringId,
        'attendanceSheet.offeringId'
    );
    if (expectedOfferingId && offeringId !== expectedOfferingId) {
        throw new ApiError(
            'Security violation: Returned attendance offering ID mismatch.',
            502
        );
    }

    const attendanceDate = parseRequiredCalendarDate(
        rootCandidate.attendanceDate,
        'attendanceSheet.attendanceDate'
    );
    if (expectedDate && attendanceDate !== expectedDate) {
        throw new ApiError(
            'Security violation: Returned attendance date mismatch.',
            502
        );
    }

    const session =
        rootCandidate.session === undefined || rootCandidate.session === null
            ? null
            : parseTeacherAttendanceSessionMetadata(
                  rootCandidate.session,
                  expectedTenantId,
                  offeringId,
                  attendanceDate
              );

    if (expectedSessionId && (!session || session.id !== expectedSessionId)) {
        throw new ApiError(
            'Security violation: Returned attendance session ID mismatch.',
            502
        );
    }

    const rawEligible = Array.isArray(rootCandidate.eligibleStudents)
        ? rootCandidate.eligibleStudents
        : [];
    const seenEligibleIds = new Set<string>();
    const eligibleStudents: TeacherAttendanceEligibleStudent[] = [];
    for (const rawStudent of rawEligible) {
        const student = parseTeacherAttendanceEligibleStudent(rawStudent, expectedTenantId);
        if (seenEligibleIds.has(student.studentId)) {
            throw new ApiError(
                'Contract violation: Duplicate student detected in active attendance roster.',
                502
            );
        }
        seenEligibleIds.add(student.studentId);
        eligibleStudents.push(student);
    }

    const rawRecords = Array.isArray(rootCandidate.records) ? rootCandidate.records : [];
    if (rawRecords.length > 0 && !session) {
        throw new ApiError(
            'Contract violation: Attendance records returned without an authoritative attendance session.',
            502
        );
    }

    const seenRecordStudentIds = new Set<string>();
    const records: TeacherAttendanceSessionRecord[] = [];
    for (const rawRecord of rawRecords) {
        const record = parseTeacherAttendanceSessionRecord(
            rawRecord,
            expectedTenantId,
            offeringId,
            attendanceDate,
            session?.id ?? null
        );
        if (seenRecordStudentIds.has(record.studentId)) {
            throw new ApiError(
                'Contract violation: Duplicate student record detected inside attendance session.',
                502
            );
        }
        seenRecordStudentIds.add(record.studentId);
        records.push(record);
    }

    const derivedPresent = records.filter((r) => r.status === 'PRESENT').length;
    const derivedAbsent = records.filter((r) => r.status === 'ABSENT').length;
    const derivedLate = records.filter((r) => r.status === 'LATE').length;
    const derivedExcused = records.filter((r) => r.status === 'EXCUSED').length;

    const rawCounts = isPlainObject(rootCandidate.counts) ? rootCandidate.counts : {};
    const counts: TeacherAttendanceSessionCounts = {
        presentCount: parseNonNegativeIntWithDefault(
            rawCounts.presentCount,
            derivedPresent,
            'counts.presentCount'
        ),
        absentCount: parseNonNegativeIntWithDefault(
            rawCounts.absentCount,
            derivedAbsent,
            'counts.absentCount'
        ),
        lateCount: parseNonNegativeIntWithDefault(
            rawCounts.lateCount,
            derivedLate,
            'counts.lateCount'
        ),
        excusedCount: parseNonNegativeIntWithDefault(
            rawCounts.excusedCount,
            derivedExcused,
            'counts.excusedCount'
        ),
        totalEligibleCount:
            rawCounts.totalEligibleCount !== undefined
                ? parseNonNegativeIntWithDefault(
                      rawCounts.totalEligibleCount,
                      eligibleStudents.length,
                      'counts.totalEligibleCount'
                  )
                : eligibleStudents.length,
    };

    return {
        tenantId,
        offeringId,
        attendanceDate,
        authorizedTeacherId,
        schoolTimezone:
            parseOptionalNullableString(
                rootCandidate.schoolTimezone,
                'attendanceSheet.schoolTimezone'
            ) ?? null,
        schoolToday:
            parseOptionalNullableCalendarDate(
                rootCandidate.schoolToday,
                'attendanceSheet.schoolToday'
            ) ?? null,
        academicYearStatus: parseOptionalCalendarStatus(
            rootCandidate.academicYearStatus,
            'attendanceSheet.academicYearStatus'
        ),
        termStatus: parseOptionalCalendarStatus(
            rootCandidate.termStatus,
            'attendanceSheet.termStatus'
        ),
        session,
        eligibleStudents,
        records,
        counts,
    };
}

/**
 * Lists offerings authorized for Teacher Attendance (`GET /lms/attendance/offerings`).
 * Requires only `attendance.read` (does NOT require `courses.read`).
 */
export async function listMyAttendanceOfferings(
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAttendanceOfferingsResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ATTENDANCE.READ,
    ]);

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.LMS.ATTENDANCE_OFFERINGS, {
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseTeacherAttendanceOfferingSummary(item, cleanTenantId, teacherId)
            );
            return { tenantId: cleanTenantId, teacherId, items };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend attendance offerings response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Attendance offerings list');

        if (payload.tenantId !== undefined && payload.tenantId !== null) {
            const responseTenantId = parseRequiredString(
                payload.tenantId,
                'attendanceOfferings.tenantId'
            );
            assertMatchingTenantId(responseTenantId, cleanTenantId, 'attendance offerings');
        }

        if (payload.teacherId !== undefined && payload.teacherId !== null) {
            const responseTeacherId = parseRequiredString(
                payload.teacherId,
                'attendanceOfferings.teacherId'
            );
            assertMatchingTeacherOwnership(
                responseTeacherId,
                teacherId,
                'attendance offerings'
            );
        }

        const rawItems = Array.isArray(payload.offerings)
            ? payload.offerings
            : Array.isArray(payload.items)
              ? payload.items
              : null;

        if (!rawItems) {
            throw new ApiError(
                'Backend attendance offerings response did not contain items array.',
                502
            );
        }

        const items = rawItems.map((item) =>
            parseTeacherAttendanceOfferingSummary(item, cleanTenantId, teacherId)
        );

        return {
            tenantId: cleanTenantId,
            teacherId,
            schoolTimezone:
                parseOptionalNullableString(
                    payload.schoolTimezone,
                    'attendanceOfferings.schoolTimezone'
                ) ?? null,
            schoolToday:
                parseOptionalNullableCalendarDate(
                    payload.schoolToday,
                    'attendanceOfferings.schoolToday'
                ) ?? null,
            items,
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Retrieves the attendance sheet (or active eligible roster when unrecorded) for one
 * authorized teaching offering and calendar date (`GET /lms/attendance`).
 * Requires `attendance.read` (does NOT require `students.read` or `courses.read`).
 */
export async function getMyAttendanceSheet(
    offeringId: string,
    attendanceDate: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAttendanceSessionResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ATTENDANCE.READ,
    ]);

    const cleanOfferingId = offeringId.trim();
    const cleanDate = attendanceDate.trim();
    if (!cleanOfferingId) {
        throw new ApiError('Teaching offering identifier is required.', 400);
    }
    if (!isValidTeacherCalendarDate(cleanDate)) {
        throw new ApiError('Valid calendar date (YYYY-MM-DD) is required.', 400);
    }

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.LMS.ATTENDANCE, {
            params: {
                offeringId: cleanOfferingId,
                attendanceDate: cleanDate,
            },
            signal,
        });

        return parseTeacherAttendanceSessionResponse(
            response.data,
            cleanTenantId,
            teacherId,
            cleanOfferingId,
            cleanDate
        );
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Atomically records a new daily attendance session (`POST /lms/attendance`).
 * Requires `attendance.create`. Never sends `tenantId`, `teacherId`, or `createdByTeacherId`.
 */
export async function createMyAttendanceSession(
    payload: CreateTeacherAttendanceSessionRequest,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAttendanceSessionResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ATTENDANCE.CREATE,
    ]);

    const cleanOfferingId = payload.offeringId.trim();
    const cleanDate = payload.attendanceDate.trim();
    if (!cleanOfferingId || !isValidTeacherCalendarDate(cleanDate)) {
        throw new ApiError('Valid offering identifier and calendar date are required.', 400);
    }
    if (!Array.isArray(payload.entries) || payload.entries.length === 0) {
        throw new ApiError('At least one student attendance entry is required.', 400);
    }

    const seenStudentIds = new Set<string>();
    const sanitizedEntries = payload.entries.map((entry) => {
        const studentId = entry.studentId.trim();
        const enrollmentId = entry.enrollmentId.trim();
        if (!studentId || !enrollmentId) {
            throw new ApiError(
                'Each attendance entry must include valid studentId and enrollmentId.',
                400
            );
        }
        if (seenStudentIds.has(studentId)) {
            throw new ApiError('Duplicate student attendance entries are not allowed.', 400);
        }
        seenStudentIds.add(studentId);
        if (!isTeacherAttendanceStatus(entry.status)) {
            throw new ApiError('Invalid attendance status.', 400);
        }
        const cleanNote = entry.note?.trim() || null;
        if (cleanNote && cleanNote.length > TEACHER_PORTAL_LIMITS.ATTENDANCE_NOTE_MAX) {
            throw new ApiError(
                `Attendance note must not exceed ${TEACHER_PORTAL_LIMITS.ATTENDANCE_NOTE_MAX} characters.`,
                400
            );
        }
        return {
            studentId,
            enrollmentId,
            status: entry.status,
            note: cleanNote,
        };
    });

    const sanitizedBody: CreateTeacherAttendanceSessionRequest = {
        offeringId: cleanOfferingId,
        attendanceDate: cleanDate,
        entries: sanitizedEntries,
    };

    try {
        const response = await apiClient.post<unknown>(
            API_ENDPOINTS.LMS.ATTENDANCE,
            sanitizedBody,
            { signal }
        );
        const parsed = parseTeacherAttendanceSessionResponse(
            response.data,
            cleanTenantId,
            teacherId,
            cleanOfferingId,
            cleanDate
        );
        if (!parsed.session) {
            throw new ApiError(
                'Invalid backend attendance creation response: missing created session.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Updates/corrects an existing submitted attendance session (`PATCH /lms/attendance/:sessionId`).
 * Requires `attendance.update` and a non-empty `correctionReason`.
 * Never sends immutable offering, date, tenant, or creator fields.
 */
export async function updateMyAttendanceSession(
    sessionId: string,
    expectedOfferingId: string,
    expectedDate: string,
    payload: UpdateTeacherAttendanceSessionRequest,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAttendanceSessionResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ATTENDANCE.UPDATE,
    ]);

    const cleanSessionId = sessionId.trim();
    const cleanReason = payload.correctionReason.trim();
    if (!cleanSessionId) {
        throw new ApiError('Attendance session identifier is required.', 400);
    }
    if (
        cleanReason.length < TEACHER_PORTAL_LIMITS.ATTENDANCE_CORRECTION_REASON_MIN ||
        cleanReason.length > TEACHER_PORTAL_LIMITS.ATTENDANCE_CORRECTION_REASON_MAX
    ) {
        throw new ApiError(
            `Correction reason must be between ${TEACHER_PORTAL_LIMITS.ATTENDANCE_CORRECTION_REASON_MIN} and ${TEACHER_PORTAL_LIMITS.ATTENDANCE_CORRECTION_REASON_MAX} characters.`,
            400
        );
    }
    if (!Array.isArray(payload.entries) || payload.entries.length === 0) {
        throw new ApiError('At least one student attendance entry is required.', 400);
    }

    const seenStudentIds = new Set<string>();
    const sanitizedEntries = payload.entries.map((entry) => {
        const studentId = entry.studentId.trim();
        const enrollmentId = entry.enrollmentId.trim();
        if (!studentId || !enrollmentId) {
            throw new ApiError(
                'Each attendance entry must include valid studentId and enrollmentId.',
                400
            );
        }
        if (seenStudentIds.has(studentId)) {
            throw new ApiError('Duplicate student attendance entries are not allowed.', 400);
        }
        seenStudentIds.add(studentId);
        if (!isTeacherAttendanceStatus(entry.status)) {
            throw new ApiError('Invalid attendance status.', 400);
        }
        const cleanNote = entry.note?.trim() || null;
        if (cleanNote && cleanNote.length > TEACHER_PORTAL_LIMITS.ATTENDANCE_NOTE_MAX) {
            throw new ApiError(
                `Attendance note must not exceed ${TEACHER_PORTAL_LIMITS.ATTENDANCE_NOTE_MAX} characters.`,
                400
            );
        }
        return {
            studentId,
            enrollmentId,
            status: entry.status,
            note: cleanNote,
        };
    });

    const sanitizedBody: UpdateTeacherAttendanceSessionRequest = {
        correctionReason: cleanReason,
        entries: sanitizedEntries,
    };

    try {
        const response = await apiClient.patch<unknown>(
            API_ENDPOINTS.LMS.ATTENDANCE_BY_ID(cleanSessionId),
            sanitizedBody,
            { signal }
        );
        const parsed = parseTeacherAttendanceSessionResponse(
            response.data,
            cleanTenantId,
            teacherId,
            expectedOfferingId,
            expectedDate,
            cleanSessionId
        );
        if (!parsed.session) {
            throw new ApiError(
                'Invalid backend attendance update response: missing session metadata.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

function parseTeacherAttendanceHistoryItem(
    raw: unknown,
    expectedTenantId: string
): TeacherAttendanceHistoryItem {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend attendance history item.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Attendance history item');

    const tenantId = parseRequiredString(raw.tenantId, 'attendanceHistory.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'attendance history item');

    if (!isTeacherAssignmentScope(raw.scope)) {
        throw new ApiError(
            'Invalid backend attendance history item: unrecognized scope.',
            502
        );
    }

    const rawProgramType = raw.programType;
    const programType =
        rawProgramType === undefined || rawProgramType === null
            ? null
            : isTeacherProgramType(rawProgramType)
              ? rawProgramType
              : (() => {
                    throw new ApiError(
                        'Invalid backend attendance history item: unrecognized programType.',
                        502
                    );
                })();

    const hasExplicitEditable = typeof raw.isEditable === 'boolean';
    const isEditable = hasExplicitEditable ? (raw.isEditable as boolean) : false;
    const rawLockReason =
        parseOptionalNullableString(raw.lockReason, 'attendanceHistory.lockReason') ?? null;

    const rawCounts = isPlainObject(raw.counts) ? raw.counts : raw;

    return {
        sessionId: parseRequiredString(raw.sessionId ?? raw.id, 'attendanceHistory.sessionId'),
        tenantId,
        offeringId: parseRequiredString(raw.offeringId, 'attendanceHistory.offeringId'),
        courseTitle: parseRequiredString(raw.courseTitle, 'attendanceHistory.courseTitle'),
        courseCode:
            parseOptionalNullableString(raw.courseCode, 'attendanceHistory.courseCode') ?? null,
        scope: raw.scope,
        programType,
        programName:
            parseOptionalNullableString(raw.programName, 'attendanceHistory.programName') ?? null,
        sectionName:
            parseOptionalNullableString(raw.sectionName, 'attendanceHistory.sectionName') ?? null,
        attendanceDate: parseRequiredCalendarDate(
            raw.attendanceDate,
            'attendanceHistory.attendanceDate'
        ),
        submittedAt: parseRequiredString(raw.submittedAt, 'attendanceHistory.submittedAt'),
        createdByTeacherId:
            parseOptionalNullableString(
                raw.createdByTeacherId,
                'attendanceHistory.createdByTeacherId'
            ) ?? null,
        createdByTeacherName:
            parseOptionalNullableString(
                raw.createdByTeacherName,
                'attendanceHistory.createdByTeacherName'
            ) ?? null,
        updatedAt: parseOptionalNullableString(raw.updatedAt, 'attendanceHistory.updatedAt') ?? null,
        updatedByTeacherName:
            parseOptionalNullableString(
                raw.updatedByTeacherName,
                'attendanceHistory.updatedByTeacherName'
            ) ?? null,
        isEditable,
        lockReason:
            !isEditable && !rawLockReason
                ? hasExplicitEditable
                    ? 'Attendance session is locked.'
                    : 'Backend editability policy not provided; session is read-only.'
                : rawLockReason,
        counts: {
            presentCount: parseNonNegativeIntWithDefault(
                rawCounts.presentCount,
                0,
                'attendanceHistory.presentCount'
            ),
            absentCount: parseNonNegativeIntWithDefault(
                rawCounts.absentCount,
                0,
                'attendanceHistory.absentCount'
            ),
            lateCount: parseNonNegativeIntWithDefault(
                rawCounts.lateCount,
                0,
                'attendanceHistory.lateCount'
            ),
            excusedCount: parseNonNegativeIntWithDefault(
                rawCounts.excusedCount,
                0,
                'attendanceHistory.excusedCount'
            ),
            totalEligibleCount:
                rawCounts.totalEligibleCount !== undefined
                    ? parseNonNegativeIntWithDefault(
                          rawCounts.totalEligibleCount,
                          0,
                          'attendanceHistory.totalEligibleCount'
                      )
                    : undefined,
        },
    };
}

/**
 * Retrieves historical attendance sessions scoped to the authenticated Teacher
 * (`GET /lms/attendance/history`). Requires `attendance.read`.
 */
export async function listMyAttendanceHistory(
    query: ListTeacherAttendanceHistoryQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAttendanceHistoryResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ATTENDANCE.READ,
    ]);

    const params: Record<string, string | number> = {};
    if (query.offeringId?.trim()) params.offeringId = query.offeringId.trim();
    if (query.fromDate?.trim()) params.fromDate = query.fromDate.trim();
    if (query.toDate?.trim()) params.toDate = query.toDate.trim();
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.LMS.ATTENDANCE_HISTORY, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseTeacherAttendanceHistoryItem(item, cleanTenantId)
            );
            return { tenantId: cleanTenantId, teacherId, items };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend attendance history response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Attendance history list');

        if (payload.tenantId !== undefined && payload.tenantId !== null) {
            const responseTenantId = parseRequiredString(
                payload.tenantId,
                'attendanceHistory.tenantId'
            );
            assertMatchingTenantId(responseTenantId, cleanTenantId, 'attendance history');
        }

        if (payload.teacherId !== undefined && payload.teacherId !== null) {
            const responseTeacherId = parseRequiredString(
                payload.teacherId,
                'attendanceHistory.teacherId'
            );
            assertMatchingTeacherOwnership(
                responseTeacherId,
                teacherId,
                'attendance history'
            );
        }

        const rawItems = Array.isArray(payload.sessions)
            ? payload.sessions
            : Array.isArray(payload.items)
              ? payload.items
              : null;

        if (!rawItems) {
            throw new ApiError(
                'Backend attendance history response did not contain items array.',
                502
            );
        }

        const items = rawItems.map((item) =>
            parseTeacherAttendanceHistoryItem(item, cleanTenantId)
        );
        const pagination = parsePaginationMeta(
            payload.pagination,
            items.length,
            query.page,
            query.limit
        );

        return {
            tenantId: cleanTenantId,
            teacherId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

// ==================== Step 7.6B Teacher Assessments Services (Awaiting Backend) ====================

function parseOptionalStrictBoolean(
    value: unknown,
    fieldName: string,
    defaultValue = false
): boolean {
    if (value === undefined) return defaultValue;
    if (typeof value !== 'boolean') {
        throw new ApiError(
            `Invalid backend assessment payload: '${fieldName}' must be boolean.`,
            502
        );
    }
    return value;
}

function parseTeacherAssessmentOfferingSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedTeacherId: string
): TeacherAssessmentOfferingSummary {
    const base = parseAuthorizedOfferingFields(
        raw,
        expectedTenantId,
        expectedTeacherId,
        'assessmentOffering',
        'assessment offering'
    );
    const rawObj = raw as Record<string, unknown>;
    const isPeriodLocked =
        rawObj.isPeriodLocked === undefined
            ? undefined
            : parseOptionalStrictBoolean(rawObj.isPeriodLocked, 'assessmentOffering.isPeriodLocked');
    const lockReason =
        parseOptionalNullableString(rawObj.lockReason, 'assessmentOffering.lockReason') ?? null;

    return {
        ...base,
        ...(isPeriodLocked !== undefined ? { isPeriodLocked } : {}),
        lockReason,
    };
}

function parseTeacherAssessmentSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedTeacherId: string,
    requireExplicitTeacherOwnership: boolean
): TeacherAssessmentSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend assessment payload.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Assessment');

    const id = parseRequiredString(raw.id, 'assessment.id');
    const tenantId = parseRequiredString(raw.tenantId, 'assessment.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'assessment');

    const offeringId = parseRequiredString(raw.offeringId, 'assessment.offeringId');
    const authorizedTeacherId = parseOptionalNullableString(
        raw.authorizedTeacherId ?? raw.teacherId,
        'assessment.authorizedTeacherId'
    );
    if (requireExplicitTeacherOwnership && !authorizedTeacherId) {
        throw new ApiError(
            'Security violation: Backend assessment payload missing authorized teacher ownership.',
            502
        );
    }
    if (authorizedTeacherId) {
        assertMatchingTeacherOwnership(authorizedTeacherId, expectedTeacherId, 'assessment');
    }

    if (!isTeacherAssessmentKind(raw.kind)) {
        throw new ApiError(
            'Invalid backend assessment payload: unrecognized assessment kind.',
            502
        );
    }
    if (!isTeacherAssessmentStatus(raw.status)) {
        throw new ApiError(
            'Invalid backend assessment payload: unrecognized assessment status.',
            502
        );
    }

    const maxScore = parseOptionalNullableFiniteNumber(raw.maxScore, 'assessment.maxScore');
    if (
        typeof maxScore !== 'number' ||
        !Number.isFinite(maxScore) ||
        maxScore <= 0 ||
        maxScore > TEACHER_PORTAL_LIMITS.SCORE_MAX
    ) {
        throw new ApiError(
            'Invalid backend assessment payload: maxScore must be a positive number within platform limits.',
            502
        );
    }

    let optionalScope: TeacherAssessmentSummary['scope'];
    if (raw.scope !== undefined && raw.scope !== null) {
        if (!isTeacherAssignmentScope(raw.scope)) {
            throw new ApiError(
                'Invalid backend assessment payload: unrecognized scope.',
                502
            );
        }
        optionalScope = raw.scope;
    }

    let optionalProgramType: TeacherAssessmentSummary['programType'];
    if (raw.programType !== undefined && raw.programType !== null) {
        if (!isTeacherProgramType(raw.programType)) {
            throw new ApiError(
                'Invalid backend assessment payload: unrecognized programType.',
                502
            );
        }
        optionalProgramType = raw.programType;
    }

    const academicYearStatus = parseOptionalCalendarStatus(
        raw.academicYearStatus,
        'assessment.academicYearStatus'
    );
    const termStatus = parseOptionalCalendarStatus(raw.termStatus, 'assessment.termStatus');
    if (typeof raw.resultsPublished !== 'boolean') {
        throw new ApiError(
            "Contract violation: Backend assessment payload missing or invalid boolean 'resultsPublished'.",
            502
        );
    }
    const resultsPublished = raw.resultsPublished;

    if (typeof raw.hasResultsEverBeenPublished !== 'boolean') {
        throw new ApiError(
            "Contract violation: Backend assessment payload missing or invalid boolean 'hasResultsEverBeenPublished'.",
            502
        );
    }
    if (resultsPublished && !raw.hasResultsEverBeenPublished) {
        throw new ApiError(
            "Contract violation: Assessment with 'resultsPublished: true' must also have 'hasResultsEverBeenPublished: true'.",
            502
        );
    }
    const hasResultsEverBeenPublished = raw.hasResultsEverBeenPublished;

    const hasExplicitMetadataFlag = raw.isMetadataEditable !== undefined;
    const rawMetadataEditable = parseOptionalStrictBoolean(
        raw.isMetadataEditable,
        'assessment.isMetadataEditable',
        false
    );
    const hasExplicitGradesFlag = raw.isGradesEditable !== undefined;
    const rawGradesEditable = parseOptionalStrictBoolean(
        raw.isGradesEditable,
        'assessment.isGradesEditable',
        false
    );
    const rawCanDelete = parseOptionalStrictBoolean(
        raw.canDelete,
        'assessment.canDelete',
        false
    );
    const rawCanPublishResults = parseOptionalStrictBoolean(
        raw.canPublishResults,
        'assessment.canPublishResults',
        false
    );

    const isCalendarClosed =
        academicYearStatus === 'COMPLETED' ||
        academicYearStatus === 'ARCHIVED' ||
        termStatus === 'COMPLETED' ||
        termStatus === 'ARCHIVED';
    const isTerminalStatus = raw.status === 'CLOSED' || raw.status === 'CANCELLED';

    // Fail-closed capability flags: never allow ordinary edits in closed/cancelled/locked states.
    const isMetadataEditable = rawMetadataEditable && !isTerminalStatus && !isCalendarClosed;
    const isGradesEditable = rawGradesEditable && !isTerminalStatus && !isCalendarClosed;
    const canDelete = rawCanDelete && raw.status === 'DRAFT' && !isCalendarClosed;
    const canPublishResults =
        rawCanPublishResults && raw.status !== 'DRAFT' && raw.status !== 'CANCELLED';

    const rawLockReason =
        parseOptionalNullableString(raw.lockReason, 'assessment.lockReason') ?? null;
    const lockReason =
        (!isMetadataEditable || !isGradesEditable) && !rawLockReason
            ? !hasExplicitMetadataFlag || !hasExplicitGradesFlag
                ? 'Backend editability policy not provided; assessment is read-only.'
                : 'Assessment is locked for edits.'
            : rawLockReason;

    return {
        id,
        tenantId,
        offeringId,
        ...(authorizedTeacherId !== undefined ? { authorizedTeacherId } : {}),
        instructorTeacherAssignmentId:
            parseOptionalNullableString(
                raw.instructorTeacherAssignmentId ?? raw.teacherAssignmentId,
                'assessment.instructorTeacherAssignmentId'
            ) ?? null,
        courseId: parseRequiredString(raw.courseId, 'assessment.courseId'),
        courseTitle: parseRequiredString(raw.courseTitle, 'assessment.courseTitle'),
        courseCode:
            parseOptionalNullableString(raw.courseCode, 'assessment.courseCode') ?? null,
        ...(optionalScope !== undefined ? { scope: optionalScope } : {}),
        ...(optionalProgramType !== undefined ? { programType: optionalProgramType } : {}),
        programId: parseOptionalNullableString(raw.programId, 'assessment.programId') ?? null,
        programName:
            parseOptionalNullableString(raw.programName, 'assessment.programName') ?? null,
        academicClassId:
            parseOptionalNullableString(raw.academicClassId, 'assessment.academicClassId') ?? null,
        academicClassName:
            parseOptionalNullableString(raw.academicClassName, 'assessment.academicClassName') ??
            null,
        sectionId: parseOptionalNullableString(raw.sectionId, 'assessment.sectionId') ?? null,
        sectionName:
            parseOptionalNullableString(raw.sectionName, 'assessment.sectionName') ?? null,
        academicYearId:
            parseOptionalNullableString(raw.academicYearId, 'assessment.academicYearId') ?? null,
        academicYearName:
            parseOptionalNullableString(raw.academicYearName, 'assessment.academicYearName') ??
            null,
        academicYearStatus,
        termId: parseOptionalNullableString(raw.termId, 'assessment.termId') ?? null,
        termName: parseOptionalNullableString(raw.termName, 'assessment.termName') ?? null,
        termStatus,
        title: parseRequiredString(raw.title, 'assessment.title'),
        kind: raw.kind,
        description:
            parseOptionalNullableString(raw.description, 'assessment.description') ?? null,
        status: raw.status,
        scheduledDate:
            parseOptionalNullableCalendarDate(raw.scheduledDate, 'assessment.scheduledDate') ??
            null,
        maxScore,
        participantCount: parseOptionalNonNegativeCount(raw.participantCount),
        scoredCount: parseOptionalNonNegativeCount(raw.scoredCount ?? raw.gradedStudentCount),
        ungradedCount: parseOptionalNonNegativeCount(raw.ungradedCount),
        absentCount: parseOptionalNonNegativeCount(raw.absentCount),
        exemptCount: parseOptionalNonNegativeCount(raw.exemptCount),
        resultsPublished,
        hasResultsEverBeenPublished,
        resultsPublishedAt:
            parseOptionalNullableString(
                raw.resultsPublishedAt,
                'assessment.resultsPublishedAt'
            ) ?? null,
        resultsPublishedByTeacherId:
            parseOptionalNullableString(
                raw.resultsPublishedByTeacherId,
                'assessment.resultsPublishedByTeacherId'
            ) ?? null,
        resultsPublishedByTeacherName:
            parseOptionalNullableString(
                raw.resultsPublishedByTeacherName,
                'assessment.resultsPublishedByTeacherName'
            ) ?? null,
        createdByTeacherId:
            parseOptionalNullableString(
                raw.createdByTeacherId,
                'assessment.createdByTeacherId'
            ) ?? null,
        createdByTeacherName:
            parseOptionalNullableString(
                raw.createdByTeacherName,
                'assessment.createdByTeacherName'
            ) ?? null,
        updatedByTeacherId:
            parseOptionalNullableString(
                raw.updatedByTeacherId,
                'assessment.updatedByTeacherId'
            ) ?? null,
        updatedByTeacherName:
            parseOptionalNullableString(
                raw.updatedByTeacherName,
                'assessment.updatedByTeacherName'
            ) ?? null,
        createdAt: parseOptionalNullableString(raw.createdAt, 'assessment.createdAt') ?? null,
        updatedAt: parseOptionalNullableString(raw.updatedAt, 'assessment.updatedAt') ?? null,
        isMetadataEditable,
        isGradesEditable,
        canDelete,
        canPublishResults,
        lockReason,
    };
}

function parseTeacherAssessmentParticipantGrade(
    raw: unknown,
    expectedTenantId: string,
    expectedAssessmentId: string,
    expectedOfferingId: string,
    expectedMaxScore: number
): TeacherAssessmentParticipantGrade {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend assessment participant grade payload.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Assessment participant grade');

    const tenantId = parseRequiredString(raw.tenantId, 'participantGrade.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'assessment participant grade');

    const assessmentId = parseRequiredString(
        raw.assessmentId ?? expectedAssessmentId,
        'participantGrade.assessmentId'
    );
    if (assessmentId !== expectedAssessmentId) {
        throw new ApiError(
            'Security violation: Participant grade assessment ID mismatch.',
            502
        );
    }

    const participantOfferingId =
        parseOptionalNullableString(raw.offeringId, 'participantGrade.offeringId') ?? null;
    if (participantOfferingId !== null && participantOfferingId !== expectedOfferingId) {
        throw new ApiError(
            'Security violation: Participant grade offering ID mismatch.',
            502
        );
    }

    const studentId = parseRequiredString(raw.studentId, 'participantGrade.studentId');
    const enrollmentId = parseRequiredString(raw.enrollmentId, 'participantGrade.enrollmentId');
    const studentName = parseRequiredString(raw.studentName, 'participantGrade.studentName');

    if (!isTeacherScoreEntryStatus(raw.entryStatus)) {
        throw new ApiError(
            'Invalid backend assessment participant grade payload: unrecognized entryStatus.',
            502
        );
    }

    const rowMaxScore =
        raw.maxScore !== undefined && raw.maxScore !== null
            ? parseOptionalNullableFiniteNumber(raw.maxScore, 'participantGrade.maxScore')
            : expectedMaxScore;
    if (
        typeof rowMaxScore !== 'number' ||
        !Number.isFinite(rowMaxScore) ||
        rowMaxScore !== expectedMaxScore
    ) {
        throw new ApiError(
            'Contract violation: Participant grade maxScore does not match assessment maxScore.',
            502
        );
    }

    const rawScore = parseOptionalNullableFiniteNumber(raw.score, 'participantGrade.score') ?? null;
    if (raw.entryStatus === 'SCORED') {
        if (rawScore === null || rawScore < 0 || rawScore > expectedMaxScore) {
            throw new ApiError(
                'Contract violation: SCORED assessment participant must include a valid score within [0, maxScore].',
                502
            );
        }
    } else if (rawScore !== null) {
        throw new ApiError(
            `Contract violation: ${raw.entryStatus} assessment participant must have score null.`,
            502
        );
    }

    let optionalEnrollmentType: TeacherAssessmentParticipantGrade['enrollmentType'];
    if (raw.enrollmentType !== undefined && raw.enrollmentType !== null) {
        if (!isEnrollmentType(raw.enrollmentType)) {
            throw new ApiError(
                'Invalid backend assessment participant grade payload: unrecognized enrollmentType.',
                502
            );
        }
        optionalEnrollmentType = raw.enrollmentType;
    }

    let optionalEnrollmentStatus: TeacherAssessmentParticipantGrade['enrollmentStatus'];
    if (raw.enrollmentStatus !== undefined && raw.enrollmentStatus !== null) {
        if (!isEnrollmentLifecycleStatus(raw.enrollmentStatus)) {
            throw new ApiError(
                'Invalid backend assessment participant grade payload: unrecognized enrollmentStatus.',
                502
            );
        }
        optionalEnrollmentStatus = raw.enrollmentStatus;
    }

    const isHistoricalParticipant =
        raw.isHistoricalParticipant === undefined
            ? undefined
            : parseOptionalStrictBoolean(
                  raw.isHistoricalParticipant,
                  'participantGrade.isHistoricalParticipant'
              );

    return {
        id: parseOptionalNullableString(raw.id, 'participantGrade.id') ?? null,
        tenantId,
        assessmentId,
        offeringId: participantOfferingId,
        studentId,
        enrollmentId,
        studentCode:
            parseOptionalNullableString(raw.studentCode, 'participantGrade.studentCode') ?? null,
        studentName,
        ...(optionalEnrollmentType !== undefined
            ? { enrollmentType: optionalEnrollmentType }
            : {}),
        ...(optionalEnrollmentStatus !== undefined
            ? { enrollmentStatus: optionalEnrollmentStatus }
            : {}),
        ...(isHistoricalParticipant !== undefined ? { isHistoricalParticipant } : {}),
        entryStatus: raw.entryStatus,
        score: rawScore,
        maxScore: expectedMaxScore,
        remarks: parseOptionalNullableString(raw.remarks, 'participantGrade.remarks') ?? null,
        recordedAt:
            parseOptionalNullableString(raw.recordedAt, 'participantGrade.recordedAt') ?? null,
        recordedByTeacherId:
            parseOptionalNullableString(
                raw.recordedByTeacherId,
                'participantGrade.recordedByTeacherId'
            ) ?? null,
        recordedByTeacherName:
            parseOptionalNullableString(
                raw.recordedByTeacherName,
                'participantGrade.recordedByTeacherName'
            ) ?? null,
        updatedAt: parseOptionalNullableString(raw.updatedAt, 'participantGrade.updatedAt') ?? null,
        updatedByTeacherId:
            parseOptionalNullableString(
                raw.updatedByTeacherId,
                'participantGrade.updatedByTeacherId'
            ) ?? null,
        updatedByTeacherName:
            parseOptionalNullableString(
                raw.updatedByTeacherName,
                'participantGrade.updatedByTeacherName'
            ) ?? null,
        lastCorrectionReason:
            parseOptionalNullableString(
                raw.lastCorrectionReason,
                'participantGrade.lastCorrectionReason'
            ) ?? null,
    };
}

function parseTeacherAssessmentGradebookResponse(
    raw: unknown,
    expectedTenantId: string,
    expectedTeacherId: string,
    expectedAssessmentId: string
): TeacherAssessmentGradebookResponse {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend assessment scorebook payload.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Assessment scorebook');

    const rootCandidate = isPlainObject(raw.gradebook) ? raw.gradebook : raw;
    assertNoExposedRestrictedFields(rootCandidate, 'Assessment scorebook');

    const assessment = parseTeacherAssessmentSummary(
        rootCandidate.assessment,
        expectedTenantId,
        expectedTeacherId,
        true
    );
    if (assessment.id !== expectedAssessmentId) {
        throw new ApiError(
            'Security violation: Returned scorebook assessment ID mismatch.',
            502
        );
    }

    const tenantId = parseRequiredString(
        rootCandidate.tenantId ?? assessment.tenantId,
        'scorebook.tenantId'
    );
    assertMatchingTenantId(tenantId, expectedTenantId, 'assessment scorebook');

    const authorizedTeacherId = parseOptionalNullableString(
        rootCandidate.authorizedTeacherId ??
            rootCandidate.teacherId ??
            assessment.authorizedTeacherId,
        'scorebook.authorizedTeacherId'
    );
    if (authorizedTeacherId) {
        assertMatchingTeacherOwnership(
            authorizedTeacherId,
            expectedTeacherId,
            'assessment scorebook'
        );
    }

    const rawParticipants = Array.isArray(rootCandidate.participants)
        ? rootCandidate.participants
        : Array.isArray(rootCandidate.items)
          ? rootCandidate.items
          : null;
    if (!rawParticipants) {
        throw new ApiError(
            'Backend assessment scorebook response did not contain participants array.',
            502
        );
    }

    const seenStudentIds = new Set<string>();
    const seenEnrollmentIds = new Set<string>();
    const participants: TeacherAssessmentParticipantGrade[] = [];
    for (const rawParticipant of rawParticipants) {
        const participant = parseTeacherAssessmentParticipantGrade(
            rawParticipant,
            expectedTenantId,
            expectedAssessmentId,
            assessment.offeringId,
            assessment.maxScore
        );
        if (seenStudentIds.has(participant.studentId)) {
            throw new ApiError(
                'Contract violation: Duplicate student detected in assessment scorebook.',
                502
            );
        }
        seenStudentIds.add(participant.studentId);
        if (seenEnrollmentIds.has(participant.enrollmentId)) {
            throw new ApiError(
                'Contract violation: Duplicate enrollment detected in assessment scorebook.',
                502
            );
        }
        seenEnrollmentIds.add(participant.enrollmentId);
        participants.push(participant);
    }

    const derivedScored = participants.filter((p) => p.entryStatus === 'SCORED').length;
    const derivedUngraded = participants.filter((p) => p.entryStatus === 'UNGRADED').length;
    const derivedAbsent = participants.filter((p) => p.entryStatus === 'ABSENT').length;
    const derivedExempt = participants.filter((p) => p.entryStatus === 'EXEMPT').length;

    const rawCounts = isPlainObject(rootCandidate.counts) ? rootCandidate.counts : {};
    const counts: TeacherAssessmentScorebookCounts = {
        totalParticipants: parseNonNegativeIntWithDefault(
            rawCounts.totalParticipants,
            participants.length,
            'counts.totalParticipants'
        ),
        scoredCount: parseNonNegativeIntWithDefault(
            rawCounts.scoredCount,
            derivedScored,
            'counts.scoredCount'
        ),
        ungradedCount: parseNonNegativeIntWithDefault(
            rawCounts.ungradedCount,
            derivedUngraded,
            'counts.ungradedCount'
        ),
        absentCount: parseNonNegativeIntWithDefault(
            rawCounts.absentCount,
            derivedAbsent,
            'counts.absentCount'
        ),
        exemptCount: parseNonNegativeIntWithDefault(
            rawCounts.exemptCount,
            derivedExempt,
            'counts.exemptCount'
        ),
    };

    return {
        tenantId,
        ...(authorizedTeacherId !== undefined ? { authorizedTeacherId } : {}),
        assessment,
        participants,
        counts,
    };
}

function validateRevisionScoreStatePair(
    entryStatus: TeacherAssessmentParticipantGrade['entryStatus'] | null,
    score: number | null,
    expectedMaxScore: number,
    fieldLabel: string
): void {
    if (
        typeof expectedMaxScore !== 'number' ||
        !Number.isFinite(expectedMaxScore) ||
        expectedMaxScore <= 0 ||
        expectedMaxScore > TEACHER_PORTAL_LIMITS.SCORE_MAX
    ) {
        throw new ApiError(
            'Security violation: Verified assessment maximum score is missing or invalid for revision validation.',
            502
        );
    }

    if (entryStatus === null) {
        if (score !== null) {
            throw new ApiError(
                `Contract violation: Revision '${fieldLabel}' score must be null when entryStatus is null.`,
                502
            );
        }
        return;
    }

    if (entryStatus === 'SCORED') {
        if (
            score === null ||
            typeof score !== 'number' ||
            !Number.isFinite(score) ||
            score < 0
        ) {
            throw new ApiError(
                `Contract violation: SCORED revision '${fieldLabel}' must include a valid non-negative score.`,
                502
            );
        }
        const precisionCheck = parseDecimalScoreToHundredths(String(score), expectedMaxScore);
        if (!precisionCheck.valid) {
            throw new ApiError(
                `Contract violation: Revision '${fieldLabel}' score invalid (${precisionCheck.error})`,
                502
            );
        }
    } else if (score !== null) {
        throw new ApiError(
            `Contract violation: ${entryStatus} revision '${fieldLabel}' must have score null.`,
            502
        );
    }
}

function parseTeacherAssessmentGradeRevision(
    raw: unknown,
    expectedTenantId: string,
    expectedAssessmentId: string,
    expectedMaxScore: number
): TeacherAssessmentGradeRevision {
    if (
        typeof expectedMaxScore !== 'number' ||
        !Number.isFinite(expectedMaxScore) ||
        expectedMaxScore <= 0 ||
        expectedMaxScore > TEACHER_PORTAL_LIMITS.SCORE_MAX
    ) {
        throw new ApiError(
            'Security violation: Verified assessment maximum score is invalid.',
            502
        );
    }
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend assessment score revision payload.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Assessment score revision');

    const tenantId = parseRequiredString(raw.tenantId, 'gradeRevision.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'assessment score revision');

    const assessmentId = parseRequiredString(
        raw.assessmentId,
        'gradeRevision.assessmentId'
    );
    if (assessmentId !== expectedAssessmentId) {
        throw new ApiError(
            'Security violation: Score revision assessment ID mismatch.',
            502
        );
    }

    if (!isTeacherScoreEntryStatus(raw.newEntryStatus)) {
        throw new ApiError(
            'Invalid backend score revision payload: unrecognized newEntryStatus.',
            502
        );
    }

    let previousEntryStatus: TeacherAssessmentGradeRevision['previousEntryStatus'] = null;
    if (raw.previousEntryStatus !== undefined && raw.previousEntryStatus !== null) {
        if (!isTeacherScoreEntryStatus(raw.previousEntryStatus)) {
            throw new ApiError(
                'Invalid backend score revision payload: unrecognized previousEntryStatus.',
                502
            );
        }
        previousEntryStatus = raw.previousEntryStatus;
    }

    const previousScore =
        parseOptionalNullableFiniteNumber(raw.previousScore, 'gradeRevision.previousScore') ??
        null;
    const newScore =
        parseOptionalNullableFiniteNumber(raw.newScore, 'gradeRevision.newScore') ?? null;

    validateRevisionScoreStatePair(previousEntryStatus, previousScore, expectedMaxScore, 'previous');
    validateRevisionScoreStatePair(raw.newEntryStatus, newScore, expectedMaxScore, 'new');

    return {
        id: parseRequiredString(raw.id, 'gradeRevision.id'),
        tenantId,
        assessmentId,
        studentId: parseRequiredString(raw.studentId, 'gradeRevision.studentId'),
        studentName: parseRequiredString(raw.studentName, 'gradeRevision.studentName'),
        studentCode:
            parseOptionalNullableString(raw.studentCode, 'gradeRevision.studentCode') ?? null,
        previousEntryStatus,
        previousScore,
        newEntryStatus: raw.newEntryStatus,
        newScore,
        previousRemarks:
            parseOptionalNullableString(raw.previousRemarks, 'gradeRevision.previousRemarks') ??
            null,
        newRemarks:
            parseOptionalNullableString(raw.newRemarks, 'gradeRevision.newRemarks') ?? null,
        correctionReason:
            parseOptionalNullableString(raw.correctionReason, 'gradeRevision.correctionReason') ??
            null,
        changedAt: parseRequiredString(raw.changedAt, 'gradeRevision.changedAt'),
        changedByTeacherId:
            parseOptionalNullableString(
                raw.changedByTeacherId,
                'gradeRevision.changedByTeacherId'
            ) ?? null,
        changedByTeacherName:
            parseOptionalNullableString(
                raw.changedByTeacherName,
                'gradeRevision.changedByTeacherName'
            ) ?? null,
        wasPostPublicationCorrection: parseOptionalStrictBoolean(
            raw.wasPostPublicationCorrection,
            'gradeRevision.wasPostPublicationCorrection',
            false
        ),
    };
}

/**
 * Lists canonical offerings authorized for Teacher Assessments (`GET /lms/assessments/offerings`).
 * Requires only `assessments.read` (does NOT require `courses.read`).
 */
export async function listMyAssessmentOfferings(
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAssessmentOfferingsResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ASSESSMENTS.READ,
    ]);

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.LMS.ASSESSMENT_OFFERINGS, {
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseTeacherAssessmentOfferingSummary(item, cleanTenantId, teacherId)
            );
            return { tenantId: cleanTenantId, teacherId, items };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend assessment offerings response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Assessment offerings list');

        if (payload.tenantId !== undefined && payload.tenantId !== null) {
            const responseTenantId = parseRequiredString(
                payload.tenantId,
                'assessmentOfferings.tenantId'
            );
            assertMatchingTenantId(responseTenantId, cleanTenantId, 'assessment offerings');
        }

        if (payload.teacherId !== undefined && payload.teacherId !== null) {
            const responseTeacherId = parseRequiredString(
                payload.teacherId,
                'assessmentOfferings.teacherId'
            );
            assertMatchingTeacherOwnership(
                responseTeacherId,
                teacherId,
                'assessment offerings'
            );
        }

        const rawItems = Array.isArray(payload.offerings)
            ? payload.offerings
            : Array.isArray(payload.items)
              ? payload.items
              : null;

        if (!rawItems) {
            throw new ApiError(
                'Backend assessment offerings response did not contain items array.',
                502
            );
        }

        const items = rawItems.map((item) =>
            parseTeacherAssessmentOfferingSummary(item, cleanTenantId, teacherId)
        );

        return {
            tenantId: cleanTenantId,
            teacherId,
            schoolTimezone:
                parseOptionalNullableString(
                    payload.schoolTimezone,
                    'assessmentOfferings.schoolTimezone'
                ) ?? null,
            schoolToday:
                parseOptionalNullableCalendarDate(
                    payload.schoolToday,
                    'assessmentOfferings.schoolToday'
                ) ?? null,
            items,
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Lists Teacher Assessments (`GET /lms/assessments`).
 * Requires `assessments.read`.
 */
export async function listMyAssessments(
    query: ListTeacherAssessmentsQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAssessmentListResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ASSESSMENTS.READ,
    ]);

    const params: Record<string, string | number> = {};
    if (query.search?.trim()) params.search = query.search.trim();
    if (query.status) params.status = query.status;
    if (query.kind) params.kind = query.kind;
    if (query.offeringId?.trim()) params.offeringId = query.offeringId.trim();
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.LMS.ASSESSMENTS, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseTeacherAssessmentSummary(item, cleanTenantId, teacherId, false)
            );
            return { tenantId: cleanTenantId, teacherId, items };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend assessments list response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Assessments list');

        if (payload.tenantId !== undefined && payload.tenantId !== null) {
            const responseTenantId = parseRequiredString(
                payload.tenantId,
                'assessments.tenantId'
            );
            assertMatchingTenantId(responseTenantId, cleanTenantId, 'assessments list');
        }

        if (payload.teacherId !== undefined && payload.teacherId !== null) {
            const responseTeacherId = parseRequiredString(
                payload.teacherId,
                'assessments.teacherId'
            );
            assertMatchingTeacherOwnership(
                responseTeacherId,
                teacherId,
                'assessments list'
            );
        }

        const rawItems = Array.isArray(payload.assessments)
            ? payload.assessments
            : Array.isArray(payload.items)
              ? payload.items
              : null;
        if (!rawItems) {
            throw new ApiError(
                'Backend assessments list response did not contain items array.',
                502
            );
        }

        const items = rawItems.map((item) =>
            parseTeacherAssessmentSummary(item, cleanTenantId, teacherId, false)
        );
        const pagination = parsePaginationMeta(
            payload.pagination,
            items.length,
            query.page,
            query.limit
        );

        return {
            tenantId: cleanTenantId,
            teacherId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Fetches full detail of one Teacher Assessment (`GET /lms/assessments/:id`).
 * Requires `assessments.read`. Fails closed unless backend confirms authorized ownership.
 */
export async function getMyAssessmentById(
    assessmentId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAssessmentSummary> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ASSESSMENTS.READ,
    ]);
    const cleanAssessmentId = parseRequiredString(assessmentId, 'assessmentId');

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.LMS.ASSESSMENT_BY_ID(cleanAssessmentId),
            { signal }
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend assessment detail response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Assessment detail');

        const candidate = isPlainObject(payload.assessment) ? payload.assessment : payload;
        const parsed = parseTeacherAssessmentSummary(candidate, cleanTenantId, teacherId, true);
        if (parsed.id !== cleanAssessmentId) {
            throw new ApiError(
                'Security violation: Returned assessment ID mismatch.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Creates a Teacher Assessment bound strictly to an authorized `offeringId` (`POST /lms/assessments`).
 * Requires `assessments.create`. Never transmits `tenantId`, `teacherId`, `academicYearId`, or `termId`.
 */
export async function createMyAssessment(
    request: CreateTeacherAssessmentRequest,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null
): Promise<TeacherAssessmentSummary> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        PERMISSIONS.ASSESSMENTS.CREATE,
    ]);

    const body: CreateTeacherAssessmentRequest = {
        offeringId: parseRequiredString(request.offeringId, 'createAssessment.offeringId'),
        title: parseRequiredString(request.title, 'createAssessment.title'),
        kind: request.kind,
        description: request.description?.trim() ? request.description.trim() : null,
        scheduledDate: request.scheduledDate?.trim() ? request.scheduledDate.trim() : null,
        maxScore: request.maxScore,
        status: request.status,
    };

    try {
        const response = await apiClient.post<unknown>(API_ENDPOINTS.LMS.ASSESSMENTS, body);
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend create assessment response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Create assessment');

        const candidate = isPlainObject(payload.assessment) ? payload.assessment : payload;
        const parsed = parseTeacherAssessmentSummary(candidate, cleanTenantId, teacherId, true);
        if (parsed.offeringId !== body.offeringId) {
            throw new ApiError(
                'Security violation: Created assessment bound to an unexpected offeringId.',
                502
            );
        }
        if (parsed.resultsPublished || parsed.hasResultsEverBeenPublished) {
            throw new ApiError(
                'Contract violation: Newly created assessment must return resultsPublished: false and hasResultsEverBeenPublished: false.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Updates metadata or lifecycle status of a Teacher Assessment (`PATCH /lms/assessments/:id`).
 * Requires `assessments.update`.
 */
export async function updateMyAssessment(
    assessmentId: string,
    request: UpdateTeacherAssessmentRequest,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null
): Promise<TeacherAssessmentSummary> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        PERMISSIONS.ASSESSMENTS.UPDATE,
    ]);
    const cleanAssessmentId = parseRequiredString(assessmentId, 'assessmentId');

    const body: UpdateTeacherAssessmentRequest = {};
    if (request.title !== undefined) body.title = request.title.trim();
    if (request.kind !== undefined) body.kind = request.kind;
    if (request.description !== undefined) {
        body.description = request.description?.trim() ? request.description.trim() : null;
    }
    if (request.scheduledDate !== undefined) {
        body.scheduledDate = request.scheduledDate?.trim() ? request.scheduledDate.trim() : null;
    }
    if (request.maxScore !== undefined) body.maxScore = request.maxScore;
    if (request.status !== undefined) body.status = request.status;

    try {
        const response = await apiClient.patch<unknown>(
            API_ENDPOINTS.LMS.ASSESSMENT_BY_ID(cleanAssessmentId),
            body
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend update assessment response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Update assessment');

        const candidate = isPlainObject(payload.assessment) ? payload.assessment : payload;
        const parsed = parseTeacherAssessmentSummary(candidate, cleanTenantId, teacherId, true);
        if (parsed.id !== cleanAssessmentId) {
            throw new ApiError(
                'Security violation: Updated assessment ID mismatch.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Deletes a DRAFT Teacher Assessment (`DELETE /lms/assessments/:id`).
 * Requires `assessments.delete`.
 */
export async function deleteDraftAssessment(
    assessmentId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null
): Promise<{ deletedId: string }> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        PERMISSIONS.ASSESSMENTS.DELETE,
    ]);
    const cleanAssessmentId = parseRequiredString(assessmentId, 'assessmentId');

    try {
        const response = await apiClient.delete<unknown>(
            API_ENDPOINTS.LMS.ASSESSMENT_BY_ID(cleanAssessmentId)
        );
        const payload = response.data;
        if (isPlainObject(payload)) {
            assertNoExposedRestrictedFields(payload, 'Delete draft assessment');
            if (payload.tenantId !== undefined && payload.tenantId !== null) {
                const responseTenantId = parseRequiredString(
                    payload.tenantId,
                    'deleteAssessment.tenantId'
                );
                assertMatchingTenantId(
                    responseTenantId,
                    cleanTenantId,
                    'delete draft assessment'
                );
            }
            const responseTeacherId = parseOptionalNullableString(
                payload.authorizedTeacherId ?? payload.teacherId,
                'deleteAssessment.authorizedTeacherId'
            );
            if (responseTeacherId) {
                assertMatchingTeacherOwnership(
                    responseTeacherId,
                    teacherId,
                    'delete draft assessment'
                );
            }
            if (payload.deletedId !== undefined && payload.deletedId !== null) {
                const deletedId = parseRequiredString(
                    payload.deletedId,
                    'deleteAssessment.deletedId'
                );
                if (deletedId !== cleanAssessmentId) {
                    throw new ApiError(
                        'Security violation: Deleted assessment ID mismatch.',
                        502
                    );
                }
            }
        }
        return { deletedId: cleanAssessmentId };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Publishes or updates assessment result visibility separately from assessment lifecycle status
 * (`POST /lms/assessments/:id/publish-results`). Requires `assessments.update`.
 */
export async function publishAssessmentResults(
    assessmentId: string,
    request: PublishAssessmentResultsRequest,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null
): Promise<TeacherAssessmentSummary> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        PERMISSIONS.ASSESSMENTS.UPDATE,
    ]);
    const cleanAssessmentId = parseRequiredString(assessmentId, 'assessmentId');

    const body: PublishAssessmentResultsRequest = {
        resultsPublished: Boolean(request.resultsPublished),
    };

    try {
        const response = await apiClient.post<unknown>(
            API_ENDPOINTS.LMS.ASSESSMENT_PUBLISH_RESULTS(cleanAssessmentId),
            body
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend publish results response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Publish assessment results');

        const candidate = isPlainObject(payload.assessment) ? payload.assessment : payload;
        const parsed = parseTeacherAssessmentSummary(candidate, cleanTenantId, teacherId, true);
        if (parsed.id !== cleanAssessmentId) {
            throw new ApiError(
                'Security violation: Result publication returned assessment ID mismatch.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Loads authoritative participant roster and recorded scores for an assessment
 * (`GET /lms/assessments/:id/grades`). Requires BOTH `assessments.read` AND `assessments.grade`.
 * Never calls Student Admin / Enrollment endpoints and does NOT require `students.read`.
 */
export async function getMyAssessmentGradebook(
    assessmentId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAssessmentGradebookResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        PERMISSIONS.ASSESSMENTS.READ,
        PERMISSIONS.ASSESSMENTS.GRADE,
    ]);
    const cleanAssessmentId = parseRequiredString(assessmentId, 'assessmentId');

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.LMS.ASSESSMENT_GRADES(cleanAssessmentId),
            { signal }
        );
        return parseTeacherAssessmentGradebookResponse(
            response.data,
            cleanTenantId,
            teacherId,
            cleanAssessmentId
        );
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Saves assessment scorebook batch updates (`PUT /lms/assessments/:id/grades`).
 * Requires BOTH `assessments.read` AND `assessments.grade`.
 * Partial grading (`UNGRADED`) is supported; `UNGRADED`, `ABSENT`, and `EXEMPT` must carry `score: null`.
 */
/**
 * Saves assessment scorebook batch updates (`PUT /lms/assessments/:id/grades`).
 * Requires BOTH `assessments.read` AND `assessments.grade`.
 * Always obtains a fresh authoritative gradebook from `getMyAssessmentGradebook` before saving
 * (ignoring any caller-supplied cache) and verifies tenant, ownership, offering, participant/enrollment
 * membership, current `maxScore`, editability flags, precision, and post-publication reason rules.
 * Note: Authoritative concurrency, lock, and roster checks must still be enforced atomically by backend PUT.
 */
export async function saveMyAssessmentGrades(
    assessmentId: string,
    request: SaveTeacherAssessmentGradesRequest,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null
): Promise<TeacherAssessmentGradebookResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        PERMISSIONS.ASSESSMENTS.READ,
        PERMISSIONS.ASSESSMENTS.GRADE,
    ]);
    const cleanAssessmentId = parseRequiredString(assessmentId, 'assessmentId');

    if (!isPlainObject(request) || !Array.isArray(request.entries) || request.entries.length === 0) {
        throw new ApiError('At least one participant scorebook entry is required.', 400);
    }

    const authoritativeGradebook = await getMyAssessmentGradebook(
        cleanAssessmentId,
        cleanTenantId,
        actor
    );

    if (
        authoritativeGradebook.tenantId !== cleanTenantId ||
        authoritativeGradebook.assessment.tenantId !== cleanTenantId ||
        authoritativeGradebook.assessment.id !== cleanAssessmentId ||
        authoritativeGradebook.assessment.authorizedTeacherId !== teacherId ||
        (authoritativeGradebook.authorizedTeacherId &&
            authoritativeGradebook.authorizedTeacherId !== teacherId) ||
        !authoritativeGradebook.assessment.offeringId?.trim()
    ) {
        throw new ApiError(
            'Security violation: Fresh gradebook failed tenant, offering, assessment, or teacher ownership checks.',
            502
        );
    }

    if (!authoritativeGradebook.assessment.isGradesEditable) {
        throw new ApiError(
            authoritativeGradebook.assessment.lockReason ||
                'Grading is locked for this assessment.',
            403
        );
    }

    const authoritativeParticipantByStudentId = new Map<string, TeacherAssessmentParticipantGrade>();
    const authoritativeSeenEnrollmentIds = new Set<string>();
    for (const participant of authoritativeGradebook.participants) {
        if (
            participant.tenantId !== cleanTenantId ||
            participant.assessmentId !== cleanAssessmentId ||
            (participant.offeringId !== null &&
                participant.offeringId !== undefined &&
                participant.offeringId !== authoritativeGradebook.assessment.offeringId) ||
            !participant.studentId.trim() ||
            !participant.enrollmentId.trim()
        ) {
            throw new ApiError(
                'Security violation: Authoritative scorebook contains invalid or mis-scoped participant records.',
                502
            );
        }
        if (
            authoritativeParticipantByStudentId.has(participant.studentId) ||
            authoritativeSeenEnrollmentIds.has(participant.enrollmentId)
        ) {
            throw new ApiError(
                'Contract violation: Authoritative scorebook contains duplicate student or enrollment identifiers.',
                502
            );
        }
        authoritativeParticipantByStudentId.set(participant.studentId, participant);
        authoritativeSeenEnrollmentIds.add(participant.enrollmentId);
    }

    const seenStudentIds = new Set<string>();
    const seenEnrollmentIds = new Set<string>();
    const maxScore = authoritativeGradebook.assessment.maxScore;
    if (
        typeof maxScore !== 'number' ||
        !Number.isFinite(maxScore) ||
        maxScore <= 0 ||
        maxScore > TEACHER_PORTAL_LIMITS.SCORE_MAX
    ) {
        throw new ApiError(
            'Contract violation: Fresh assessment gradebook contains an invalid maxScore.',
            502
        );
    }

    const sanitizedEntries: SaveTeacherAssessmentGradesRequest['entries'] = request.entries.map(
        (entry) => {
            if (!isPlainObject(entry)) {
                throw new ApiError('Each scorebook entry must be an object.', 400);
            }
            const cleanStudentId =
                typeof entry.studentId === 'string' ? entry.studentId.trim() : '';
            const cleanEnrollmentId =
                typeof entry.enrollmentId === 'string' ? entry.enrollmentId.trim() : '';

            if (!cleanStudentId || !cleanEnrollmentId) {
                throw new ApiError(
                    'Each scorebook entry must include valid studentId and enrollmentId.',
                    400
                );
            }

            if (seenStudentIds.has(cleanStudentId)) {
                throw new ApiError('Duplicate student entries are not allowed in a scorebook batch.', 400);
            }
            seenStudentIds.add(cleanStudentId);

            if (seenEnrollmentIds.has(cleanEnrollmentId)) {
                throw new ApiError(
                    'Duplicate enrollment entries are not allowed in a scorebook batch.',
                    400
                );
            }
            seenEnrollmentIds.add(cleanEnrollmentId);

            const authorizedParticipant = authoritativeParticipantByStudentId.get(cleanStudentId);
            if (!authorizedParticipant || authorizedParticipant.enrollmentId !== cleanEnrollmentId) {
                throw new ApiError(
                    'Forbidden: Submitted student or enrollment is not an authorized participant of this assessment.',
                    403
                );
            }

            if (!isTeacherScoreEntryStatus(entry.entryStatus)) {
                throw new ApiError('Invalid score-entry status in batch submission.', 400);
            }

            if (entry.entryStatus === 'SCORED') {
                if (typeof entry.score !== 'number' || !Number.isFinite(entry.score) || entry.score < 0) {
                    throw new ApiError(
                        'SCORED entries must include a valid finite non-negative numeric score.',
                        400
                    );
                }
                const decimalCheck = parseDecimalScoreToHundredths(String(entry.score), maxScore);
                if (!decimalCheck.valid) {
                    throw new ApiError(decimalCheck.error, 400);
                }
            } else if (entry.score !== null) {
                throw new ApiError(
                    `${entry.entryStatus} entries must carry score null and cannot include numeric scores.`,
                    400
                );
            }

            let cleanRemarks: string | null = null;
            if (entry.remarks !== undefined && entry.remarks !== null) {
                if (typeof entry.remarks !== 'string') {
                    throw new ApiError('Remarks must be a string or null.', 400);
                }
                const trimmedRemarks = entry.remarks.trim();
                if (trimmedRemarks.length > TEACHER_PORTAL_LIMITS.ASSESSMENT_REMARKS_MAX) {
                    throw new ApiError(
                        `Remarks must not exceed ${TEACHER_PORTAL_LIMITS.ASSESSMENT_REMARKS_MAX} characters.`,
                        400
                    );
                }
                cleanRemarks = trimmedRemarks || null;
            }

            return {
                studentId: cleanStudentId,
                enrollmentId: cleanEnrollmentId,
                entryStatus: entry.entryStatus,
                score: entry.entryStatus === 'SCORED' ? entry.score : null,
                remarks: cleanRemarks,
            };
        }
    );

    let cleanReason: string | undefined;
    if (request.correctionReason !== undefined && request.correctionReason !== null) {
        if (typeof request.correctionReason !== 'string') {
            throw new ApiError('Correction reason must be a string or null.', 400);
        }
        const trimmedReason = request.correctionReason.trim();
        if (trimmedReason !== '') {
            if (
                trimmedReason.length < TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MIN ||
                trimmedReason.length > TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MAX
            ) {
                throw new ApiError(
                    `Correction reason must be between ${TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MIN} and ${TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MAX} characters.`,
                    400
                );
            }
            cleanReason = trimmedReason;
        }
    }

    const requiresPostPublicationReason = Boolean(
        authoritativeGradebook.assessment.resultsPublished ||
            authoritativeGradebook.assessment.hasResultsEverBeenPublished
    );
    if (requiresPostPublicationReason && !cleanReason) {
        throw new ApiError(
            `Correction reason (${TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MIN}–${TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MAX} characters) is required after assessment results have been published.`,
            400
        );
    }

    const body: SaveTeacherAssessmentGradesRequest = {
        ...(cleanReason ? { correctionReason: cleanReason } : {}),
        entries: sanitizedEntries,
    };

    try {
        const response = await apiClient.put<unknown>(
            API_ENDPOINTS.LMS.ASSESSMENT_GRADES(cleanAssessmentId),
            body
        );
        return parseTeacherAssessmentGradebookResponse(
            response.data,
            cleanTenantId,
            teacherId,
            cleanAssessmentId
        );
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Retrieves the score revision audit log for one assessment (`GET /lms/assessments/:id/grade-history`).
 * Requires BOTH `assessments.read` AND `assessments.grade`.
 */
export async function listMyAssessmentGradeHistory(
    assessmentId: string,
    query: { page?: number; limit?: number },
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAssessmentGradeHistoryResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        PERMISSIONS.ASSESSMENTS.READ,
        PERMISSIONS.ASSESSMENTS.GRADE,
    ]);
    const cleanAssessmentId = parseRequiredString(assessmentId, 'assessmentId');

    const params: Record<string, number> = {};
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const [verifiedAssessment, response] = await Promise.all([
            getMyAssessmentById(cleanAssessmentId, cleanTenantId, actor, signal),
            apiClient.get<unknown>(
                API_ENDPOINTS.LMS.ASSESSMENT_GRADE_HISTORY(cleanAssessmentId),
                {
                    params: Object.keys(params).length > 0 ? params : undefined,
                    signal,
                }
            ),
        ]);
        const verifiedMaxScore = verifiedAssessment.maxScore;
        if (
            typeof verifiedMaxScore !== 'number' ||
            !Number.isFinite(verifiedMaxScore) ||
            verifiedMaxScore <= 0 ||
            verifiedMaxScore > TEACHER_PORTAL_LIMITS.SCORE_MAX
        ) {
            throw new ApiError(
                'Security violation: Verified assessment contains an invalid maxScore.',
                502
            );
        }

        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseTeacherAssessmentGradeRevision(
                    item,
                    cleanTenantId,
                    cleanAssessmentId,
                    verifiedMaxScore
                )
            );
            return {
                tenantId: cleanTenantId,
                teacherId,
                assessmentId: cleanAssessmentId,
                items,
            };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend assessment score history response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Assessment grade history');

        if (payload.tenantId !== undefined && payload.tenantId !== null) {
            const responseTenantId = parseRequiredString(
                payload.tenantId,
                'gradeHistory.tenantId'
            );
            assertMatchingTenantId(responseTenantId, cleanTenantId, 'assessment grade history');
        }

        const responseTeacherId = parseOptionalNullableString(
            payload.authorizedTeacherId ?? payload.teacherId,
            'gradeHistory.teacherId'
        );
        if (responseTeacherId) {
            assertMatchingTeacherOwnership(
                responseTeacherId,
                teacherId,
                'assessment grade history'
            );
        }

        if (payload.assessmentId !== undefined && payload.assessmentId !== null) {
            const responseAssessmentId = parseRequiredString(
                payload.assessmentId,
                'gradeHistory.assessmentId'
            );
            if (responseAssessmentId !== cleanAssessmentId) {
                throw new ApiError(
                    'Security violation: Score history assessment ID mismatch.',
                    502
                );
            }
        }

        const payloadMaxScore = parseOptionalNullableFiniteNumber(
            payload.assessmentMaxScore ?? payload.maxScore,
            'gradeHistory.maxScore'
        );
        if (payloadMaxScore !== undefined && payloadMaxScore !== null) {
            if (payloadMaxScore !== verifiedMaxScore) {
                throw new ApiError(
                    'Contract violation: Score history assessment maxScore mismatch.',
                    502
                );
            }
        }

        const rawItems = Array.isArray(payload.revisions)
            ? payload.revisions
            : Array.isArray(payload.items)
              ? payload.items
              : null;
        if (!rawItems) {
            throw new ApiError(
                'Backend assessment score history response did not contain items array.',
                502
            );
        }

        const items = rawItems.map((item) =>
            parseTeacherAssessmentGradeRevision(
                item,
                cleanTenantId,
                cleanAssessmentId,
                verifiedMaxScore
            )
        );
        const pagination = parsePaginationMeta(
            payload.pagination,
            items.length,
            query.page,
            query.limit
        );

        return {
            tenantId: cleanTenantId,
            teacherId,
            assessmentId: cleanAssessmentId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

// ==================== Step 7.8 Course Announcements Services (Awaiting Backend) ====================

function parseTeacherAnnouncementOfferingSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedTeacherId: string
): TeacherAnnouncementOfferingSummary {
    const base = parseAuthorizedOfferingFields(
        raw,
        expectedTenantId,
        expectedTeacherId,
        'announcementOffering',
        'announcement offering'
    );
    const rawObj = raw as Record<string, unknown>;
    const isPeriodLocked =
        rawObj.isPeriodLocked === undefined
            ? undefined
            : parseOptionalStrictBoolean(
                  rawObj.isPeriodLocked,
                  'announcementOffering.isPeriodLocked'
              );
    const lockReason =
        parseOptionalNullableString(rawObj.lockReason, 'announcementOffering.lockReason') ?? null;

    return {
        ...base,
        ...(isPeriodLocked !== undefined ? { isPeriodLocked } : {}),
        lockReason,
    };
}

function parseTeacherAnnouncementSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedTeacherId: string,
    requireExplicitTeacherOwnership: boolean
): TeacherAnnouncementSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend announcement payload.', 502);
    }
    assertNoExposedRestrictedFields(raw, 'Course announcement');

    const id = parseRequiredString(raw.id, 'announcement.id');
    const tenantId = parseRequiredString(raw.tenantId, 'announcement.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'course announcement');

    // Never equate per-teacher teacherAssignmentId to shared canonical offeringId.
    const offeringId = parseRequiredString(raw.offeringId, 'announcement.offeringId');

    const authorizedTeacherId = parseOptionalNullableString(
        raw.authorizedTeacherId ?? raw.teacherId,
        'announcement.authorizedTeacherId'
    );
    if (requireExplicitTeacherOwnership && !authorizedTeacherId) {
        throw new ApiError(
            'Security violation: Backend announcement payload missing authorized teacher ownership.',
            502
        );
    }
    if (authorizedTeacherId) {
        assertMatchingTeacherOwnership(
            authorizedTeacherId,
            expectedTeacherId,
            'course announcement'
        );
    }

    if (!isTeacherAnnouncementStatus(raw.status)) {
        throw new ApiError(
            'Invalid backend announcement payload: unrecognized announcement status.',
            502
        );
    }
    const status = raw.status;

    const title = parseRequiredString(raw.title, 'announcement.title');
    if (hasDisallowedAnnouncementControlChars(title)) {
        throw new ApiError(
            'Invalid backend announcement payload: title contains unsupported control characters.',
            502
        );
    }

    const body = parseRequiredString(raw.body, 'announcement.body');
    if (hasDisallowedAnnouncementControlChars(body)) {
        throw new ApiError(
            'Invalid backend announcement payload: body contains unsupported control characters.',
            502
        );
    }

    let optionalScope: TeacherAnnouncementSummary['scope'];
    if (raw.scope !== undefined && raw.scope !== null) {
        if (!isTeacherAssignmentScope(raw.scope)) {
            throw new ApiError(
                'Invalid backend announcement payload: unrecognized scope.',
                502
            );
        }
        optionalScope = raw.scope;
    }

    let optionalProgramType: TeacherAnnouncementSummary['programType'];
    if (raw.programType !== undefined && raw.programType !== null) {
        if (!isTeacherProgramType(raw.programType)) {
            throw new ApiError(
                'Invalid backend announcement payload: unrecognized programType.',
                502
            );
        }
        optionalProgramType = raw.programType;
    }

    const academicYearStatus = parseOptionalCalendarStatus(
        raw.academicYearStatus,
        'announcement.academicYearStatus'
    );
    const termStatus = parseOptionalCalendarStatus(raw.termStatus, 'announcement.termStatus');

    const isEdited = parseOptionalStrictBoolean(raw.isEdited, 'announcement.isEdited', false);
    const supportsRevisionHistory = parseOptionalStrictBoolean(
        raw.supportsRevisionHistory,
        'announcement.supportsRevisionHistory',
        false
    );

    const hasAllCapabilityFlags =
        raw.isEditable !== undefined &&
        raw.canPublish !== undefined &&
        raw.canArchive !== undefined &&
        raw.canDelete !== undefined;

    const rawIsEditable = parseOptionalStrictBoolean(
        raw.isEditable,
        'announcement.isEditable',
        false
    );
    const rawCanPublish = parseOptionalStrictBoolean(
        raw.canPublish,
        'announcement.canPublish',
        false
    );
    const rawCanArchive = parseOptionalStrictBoolean(
        raw.canArchive,
        'announcement.canArchive',
        false
    );
    const rawCanDelete = parseOptionalStrictBoolean(
        raw.canDelete,
        'announcement.canDelete',
        false
    );

    const isCalendarClosed = !isAcademicPeriodOpenForInstruction(academicYearStatus, termStatus);

    // Fail-closed capability resolution: status contradictions and missing revision-history guarantees
    // always degrade safely to disabled capabilities.
    const isEditable =
        rawIsEditable &&
        !isCalendarClosed &&
        (status === 'DRAFT' || (status === 'PUBLISHED' && supportsRevisionHistory));
    const canPublish = rawCanPublish && status === 'DRAFT' && !isCalendarClosed;
    const canArchive = rawCanArchive && status === 'PUBLISHED';
    // Draft deletion is governed strictly by backend capability and DRAFT status (not period locks).
    const canDelete = rawCanDelete && status === 'DRAFT';

    const rawLockReason =
        parseOptionalNullableString(raw.lockReason, 'announcement.lockReason') ?? null;

    const needsLockFallback =
        (!isEditable || (status === 'DRAFT' && !canPublish)) && !rawLockReason;

    const lockReason = needsLockFallback
        ? status === 'PUBLISHED' && rawIsEditable && !supportsRevisionHistory
            ? 'Published announcement editing requires confirmed backend revision history.'
            : !hasAllCapabilityFlags
              ? 'Backend capability policy not provided; action is read-only.'
              : isCalendarClosed
                ? 'This offering belongs to a completed or archived academic period.'
                : status === 'ARCHIVED'
                  ? 'Archived announcements are read-only.'
                  : 'Announcement editing is locked.'
        : rawLockReason;

    return {
        id,
        tenantId,
        offeringId,
        ...(authorizedTeacherId !== undefined ? { authorizedTeacherId } : {}),
        instructorTeacherAssignmentId:
            parseOptionalNullableString(
                raw.instructorTeacherAssignmentId ?? raw.teacherAssignmentId,
                'announcement.instructorTeacherAssignmentId'
            ) ?? null,
        courseId: parseRequiredString(raw.courseId, 'announcement.courseId'),
        courseTitle: parseRequiredString(raw.courseTitle, 'announcement.courseTitle'),
        courseCode:
            parseOptionalNullableString(raw.courseCode, 'announcement.courseCode') ?? null,
        ...(optionalScope !== undefined ? { scope: optionalScope } : {}),
        ...(optionalProgramType !== undefined ? { programType: optionalProgramType } : {}),
        programId: parseOptionalNullableString(raw.programId, 'announcement.programId') ?? null,
        programName:
            parseOptionalNullableString(raw.programName, 'announcement.programName') ?? null,
        academicClassId:
            parseOptionalNullableString(raw.academicClassId, 'announcement.academicClassId') ??
            null,
        academicClassName:
            parseOptionalNullableString(
                raw.academicClassName,
                'announcement.academicClassName'
            ) ?? null,
        sectionId: parseOptionalNullableString(raw.sectionId, 'announcement.sectionId') ?? null,
        sectionName:
            parseOptionalNullableString(raw.sectionName, 'announcement.sectionName') ?? null,
        academicYearId:
            parseOptionalNullableString(raw.academicYearId, 'announcement.academicYearId') ?? null,
        academicYearName:
            parseOptionalNullableString(raw.academicYearName, 'announcement.academicYearName') ??
            null,
        academicYearStatus,
        termId: parseOptionalNullableString(raw.termId, 'announcement.termId') ?? null,
        termName: parseOptionalNullableString(raw.termName, 'announcement.termName') ?? null,
        termStatus,
        title,
        body,
        status,
        createdAt: parseOptionalNullableString(raw.createdAt, 'announcement.createdAt') ?? null,
        updatedAt: parseOptionalNullableString(raw.updatedAt, 'announcement.updatedAt') ?? null,
        publishedAt:
            parseOptionalNullableString(raw.publishedAt, 'announcement.publishedAt') ?? null,
        archivedAt:
            parseOptionalNullableString(raw.archivedAt, 'announcement.archivedAt') ?? null,
        createdByTeacherId:
            parseOptionalNullableString(
                raw.createdByTeacherId,
                'announcement.createdByTeacherId'
            ) ?? null,
        createdByTeacherName:
            parseOptionalNullableString(
                raw.createdByTeacherName,
                'announcement.createdByTeacherName'
            ) ?? null,
        publishedByTeacherId:
            parseOptionalNullableString(
                raw.publishedByTeacherId,
                'announcement.publishedByTeacherId'
            ) ?? null,
        publishedByTeacherName:
            parseOptionalNullableString(
                raw.publishedByTeacherName,
                'announcement.publishedByTeacherName'
            ) ?? null,
        updatedByTeacherId:
            parseOptionalNullableString(
                raw.updatedByTeacherId,
                'announcement.updatedByTeacherId'
            ) ?? null,
        updatedByTeacherName:
            parseOptionalNullableString(
                raw.updatedByTeacherName,
                'announcement.updatedByTeacherName'
            ) ?? null,
        archivedByTeacherId:
            parseOptionalNullableString(
                raw.archivedByTeacherId,
                'announcement.archivedByTeacherId'
            ) ?? null,
        archivedByTeacherName:
            parseOptionalNullableString(
                raw.archivedByTeacherName,
                'announcement.archivedByTeacherName'
            ) ?? null,
        isEdited,
        supportsRevisionHistory,
        isEditable,
        canPublish,
        canArchive,
        canDelete,
        lockReason,
    };
}

/**
 * Lists canonical offerings authorized for Teacher Course Announcements
 * (`GET /lms/announcements/offerings`). Requires only `announcements.read`.
 */
export async function listMyAnnouncementOfferings(
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAnnouncementOfferingsResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ANNOUNCEMENTS.READ,
    ]);

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.LMS.ANNOUNCEMENT_OFFERINGS, {
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseTeacherAnnouncementOfferingSummary(item, cleanTenantId, teacherId)
            );
            return { tenantId: cleanTenantId, teacherId, items };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend announcement offerings response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Announcement offerings list');

        if (payload.tenantId !== undefined && payload.tenantId !== null) {
            const responseTenantId = parseRequiredString(
                payload.tenantId,
                'announcementOfferings.tenantId'
            );
            assertMatchingTenantId(responseTenantId, cleanTenantId, 'announcement offerings');
        }

        const responseTeacherId = parseOptionalNullableString(
            payload.authorizedTeacherId ?? payload.teacherId,
            'announcementOfferings.teacherId'
        );
        if (responseTeacherId) {
            assertMatchingTeacherOwnership(
                responseTeacherId,
                teacherId,
                'announcement offerings'
            );
        }

        const rawItems = Array.isArray(payload.offerings)
            ? payload.offerings
            : Array.isArray(payload.items)
              ? payload.items
              : null;
        if (!rawItems) {
            throw new ApiError(
                'Backend announcement offerings response did not contain items array.',
                502
            );
        }

        const items = rawItems.map((item) =>
            parseTeacherAnnouncementOfferingSummary(item, cleanTenantId, teacherId)
        );

        return {
            tenantId: cleanTenantId,
            teacherId,
            schoolTimezone:
                parseOptionalNullableString(
                    payload.schoolTimezone,
                    'announcementOfferings.schoolTimezone'
                ) ?? null,
            schoolToday:
                parseOptionalNullableCalendarDate(
                    payload.schoolToday,
                    'announcementOfferings.schoolToday'
                ) ?? null,
            items,
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Lists Teacher Course Announcements (`GET /lms/announcements`). Requires `announcements.read`.
 */
export async function listMyAnnouncements(
    query: ListTeacherAnnouncementsQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAnnouncementListResponse> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ANNOUNCEMENTS.READ,
    ]);

    if (query.status !== undefined && !isTeacherAnnouncementStatus(query.status)) {
        throw new ApiError('Invalid announcement status filter.', 400);
    }

    const params: Record<string, string | number> = {};
    if (query.search?.trim()) params.search = query.search.trim();
    if (query.status) params.status = query.status;
    if (query.offeringId?.trim()) params.offeringId = query.offeringId.trim();
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.LMS.ANNOUNCEMENTS, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseTeacherAnnouncementSummary(item, cleanTenantId, teacherId, false)
            );
            return { tenantId: cleanTenantId, teacherId, items };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend announcements list response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Announcements list');

        if (payload.tenantId !== undefined && payload.tenantId !== null) {
            const responseTenantId = parseRequiredString(
                payload.tenantId,
                'announcements.tenantId'
            );
            assertMatchingTenantId(responseTenantId, cleanTenantId, 'announcements list');
        }

        const responseTeacherId = parseOptionalNullableString(
            payload.authorizedTeacherId ?? payload.teacherId,
            'announcements.teacherId'
        );
        if (responseTeacherId) {
            assertMatchingTeacherOwnership(
                responseTeacherId,
                teacherId,
                'announcements list'
            );
        }

        const rawItems = Array.isArray(payload.announcements)
            ? payload.announcements
            : Array.isArray(payload.items)
              ? payload.items
              : null;
        if (!rawItems) {
            throw new ApiError(
                'Backend announcements list response did not contain items array.',
                502
            );
        }

        const items = rawItems.map((item) =>
            parseTeacherAnnouncementSummary(item, cleanTenantId, teacherId, false)
        );
        const pagination = parsePaginationMeta(
            payload.pagination,
            items.length,
            query.page,
            query.limit
        );

        return {
            tenantId: cleanTenantId,
            teacherId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Fetches full detail of one Course Announcement (`GET /lms/announcements/:id`).
 * Requires `announcements.read`. Fails closed unless backend confirms authorized offering membership.
 */
export async function getMyAnnouncementById(
    announcementId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<TeacherAnnouncementSummary> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAny(actor, expectedTenantId, [
        PERMISSIONS.ANNOUNCEMENTS.READ,
    ]);
    const cleanAnnouncementId = parseRequiredString(announcementId, 'announcementId');

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.LMS.ANNOUNCEMENT_BY_ID(cleanAnnouncementId),
            { signal }
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend announcement detail response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Announcement detail');

        const candidate = isPlainObject(payload.announcement) ? payload.announcement : payload;
        const parsed = parseTeacherAnnouncementSummary(candidate, cleanTenantId, teacherId, true);
        if (parsed.id !== cleanAnnouncementId) {
            throw new ApiError(
                'Security violation: Returned announcement ID mismatch.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Creates a Course Announcement bound strictly to one authorized canonical `offeringId`
 * (`POST /lms/announcements`). Draft creation requires `announcements.create`; immediate
 * publication (`status: 'PUBLISHED'`) requires BOTH `announcements.create` and `announcements.publish`.
 */
export async function createMyAnnouncement(
    request: CreateTeacherAnnouncementRequest,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null
): Promise<TeacherAnnouncementSummary> {
    if (!isPlainObject(request)) {
        throw new ApiError('Announcement creation payload is required.', 400);
    }

    const targetStatus = request.status ?? 'DRAFT';
    if (targetStatus !== 'DRAFT' && targetStatus !== 'PUBLISHED') {
        throw new ApiError(
            'New course announcements can only be created with status DRAFT or PUBLISHED.',
            400
        );
    }

    const requiredPermissions =
        targetStatus === 'PUBLISHED'
            ? [
                  PERMISSIONS.ANNOUNCEMENTS.READ,
                  PERMISSIONS.ANNOUNCEMENTS.CREATE,
                  PERMISSIONS.ANNOUNCEMENTS.PUBLISH,
              ]
            : [PERMISSIONS.ANNOUNCEMENTS.READ, PERMISSIONS.ANNOUNCEMENTS.CREATE];

    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(
        actor,
        expectedTenantId,
        requiredPermissions
    );

    const cleanOfferingId = parseRequiredString(request.offeringId, 'offeringId');
    const titleCheck = validateAnnouncementTitleText(request.title);
    if (!titleCheck.valid) {
        throw new ApiError(titleCheck.error, 400);
    }
    const bodyCheck = validateAnnouncementBodyText(request.body);
    if (!bodyCheck.valid) {
        throw new ApiError(bodyCheck.error, 400);
    }

    const authorizedOfferings = await listMyAnnouncementOfferings(cleanTenantId, actor);
    const matchingOffering = authorizedOfferings.items.find(
        (offering) => offering.offeringId === cleanOfferingId
    );
    if (!matchingOffering) {
        throw new ApiError(
            'Forbidden: Selected course offering is not authorized for your Teacher account.',
            403
        );
    }
    if (
        matchingOffering.isPeriodLocked ||
        !isAcademicPeriodOpenForInstruction(
            matchingOffering.academicYearStatus,
            matchingOffering.termStatus
        )
    ) {
        throw new ApiError(
            matchingOffering.lockReason ||
                'Announcements cannot be created for a completed or archived academic period.',
            403
        );
    }

    const body: CreateTeacherAnnouncementRequest = {
        offeringId: cleanOfferingId,
        title: titleCheck.value,
        body: bodyCheck.value,
        status: targetStatus,
    };

    try {
        const response = await apiClient.post<unknown>(API_ENDPOINTS.LMS.ANNOUNCEMENTS, body);
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend create announcement response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Create announcement');

        const candidate = isPlainObject(payload.announcement) ? payload.announcement : payload;
        const parsed = parseTeacherAnnouncementSummary(candidate, cleanTenantId, teacherId, true);
        if (parsed.offeringId !== body.offeringId) {
            throw new ApiError(
                'Security violation: Created announcement bound to an unexpected offeringId.',
                502
            );
        }
        if (targetStatus === 'DRAFT' && parsed.status !== 'DRAFT') {
            throw new ApiError(
                'Contract violation: Draft creation returned a non-draft announcement status.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Updates `title` and/or `body` of an editable Course Announcement (`PATCH /lms/announcements/:id`).
 * Requires `announcements.update`, verified ownership, backend `isEditable: true`, open academic period,
 * and confirmed `supportsRevisionHistory: true` when editing a PUBLISHED announcement.
 * Never changes `offeringId`.
 */
export async function updateMyAnnouncement(
    announcementId: string,
    request: UpdateTeacherAnnouncementRequest,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null
): Promise<TeacherAnnouncementSummary> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        PERMISSIONS.ANNOUNCEMENTS.READ,
        PERMISSIONS.ANNOUNCEMENTS.UPDATE,
    ]);
    const cleanAnnouncementId = parseRequiredString(announcementId, 'announcementId');

    if (!isPlainObject(request)) {
        throw new ApiError('Announcement update payload is required.', 400);
    }
    if ('offeringId' in request && request.offeringId !== undefined) {
        throw new ApiError(
            'Security violation: Announcement offeringId cannot be modified after creation.',
            400
        );
    }

    const body: UpdateTeacherAnnouncementRequest = {};
    if (request.title !== undefined) {
        const titleCheck = validateAnnouncementTitleText(request.title);
        if (!titleCheck.valid) {
            throw new ApiError(titleCheck.error, 400);
        }
        body.title = titleCheck.value;
    }
    if (request.body !== undefined) {
        const bodyCheck = validateAnnouncementBodyText(request.body);
        if (!bodyCheck.valid) {
            throw new ApiError(bodyCheck.error, 400);
        }
        body.body = bodyCheck.value;
    }

    if (body.title === undefined && body.body === undefined) {
        throw new ApiError('Modify the announcement title or body before saving.', 400);
    }

    const authoritative = await getMyAnnouncementById(cleanAnnouncementId, cleanTenantId, actor);
    if (authoritative.status === 'ARCHIVED') {
        throw new ApiError('Archived announcements are read-only and cannot be edited.', 409);
    }
    if (authoritative.status === 'PUBLISHED' && !authoritative.supportsRevisionHistory) {
        throw new ApiError(
            'Forbidden: Published announcement editing fails closed when backend revision history is not confirmed.',
            403
        );
    }
    if (
        !authoritative.isEditable ||
        !isAcademicPeriodOpenForInstruction(
            authoritative.academicYearStatus,
            authoritative.termStatus
        )
    ) {
        throw new ApiError(
            authoritative.lockReason || 'This announcement is locked and cannot be edited.',
            403
        );
    }

    try {
        const response = await apiClient.patch<unknown>(
            API_ENDPOINTS.LMS.ANNOUNCEMENT_BY_ID(cleanAnnouncementId),
            body
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend update announcement response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Update announcement');

        const candidate = isPlainObject(payload.announcement) ? payload.announcement : payload;
        const parsed = parseTeacherAnnouncementSummary(candidate, cleanTenantId, teacherId, true);
        if (parsed.id !== cleanAnnouncementId) {
            throw new ApiError(
                'Security violation: Updated announcement ID mismatch.',
                502
            );
        }
        if (parsed.offeringId !== authoritative.offeringId) {
            throw new ApiError(
                'Security violation: Updated announcement offeringId changed unexpectedly.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Publishes a DRAFT Course Announcement (`POST /lms/announcements/:id/publish`).
 * Requires `announcements.publish`, verified ownership, status `DRAFT`, open academic period,
 * and backend `canPublish: true`.
 */
export async function publishMyAnnouncement(
    announcementId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null
): Promise<TeacherAnnouncementSummary> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        PERMISSIONS.ANNOUNCEMENTS.READ,
        PERMISSIONS.ANNOUNCEMENTS.PUBLISH,
    ]);
    const cleanAnnouncementId = parseRequiredString(announcementId, 'announcementId');

    const authoritative = await getMyAnnouncementById(cleanAnnouncementId, cleanTenantId, actor);
    if (authoritative.status !== 'DRAFT') {
        throw new ApiError(
            `Lifecycle conflict: Only DRAFT announcements can be published (current status: ${authoritative.status}).`,
            409
        );
    }
    if (
        !authoritative.canPublish ||
        !isAcademicPeriodOpenForInstruction(
            authoritative.academicYearStatus,
            authoritative.termStatus
        )
    ) {
        throw new ApiError(
            authoritative.lockReason ||
                'Forbidden: This announcement cannot be published in its current state or period.',
            403
        );
    }

    try {
        const response = await apiClient.post<unknown>(
            API_ENDPOINTS.LMS.ANNOUNCEMENT_PUBLISH(cleanAnnouncementId),
            {}
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend publish announcement response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Publish announcement');

        const candidate = isPlainObject(payload.announcement) ? payload.announcement : payload;
        const parsed = parseTeacherAnnouncementSummary(candidate, cleanTenantId, teacherId, true);
        if (parsed.id !== cleanAnnouncementId) {
            throw new ApiError(
                'Security violation: Published announcement ID mismatch.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Archives a PUBLISHED Course Announcement (`POST /lms/announcements/:id/archive`).
 * Requires `announcements.update`, verified ownership, status `PUBLISHED`, and backend `canArchive: true`.
 */
export async function archiveMyAnnouncement(
    announcementId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null
): Promise<TeacherAnnouncementSummary> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        PERMISSIONS.ANNOUNCEMENTS.READ,
        PERMISSIONS.ANNOUNCEMENTS.UPDATE,
    ]);
    const cleanAnnouncementId = parseRequiredString(announcementId, 'announcementId');

    const authoritative = await getMyAnnouncementById(cleanAnnouncementId, cleanTenantId, actor);
    if (authoritative.status !== 'PUBLISHED') {
        throw new ApiError(
            `Lifecycle conflict: Only PUBLISHED announcements can be archived (current status: ${authoritative.status}).`,
            409
        );
    }
    if (!authoritative.canArchive) {
        throw new ApiError(
            authoritative.lockReason ||
                'Forbidden: Archiving is not permitted for this announcement.',
            403
        );
    }

    try {
        const response = await apiClient.post<unknown>(
            API_ENDPOINTS.LMS.ANNOUNCEMENT_ARCHIVE(cleanAnnouncementId),
            {}
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend archive announcement response.', 502);
        }
        assertNoExposedRestrictedFields(payload, 'Archive announcement');

        const candidate = isPlainObject(payload.announcement) ? payload.announcement : payload;
        const parsed = parseTeacherAnnouncementSummary(candidate, cleanTenantId, teacherId, true);
        if (parsed.id !== cleanAnnouncementId) {
            throw new ApiError(
                'Security violation: Archived announcement ID mismatch.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

/**
 * Permanently deletes a DRAFT Course Announcement (`DELETE /lms/announcements/:id`).
 * Requires `announcements.delete`, verified ownership, `status === 'DRAFT'`, and backend `canDelete: true`.
 * PUBLISHED and ARCHIVED announcements cannot be permanently deleted.
 */
export async function deleteDraftAnnouncement(
    announcementId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null
): Promise<{ deletedId: string }> {
    const { cleanTenantId, teacherId } = assertTeacherAuthorizedAll(actor, expectedTenantId, [
        PERMISSIONS.ANNOUNCEMENTS.READ,
        PERMISSIONS.ANNOUNCEMENTS.DELETE,
    ]);
    const cleanAnnouncementId = parseRequiredString(announcementId, 'announcementId');

    const authoritative = await getMyAnnouncementById(cleanAnnouncementId, cleanTenantId, actor);
    if (authoritative.status !== 'DRAFT') {
        throw new ApiError(
            `Lifecycle conflict: Only DRAFT announcements can be permanently deleted (current status: ${authoritative.status}).`,
            409
        );
    }
    if (!authoritative.canDelete) {
        throw new ApiError(
            authoritative.lockReason ||
                'Forbidden: Deletion is not permitted for this announcement.',
            403
        );
    }

    try {
        const response = await apiClient.delete<unknown>(
            API_ENDPOINTS.LMS.ANNOUNCEMENT_BY_ID(cleanAnnouncementId)
        );
        const payload = response.data;
        if (isPlainObject(payload)) {
            assertNoExposedRestrictedFields(payload, 'Delete draft announcement');
            if (payload.tenantId !== undefined && payload.tenantId !== null) {
                const responseTenantId = parseRequiredString(
                    payload.tenantId,
                    'deleteAnnouncement.tenantId'
                );
                assertMatchingTenantId(
                    responseTenantId,
                    cleanTenantId,
                    'delete draft announcement'
                );
            }
            const responseTeacherId = parseOptionalNullableString(
                payload.authorizedTeacherId ?? payload.teacherId,
                'deleteAnnouncement.authorizedTeacherId'
            );
            if (responseTeacherId) {
                assertMatchingTeacherOwnership(
                    responseTeacherId,
                    teacherId,
                    'delete draft announcement'
                );
            }
            if (payload.deletedId !== undefined && payload.deletedId !== null) {
                const deletedId = parseRequiredString(
                    payload.deletedId,
                    'deleteAnnouncement.deletedId'
                );
                if (deletedId !== cleanAnnouncementId) {
                    throw new ApiError(
                        'Security violation: Deleted announcement ID mismatch.',
                        502
                    );
                }
            }
        }
        return { deletedId: cleanAnnouncementId };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}
