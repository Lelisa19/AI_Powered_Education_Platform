import { apiClient } from '../../../services/api/api-client';
import { API_ENDPOINTS } from '../../../services/api/api-endpoints';
import { ApiError, normalizeApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import type { AuthenticatedUser } from '../../../types/auth';
import { hasRole } from '../../../utils/authorization';
import type { AcademicCalendarStatus } from '../../academic/types/academic-structure.types';
import { isAcademicBackendUnavailableError } from '../../academic/services/academic-structure-service';
import type { OfferingLifecycleStatus, ProgramType } from '../../programs-courses/types/programs-courses.types';
import type {
    StudentAccountStatus,
    StudentRegistrationSource,
} from '../../students/types/student-management.types';
import {
    FINANCE_LIMITS,
    STUDENT_PORTAL_LIMITS,
    TEACHER_PORTAL_LIMITS,
    hasDisallowedAnnouncementControlChars,
    isAcademicCalendarStatus,
    isEnrollmentLifecycleStatus,
    isEnrollmentType,
    isFeeAssignmentStatus,
    isFeeCategory,
    isOfferingLifecycleStatus,
    isPaymentMethod,
    isPaymentStatus,
    isStudentAccountStatus,
    isStudentRegistrationSource,
    isStudentAssessmentVisibleStatus,
    isStudentAssignmentVisibleStatus,
    isTeacherAssessmentKind,
    isTeacherAssignmentScope,
    isTeacherAttendanceStatus,
    isTeacherProgramType,
    isTeacherScoreEntryStatus,
    isTeacherSubmissionStatus,
    isValidMinorUnitsAmount,
    isValidPositiveMinorUnitsAmount,
    isValidIsoDate,
    isValidStudentAssessmentMaxScore,
    isValidStudentAssessmentScore,
    isValidStudentAssignmentScore,
    isValidStudentIsoTimestamp,
    isValidTeacherCalendarDate,
    normalizeStudentFinanceCurrency,
    sumSafeMinorUnits,
    toScoreHundredths,
    validatePlainTextSubmissionInput,
    validateStudentAssessmentQueryFilters,
    validateStudentPaymentQueryFilters,
    validateSubmissionIdempotencyKey,
} from '../schemas/student-portal-schema';
import type {
    ListStudentAnnouncementsQuery,
    ListStudentAssessmentsQuery,
    ListStudentAssignmentsQuery,
    ListStudentAttendanceQuery,
    ListStudentCoursesQuery,
    ListStudentEnrollmentsQuery,
    ListStudentFinancialPaymentsResponse,
    ListStudentPaymentsQuery,
    StudentAnnouncementListResponse,
    StudentAssessmentListResponse,
    StudentAssessmentSummary,
    StudentAssignedFeeSummary,
    StudentAssignmentListResponse,
    StudentAssignmentSummary,
    StudentAttendanceHistoryResponse,
    StudentAttendanceRecordSummary,
    StudentCourseListResponse,
    StudentDashboardOverview,
    StudentEnrolledCourseOffering,
    StudentEnrollmentListResponse,
    StudentFinanceOverviewResponse,
    StudentFinancialPaymentSummary,
    StudentPlainTextSubmission,
    StudentPublishedAnnouncementSummary,
    StudentPublishedAssessmentResult,
    StudentReadOnlyBalanceSummary,
    StudentSectionTransferEvent,
    StudentSelfEnrollmentHistoryResponse,
    StudentSelfEnrollmentSummary,
    StudentSelfProfileSummary,
    SubmitPlainTextAssignmentOptions,
    SubmitPlainTextAssignmentRequest,
} from '../types/student-portal.types';

/**
 * Student Portal API Service Foundation (Step 7.10 — awaiting backend `/student/*` endpoints).
 *
 * SECURITY BOUNDARY NOTICE:
 * All checks in this file (session validation, role checks, tenant checks, Student account-status checks,
 * active enrollment verification, unpublished-result rejection, and forbidden-field filtering) are frontend
 * contract guards only and are NOT an authoritative security boundary.
 *
 * The future backend API MUST independently validate on every request:
 * - Verified authenticated session and tenant isolation via PostgreSQL Row-Level Security (RLS).
 * - Canonical `STUDENT` role + `ACTIVE` account status + eligible `ACTIVE` enrollment membership for LMS APIs.
 * - Strict server-side derivation of `studentId` and `tenantId` from the session (never client payloads).
 * - Server-side redaction of internal Admin/Teacher/Accountant metadata, DRAFT records, and unpublished scores.
 */

export const isStudentPortalBackendUnavailableError = isAcademicBackendUnavailableError;
export const STUDENT_LEARNING_CONTEXT_MAX_PAGES = 10;
const STUDENT_LEARNING_CONTEXT_PAGE_LIMIT = 50;

/**
 * Keys that must NEVER appear inside Student Portal API responses
 * (covers credentials, storage paths, Admin notes, Accountant decision notes, and Teacher authoring fields).
 */
const FORBIDDEN_STUDENT_PORTAL_KEYS = [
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
    'evidenceReference',
    'notes',
    'adminNotes',
    'internalNotes',
    'decisionNote',
    'approvedBy',
    'reviewedBy',
    'rejectedBy',
    'teacherAssignmentId',
    'instructorTeacherAssignmentId',
    'isEditable',
    'canPublish',
    'canArchive',
    'canDelete',
    'canPublishResults',
    'canGrade',
    'participantCount',
    'scoredCount',
    'ungradedCount',
    'absentCount',
    'exemptCount',
] as const;

const FORBIDDEN_STUDENT_ADMIN_AUDIT_KEYS = [
    'approvedAt',
    'rejectedAt',
    'rejectionReason',
    'suspendedReason',
    'createdBy',
    'updatedBy',
] as const;

export function formatStudentPortalOperationError(
    error: unknown,
    fallbackMessage: string
): string {
    const normalized = normalizeApiError(error);
    if (normalized.message && normalized.message.trim() !== '') {
        return normalized.message;
    }
    return fallbackMessage;
}

export function isStudentPortalSecurityOrContractError(error: unknown): boolean {
    if (!(error instanceof ApiError)) return false;
    return error.statusCode === 502 || /Security violation|Contract violation/i.test(error.message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNoForbiddenStudentFields(obj: Record<string, unknown>, context: string): void {
    for (const key of FORBIDDEN_STUDENT_PORTAL_KEYS) {
        if (key in obj && obj[key] !== undefined && obj[key] !== null) {
            throw new ApiError(
                `Security violation: ${context} response exposed restricted internal or staff metadata ('${key}').`,
                502
            );
        }
    }
}

function assertNoForbiddenAdminAuditFields(obj: Record<string, unknown>, context: string): void {
    for (const key of FORBIDDEN_STUDENT_ADMIN_AUDIT_KEYS) {
        if (key in obj && obj[key] !== undefined && obj[key] !== null) {
            throw new ApiError(
                `Security violation: ${context} response exposed internal administrative decision metadata ('${key}').`,
                502
            );
        }
    }
}

function assertStudentPortalSession(
    actor: AuthenticatedUser | null,
    expectedTenantId: string | null | undefined
): { cleanTenantId: string; studentId: string; status: StudentAccountStatus } {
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

    if (!hasRole(actor, 'STUDENT')) {
        throw new ApiError(
            'Forbidden: STUDENT role is required for Student Portal access.',
            403
        );
    }

    const cleanStudentId = typeof actor.id === 'string' ? actor.id.trim() : '';
    if (!cleanStudentId) {
        throw new ApiError('Forbidden: Valid authenticated student identity is required.', 403);
    }

    // Fail closed if Student account status is missing or invalid (never infer ACTIVE).
    if (!isStudentAccountStatus(actor.status)) {
        throw new ApiError(
            'Forbidden: Verified Student account status is missing or invalid.',
            403
        );
    }

    if (actor.status === 'PENDING_ACTIVATION' || actor.status === 'PENDING_APPROVAL') {
        throw new ApiError(
            'Forbidden: Pending Student accounts cannot access protected learning, profile, enrollment, or financial endpoints.',
            403
        );
    }

    if (actor.status !== 'ACTIVE') {
        throw new ApiError(
            `Forbidden: Student Portal resources are unavailable while account status is ${actor.status}.`,
            403
        );
    }

    return {
        cleanTenantId: actor.tenantId.trim(),
        studentId: cleanStudentId,
        status: actor.status,
    };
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

function assertMatchingStudentOwnership(
    actualStudentId: string,
    expectedStudentId: string,
    contextLabel: string
): void {
    if (actualStudentId !== expectedStudentId) {
        throw new ApiError(
            `Security violation: ${contextLabel} does not belong to the authenticated student.`,
            502
        );
    }
}

function assertUniqueRecordIds(ids: readonly string[], contextLabel: string): void {
    const seen = new Set<string>();
    for (const id of ids) {
        if (seen.has(id)) {
            throw new ApiError(
                `Contract violation: Duplicate ${contextLabel} identifier '${id}' detected.`,
                502
            );
        }
        seen.add(id);
    }
}

function parseRequiredString(value: unknown, fieldName: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new ApiError(`Invalid backend student portal payload: missing '${fieldName}'.`, 502);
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
            `Invalid backend student portal payload: '${fieldName}' must be string or null.`,
            502
        );
    }
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
}

function parseRequiredBoolean(value: unknown, fieldName: string): boolean {
    if (typeof value !== 'boolean') {
        throw new ApiError(
            `Invalid backend student portal payload: '${fieldName}' must be a strict boolean.`,
            502
        );
    }
    return value;
}

function parseOptionalStrictBoolean(
    value: unknown,
    fieldName: string,
    fallback = false
): boolean {
    if (value === undefined) return fallback;
    if (typeof value !== 'boolean') {
        throw new ApiError(
            `Invalid backend student portal payload: '${fieldName}' must be boolean.`,
            502
        );
    }
    return value;
}

function parseRequiredIsoTimestamp(value: unknown, fieldName: string): string {
    const clean = parseRequiredString(value, fieldName);
    if (!isValidStudentIsoTimestamp(clean)) {
        throw new ApiError(
            `Invalid backend student portal payload: '${fieldName}' is not a valid ISO timestamp.`,
            502
        );
    }
    return clean;
}

function parseOptionalIsoTimestamp(
    value: unknown,
    fieldName: string
): string | null | undefined {
    const clean = parseOptionalNullableString(value, fieldName);
    if (clean === undefined || clean === null) return clean;
    if (!isValidStudentIsoTimestamp(clean)) {
        throw new ApiError(
            `Invalid backend student portal payload: '${fieldName}' is not a valid ISO timestamp.`,
            502
        );
    }
    return clean;
}

function parseOptionalCalendarDate(
    value: unknown,
    fieldName: string
): string | null | undefined {
    const clean = parseOptionalNullableString(value, fieldName);
    if (clean === undefined || clean === null) return clean;
    if (!isValidIsoDate(clean) || !isValidTeacherCalendarDate(clean)) {
        throw new ApiError(
            `Invalid backend student portal payload: '${fieldName}' must be YYYY-MM-DD.`,
            502
        );
    }
    return clean;
}

function parseRequiredCalendarDate(value: unknown, fieldName: string): string {
    const clean = parseRequiredString(value, fieldName);
    if (!isValidIsoDate(clean) || !isValidTeacherCalendarDate(clean)) {
        throw new ApiError(
            `Invalid backend student portal payload: '${fieldName}' must be YYYY-MM-DD.`,
            502
        );
    }
    return clean;
}

function parseOptionalCalendarStatus(
    value: unknown,
    fieldName: string
): AcademicCalendarStatus | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (!isAcademicCalendarStatus(value)) {
        throw new ApiError(
            `Invalid backend student portal payload: unrecognized '${fieldName}'.`,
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
            `Invalid backend student portal payload: unrecognized '${fieldName}'.`,
            502
        );
    }
    return value;
}

function parseOptionalNonNegativeInt(value: unknown, fieldName: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw new ApiError(
            `Invalid backend student portal payload: '${fieldName}' must be a non-negative integer.`,
            502
        );
    }
    return value;
}

function parseOptionalNullableNonNegativeInt(
    value: unknown,
    fieldName: string
): number | null | undefined {
    if (value === undefined || value === null) return value;
    return parseOptionalNonNegativeInt(value, fieldName);
}

function parsePaginationMeta(
    raw: unknown,
    fallbackTotal: number,
    fallbackPage = 1,
    fallbackLimit = 20
): PaginationMeta | undefined {
    if (!isPlainObject(raw)) return undefined;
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
        typeof raw.totalPages === 'number' && Number.isInteger(raw.totalPages) && raw.totalPages >= 1
            ? raw.totalPages
            : Math.max(1, Math.ceil(total / limit));
    return { page, limit, total, totalPages };
}

function parseStrictContextPaginationMeta(
    rawPagination: unknown,
    expectedPage: number,
    requestedLimit: number,
    itemCount: number,
    contextLabel: string
): PaginationMeta {
    if (rawPagination === undefined || rawPagination === null) {
        throw new ApiError(
            `Contract violation: ${contextLabel} omitted required pagination metadata; completeness cannot be verified.`,
            502
        );
    }
    if (!isPlainObject(rawPagination)) {
        throw new ApiError(
            `Contract violation: ${contextLabel} returned invalid pagination metadata.`,
            502
        );
    }

    const { page, limit, total, totalPages } = rawPagination;
    if (
        typeof page !== 'number' ||
        !Number.isSafeInteger(page) ||
        page < 1 ||
        page !== expectedPage
    ) {
        throw new ApiError(
            `Contract violation: ${contextLabel} returned inconsistent pagination page metadata.`,
            502
        );
    }
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) {
        throw new ApiError(
            `Contract violation: ${contextLabel} returned invalid pagination limit metadata.`,
            502
        );
    }
    if (limit > requestedLimit) {
        throw new ApiError(
            `Contract violation: ${contextLabel} returned pagination limit (${limit}) exceeding requested limit (${requestedLimit}).`,
            502
        );
    }
    if (expectedPage > 1 && limit !== requestedLimit) {
        throw new ApiError(
            `Contract violation: ${contextLabel} pagination limit changed unexpectedly from ${requestedLimit} to ${limit}.`,
            502
        );
    }
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) {
        throw new ApiError(
            `Contract violation: ${contextLabel} returned invalid pagination total metadata.`,
            502
        );
    }
    if (typeof totalPages !== 'number' || !Number.isSafeInteger(totalPages) || totalPages < 1) {
        throw new ApiError(
            `Contract violation: ${contextLabel} returned invalid pagination totalPages metadata.`,
            502
        );
    }
    if (page > totalPages) {
        throw new ApiError(
            `Contract violation: ${contextLabel} pagination page (${page}) exceeds totalPages (${totalPages}).`,
            502
        );
    }
    if (itemCount > limit || itemCount > total) {
        throw new ApiError(
            `Contract violation: ${contextLabel} returned more records (${itemCount}) than permitted by pagination metadata.`,
            502
        );
    }
    const expectedTotalPagesFromTotal = Math.max(1, Math.ceil(total / limit));
    if (totalPages !== expectedTotalPagesFromTotal) {
        throw new ApiError(
            `Contract violation: ${contextLabel} pagination totalPages (${totalPages}) is inconsistent with total (${total}) and limit (${limit}).`,
            502
        );
    }
    if (page < totalPages && itemCount === 0) {
        throw new ApiError(
            `Contract violation: ${contextLabel} returned an empty page while additional pages remain.`,
            502
        );
    }
    return { page, limit, total, totalPages };
}

async function collectBoundedContextPages<TItem>(
    contextLabel: string,
    getItemId: (item: TItem) => string,
    fetchPage: (page: number, limit: number) => Promise<{
        items: TItem[];
        pagination: PaginationMeta;
    }>,
    signal?: AbortSignal
): Promise<TItem[]> {
    const aggregated: TItem[] = [];
    const seenIds = new Set<string>();
    let currentPage = 1;
    let requestLimit = STUDENT_LEARNING_CONTEXT_PAGE_LIMIT;
    let expectedTotalPages: number | undefined;
    let expectedTotal: number | undefined;

    while (currentPage <= STUDENT_LEARNING_CONTEXT_MAX_PAGES) {
        if (signal?.aborted) {
            throw new ApiError('Request was cancelled', undefined, undefined, false, true);
        }

        const response = await fetchPage(currentPage, requestLimit);

        if (signal?.aborted) {
            throw new ApiError('Request was cancelled', undefined, undefined, false, true);
        }

        if (response.items.length === 0 && aggregated.length > 0) {
            throw new ApiError(
                `Contract violation: ${contextLabel} returned an empty subsequent page (${currentPage}).`,
                502
            );
        }

        for (const item of response.items) {
            const id = getItemId(item);
            if (seenIds.has(id)) {
                throw new ApiError(
                    `Contract violation: Repeated or duplicate ${contextLabel} identifier '${id}' detected across paginated context pages.`,
                    502
                );
            }
            seenIds.add(id);
            aggregated.push(item);
        }

        const pagination = response.pagination;

        if (expectedTotalPages === undefined) {
            expectedTotalPages = pagination.totalPages;
            expectedTotal = pagination.total;
            requestLimit = pagination.limit;
        } else {
            if (pagination.totalPages !== expectedTotalPages) {
                throw new ApiError(
                    `Contract violation: ${contextLabel} pagination totalPages changed unexpectedly from ${expectedTotalPages} to ${pagination.totalPages}.`,
                    502
                );
            }
            if (pagination.total !== expectedTotal) {
                throw new ApiError(
                    `Contract violation: ${contextLabel} pagination total changed unexpectedly from ${expectedTotal} to ${pagination.total}.`,
                    502
                );
            }
        }

        if (expectedTotalPages > STUDENT_LEARNING_CONTEXT_MAX_PAGES) {
            throw new ApiError(
                `Service unavailable: ${contextLabel} exceeds maximum bounded page limit (${STUDENT_LEARNING_CONTEXT_MAX_PAGES}).`,
                503
            );
        }

        if (pagination.page >= expectedTotalPages) {
            if (aggregated.length !== expectedTotal) {
                throw new ApiError(
                    `Contract violation: ${contextLabel} aggregated count (${aggregated.length}) does not match reported pagination total (${expectedTotal}).`,
                    502
                );
            }
            return aggregated;
        }

        currentPage += 1;
    }

    throw new ApiError(
        `Service unavailable: ${contextLabel} exceeded maximum bounded page limit (${STUDENT_LEARNING_CONTEXT_MAX_PAGES}).`,
        503
    );
}

function assertEnvelopeHeader(
    payload: Record<string, unknown>,
    expectedTenantId: string,
    expectedStudentId: string,
    contextLabel: string
): void {
    assertNoForbiddenStudentFields(payload, contextLabel);

    if (payload.tenantId !== undefined && payload.tenantId !== null) {
        const resTenantId = parseRequiredString(payload.tenantId, `${contextLabel}.tenantId`);
        assertMatchingTenantId(resTenantId, expectedTenantId, contextLabel);
    }

    const resStudentId = parseOptionalNullableString(
        payload.studentId,
        `${contextLabel}.studentId`
    );
    if (resStudentId) {
        assertMatchingStudentOwnership(resStudentId, expectedStudentId, contextLabel);
    }
}

function rethrowNormalizedApiError(error: unknown): never {
    if (error instanceof ApiError) {
        throw error;
    }
    throw normalizeApiError(error);
}

// ==================== Runtime Parsers ====================

function parseStudentSelfProfileSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedStudentId: string
): StudentSelfProfileSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend student profile payload.', 502);
    }
    assertNoForbiddenStudentFields(raw, 'Student profile');
    assertNoForbiddenAdminAuditFields(raw, 'Student profile');

    const id = parseRequiredString(raw.id, 'profile.id');
    assertMatchingStudentOwnership(id, expectedStudentId, 'student profile');

    const tenantId = parseRequiredString(raw.tenantId, 'profile.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'student profile');

    if (!isStudentAccountStatus(raw.status) || raw.status !== 'ACTIVE') {
        throw new ApiError(
            'Security violation: Student profile returned non-ACTIVE or invalid account status.',
            502
        );
    }

    let registrationSource: StudentRegistrationSource | null | undefined;
    if (raw.registrationSource !== undefined && raw.registrationSource !== null) {
        if (!isStudentRegistrationSource(raw.registrationSource)) {
            throw new ApiError('Invalid backend student profile registrationSource.', 502);
        }
        registrationSource = raw.registrationSource;
    } else {
        registrationSource = raw.registrationSource ?? null;
    }

    return {
        id,
        tenantId,
        firstName: parseRequiredString(raw.firstName, 'profile.firstName'),
        lastName: parseRequiredString(raw.lastName, 'profile.lastName'),
        email: parseRequiredString(raw.email, 'profile.email'),
        status: raw.status,
        schoolName: parseOptionalNullableString(raw.schoolName, 'profile.schoolName') ?? null,
        programName: parseOptionalNullableString(raw.programName, 'profile.programName') ?? null,
        academicClassName:
            parseOptionalNullableString(raw.academicClassName, 'profile.academicClassName') ?? null,
        sectionName: parseOptionalNullableString(raw.sectionName, 'profile.sectionName') ?? null,
        registrationSource,
        studentCode: parseOptionalNullableString(raw.studentCode, 'profile.studentCode') ?? null,
        phone: parseOptionalNullableString(raw.phone, 'profile.phone') ?? null,
        dateOfBirth: parseOptionalCalendarDate(raw.dateOfBirth, 'profile.dateOfBirth') ?? null,
        gender: parseOptionalNullableString(raw.gender, 'profile.gender') ?? null,
        address: parseOptionalNullableString(raw.address, 'profile.address') ?? null,
        emergencyContactName:
            parseOptionalNullableString(raw.emergencyContactName, 'profile.emergencyContactName') ??
            null,
        emergencyContactPhone:
            parseOptionalNullableString(
                raw.emergencyContactPhone,
                'profile.emergencyContactPhone'
            ) ?? null,
        emergencyContactRelation:
            parseOptionalNullableString(
                raw.emergencyContactRelation,
                'profile.emergencyContactRelation'
            ) ?? null,
        activatedAt: parseOptionalIsoTimestamp(raw.activatedAt, 'profile.activatedAt') ?? null,
        updatedAt: parseOptionalIsoTimestamp(raw.updatedAt, 'profile.updatedAt') ?? null,
    };
}

function parseStudentSelfEnrollmentSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedStudentId: string
): StudentSelfEnrollmentSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend student enrollment payload.', 502);
    }
    assertNoForbiddenStudentFields(raw, 'Student enrollment');
    assertNoForbiddenAdminAuditFields(raw, 'Student enrollment');

    const id = parseRequiredString(raw.id, 'enrollment.id');
    const tenantId = parseRequiredString(raw.tenantId, 'enrollment.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'student enrollment');

    const studentId = parseRequiredString(raw.studentId, 'enrollment.studentId');
    assertMatchingStudentOwnership(studentId, expectedStudentId, 'student enrollment');

    if (!isEnrollmentType(raw.enrollmentType)) {
        throw new ApiError('Invalid backend student enrollment: unrecognized enrollmentType.', 502);
    }
    if (!isEnrollmentLifecycleStatus(raw.status)) {
        throw new ApiError('Invalid backend student enrollment: unrecognized status.', 502);
    }

    let programType: ProgramType | null | undefined;
    if (raw.programType !== undefined && raw.programType !== null) {
        if (!isTeacherProgramType(raw.programType)) {
            throw new ApiError('Invalid backend student enrollment: unrecognized programType.', 502);
        }
        programType = raw.programType;
    } else {
        programType = raw.programType ?? null;
    }

    return {
        id,
        tenantId,
        studentId,
        enrollmentType: raw.enrollmentType,
        status: raw.status,
        programId: parseOptionalNullableString(raw.programId, 'enrollment.programId') ?? null,
        programName: parseOptionalNullableString(raw.programName, 'enrollment.programName') ?? null,
        programCode: parseOptionalNullableString(raw.programCode, 'enrollment.programCode') ?? null,
        programType,
        courseId: parseOptionalNullableString(raw.courseId, 'enrollment.courseId') ?? null,
        courseTitle: parseOptionalNullableString(raw.courseTitle, 'enrollment.courseTitle') ?? null,
        courseCode: parseOptionalNullableString(raw.courseCode, 'enrollment.courseCode') ?? null,
        academicYearId:
            parseOptionalNullableString(raw.academicYearId, 'enrollment.academicYearId') ?? null,
        academicYearName:
            parseOptionalNullableString(raw.academicYearName, 'enrollment.academicYearName') ?? null,
        academicYearStatus: parseOptionalCalendarStatus(
            raw.academicYearStatus,
            'enrollment.academicYearStatus'
        ),
        termId: parseOptionalNullableString(raw.termId, 'enrollment.termId') ?? null,
        termName: parseOptionalNullableString(raw.termName, 'enrollment.termName') ?? null,
        termStatus: parseOptionalCalendarStatus(raw.termStatus, 'enrollment.termStatus'),
        academicClassId:
            parseOptionalNullableString(raw.academicClassId, 'enrollment.academicClassId') ?? null,
        academicClassName:
            parseOptionalNullableString(raw.academicClassName, 'enrollment.academicClassName') ??
            null,
        sectionId: parseOptionalNullableString(raw.sectionId, 'enrollment.sectionId') ?? null,
        sectionName: parseOptionalNullableString(raw.sectionName, 'enrollment.sectionName') ?? null,
        enrolledAt: parseOptionalIsoTimestamp(raw.enrolledAt, 'enrollment.enrolledAt') ?? null,
        completedAt: parseOptionalIsoTimestamp(raw.completedAt, 'enrollment.completedAt') ?? null,
        replacesEnrollmentId:
            parseOptionalNullableString(
                raw.replacesEnrollmentId,
                'enrollment.replacesEnrollmentId'
            ) ?? null,
    };
}

function parseStudentSectionTransferEvent(
    raw: unknown,
    expectedTenantId: string,
    expectedStudentId: string,
    expectedEnrollmentId: string
): StudentSectionTransferEvent {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend section transfer history payload.', 502);
    }
    assertNoForbiddenStudentFields(raw, 'Section transfer history');
    assertNoForbiddenAdminAuditFields(raw, 'Section transfer history');

    const id = parseRequiredString(raw.id, 'transfer.id');
    const tenantId = parseRequiredString(raw.tenantId, 'transfer.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'section transfer');

    const studentId = parseRequiredString(raw.studentId, 'transfer.studentId');
    assertMatchingStudentOwnership(studentId, expectedStudentId, 'section transfer');

    const enrollmentId = parseRequiredString(raw.enrollmentId, 'transfer.enrollmentId');
    if (enrollmentId !== expectedEnrollmentId) {
        throw new ApiError('Security violation: Section transfer enrollmentId mismatch.', 502);
    }

    return {
        id,
        tenantId,
        enrollmentId,
        studentId,
        fromSectionName:
            parseOptionalNullableString(raw.fromSectionName, 'transfer.fromSectionName') ?? null,
        toSectionName: parseRequiredString(raw.toSectionName, 'transfer.toSectionName'),
        transferredAt: parseRequiredIsoTimestamp(raw.transferredAt, 'transfer.transferredAt'),
    };
}

function parseStudentEnrolledCourseOffering(
    raw: unknown,
    expectedTenantId: string,
    expectedStudentId: string,
    activeEnrollmentMap: ReadonlyMap<string, StudentSelfEnrollmentSummary>
): StudentEnrolledCourseOffering {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend student course offering payload.', 502);
    }
    assertNoForbiddenStudentFields(raw, 'Student course offering');
    assertNoForbiddenAdminAuditFields(raw, 'Student course offering');

    // Strictly require canonical offeringId (never equate teacherAssignmentId to offeringId).
    const offeringId = parseRequiredString(raw.offeringId, 'course.offeringId');
    const tenantId = parseRequiredString(raw.tenantId, 'course.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'student course offering');

    const payloadStudentId = parseOptionalNullableString(raw.studentId, 'course.studentId');
    if (payloadStudentId) {
        assertMatchingStudentOwnership(payloadStudentId, expectedStudentId, 'student course offering');
    }

    const enrollmentId = parseRequiredString(raw.enrollmentId, 'course.enrollmentId');
    const matchedEnrollment = activeEnrollmentMap.get(enrollmentId);
    if (!matchedEnrollment || matchedEnrollment.status !== 'ACTIVE') {
        throw new ApiError(
            'Security violation: Course offering references an inactive or non-owned enrollment.',
            502
        );
    }

    if (!isEnrollmentType(raw.enrollmentType)) {
        throw new ApiError('Invalid backend student course: unrecognized enrollmentType.', 502);
    }
    if (raw.enrollmentType !== matchedEnrollment.enrollmentType) {
        throw new ApiError(
            'Security violation: Course offering enrollmentType conflicts with the associated enrollment.',
            502
        );
    }
    if (!isEnrollmentLifecycleStatus(raw.enrollmentStatus) || raw.enrollmentStatus !== 'ACTIVE') {
        throw new ApiError(
            'Security violation: Student course learning access requires an ACTIVE enrollment.',
            502
        );
    }
    if (!isTeacherAssignmentScope(raw.scope)) {
        throw new ApiError('Invalid backend student course: unrecognized scope.', 502);
    }

    const courseId = parseRequiredString(raw.courseId, 'course.courseId');

    const programType =
        raw.programType === undefined || raw.programType === null
            ? null
            : isTeacherProgramType(raw.programType)
              ? raw.programType
              : (() => {
                    throw new ApiError(
                        'Invalid backend student course: unrecognized programType.',
                        502
                    );
                })();

    const programId = parseOptionalNullableString(raw.programId, 'course.programId') ?? null;
    const academicYearId =
        parseOptionalNullableString(raw.academicYearId, 'course.academicYearId') ?? null;

    if (
        matchedEnrollment.enrollmentType === 'GRADE_BASED_PROGRAM' ||
        matchedEnrollment.enrollmentType === 'SKILL_BASED_PROGRAM'
    ) {
        if (raw.scope !== 'PROGRAM_COURSE') {
            throw new ApiError(
                'Contract violation: Program enrollment offering must use PROGRAM_COURSE scope.',
                502
            );
        }
        if (!programId || programId !== matchedEnrollment.programId) {
            throw new ApiError(
                'Security violation: Course offering programId does not match the student enrollment program.',
                502
            );
        }
        if (
            matchedEnrollment.programType &&
            programType &&
            programType !== matchedEnrollment.programType
        ) {
            throw new ApiError(
                'Contract violation: Course offering programType conflicts with enrollment programType.',
                502
            );
        }
        if (
            matchedEnrollment.academicYearId &&
            academicYearId &&
            academicYearId !== matchedEnrollment.academicYearId
        ) {
            throw new ApiError(
                'Security violation: Course offering academicYearId conflicts with the student enrollment period.',
                502
            );
        }
    } else {
        if (raw.scope !== 'STANDALONE_COURSE') {
            throw new ApiError(
                'Contract violation: Standalone course enrollment offering must use STANDALONE_COURSE scope.',
                502
            );
        }
        if (programId) {
            throw new ApiError(
                'Contract violation: STANDALONE_COURSE must not bind a programId.',
                502
            );
        }
        if (matchedEnrollment.courseId && courseId !== matchedEnrollment.courseId) {
            throw new ApiError(
                'Security violation: Standalone course offering courseId does not match the student enrollment.',
                502
            );
        }
    }

    let instructorNames: string[] | undefined;
    if (raw.instructorNames !== undefined) {
        if (!Array.isArray(raw.instructorNames)) {
            throw new ApiError('Invalid backend student course: instructorNames must be array.', 502);
        }
        instructorNames = raw.instructorNames.map((name, idx) =>
            parseRequiredString(name, `course.instructorNames[${idx}]`)
        );
    }

    return {
        offeringId,
        tenantId,
        ...(payloadStudentId ? { studentId: payloadStudentId } : {}),
        enrollmentId,
        enrollmentType: raw.enrollmentType,
        enrollmentStatus: 'ACTIVE',
        scope: raw.scope,
        programType,
        programId,
        programName: parseOptionalNullableString(raw.programName, 'course.programName') ?? null,
        courseId,
        courseTitle: parseRequiredString(raw.courseTitle, 'course.courseTitle'),
        courseCode: parseOptionalNullableString(raw.courseCode, 'course.courseCode') ?? null,
        courseDescription:
            parseOptionalNullableString(raw.courseDescription, 'course.courseDescription') ?? null,
        courseStatus: parseOptionalOfferingStatus(raw.courseStatus, 'course.courseStatus'),
        academicClassName:
            parseOptionalNullableString(raw.academicClassName, 'course.academicClassName') ?? null,
        sectionName: parseOptionalNullableString(raw.sectionName, 'course.sectionName') ?? null,
        academicYearId,
        academicYearName:
            parseOptionalNullableString(raw.academicYearName, 'course.academicYearName') ?? null,
        academicYearStatus: parseOptionalCalendarStatus(
            raw.academicYearStatus,
            'course.academicYearStatus'
        ),
        termId: parseOptionalNullableString(raw.termId, 'course.termId') ?? null,
        termName: parseOptionalNullableString(raw.termName, 'course.termName') ?? null,
        termStatus: parseOptionalCalendarStatus(raw.termStatus, 'course.termStatus'),
        ...(instructorNames !== undefined ? { instructorNames } : {}),
    };
}

const STUDENT_ANNOUNCEMENT_TEXT_LIMITS = {
    SEARCH_MAX: 100,
    TITLE_MIN: 2,
    TITLE_MAX: 150,
    BODY_MIN: 1,
    BODY_MAX: 5000,
} as const;

const FORBIDDEN_STUDENT_ANNOUNCEMENT_KEYS = new Set<string>([
    'authorizedTeacherId',
    'instructorTeacherAssignmentId',
    'teacherAssignmentId',
    'createdByTeacherId',
    'createdByTeacherName',
    'publishedByTeacherId',
    'updatedByTeacherId',
    'updatedByTeacherName',
    'archivedAt',
    'archivedByTeacherId',
    'archivedByTeacherName',
    'supportsRevisionHistory',
    'isEditable',
    'canPublish',
    'canArchive',
    'canDelete',
    'lockReason',
    'revisionHistory',
    'revisions',
    'note',
    'notes',
]);

function assertNoForbiddenAnnouncementFields(
    raw: Record<string, unknown>,
    contextLabel: string
): void {
    for (const key of FORBIDDEN_STUDENT_ANNOUNCEMENT_KEYS) {
        if (Object.prototype.hasOwnProperty.call(raw, key) && raw[key] !== undefined) {
            throw new ApiError(
                `Security violation: ${contextLabel} exposed restricted announcement workflow or attribution field '${key}'.`,
                502
            );
        }
    }
}

function parseStudentPublishedAnnouncement(
    raw: unknown,
    expectedTenantId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    authorizedOfferingMap?: ReadonlyMap<string, StudentEnrolledCourseOffering>
): StudentPublishedAnnouncementSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend student announcement payload.', 502);
    }
    assertNoForbiddenStudentFields(raw, 'Student course announcement');
    assertNoForbiddenAdminAuditFields(raw, 'Student course announcement');
    assertNoForbiddenAnnouncementFields(raw, 'Student course announcement');

    const id = parseRequiredString(raw.id, 'announcement.id');
    const tenantId = parseRequiredString(raw.tenantId, 'announcement.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'student announcement');

    const offeringId = parseRequiredString(raw.offeringId, 'announcement.offeringId');
    if (!authorizedOfferingIds.has(offeringId)) {
        throw new ApiError(
            'Security violation: Course announcement does not belong to an active enrolled offering.',
            502
        );
    }

    const courseId = parseRequiredString(raw.courseId, 'announcement.courseId');
    const authorizedOffering = authorizedOfferingMap?.get(offeringId);
    if (authorizedOffering && authorizedOffering.courseId !== courseId) {
        throw new ApiError(
            'Security violation: Course announcement courseId does not match the student offering.',
            502
        );
    }

    if (raw.status !== 'PUBLISHED') {
        throw new ApiError(
            'Security violation: Student portal only permits PUBLISHED announcements.',
            502
        );
    }

    const title = parseRequiredString(raw.title, 'announcement.title');
    if (
        title.length < STUDENT_ANNOUNCEMENT_TEXT_LIMITS.TITLE_MIN ||
        title.length > STUDENT_ANNOUNCEMENT_TEXT_LIMITS.TITLE_MAX ||
        hasDisallowedAnnouncementControlChars(title) ||
        title.includes('\n') ||
        title.includes('\r')
    ) {
        throw new ApiError('Invalid backend student announcement title.', 502);
    }

    const body = parseRequiredString(raw.body, 'announcement.body');
    if (
        body.length < STUDENT_ANNOUNCEMENT_TEXT_LIMITS.BODY_MIN ||
        body.length > STUDENT_ANNOUNCEMENT_TEXT_LIMITS.BODY_MAX ||
        hasDisallowedAnnouncementControlChars(body)
    ) {
        throw new ApiError('Invalid backend student announcement body.', 502);
    }

    const publishedAt = parseRequiredIsoTimestamp(raw.publishedAt, 'announcement.publishedAt');
    const updatedAt = parseOptionalIsoTimestamp(raw.updatedAt, 'announcement.updatedAt') ?? null;
    if (updatedAt !== null && Date.parse(updatedAt) < Date.parse(publishedAt)) {
        throw new ApiError(
            'Contract violation: Announcement updatedAt cannot precede publishedAt.',
            502
        );
    }

    const programName = parseOptionalNullableString(raw.programName, 'announcement.programName');
    const academicClassName = parseOptionalNullableString(
        raw.academicClassName,
        'announcement.academicClassName'
    );
    const sectionName = parseOptionalNullableString(raw.sectionName, 'announcement.sectionName');
    const academicYearName = parseOptionalNullableString(
        raw.academicYearName,
        'announcement.academicYearName'
    );
    const termName = parseOptionalNullableString(raw.termName, 'announcement.termName');

    return {
        id,
        tenantId,
        offeringId,
        courseId,
        courseTitle: parseRequiredString(raw.courseTitle, 'announcement.courseTitle'),
        courseCode: parseOptionalNullableString(raw.courseCode, 'announcement.courseCode') ?? null,
        ...(programName !== undefined ? { programName } : {}),
        ...(academicClassName !== undefined ? { academicClassName } : {}),
        ...(sectionName !== undefined ? { sectionName } : {}),
        ...(academicYearName !== undefined ? { academicYearName } : {}),
        ...(termName !== undefined ? { termName } : {}),
        title,
        body,
        status: 'PUBLISHED',
        publishedAt,
        updatedAt,
        isEdited: parseOptionalStrictBoolean(raw.isEdited, 'announcement.isEdited', false),
        publishedByTeacherName:
            parseOptionalNullableString(
                raw.publishedByTeacherName,
                'announcement.publishedByTeacherName'
            ) ?? null,
    };
}

const FORBIDDEN_STUDENT_COURSEWORK_KEYS = new Set<string>([
    'teacherId',
    'teacherName',
    'createdByTeacherId',
    'createdByTeacherName',
    'updatedByTeacherId',
    'updatedByTeacherName',
    'teacherAssignmentId',
    'instructorTeacherAssignmentId',
    'submissionCount',
    'gradedCount',
    'studentName',
    'studentCode',
    'internalNotes',
    'teacherNotes',
    'gradingNotes',
    'privateNotes',
    'note',
    'notes',
    'adminNotes',
    'decisionNote',
    'submissions',
    'roster',
    'students',
]);

function assertNoForbiddenCourseworkFields(
    raw: Record<string, unknown>,
    contextLabel: string
): void {
    for (const key of FORBIDDEN_STUDENT_COURSEWORK_KEYS) {
        if (Object.prototype.hasOwnProperty.call(raw, key) && raw[key] !== undefined && raw[key] !== null) {
            throw new ApiError(
                `Security violation: ${contextLabel} exposed restricted teacher or peer-submission field '${key}'.`,
                502
            );
        }
    }
}

function parseOptionalStrictNullableBoolean(
    value: unknown,
    fieldName: string
): boolean | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'boolean') {
        throw new ApiError(
            `Invalid backend student portal payload: '${fieldName}' must be boolean or null.`,
            502
        );
    }
    return value;
}

function parseStudentAssignmentSummary(
    raw: unknown,
    expectedTenantId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    authorizedOfferingMap?: ReadonlyMap<string, StudentEnrolledCourseOffering>
): StudentAssignmentSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend student assignment payload.', 502);
    }
    assertNoForbiddenStudentFields(raw, 'Student assignment');
    assertNoForbiddenAdminAuditFields(raw, 'Student assignment');
    assertNoForbiddenCourseworkFields(raw, 'Student assignment');

    const id = parseRequiredString(raw.id, 'assignment.id');
    const tenantId = parseRequiredString(raw.tenantId, 'assignment.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'student assignment');

    const offeringId = parseRequiredString(raw.offeringId, 'assignment.offeringId');
    if (!authorizedOfferingIds.has(offeringId)) {
        throw new ApiError(
            'Security violation: Assignment does not belong to an active enrolled offering.',
            502
        );
    }

    const courseId = parseRequiredString(raw.courseId, 'assignment.courseId');
    const authorizedOffering = authorizedOfferingMap?.get(offeringId);
    if (authorizedOffering && authorizedOffering.courseId !== courseId) {
        throw new ApiError(
            'Security violation: Assignment courseId does not match the student offering.',
            502
        );
    }

    if (!isStudentAssignmentVisibleStatus(raw.status)) {
        throw new ApiError(
            'Security violation: Student assignments must not include DRAFT assignments.',
            502
        );
    }

    const title = parseRequiredString(raw.title, 'assignment.title');
    if (
        title.length < TEACHER_PORTAL_LIMITS.TITLE_MIN ||
        title.length > TEACHER_PORTAL_LIMITS.TITLE_MAX ||
        hasDisallowedAnnouncementControlChars(title) ||
        title.includes('\n') ||
        title.includes('\r')
    ) {
        throw new ApiError('Invalid backend student assignment title.', 502);
    }

    const description =
        parseOptionalNullableString(raw.description, 'assignment.description') ?? null;
    if (
        description !== null &&
        (description.length > TEACHER_PORTAL_LIMITS.DESCRIPTION_MAX ||
            hasDisallowedAnnouncementControlChars(description))
    ) {
        throw new ApiError('Invalid backend student assignment description.', 502);
    }

    let submissionStatus = null;
    if (raw.submissionStatus !== undefined && raw.submissionStatus !== null) {
        if (!isTeacherSubmissionStatus(raw.submissionStatus)) {
            throw new ApiError('Invalid backend student assignment submissionStatus.', 502);
        }
        submissionStatus = raw.submissionStatus;
    }

    let maxScore: number | null = null;
    if (raw.maxScore !== undefined && raw.maxScore !== null) {
        if (
            typeof raw.maxScore !== 'number' ||
            !Number.isFinite(raw.maxScore) ||
            raw.maxScore <= 0 ||
            !isValidStudentAssignmentScore(raw.maxScore, TEACHER_PORTAL_LIMITS.SCORE_MAX)
        ) {
            throw new ApiError('Invalid backend student assignment maxScore.', 502);
        }
        maxScore = raw.maxScore;
    }

    const isGradePublished = parseOptionalStrictNullableBoolean(
        raw.isGradePublished,
        'assignment.isGradePublished'
    );

    if (
        isGradePublished === true &&
        submissionStatus !== null &&
        submissionStatus !== 'GRADED' &&
        submissionStatus !== 'RETURNED'
    ) {
        throw new ApiError(
            'Contract violation: Student assignment grade publication reported for ungraded submission status.',
            502
        );
    }

    let score: number | null = null;
    if (raw.score !== undefined && raw.score !== null) {
        if (isGradePublished !== true) {
            throw new ApiError(
                'Security violation: Assignment score cannot be exposed without explicit grade publication.',
                502
            );
        }
        if (submissionStatus !== 'GRADED' && submissionStatus !== 'RETURNED') {
            throw new ApiError(
                'Security violation: Assignment score exposed for non-graded submission status.',
                502
            );
        }
        if (!isValidStudentAssignmentScore(raw.score, maxScore)) {
            throw new ApiError('Invalid backend student assignment score.', 502);
        }
        score = raw.score;
    }

    const programName = parseOptionalNullableString(raw.programName, 'assignment.programName');
    const academicClassName = parseOptionalNullableString(
        raw.academicClassName,
        'assignment.academicClassName'
    );
    const sectionName = parseOptionalNullableString(raw.sectionName, 'assignment.sectionName');
    const academicYearName = parseOptionalNullableString(
        raw.academicYearName,
        'assignment.academicYearName'
    );
    const termName = parseOptionalNullableString(raw.termName, 'assignment.termName');
    const schoolTimezone = parseOptionalNullableString(
        raw.schoolTimezone,
        'assignment.schoolTimezone'
    );
    const canSubmit = parseOptionalStrictNullableBoolean(raw.canSubmit, 'assignment.canSubmit');
    const canResubmit = parseOptionalStrictNullableBoolean(
        raw.canResubmit,
        'assignment.canResubmit'
    );
    const isPastDue = parseOptionalStrictNullableBoolean(raw.isPastDue, 'assignment.isPastDue');
    const lockReason = parseOptionalNullableString(raw.lockReason, 'assignment.lockReason');
    if (lockReason && hasDisallowedAnnouncementControlChars(lockReason)) {
        throw new ApiError('Invalid backend student assignment lockReason.', 502);
    }

    return {
        id,
        tenantId,
        offeringId,
        courseId,
        courseTitle: parseRequiredString(raw.courseTitle, 'assignment.courseTitle'),
        courseCode: parseOptionalNullableString(raw.courseCode, 'assignment.courseCode') ?? null,
        ...(programName !== undefined ? { programName } : {}),
        ...(academicClassName !== undefined ? { academicClassName } : {}),
        ...(sectionName !== undefined ? { sectionName } : {}),
        ...(academicYearName !== undefined ? { academicYearName } : {}),
        ...(termName !== undefined ? { termName } : {}),
        title,
        description,
        status: raw.status,
        dueAt: parseOptionalIsoTimestamp(raw.dueAt, 'assignment.dueAt') ?? null,
        ...(schoolTimezone !== undefined ? { schoolTimezone } : {}),
        maxScore,
        submissionStatus,
        submittedAt: parseOptionalIsoTimestamp(raw.submittedAt, 'assignment.submittedAt') ?? null,
        ...(isGradePublished !== undefined ? { isGradePublished } : {}),
        score,
        publishedAt: parseOptionalIsoTimestamp(raw.publishedAt, 'assignment.publishedAt') ?? null,
        ...(canSubmit !== undefined ? { canSubmit } : {}),
        ...(canResubmit !== undefined ? { canResubmit } : {}),
        ...(isPastDue !== undefined ? { isPastDue } : {}),
        ...(lockReason !== undefined ? { lockReason } : {}),
    };
}

function parseStudentPlainTextSubmission(
    raw: unknown,
    expectedTenantId: string,
    expectedStudentId: string,
    expectedAssignmentId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    expectedOfferingId?: string,
    expectedAssignmentMaxScore?: number | null
): StudentPlainTextSubmission | null {
    if (raw === null) {
        return null;
    }
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend student submission payload.', 502);
    }
    assertNoForbiddenStudentFields(raw, 'Student submission');
    assertNoForbiddenAdminAuditFields(raw, 'Student submission');
    assertNoForbiddenCourseworkFields(raw, 'Student submission');

    const id = parseRequiredString(raw.id, 'submission.id');
    const tenantId = parseRequiredString(raw.tenantId, 'submission.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'student submission');

    const studentId = parseRequiredString(raw.studentId, 'submission.studentId');
    assertMatchingStudentOwnership(studentId, expectedStudentId, 'student submission');

    const assignmentId = parseRequiredString(
        raw.assignmentId ?? expectedAssignmentId,
        'submission.assignmentId'
    );
    if (assignmentId !== expectedAssignmentId) {
        throw new ApiError('Security violation: Submission assignmentId mismatch.', 502);
    }

    const offeringId = parseRequiredString(raw.offeringId, 'submission.offeringId');
    if (!authorizedOfferingIds.has(offeringId)) {
        throw new ApiError(
            'Security violation: Submission offering is not authorized for the student.',
            502
        );
    }
    if (expectedOfferingId && offeringId !== expectedOfferingId) {
        throw new ApiError(
            'Security violation: Submission offering does not match verified assignment offering.',
            502
        );
    }

    if (!isTeacherSubmissionStatus(raw.status)) {
        throw new ApiError('Invalid backend student submission status.', 502);
    }

    if (raw.status === 'NOT_SUBMITTED') {
        const hasUnexpectedData =
            (typeof raw.textResponse === 'string' && raw.textResponse.trim() !== '') ||
            (raw.submittedAt !== undefined && raw.submittedAt !== null) ||
            (raw.score !== undefined && raw.score !== null) ||
            (typeof raw.feedback === 'string' && raw.feedback.trim() !== '') ||
            (raw.gradedAt !== undefined && raw.gradedAt !== null) ||
            raw.isGradePublished === true;
        if (hasUnexpectedData) {
            throw new ApiError(
                'Contract violation: NOT_SUBMITTED placeholder must not expose response text or grading data.',
                502
            );
        }
        return null;
    }

    const rawText = parseRequiredString(raw.textResponse, 'submission.textResponse');
    if (
        rawText.length < STUDENT_PORTAL_LIMITS.SUBMISSION_TEXT_MIN ||
        rawText.length > STUDENT_PORTAL_LIMITS.SUBMISSION_TEXT_MAX ||
        hasDisallowedAnnouncementControlChars(rawText)
    ) {
        throw new ApiError('Invalid backend submission text response length or characters.', 502);
    }

    const submittedAt = parseRequiredIsoTimestamp(raw.submittedAt, 'submission.submittedAt');

    let maxScore: number | null = null;
    if (raw.maxScore !== undefined && raw.maxScore !== null) {
        if (
            typeof raw.maxScore !== 'number' ||
            !Number.isFinite(raw.maxScore) ||
            raw.maxScore <= 0 ||
            !isValidStudentAssignmentScore(raw.maxScore, TEACHER_PORTAL_LIMITS.SCORE_MAX)
        ) {
            throw new ApiError('Invalid backend submission maxScore.', 502);
        }
        maxScore = raw.maxScore;
    }

    if (
        expectedAssignmentMaxScore !== undefined &&
        expectedAssignmentMaxScore !== null &&
        maxScore !== null &&
        maxScore !== expectedAssignmentMaxScore
    ) {
        throw new ApiError(
            'Contract violation: Submission maxScore conflicts with verified assignment maxScore.',
            502
        );
    }

    const effectiveMaxScore = maxScore ?? expectedAssignmentMaxScore ?? null;
    const isGradePublished = parseOptionalStrictNullableBoolean(
        raw.isGradePublished,
        'submission.isGradePublished'
    );

    const feedback = parseOptionalNullableString(raw.feedback, 'submission.feedback') ?? null;
    if (
        feedback !== null &&
        (feedback.length > TEACHER_PORTAL_LIMITS.FEEDBACK_MAX ||
            hasDisallowedAnnouncementControlChars(feedback))
    ) {
        throw new ApiError('Invalid backend submission feedback text.', 502);
    }

    const gradedAt = parseOptionalIsoTimestamp(raw.gradedAt, 'submission.gradedAt') ?? null;
    if (gradedAt !== null && Date.parse(gradedAt) < Date.parse(submittedAt)) {
        throw new ApiError('Contract violation: Submission gradedAt cannot precede submittedAt.', 502);
    }

    const hasScoreValue = raw.score !== undefined && raw.score !== null;
    const hasExposedGradeInfo = hasScoreValue || feedback !== null || gradedAt !== null;

    if (isGradePublished === true && raw.status !== 'GRADED' && raw.status !== 'RETURNED') {
        throw new ApiError(
            'Contract violation: Grade publication flag set on ungraded submission status.',
            502
        );
    }

    if (hasExposedGradeInfo) {
        if (isGradePublished !== true) {
            throw new ApiError(
                'Security violation: Unpublished assignment grade or feedback must not be exposed to students.',
                502
            );
        }
        if (raw.status !== 'GRADED' && raw.status !== 'RETURNED') {
            throw new ApiError(
                'Security violation: Submission grade or feedback exposed for non-graded submission status.',
                502
            );
        }
    }

    let score: number | null = null;
    if (hasScoreValue) {
        if (!isValidStudentAssignmentScore(raw.score, effectiveMaxScore)) {
            throw new ApiError('Invalid backend submission score.', 502);
        }
        score = raw.score as number;
    }

    const canResubmit = parseOptionalStrictNullableBoolean(
        raw.canResubmit,
        'submission.canResubmit'
    );

    return {
        id,
        tenantId,
        assignmentId,
        offeringId,
        studentId,
        textResponse: rawText,
        status: raw.status,
        submittedAt,
        gradedAt,
        ...(isGradePublished !== undefined ? { isGradePublished } : {}),
        score,
        maxScore,
        feedback,
        ...(canResubmit !== undefined ? { canResubmit } : {}),
    };
}

const FORBIDDEN_STUDENT_ASSESSMENT_KEYS = new Set<string>([
    'teacherId',
    'teacherName',
    'authorizedTeacherId',
    'createdByTeacherId',
    'createdByTeacherName',
    'updatedByTeacherId',
    'updatedByTeacherName',
    'resultsPublishedByTeacherId',
    'resultsPublishedByTeacherName',
    'recordedByTeacherId',
    'recordedByTeacherName',
    'teacherAssignmentId',
    'instructorTeacherAssignmentId',
    'hasResultsEverBeenPublished',
    'isMetadataEditable',
    'isGradesEditable',
    'canDelete',
    'canPublishResults',
    'canGrade',
    'canEdit',
    'lockReason',
    'lastCorrectionReason',
    'correctionReason',
    'revisions',
    'revisionHistory',
    'gradeHistory',
    'gradingNotes',
    'internalNotes',
    'teacherNotes',
    'privateNotes',
    'note',
    'notes',
    'adminNotes',
    'decisionNote',
    'answerKey',
    'answerKeys',
    'rubricNotes',
    'participants',
    'grades',
    'gradebook',
    'studentName',
    'studentCode',
    'roster',
    'students',
    'enrollmentStatus',
    'classAverage',
    'averageScore',
    'rank',
    'ranking',
    'percentile',
    'participantCount',
    'scoredCount',
    'ungradedCount',
    'absentCount',
    'exemptCount',
    'submissionCount',
    'gradedCount',
]);

function assertNoForbiddenAssessmentFields(
    raw: Record<string, unknown>,
    contextLabel: string
): void {
    for (const key of FORBIDDEN_STUDENT_ASSESSMENT_KEYS) {
        if (Object.prototype.hasOwnProperty.call(raw, key) && raw[key] !== undefined) {
            throw new ApiError(
                `Security violation: ${contextLabel} exposed restricted teacher or peer-result field '${key}'.`,
                502
            );
        }
    }
}

function parseStudentAssessmentSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedStudentId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    authorizedOfferingMap?: ReadonlyMap<string, StudentEnrolledCourseOffering>
): StudentAssessmentSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend student assessment payload.', 502);
    }
    assertNoForbiddenStudentFields(raw, 'Student assessment');
    assertNoForbiddenAdminAuditFields(raw, 'Student assessment');
    assertNoForbiddenAssessmentFields(raw, 'Student assessment');

    const id = parseRequiredString(raw.id, 'assessment.id');
    const tenantId = parseRequiredString(raw.tenantId, 'assessment.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'student assessment');

    const offeringId = parseRequiredString(raw.offeringId, 'assessment.offeringId');
    if (!authorizedOfferingIds.has(offeringId)) {
        throw new ApiError(
            'Security violation: Assessment does not belong to an active enrolled offering.',
            502
        );
    }

    const courseId = parseRequiredString(raw.courseId, 'assessment.courseId');
    const authorizedOffering = authorizedOfferingMap?.get(offeringId);
    if (authorizedOffering && authorizedOffering.courseId !== courseId) {
        throw new ApiError(
            'Security violation: Assessment courseId does not match the student offering.',
            502
        );
    }

    if (!isTeacherAssessmentKind(raw.kind)) {
        throw new ApiError('Invalid backend student assessment kind.', 502);
    }
    if (!isStudentAssessmentVisibleStatus(raw.status)) {
        throw new ApiError(
            'Security violation: Student assessments must not expose DRAFT or CANCELLED assessments.',
            502
        );
    }

    const title = parseRequiredString(raw.title, 'assessment.title');
    if (
        title.length < TEACHER_PORTAL_LIMITS.TITLE_MIN ||
        title.length > TEACHER_PORTAL_LIMITS.TITLE_MAX ||
        hasDisallowedAnnouncementControlChars(title) ||
        title.includes('\n') ||
        title.includes('\r')
    ) {
        throw new ApiError('Invalid backend student assessment title.', 502);
    }

    const description =
        parseOptionalNullableString(raw.description, 'assessment.description') ?? null;
    if (
        description !== null &&
        (description.length > TEACHER_PORTAL_LIMITS.DESCRIPTION_MAX ||
            hasDisallowedAnnouncementControlChars(description))
    ) {
        throw new ApiError('Invalid backend student assessment description.', 502);
    }

    const maxScore = raw.maxScore;
    if (!isValidStudentAssessmentMaxScore(maxScore)) {
        throw new ApiError('Invalid backend student assessment maxScore.', 502);
    }

    const resultsPublished = parseRequiredBoolean(
        raw.resultsPublished,
        'assessment.resultsPublished'
    );
    if (raw.isResultsPublished !== undefined) {
        if (
            typeof raw.isResultsPublished !== 'boolean' ||
            raw.isResultsPublished !== resultsPublished
        ) {
            throw new ApiError(
                'Contract violation: Conflicting student assessment result publication indicators.',
                502
            );
        }
    }

    const hasExposedUnpublishedResult =
        (raw.ownResult !== undefined && raw.ownResult !== null) ||
        (raw.result !== undefined && raw.result !== null) ||
        (raw.score !== undefined && raw.score !== null) ||
        (raw.entryStatus !== undefined && raw.entryStatus !== null) ||
        (raw.remarks !== undefined && raw.remarks !== null) ||
        (raw.feedback !== undefined && raw.feedback !== null) ||
        (raw.gradedAt !== undefined && raw.gradedAt !== null) ||
        (raw.publishedAt !== undefined && raw.publishedAt !== null) ||
        (raw.resultsPublishedAt !== undefined && raw.resultsPublishedAt !== null) ||
        (raw.studentId !== undefined && raw.studentId !== null);

    const optionalFields = {
        programName:
            parseOptionalNullableString(raw.programName, 'assessment.programName') ??
            authorizedOffering?.programName ??
            null,
        academicClassName:
            parseOptionalNullableString(raw.academicClassName, 'assessment.academicClassName') ??
            authorizedOffering?.academicClassName ??
            null,
        sectionName:
            parseOptionalNullableString(raw.sectionName, 'assessment.sectionName') ??
            authorizedOffering?.sectionName ??
            null,
        academicYearName:
            parseOptionalNullableString(raw.academicYearName, 'assessment.academicYearName') ??
            authorizedOffering?.academicYearName ??
            null,
        termName:
            parseOptionalNullableString(raw.termName, 'assessment.termName') ??
            authorizedOffering?.termName ??
            null,
        schoolTimezone:
            parseOptionalNullableString(raw.schoolTimezone, 'assessment.schoolTimezone') ?? null,
    };

    if (!resultsPublished) {
        if (hasExposedUnpublishedResult) {
            throw new ApiError(
                'Security violation: Unpublished assessment results must not be exposed to students.',
                502
            );
        }
        return {
            id,
            tenantId,
            offeringId,
            courseId,
            courseTitle: parseRequiredString(raw.courseTitle, 'assessment.courseTitle'),
            courseCode: parseOptionalNullableString(raw.courseCode, 'assessment.courseCode') ?? null,
            ...optionalFields,
            title,
            kind: raw.kind,
            description,
            status: raw.status,
            scheduledDate:
                parseOptionalCalendarDate(raw.scheduledDate, 'assessment.scheduledDate') ?? null,
            dueAt: parseOptionalIsoTimestamp(raw.dueAt, 'assessment.dueAt') ?? null,
            maxScore,
            resultsPublished: false,
            resultsPublishedAt: null,
            ownResult: null,
        };
    }

    const resultsPublishedAt =
        parseOptionalIsoTimestamp(raw.resultsPublishedAt, 'assessment.resultsPublishedAt') ?? null;

    if (
        (raw.score !== undefined && raw.score !== null) ||
        (raw.entryStatus !== undefined && raw.entryStatus !== null) ||
        (raw.remarks !== undefined && raw.remarks !== null) ||
        (raw.feedback !== undefined && raw.feedback !== null) ||
        (raw.gradedAt !== undefined && raw.gradedAt !== null)
    ) {
        throw new ApiError(
            'Contract violation: Student assessment result fields must be scoped inside ownResult.',
            502
        );
    }

    if (
        raw.ownResult !== undefined &&
        raw.ownResult !== null &&
        !isPlainObject(raw.ownResult)
    ) {
        throw new ApiError('Invalid backend student assessment ownResult payload.', 502);
    }
    if (
        raw.result !== undefined &&
        raw.result !== null &&
        !isPlainObject(raw.result)
    ) {
        throw new ApiError('Invalid backend student assessment result payload.', 502);
    }
    if (
        raw.ownResult !== undefined &&
        raw.ownResult !== null &&
        raw.result !== undefined &&
        raw.result !== null &&
        raw.ownResult !== raw.result
    ) {
        throw new ApiError(
            'Contract violation: Conflicting student assessment result containers.',
            502
        );
    }

    const rawResult = isPlainObject(raw.ownResult)
        ? raw.ownResult
        : isPlainObject(raw.result)
          ? raw.result
          : null;

    let ownResult: StudentPublishedAssessmentResult | null = null;
    if (rawResult) {
        assertNoForbiddenStudentFields(rawResult, 'Student assessment result');
        assertNoForbiddenAdminAuditFields(rawResult, 'Student assessment result');
        assertNoForbiddenAssessmentFields(rawResult, 'Student assessment result');

        if (rawResult.tenantId !== undefined && rawResult.tenantId !== null) {
            const resultTenantId = parseRequiredString(rawResult.tenantId, 'ownResult.tenantId');
            assertMatchingTenantId(resultTenantId, expectedTenantId, 'assessment ownResult');
        }
        if (rawResult.assessmentId !== undefined && rawResult.assessmentId !== null) {
            const resultAssessmentId = parseRequiredString(
                rawResult.assessmentId,
                'ownResult.assessmentId'
            );
            if (resultAssessmentId !== id) {
                throw new ApiError(
                    'Security violation: Assessment ownResult assessmentId mismatch.',
                    502
                );
            }
        }
        if (rawResult.offeringId !== undefined && rawResult.offeringId !== null) {
            const resultOfferingId = parseRequiredString(
                rawResult.offeringId,
                'ownResult.offeringId'
            );
            if (resultOfferingId !== offeringId) {
                throw new ApiError(
                    'Security violation: Assessment ownResult offeringId mismatch.',
                    502
                );
            }
        }

        const resultStudentId = parseOptionalNullableString(
            rawResult.studentId,
            'ownResult.studentId'
        );
        if (resultStudentId) {
            assertMatchingStudentOwnership(
                resultStudentId,
                expectedStudentId,
                'assessment ownResult'
            );
        }

        const resultEnrollmentId = parseOptionalNullableString(
            rawResult.enrollmentId,
            'ownResult.enrollmentId'
        );
        if (
            resultEnrollmentId &&
            authorizedOffering &&
            authorizedOffering.enrollmentId !== resultEnrollmentId
        ) {
            throw new ApiError(
                'Security violation: Assessment ownResult enrollmentId mismatch.',
                502
            );
        }

        if (!isTeacherScoreEntryStatus(rawResult.entryStatus)) {
            throw new ApiError('Invalid backend assessment ownResult.entryStatus.', 502);
        }

        if (rawResult.maxScore !== undefined && rawResult.maxScore !== null) {
            if (
                !isValidStudentAssessmentMaxScore(rawResult.maxScore) ||
                toScoreHundredths(rawResult.maxScore) !== toScoreHundredths(maxScore) ||
                rawResult.maxScore !== maxScore
            ) {
                throw new ApiError('Contract violation: Assessment result maxScore mismatch.', 502);
            }
        }

        const rawScore = rawResult.score;
        if (rawResult.entryStatus === 'SCORED') {
            if (!isValidStudentAssessmentScore(rawScore, maxScore)) {
                throw new ApiError('Invalid backend published assessment score.', 502);
            }
        } else if (rawScore !== null && rawScore !== undefined) {
            throw new ApiError(
                'Contract violation: Non-SCORED assessment result must have null score.',
                502
            );
        }

        const rawRemarks =
            parseOptionalNullableString(rawResult.remarks, 'ownResult.remarks') ?? null;
        const rawFeedback =
            parseOptionalNullableString(rawResult.feedback, 'ownResult.feedback') ?? null;
        if (rawRemarks !== null && rawFeedback !== null && rawRemarks !== rawFeedback) {
            throw new ApiError(
                'Contract violation: Conflicting feedback fields in assessment result.',
                502
            );
        }
        const remarks = rawRemarks ?? rawFeedback;
        if (
            remarks !== null &&
            (remarks.length > TEACHER_PORTAL_LIMITS.ASSESSMENT_REMARKS_MAX ||
                hasDisallowedAnnouncementControlChars(remarks))
        ) {
            throw new ApiError('Invalid backend assessment result feedback.', 502);
        }

        ownResult = {
            ...(resultStudentId ? { studentId: resultStudentId } : {}),
            ...(resultEnrollmentId !== undefined ? { enrollmentId: resultEnrollmentId } : {}),
            entryStatus: rawResult.entryStatus,
            score: rawResult.entryStatus === 'SCORED' ? (rawScore as number) : null,
            maxScore,
            remarks,
            publishedAt:
                parseOptionalIsoTimestamp(rawResult.publishedAt, 'ownResult.publishedAt') ??
                resultsPublishedAt,
            gradedAt: parseOptionalIsoTimestamp(rawResult.gradedAt, 'ownResult.gradedAt') ?? null,
        };
    }

    return {
        id,
        tenantId,
        offeringId,
        courseId,
        courseTitle: parseRequiredString(raw.courseTitle, 'assessment.courseTitle'),
        courseCode: parseOptionalNullableString(raw.courseCode, 'assessment.courseCode') ?? null,
        ...optionalFields,
        title,
        kind: raw.kind,
        description,
        status: raw.status,
        scheduledDate:
            parseOptionalCalendarDate(raw.scheduledDate, 'assessment.scheduledDate') ?? null,
        dueAt: parseOptionalIsoTimestamp(raw.dueAt, 'assessment.dueAt') ?? null,
        maxScore,
        resultsPublished: true,
        resultsPublishedAt,
        ownResult,
    };
}

const FORBIDDEN_STUDENT_ATTENDANCE_KEYS = new Set<string>([
    'recordedByTeacherId',
    'recordedByTeacherName',
    'updatedByTeacherId',
    'updatedByTeacherName',
    'createdByTeacherId',
    'createdByTeacherName',
    'teacherAssignmentId',
    'authorizedTeacherId',
    'correctionReason',
    'note',
    'notes',
    'isEditable',
    'canEdit',
    'lockReason',
    'eligibleStudents',
    'roster',
    'students',
    'records',
    'counts',
    'enrollmentStatus',
    'decisionNote',
    'internalNotes',
]);

function assertNoForbiddenAttendanceFields(
    raw: Record<string, unknown>,
    contextLabel: string,
    allowRecordsArray = false
): void {
    for (const key of FORBIDDEN_STUDENT_ATTENDANCE_KEYS) {
        if (allowRecordsArray && key === 'records') {
            continue;
        }
        if (Object.prototype.hasOwnProperty.call(raw, key) && raw[key] !== undefined) {
            throw new ApiError(
                `Security violation: ${contextLabel} exposed restricted teacher, peer-roster, or internal attendance field '${key}'.`,
                502
            );
        }
    }
}

function parseRequiredStrictNonNegativeInt(value: unknown, fieldName: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw new ApiError(
            `Invalid backend student attendance payload: '${fieldName}' must be a non-negative integer.`,
            502
        );
    }
    return value;
}

function parseStudentAttendanceRecordSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedStudentId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    authorizedOfferingMap?: ReadonlyMap<string, StudentEnrolledCourseOffering>
): StudentAttendanceRecordSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend student attendance payload.', 502);
    }
    assertNoForbiddenStudentFields(raw, 'Student attendance record');
    assertNoForbiddenAdminAuditFields(raw, 'Student attendance record');
    assertNoForbiddenAttendanceFields(raw, 'Student attendance record');

    const id = parseRequiredString(raw.id, 'attendance.id');
    const tenantId = parseRequiredString(raw.tenantId, 'attendance.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'student attendance record');

    const studentId = parseRequiredString(raw.studentId, 'attendance.studentId');
    assertMatchingStudentOwnership(studentId, expectedStudentId, 'student attendance record');

    const offeringId = parseRequiredString(raw.offeringId, 'attendance.offeringId');
    if (!authorizedOfferingIds.has(offeringId)) {
        throw new ApiError(
            'Security violation: Attendance record references an unauthorized course offering.',
            502
        );
    }

    const courseId = parseRequiredString(raw.courseId, 'attendance.courseId');
    const authorizedOffering = authorizedOfferingMap?.get(offeringId);
    if (authorizedOffering && authorizedOffering.courseId !== courseId) {
        throw new ApiError(
            'Security violation: Attendance record courseId does not match the student offering.',
            502
        );
    }

    if (!isTeacherAttendanceStatus(raw.status)) {
        throw new ApiError('Invalid backend student attendance status.', 502);
    }

    const recordedAt = parseOptionalIsoTimestamp(raw.recordedAt, 'attendance.recordedAt') ?? null;
    const updatedAt = parseOptionalIsoTimestamp(raw.updatedAt, 'attendance.updatedAt');
    if (recordedAt && updatedAt && Date.parse(updatedAt) < Date.parse(recordedAt)) {
        throw new ApiError(
            'Contract violation: Attendance updatedAt cannot precede recordedAt.',
            502
        );
    }

    const sessionId = parseOptionalNullableString(raw.sessionId, 'attendance.sessionId');
    const schoolTimezone = parseOptionalNullableString(
        raw.schoolTimezone,
        'attendance.schoolTimezone'
    );
    const programName = parseOptionalNullableString(raw.programName, 'attendance.programName');
    const academicClassName = parseOptionalNullableString(
        raw.academicClassName,
        'attendance.academicClassName'
    );
    const sectionName = parseOptionalNullableString(raw.sectionName, 'attendance.sectionName');
    const academicYearName = parseOptionalNullableString(
        raw.academicYearName,
        'attendance.academicYearName'
    );
    const termName = parseOptionalNullableString(raw.termName, 'attendance.termName');

    return {
        id,
        ...(sessionId !== undefined ? { sessionId } : {}),
        tenantId,
        studentId,
        offeringId,
        courseId,
        courseTitle: parseRequiredString(raw.courseTitle, 'attendance.courseTitle'),
        courseCode: parseOptionalNullableString(raw.courseCode, 'attendance.courseCode') ?? null,
        ...(programName !== undefined ? { programName } : {}),
        ...(academicClassName !== undefined ? { academicClassName } : {}),
        ...(sectionName !== undefined ? { sectionName } : {}),
        ...(academicYearName !== undefined ? { academicYearName } : {}),
        ...(termName !== undefined ? { termName } : {}),
        attendanceDate: parseRequiredCalendarDate(raw.attendanceDate, 'attendance.attendanceDate'),
        status: raw.status,
        recordedAt,
        ...(updatedAt !== undefined ? { updatedAt } : {}),
        ...(schoolTimezone !== undefined ? { schoolTimezone } : {}),
    };
}

const FORBIDDEN_STUDENT_FINANCE_KEYS = new Set<string>([
    'verification',
    'reviewedBy',
    'reviewedAt',
    'verifiedBy',
    'decisionNote',
    'rejectionReason',
    'notes',
    'note',
    'adminNotes',
    'internalNotes',
    'staffNotes',
    'receipt',
    'receiptId',
    'evidenceReference',
    'receiptUrl',
    'signedUrl',
    'downloadUrl',
    'url',
    'storagePath',
    'diskPath',
    'localPath',
    'filePath',
    'bucket',
    'bucketName',
    'objectKey',
    's3Key',
    'signedToken',
    'fileName',
    'mimeType',
    'fileSizeBytes',
    'uploadedAt',
    'createdBy',
    'updatedBy',
    'totalCollectedVerified',
    'totalOutstandingBalances',
    'collectionsByMethod',
    'studentCountWithOutstandingBalance',
    'student',
]);

function assertNoForbiddenFinanceFieldsRecursive(
    value: unknown,
    contextLabel: string,
    seen = new Set<object>()
): void {
    if (value === null || value === undefined || typeof value !== 'object') {
        return;
    }
    if (seen.has(value)) {
        return;
    }
    seen.add(value);

    if (Array.isArray(value)) {
        for (const item of value) {
            assertNoForbiddenFinanceFieldsRecursive(item, contextLabel, seen);
        }
        return;
    }

    const obj = value as Record<string, unknown>;
    assertNoForbiddenStudentFields(obj, contextLabel);
    assertNoForbiddenAdminAuditFields(obj, contextLabel);

    for (const key of Object.keys(obj)) {
        if (FORBIDDEN_STUDENT_FINANCE_KEYS.has(key) && obj[key] !== undefined) {
            throw new ApiError(
                `Security violation: ${contextLabel} exposed restricted Accountant, verification, or receipt storage metadata ('${key}').`,
                502
            );
        }
        const nested = obj[key];
        if (nested !== null && nested !== undefined && typeof nested === 'object') {
            assertNoForbiddenFinanceFieldsRecursive(nested, contextLabel, seen);
        }
    }
}

function parseRequiredSafeMinorUnits(
    value: unknown,
    fieldName: string,
    positiveOnly = false
): number {
    if (positiveOnly) {
        if (!isValidPositiveMinorUnitsAmount(value)) {
            throw new ApiError(
                `Invalid backend student financial payload: '${fieldName}' must be a positive integer minor-unit amount within supported platform limits.`,
                502
            );
        }
        return value;
    }
    if (!isValidMinorUnitsAmount(value, 0)) {
        throw new ApiError(
            `Invalid backend student financial payload: '${fieldName}' must be a non-negative integer minor-unit amount within supported platform limits.`,
            502
        );
    }
    return value;
}

function parseStudentReadOnlyBalanceSummary(
    raw: unknown,
    expectedTenantId: string,
    expectedStudentId: string
): StudentReadOnlyBalanceSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend student balance summary payload.', 502);
    }
    assertNoForbiddenFinanceFieldsRecursive(raw, 'Student balance summary');

    const tenantId =
        raw.tenantId !== undefined && raw.tenantId !== null
            ? parseRequiredString(raw.tenantId, 'balance.tenantId')
            : expectedTenantId;
    assertMatchingTenantId(tenantId, expectedTenantId, 'student balance summary');

    const studentId = parseRequiredString(raw.studentId, 'balance.studentId');
    assertMatchingStudentOwnership(studentId, expectedStudentId, 'student balance summary');

    const currency = normalizeStudentFinanceCurrency(raw.currency);
    if (!currency) {
        throw new ApiError('Invalid or unrecognized student balance currency code.', 502);
    }

    const totalAssignedFeesMinor = parseRequiredSafeMinorUnits(
        raw.totalAssignedFeesMinor,
        'balance.totalAssignedFeesMinor'
    );
    const totalVerifiedPaymentsMinor = parseRequiredSafeMinorUnits(
        raw.totalVerifiedPaymentsMinor,
        'balance.totalVerifiedPaymentsMinor'
    );
    const totalPendingPaymentsMinor = parseRequiredSafeMinorUnits(
        raw.totalPendingPaymentsMinor,
        'balance.totalPendingPaymentsMinor'
    );
    if (
        raw.totalRejectedPaymentsMinor === undefined ||
        raw.totalRejectedPaymentsMinor === null
    ) {
        throw new ApiError(
            "Invalid backend student balance summary: missing 'totalRejectedPaymentsMinor'.",
            502
        );
    }
    const totalRejectedPaymentsMinor = parseRequiredSafeMinorUnits(
        raw.totalRejectedPaymentsMinor,
        'balance.totalRejectedPaymentsMinor'
    );
    const outstandingBalanceMinor = parseRequiredSafeMinorUnits(
        raw.outstandingBalanceMinor,
        'balance.outstandingBalanceMinor'
    );

    const expectedOutstandingMinor =
        totalAssignedFeesMinor > totalVerifiedPaymentsMinor
            ? totalAssignedFeesMinor - totalVerifiedPaymentsMinor
            : 0;
    if (outstandingBalanceMinor !== expectedOutstandingMinor) {
        throw new ApiError(
            'Contract violation: Student outstanding balance contradicts assigned fees minus verified payments.',
            502
        );
    }

    return {
        tenantId,
        studentId,
        currency,
        totalAssignedFeesMinor,
        totalVerifiedPaymentsMinor,
        totalPendingPaymentsMinor,
        totalRejectedPaymentsMinor,
        outstandingBalanceMinor,
        nextDueDate: parseOptionalCalendarDate(raw.nextDueDate, 'balance.nextDueDate') ?? null,
        isOverdue: parseRequiredBoolean(raw.isOverdue, 'balance.isOverdue'),
    };
}

function parseStudentFeeObligationItem(
    raw: unknown,
    expectedTenantId: string,
    expectedStudentId: string,
    expectedCurrency: string
): StudentAssignedFeeSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend student fee obligation payload.', 502);
    }
    assertNoForbiddenFinanceFieldsRecursive(raw, 'Student fee obligation');

    const id = parseRequiredString(raw.id, 'fee.id');
    const tenantId = parseRequiredString(raw.tenantId, 'fee.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'student fee obligation');

    const studentId = parseRequiredString(raw.studentId, 'fee.studentId');
    assertMatchingStudentOwnership(studentId, expectedStudentId, 'student fee obligation');

    if (!isFeeCategory(raw.category)) {
        throw new ApiError('Invalid backend student fee category.', 502);
    }
    if (!isFeeAssignmentStatus(raw.status)) {
        throw new ApiError('Invalid backend student fee status.', 502);
    }
    const totalAmountMinor = parseRequiredSafeMinorUnits(
        raw.totalAmountMinor,
        'fee.totalAmountMinor'
    );
    const currency = normalizeStudentFinanceCurrency(raw.currency);
    if (!currency) {
        throw new ApiError('Invalid backend student fee currency code.', 502);
    }
    if (currency !== expectedCurrency) {
        throw new ApiError(
            'Contract violation: Fee obligation currency does not match student financial overview currency.',
            502
        );
    }

    const title = parseRequiredString(raw.title, 'fee.title');
    if (
        title.length > TEACHER_PORTAL_LIMITS.TITLE_MAX ||
        hasDisallowedAnnouncementControlChars(title) ||
        title.includes('\n') ||
        title.includes('\r')
    ) {
        throw new ApiError('Invalid backend student fee title.', 502);
    }

    const description = parseOptionalNullableString(raw.description, 'fee.description') ?? null;
    if (
        description !== null &&
        (description.length > TEACHER_PORTAL_LIMITS.DESCRIPTION_MAX ||
            hasDisallowedAnnouncementControlChars(description))
    ) {
        throw new ApiError('Invalid backend student fee description.', 502);
    }

    return {
        id,
        tenantId,
        studentId,
        enrollmentId: parseOptionalNullableString(raw.enrollmentId, 'fee.enrollmentId') ?? null,
        programName: parseOptionalNullableString(raw.programName, 'fee.programName') ?? null,
        courseTitle: parseOptionalNullableString(raw.courseTitle, 'fee.courseTitle') ?? null,
        academicYearName:
            parseOptionalNullableString(raw.academicYearName, 'fee.academicYearName') ?? null,
        category: raw.category,
        title,
        description,
        totalAmountMinor,
        currency,
        dueDate: parseOptionalCalendarDate(raw.dueDate, 'fee.dueDate') ?? null,
        allowPartialPayments: parseRequiredBoolean(
            raw.allowPartialPayments,
            'fee.allowPartialPayments'
        ),
        status: raw.status,
    };
}

function parseStudentPaymentHistoryItem(
    raw: unknown,
    expectedTenantId: string,
    expectedStudentId: string
): StudentFinancialPaymentSummary {
    if (!isPlainObject(raw)) {
        throw new ApiError('Invalid backend student payment history payload.', 502);
    }
    assertNoForbiddenFinanceFieldsRecursive(raw, 'Student payment history item');

    const id = parseRequiredString(raw.id, 'payment.id');
    const tenantId = parseRequiredString(raw.tenantId, 'payment.tenantId');
    assertMatchingTenantId(tenantId, expectedTenantId, 'student payment record');

    const studentId = parseRequiredString(raw.studentId, 'payment.studentId');
    assertMatchingStudentOwnership(studentId, expectedStudentId, 'student payment record');

    const amountMinor = parseRequiredSafeMinorUnits(raw.amountMinor, 'payment.amountMinor', true);
    const currency = normalizeStudentFinanceCurrency(raw.currency);
    if (!currency) {
        throw new ApiError('Invalid backend student payment currency code.', 502);
    }
    if (!isPaymentMethod(raw.paymentMethod)) {
        throw new ApiError('Invalid backend student payment method.', 502);
    }
    if (!isPaymentStatus(raw.status)) {
        throw new ApiError('Invalid backend student payment status.', 502);
    }

    const transactionReference =
        parseOptionalNullableString(raw.transactionReference, 'payment.transactionReference') ??
        null;
    if (
        transactionReference !== null &&
        (transactionReference.length > FINANCE_LIMITS.REFERENCE_MAX ||
            hasDisallowedAnnouncementControlChars(transactionReference) ||
            transactionReference.includes('\n') ||
            transactionReference.includes('\r'))
    ) {
        throw new ApiError('Invalid backend student payment transactionReference.', 502);
    }

    let hasReceiptAttachment: boolean | undefined;
    if (raw.hasReceiptAttachment !== undefined) {
        if (typeof raw.hasReceiptAttachment !== 'boolean') {
            throw new ApiError(
                "Invalid backend student payment payload: 'hasReceiptAttachment' must be boolean.",
                502
            );
        }
        hasReceiptAttachment = raw.hasReceiptAttachment;
    }

    return {
        id,
        tenantId,
        studentId,
        feeAssignmentId:
            parseOptionalNullableString(raw.feeAssignmentId, 'payment.feeAssignmentId') ?? null,
        feeTitle: parseOptionalNullableString(raw.feeTitle, 'payment.feeTitle') ?? null,
        amountMinor,
        currency,
        paymentMethod: raw.paymentMethod,
        status: raw.status,
        paymentDate: parseRequiredCalendarDate(raw.paymentDate, 'payment.paymentDate'),
        submittedAt: parseRequiredIsoTimestamp(raw.submittedAt, 'payment.submittedAt'),
        transactionReference,
        ...(hasReceiptAttachment !== undefined ? { hasReceiptAttachment } : {}),
    };
}

// ==================== Non-Circular Enrollment & Course Preflight Helpers ====================

/**
 * Low-level private fetcher for Student enrollments (`GET /student/enrollments`).
 * Kept strictly private and downward-only to prevent circular service calls.
 */
async function fetchValidatedStudentEnrollments(
    cleanTenantId: string,
    studentId: string,
    query: ListStudentEnrollmentsQuery = {},
    signal?: AbortSignal,
    strictContextPagination = false
): Promise<StudentEnrollmentListResponse> {
    if (query.status !== undefined && !isEnrollmentLifecycleStatus(query.status)) {
        throw new ApiError('Invalid student enrollment status filter.', 400);
    }
    if (query.enrollmentType !== undefined && !isEnrollmentType(query.enrollmentType)) {
        throw new ApiError('Invalid student enrollment type filter.', 400);
    }

    const params: Record<string, string | number> = {};
    if (query.status) params.status = query.status;
    if (query.enrollmentType) params.enrollmentType = query.enrollmentType;
    if (query.search?.trim()) params.search = query.search.trim();
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.STUDENT.ENROLLMENTS, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            if (strictContextPagination) {
                throw new ApiError(
                    'Contract violation: student enrollments context returned an unpaginated array without pagination metadata; completeness cannot be verified.',
                    502
                );
            }
            const items = payload.map((item) =>
                parseStudentSelfEnrollmentSummary(item, cleanTenantId, studentId)
            );
            assertUniqueRecordIds(
                items.map((item) => item.id),
                'enrollment'
            );
            return { tenantId: cleanTenantId, studentId, items };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student enrollments response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student enrollments');

        const rawItems = Array.isArray(payload.enrollments)
            ? payload.enrollments
            : Array.isArray(payload.items)
              ? payload.items
              : null;
        if (!rawItems) {
            throw new ApiError('Backend student enrollments response missing items array.', 502);
        }

        const items = rawItems.map((item) =>
            parseStudentSelfEnrollmentSummary(item, cleanTenantId, studentId)
        );
        assertUniqueRecordIds(
            items.map((item) => item.id),
            'enrollment'
        );

        const pagination = strictContextPagination
            ? parseStrictContextPaginationMeta(
                  payload.pagination,
                  query.page ?? 1,
                  query.limit ?? STUDENT_LEARNING_CONTEXT_PAGE_LIMIT,
                  items.length,
                  'student enrollments context'
              )
            : parsePaginationMeta(payload.pagination, items.length, query.page, query.limit);
        return {
            tenantId: cleanTenantId,
            studentId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

async function fetchAllAuthorizedStudentEnrollments(
    cleanTenantId: string,
    studentId: string,
    signal?: AbortSignal
): Promise<StudentSelfEnrollmentSummary[]> {
    return collectBoundedContextPages(
        'student enrollments context',
        (item) => item.id,
        async (page, limit) => {
            const response = await fetchValidatedStudentEnrollments(
                cleanTenantId,
                studentId,
                { page, limit },
                signal,
                true
            );
            if (!response.pagination) {
                throw new ApiError(
                    'Contract violation: student enrollments context omitted required pagination metadata; completeness cannot be verified.',
                    502
                );
            }
            return { items: response.items, pagination: response.pagination };
        },
        signal
    );
}

function buildActiveEnrollmentMap(
    enrollments: readonly StudentSelfEnrollmentSummary[]
): Map<string, StudentSelfEnrollmentSummary> {
    const activeMap = new Map<string, StudentSelfEnrollmentSummary>();
    for (const enrollment of enrollments) {
        if (enrollment.status === 'ACTIVE') {
            activeMap.set(enrollment.id, enrollment);
        }
    }
    return activeMap;
}

/**
 * Low-level private fetcher for enrolled course offerings (`GET /student/courses`).
 * Validates every returned course strictly against the Student's `ACTIVE` enrollment map.
 */
async function fetchValidatedStudentCourseOfferings(
    cleanTenantId: string,
    studentId: string,
    activeEnrollmentMap: ReadonlyMap<string, StudentSelfEnrollmentSummary>,
    query: ListStudentCoursesQuery = {},
    signal?: AbortSignal,
    strictContextPagination = false
): Promise<StudentCourseListResponse> {
    if (query.scope !== undefined && !isTeacherAssignmentScope(query.scope)) {
        throw new ApiError('Invalid student course scope filter.', 400);
    }

    const params: Record<string, string | number> = {};
    if (query.enrollmentId?.trim()) {
        const cleanEnrId = query.enrollmentId.trim();
        if (!activeEnrollmentMap.has(cleanEnrId)) {
            throw new ApiError(
                'Forbidden: Requested enrollment filter is not an active enrollment belonging to your account.',
                403
            );
        }
        params.enrollmentId = cleanEnrId;
    }
    if (query.scope) params.scope = query.scope;
    if (query.search?.trim()) params.search = query.search.trim();
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.STUDENT.COURSES, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;

        const parseAndValidateItems = (rawItems: unknown[]): StudentEnrolledCourseOffering[] => {
            const parsedItems = rawItems.map((item) =>
                parseStudentEnrolledCourseOffering(
                    item,
                    cleanTenantId,
                    studentId,
                    activeEnrollmentMap
                )
            );
            assertUniqueRecordIds(
                parsedItems.map((item) => item.offeringId),
                'course offering'
            );
            return parsedItems;
        };

        if (Array.isArray(payload)) {
            if (strictContextPagination) {
                throw new ApiError(
                    'Contract violation: student courses context returned an unpaginated array without pagination metadata; completeness cannot be verified.',
                    502
                );
            }
            return {
                tenantId: cleanTenantId,
                studentId,
                items: parseAndValidateItems(payload),
            };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student courses response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student courses');

        const rawItems = Array.isArray(payload.courses)
            ? payload.courses
            : Array.isArray(payload.items)
              ? payload.items
              : null;
        if (!rawItems) {
            throw new ApiError('Backend student courses response missing items array.', 502);
        }

        const items = parseAndValidateItems(rawItems);
        const pagination = strictContextPagination
            ? parseStrictContextPaginationMeta(
                  payload.pagination,
                  query.page ?? 1,
                  query.limit ?? STUDENT_LEARNING_CONTEXT_PAGE_LIMIT,
                  items.length,
                  'student courses context'
              )
            : parsePaginationMeta(payload.pagination, items.length, query.page, query.limit);
        return {
            tenantId: cleanTenantId,
            studentId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

async function fetchAllAuthorizedCourseOfferings(
    cleanTenantId: string,
    studentId: string,
    activeEnrollmentMap: ReadonlyMap<string, StudentSelfEnrollmentSummary>,
    signal?: AbortSignal
): Promise<StudentEnrolledCourseOffering[]> {
    return collectBoundedContextPages(
        'student courses context',
        (item) => item.offeringId,
        async (page, limit) => {
            const response = await fetchValidatedStudentCourseOfferings(
                cleanTenantId,
                studentId,
                activeEnrollmentMap,
                { page, limit },
                signal,
                true
            );
            if (!response.pagination) {
                throw new ApiError(
                    'Contract violation: student courses context omitted required pagination metadata; completeness cannot be verified.',
                    502
                );
            }
            return { items: response.items, pagination: response.pagination };
        },
        signal
    );
}

/**
 * Downward-only learning authorization loader: resolves verified active enrollments
 * and associated canonical course offerings without invoking public service wrappers.
 */
async function loadAuthorizedLearningContext(
    cleanTenantId: string,
    studentId: string,
    signal?: AbortSignal
): Promise<{
    activeEnrollmentMap: ReadonlyMap<string, StudentSelfEnrollmentSummary>;
    authorizedOfferingMap: ReadonlyMap<string, StudentEnrolledCourseOffering>;
    authorizedOfferingIds: ReadonlySet<string>;
}> {
    const enrollments = await fetchAllAuthorizedStudentEnrollments(cleanTenantId, studentId, signal);
    const activeEnrollmentMap = buildActiveEnrollmentMap(enrollments);
    if (activeEnrollmentMap.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment is required to access learning resources.',
            403
        );
    }

    const courses = await fetchAllAuthorizedCourseOfferings(
        cleanTenantId,
        studentId,
        activeEnrollmentMap,
        signal
    );

    const authorizedOfferingMap = new Map<string, StudentEnrolledCourseOffering>();
    const authorizedOfferingIds = new Set<string>();
    for (const course of courses) {
        authorizedOfferingMap.set(course.offeringId, course);
        authorizedOfferingIds.add(course.offeringId);
    }

    if (authorizedOfferingIds.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment and authorized course offering are required.',
            403
        );
    }

    return { activeEnrollmentMap, authorizedOfferingMap, authorizedOfferingIds };
}

// ==================== Student Self-Scoped Service Methods ====================

export async function getStudentDashboard(
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentDashboardOverview> {
    const { cleanTenantId, studentId, status } = assertStudentPortalSession(actor, expectedTenantId);

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.STUDENT.DASHBOARD, { signal });
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student dashboard response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student dashboard');

        const candidate = isPlainObject(payload.dashboard) ? payload.dashboard : payload;
        assertNoForbiddenStudentFields(candidate, 'Student dashboard summary');
        assertNoForbiddenAdminAuditFields(candidate, 'Student dashboard summary');

        const tenantId = parseRequiredString(candidate.tenantId, 'dashboard.tenantId');
        assertMatchingTenantId(tenantId, cleanTenantId, 'student dashboard');

        const resStudentId = parseRequiredString(candidate.studentId, 'dashboard.studentId');
        assertMatchingStudentOwnership(resStudentId, studentId, 'student dashboard');

        if (!isStudentAccountStatus(candidate.accountStatus) || candidate.accountStatus !== status) {
            throw new ApiError('Security violation: Dashboard accountStatus mismatch.', 502);
        }

        let activePrograms: StudentSelfEnrollmentSummary[] | undefined;
        if (candidate.activePrograms !== undefined) {
            if (!Array.isArray(candidate.activePrograms)) {
                throw new ApiError('Invalid backend dashboard activePrograms payload.', 502);
            }
            activePrograms = candidate.activePrograms.map((item) =>
                parseStudentSelfEnrollmentSummary(item, cleanTenantId, studentId)
            );
            if (activePrograms.some((enr) => enr.status !== 'ACTIVE')) {
                throw new ApiError(
                    'Security violation: Dashboard activePrograms returned non-ACTIVE enrollment.',
                    502
                );
            }
            assertUniqueRecordIds(
                activePrograms.map((item) => item.id),
                'dashboard active enrollment'
            );
        }

        let recentCourses: StudentEnrolledCourseOffering[] | undefined;
        if (candidate.recentCourses !== undefined) {
            if (!Array.isArray(candidate.recentCourses)) {
                throw new ApiError('Invalid backend dashboard recentCourses payload.', 502);
            }
            if (candidate.recentCourses.length > 0 && !activePrograms) {
                throw new ApiError(
                    'Contract violation: Dashboard recentCourses requires verified activePrograms context.',
                    502
                );
            }
            const activeMap = buildActiveEnrollmentMap(activePrograms ?? []);
            recentCourses = candidate.recentCourses.map((item) =>
                parseStudentEnrolledCourseOffering(item, cleanTenantId, studentId, activeMap)
            );
            assertUniqueRecordIds(
                recentCourses.map((item) => item.offeringId),
                'dashboard recent course'
            );
        }

        return {
            tenantId,
            studentId: resStudentId,
            accountStatus: candidate.accountStatus,
            schoolName: parseOptionalNullableString(candidate.schoolName, 'dashboard.schoolName') ?? null,
            currentAcademicYearName:
                parseOptionalNullableString(
                    candidate.currentAcademicYearName,
                    'dashboard.currentAcademicYearName'
                ) ?? null,
            currentTermName:
                parseOptionalNullableString(candidate.currentTermName, 'dashboard.currentTermName') ??
                null,
            activeEnrollmentCount:
                parseOptionalNullableNonNegativeInt(
                    candidate.activeEnrollmentCount,
                    'dashboard.activeEnrollmentCount'
                ) ?? null,
            totalEnrollmentCount:
                parseOptionalNullableNonNegativeInt(
                    candidate.totalEnrollmentCount,
                    'dashboard.totalEnrollmentCount'
                ) ?? null,
            enrolledCourseCount:
                parseOptionalNullableNonNegativeInt(
                    candidate.enrolledCourseCount,
                    'dashboard.enrolledCourseCount'
                ) ?? null,
            ...(activePrograms !== undefined ? { activePrograms } : {}),
            ...(recentCourses !== undefined ? { recentCourses } : {}),
            publishedAnnouncementCount:
                parseOptionalNullableNonNegativeInt(
                    candidate.publishedAnnouncementCount,
                    'dashboard.publishedAnnouncementCount'
                ) ?? null,
            openAssignmentCount:
                parseOptionalNullableNonNegativeInt(
                    candidate.openAssignmentCount,
                    'dashboard.openAssignmentCount'
                ) ?? null,
            upcomingAssessmentCount:
                parseOptionalNullableNonNegativeInt(
                    candidate.upcomingAssessmentCount,
                    'dashboard.upcomingAssessmentCount'
                ) ?? null,
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

export const getMyStudentDashboard = getStudentDashboard;

export async function getMyStudentProfile(
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentSelfProfileSummary> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.STUDENT.PROFILE, { signal });
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student profile response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student profile');

        const candidate = isPlainObject(payload.profile) ? payload.profile : payload;
        return parseStudentSelfProfileSummary(candidate, cleanTenantId, studentId);
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

export async function listMyStudentEnrollments(
    query: ListStudentEnrollmentsQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentEnrollmentListResponse> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    return fetchValidatedStudentEnrollments(cleanTenantId, studentId, query, signal);
}

export async function listMyEnrollments(
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentEnrollmentListResponse> {
    return listMyStudentEnrollments({}, expectedTenantId, actor, signal);
}

export async function getMyStudentEnrollmentHistory(
    enrollmentId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentSelfEnrollmentHistoryResponse> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    const cleanEnrollmentId = parseRequiredString(enrollmentId, 'enrollmentId');

    const enrollments = await fetchAllAuthorizedStudentEnrollments(cleanTenantId, studentId, signal);
    if (!enrollments.some((item) => item.id === cleanEnrollmentId)) {
        throw new ApiError(
            'Forbidden: Selected enrollment does not belong to your Student account.',
            403
        );
    }

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.STUDENT.ENROLLMENT_HISTORY(cleanEnrollmentId),
            { signal }
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend enrollment history response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Enrollment history');
        assertNoForbiddenAdminAuditFields(payload, 'Enrollment history');

        const rawTransfers = Array.isArray(payload.sectionTransfers)
            ? payload.sectionTransfers
            : null;
        if (!rawTransfers) {
            throw new ApiError(
                'Backend enrollment history response missing sectionTransfers array.',
                502
            );
        }

        const sectionTransfers = rawTransfers.map((item) =>
            parseStudentSectionTransferEvent(item, cleanTenantId, studentId, cleanEnrollmentId)
        );
        assertUniqueRecordIds(
            sectionTransfers.map((item) => item.id),
            'sectionTransfer'
        );

        return {
            tenantId: cleanTenantId,
            studentId,
            enrollmentId: cleanEnrollmentId,
            sectionTransfers,
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

export const getMyEnrollmentHistory = getMyStudentEnrollmentHistory;

export async function listMyStudentCourses(
    query: ListStudentCoursesQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentCourseListResponse> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);

    const enrollments = await fetchAllAuthorizedStudentEnrollments(cleanTenantId, studentId, signal);
    const activeEnrollmentMap = buildActiveEnrollmentMap(enrollments);
    if (activeEnrollmentMap.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment is required to access course offerings.',
            403
        );
    }

    return fetchValidatedStudentCourseOfferings(
        cleanTenantId,
        studentId,
        activeEnrollmentMap,
        query,
        signal
    );
}

export async function listMyCourses(
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentCourseListResponse> {
    return listMyStudentCourses({}, expectedTenantId, actor, signal);
}

export async function getMyCourseByOfferingId(
    offeringId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentEnrolledCourseOffering> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    const cleanOfferingId = parseRequiredString(offeringId, 'offeringId');

    const { activeEnrollmentMap, authorizedOfferingMap } = await loadAuthorizedLearningContext(
        cleanTenantId,
        studentId,
        signal
    );
    const authorizedCourse = authorizedOfferingMap.get(cleanOfferingId);
    if (!authorizedCourse) {
        throw new ApiError(
            'Forbidden: Course offering is not associated with your active enrollments.',
            403
        );
    }

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.STUDENT.COURSE_BY_ID(cleanOfferingId),
            { signal }
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student course detail response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student course detail');

        const candidate = isPlainObject(payload.course) ? payload.course : payload;
        const parsed = parseStudentEnrolledCourseOffering(
            candidate,
            cleanTenantId,
            studentId,
            activeEnrollmentMap
        );
        if (parsed.offeringId !== cleanOfferingId) {
            throw new ApiError('Security violation: Returned course offeringId mismatch.', 502);
        }
        if (parsed.enrollmentId !== authorizedCourse.enrollmentId) {
            throw new ApiError(
                'Security violation: Course detail enrollment association conflicts with authorized course.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

const MAX_ANNOUNCEMENT_PREFLIGHT_PAGES = 10;

async function fetchValidatedAnnouncementListWithContext(
    query: ListStudentAnnouncementsQuery,
    cleanTenantId: string,
    studentId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    authorizedOfferingMap: ReadonlyMap<string, StudentEnrolledCourseOffering>,
    signal?: AbortSignal
): Promise<StudentAnnouncementListResponse> {
    const params: Record<string, string | number> = {};
    if (query.offeringId?.trim()) {
        const cleanOffering = query.offeringId.trim();
        if (!authorizedOfferingIds.has(cleanOffering)) {
            throw new ApiError(
                'Forbidden: Offering filter is not associated with your active enrollments.',
                403
            );
        }
        params.offeringId = cleanOffering;
    }
    if (query.search?.trim()) {
        const cleanSearch = query.search.trim();
        if (hasDisallowedAnnouncementControlChars(cleanSearch)) {
            throw new ApiError('Search query contains unsupported control characters.', 400);
        }
        if (cleanSearch.length > STUDENT_ANNOUNCEMENT_TEXT_LIMITS.SEARCH_MAX) {
            throw new ApiError(
                `Search query cannot exceed ${STUDENT_ANNOUNCEMENT_TEXT_LIMITS.SEARCH_MAX} characters.`,
                400
            );
        }
        params.search = cleanSearch;
    }
    if (query.page !== undefined) {
        if (!Number.isInteger(query.page) || query.page < 1) {
            throw new ApiError('Invalid pagination page number.', 400);
        }
        params.page = query.page;
    }
    if (query.limit !== undefined) {
        if (!Number.isInteger(query.limit) || query.limit < 1) {
            throw new ApiError('Invalid pagination limit.', 400);
        }
        params.limit = query.limit;
    }

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.STUDENT.ANNOUNCEMENTS, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseStudentPublishedAnnouncement(
                    item,
                    cleanTenantId,
                    authorizedOfferingIds,
                    authorizedOfferingMap
                )
            );
            assertUniqueRecordIds(
                items.map((item) => item.id),
                'announcement'
            );
            return { tenantId: cleanTenantId, studentId, items };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student announcements response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student announcements');
        assertNoForbiddenStudentFields(payload, 'Student announcements response');
        assertNoForbiddenAdminAuditFields(payload, 'Student announcements response');
        assertNoForbiddenAnnouncementFields(payload, 'Student announcements response');

        const rawItems = Array.isArray(payload.announcements)
            ? payload.announcements
            : Array.isArray(payload.items)
              ? payload.items
              : null;
        if (!rawItems) {
            throw new ApiError('Backend student announcements response missing items array.', 502);
        }

        const items = rawItems.map((item) =>
            parseStudentPublishedAnnouncement(
                item,
                cleanTenantId,
                authorizedOfferingIds,
                authorizedOfferingMap
            )
        );
        assertUniqueRecordIds(
            items.map((item) => item.id),
            'announcement'
        );

        const pagination = parsePaginationMeta(payload.pagination, items.length, query.page, query.limit);
        return {
            tenantId: cleanTenantId,
            studentId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

export async function listMyCourseAnnouncements(
    query: ListStudentAnnouncementsQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentAnnouncementListResponse> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    const { activeEnrollmentMap, authorizedOfferingIds, authorizedOfferingMap } =
        await loadAuthorizedLearningContext(cleanTenantId, studentId, signal);
    if (activeEnrollmentMap.size === 0 || authorizedOfferingIds.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment is required to access course announcements.',
            403
        );
    }

    return fetchValidatedAnnouncementListWithContext(
        query,
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        signal
    );
}

export const listMyStudentAnnouncements = listMyCourseAnnouncements;

export async function getMyCourseAnnouncementById(
    announcementId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal,
    preflightHint?: { offeringId?: string; page?: number; limit?: number }
): Promise<StudentPublishedAnnouncementSummary> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    const cleanAnnouncementId = parseRequiredString(announcementId, 'announcementId');
    const { activeEnrollmentMap, authorizedOfferingIds, authorizedOfferingMap } =
        await loadAuthorizedLearningContext(cleanTenantId, studentId, signal);
    if (activeEnrollmentMap.size === 0 || authorizedOfferingIds.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment is required to access course announcements.',
            403
        );
    }

    const hintOfferingId = preflightHint?.offeringId?.trim() || undefined;
    if (hintOfferingId && !authorizedOfferingIds.has(hintOfferingId)) {
        throw new ApiError(
            'Forbidden: Course announcement offering is not associated with your active enrollments.',
            403
        );
    }

    const firstPreflight = await fetchValidatedAnnouncementListWithContext(
        {
            ...(hintOfferingId ? { offeringId: hintOfferingId } : {}),
            ...(preflightHint?.page !== undefined ? { page: preflightHint.page } : {}),
            ...(preflightHint?.limit !== undefined ? { limit: preflightHint.limit } : {}),
        },
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        signal
    );

    let matchedPreflight: StudentPublishedAnnouncementSummary | undefined =
        firstPreflight.items.find((item) => item.id === cleanAnnouncementId);

    const hasMoreFromFirstPage = Boolean(
        firstPreflight.pagination &&
            firstPreflight.pagination.page < firstPreflight.pagination.totalPages
    );

    if (
        !matchedPreflight &&
        preflightHint?.page === undefined &&
        hasMoreFromFirstPage &&
        firstPreflight.pagination
    ) {
        let currentPage = firstPreflight.pagination.page + 1;
        let hasNext = hasMoreFromFirstPage;
        let scannedPages = 1;
        while (
            hasNext &&
            scannedPages < MAX_ANNOUNCEMENT_PREFLIGHT_PAGES &&
            !signal?.aborted
        ) {
            const nextPreflight = await fetchValidatedAnnouncementListWithContext(
                {
                    ...(hintOfferingId ? { offeringId: hintOfferingId } : {}),
                    page: currentPage,
                    limit: firstPreflight.pagination.limit,
                },
                cleanTenantId,
                studentId,
                authorizedOfferingIds,
                authorizedOfferingMap,
                signal
            );
            matchedPreflight = nextPreflight.items.find((item) => item.id === cleanAnnouncementId);
            if (matchedPreflight) {
                break;
            }
            scannedPages += 1;
            const hasMoreNext = Boolean(
                nextPreflight.pagination &&
                    nextPreflight.pagination.page < nextPreflight.pagination.totalPages
            );
            if (!hasMoreNext || !nextPreflight.pagination || nextPreflight.items.length === 0) {
                break;
            }
            currentPage = nextPreflight.pagination.page + 1;
            hasNext = hasMoreNext;
        }
    }

    if (!matchedPreflight || !authorizedOfferingIds.has(matchedPreflight.offeringId)) {
        throw new ApiError(
            'Forbidden: Selected course announcement does not belong to your active enrolled course offerings.',
            403
        );
    }

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.STUDENT.ANNOUNCEMENT_BY_ID(cleanAnnouncementId),
            { signal }
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student announcement detail response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student announcement detail');
        assertNoForbiddenStudentFields(payload, 'Student announcement detail');
        assertNoForbiddenAdminAuditFields(payload, 'Student announcement detail');
        assertNoForbiddenAnnouncementFields(payload, 'Student announcement detail');

        const candidate = isPlainObject(payload.announcement) ? payload.announcement : payload;
        const parsed = parseStudentPublishedAnnouncement(
            candidate,
            cleanTenantId,
            authorizedOfferingIds,
            authorizedOfferingMap
        );
        if (parsed.id !== cleanAnnouncementId || parsed.id !== matchedPreflight.id) {
            throw new ApiError('Security violation: Returned announcement ID mismatch.', 502);
        }
        if (
            parsed.offeringId !== matchedPreflight.offeringId ||
            parsed.courseId !== matchedPreflight.courseId
        ) {
            throw new ApiError(
                'Security violation: Returned announcement offering does not match verified enrollment context.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

export const getMyStudentAnnouncementById = getMyCourseAnnouncementById;

const MAX_ASSIGNMENT_PREFLIGHT_PAGES = 10;

async function fetchValidatedAssignmentListWithContext(
    query: ListStudentAssignmentsQuery,
    cleanTenantId: string,
    studentId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    authorizedOfferingMap: ReadonlyMap<string, StudentEnrolledCourseOffering>,
    signal?: AbortSignal
): Promise<StudentAssignmentListResponse> {
    if (query.status !== undefined && !isStudentAssignmentVisibleStatus(query.status)) {
        throw new ApiError('Invalid student assignment status filter.', 400);
    }

    const params: Record<string, string | number> = {};
    if (query.offeringId?.trim()) {
        const cleanOffering = query.offeringId.trim();
        if (!authorizedOfferingIds.has(cleanOffering)) {
            throw new ApiError(
                'Forbidden: Offering filter is not associated with your active enrollments.',
                403
            );
        }
        params.offeringId = cleanOffering;
    }
    if (query.status) params.status = query.status;
    if (query.search?.trim()) {
        const cleanSearch = query.search.trim();
        if (hasDisallowedAnnouncementControlChars(cleanSearch)) {
            throw new ApiError('Search query contains unsupported control characters.', 400);
        }
        if (cleanSearch.length > TEACHER_PORTAL_LIMITS.SEARCH_MAX) {
            throw new ApiError(
                `Search query cannot exceed ${TEACHER_PORTAL_LIMITS.SEARCH_MAX} characters.`,
                400
            );
        }
        params.search = cleanSearch;
    }
    if (query.page !== undefined) {
        if (!Number.isInteger(query.page) || query.page < 1) {
            throw new ApiError('Invalid pagination page number.', 400);
        }
        params.page = query.page;
    }
    if (query.limit !== undefined) {
        if (!Number.isInteger(query.limit) || query.limit < 1) {
            throw new ApiError('Invalid pagination limit.', 400);
        }
        params.limit = query.limit;
    }

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.STUDENT.ASSIGNMENTS, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseStudentAssignmentSummary(
                    item,
                    cleanTenantId,
                    authorizedOfferingIds,
                    authorizedOfferingMap
                )
            );
            assertUniqueRecordIds(
                items.map((item) => item.id),
                'assignment'
            );
            return { tenantId: cleanTenantId, studentId, items };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student assignments response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student assignments');
        assertNoForbiddenAdminAuditFields(payload, 'Student assignments response');
        assertNoForbiddenCourseworkFields(payload, 'Student assignments response');

        const rawItems = Array.isArray(payload.assignments)
            ? payload.assignments
            : Array.isArray(payload.items)
              ? payload.items
              : null;
        if (!rawItems) {
            throw new ApiError('Backend student assignments response missing items array.', 502);
        }

        const items = rawItems.map((item) =>
            parseStudentAssignmentSummary(
                item,
                cleanTenantId,
                authorizedOfferingIds,
                authorizedOfferingMap
            )
        );
        assertUniqueRecordIds(
            items.map((item) => item.id),
            'assignment'
        );

        const pagination = parsePaginationMeta(payload.pagination, items.length, query.page, query.limit);
        return {
            tenantId: cleanTenantId,
            studentId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

async function resolveVerifiedStudentAssignmentPreflight(
    cleanAssignmentId: string,
    cleanTenantId: string,
    studentId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    authorizedOfferingMap: ReadonlyMap<string, StudentEnrolledCourseOffering>,
    signal?: AbortSignal,
    preflightHint?: { offeringId?: string; page?: number; limit?: number }
): Promise<StudentAssignmentSummary> {
    const hintOfferingId = preflightHint?.offeringId?.trim() || undefined;
    if (hintOfferingId && !authorizedOfferingIds.has(hintOfferingId)) {
        throw new ApiError(
            'Forbidden: Assignment offering is not associated with your active enrollments.',
            403
        );
    }

    const firstPreflight = await fetchValidatedAssignmentListWithContext(
        {
            ...(hintOfferingId ? { offeringId: hintOfferingId } : {}),
            ...(preflightHint?.page !== undefined ? { page: preflightHint.page } : {}),
            ...(preflightHint?.limit !== undefined ? { limit: preflightHint.limit } : {}),
        },
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        signal
    );

    let matched = firstPreflight.items.find((item) => item.id === cleanAssignmentId);
    const hasMoreFromFirstPage = Boolean(
        firstPreflight.pagination &&
            firstPreflight.pagination.page < firstPreflight.pagination.totalPages
    );

    if (
        !matched &&
        preflightHint?.page === undefined &&
        hasMoreFromFirstPage &&
        firstPreflight.pagination
    ) {
        let currentPage = firstPreflight.pagination.page + 1;
        let hasNext = hasMoreFromFirstPage;
        let scannedPages = 1;
        while (
            hasNext &&
            scannedPages < MAX_ASSIGNMENT_PREFLIGHT_PAGES &&
            !signal?.aborted
        ) {
            const nextPreflight = await fetchValidatedAssignmentListWithContext(
                {
                    ...(hintOfferingId ? { offeringId: hintOfferingId } : {}),
                    page: currentPage,
                    limit: firstPreflight.pagination.limit,
                },
                cleanTenantId,
                studentId,
                authorizedOfferingIds,
                authorizedOfferingMap,
                signal
            );
            matched = nextPreflight.items.find((item) => item.id === cleanAssignmentId);
            if (matched) break;
            scannedPages += 1;
            const hasMoreNext = Boolean(
                nextPreflight.pagination &&
                    nextPreflight.pagination.page < nextPreflight.pagination.totalPages
            );
            if (!hasMoreNext || !nextPreflight.pagination || nextPreflight.items.length === 0) {
                break;
            }
            currentPage = nextPreflight.pagination.page + 1;
            hasNext = hasMoreNext;
        }
    }

    if (!matched || !authorizedOfferingIds.has(matched.offeringId)) {
        throw new ApiError(
            'Forbidden: Selected assignment does not belong to your active enrolled course offerings.',
            403
        );
    }
    return matched;
}

async function fetchVerifiedAssignmentByIdWithContext(
    cleanAssignmentId: string,
    cleanTenantId: string,
    studentId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    authorizedOfferingMap: ReadonlyMap<string, StudentEnrolledCourseOffering>,
    signal?: AbortSignal,
    preflightHint?: { offeringId?: string; page?: number; limit?: number }
): Promise<StudentAssignmentSummary> {
    const preflighted = await resolveVerifiedStudentAssignmentPreflight(
        cleanAssignmentId,
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        signal,
        preflightHint
    );

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.STUDENT.ASSIGNMENT_BY_ID(cleanAssignmentId),
            { signal }
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student assignment detail response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student assignment detail');
        assertNoForbiddenAdminAuditFields(payload, 'Student assignment detail');
        assertNoForbiddenCourseworkFields(payload, 'Student assignment detail');

        const candidate = isPlainObject(payload.assignment) ? payload.assignment : payload;
        const parsed = parseStudentAssignmentSummary(
            candidate,
            cleanTenantId,
            authorizedOfferingIds,
            authorizedOfferingMap
        );
        if (parsed.id !== cleanAssignmentId || parsed.id !== preflighted.id) {
            throw new ApiError('Security violation: Returned assignment ID mismatch.', 502);
        }
        if (
            parsed.offeringId !== preflighted.offeringId ||
            parsed.courseId !== preflighted.courseId
        ) {
            throw new ApiError(
                'Security violation: Returned assignment offering or course conflicts with verified enrollment context.',
                502
            );
        }
        if (parsed.status !== preflighted.status) {
            throw new ApiError(
                'Contract violation: Returned assignment status disagrees with preflighted state.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

async function fetchVerifiedSubmissionForAssignment(
    verifiedAssignment: StudentAssignmentSummary,
    cleanTenantId: string,
    studentId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    signal?: AbortSignal
): Promise<StudentPlainTextSubmission | null> {
    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.STUDENT.ASSIGNMENT_SUBMISSION(verifiedAssignment.id),
            { signal }
        );
        const payload = response.data;
        if (payload === null) return null;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student submission response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student assignment submission');
        assertNoForbiddenAdminAuditFields(payload, 'Student assignment submission');
        assertNoForbiddenCourseworkFields(payload, 'Student assignment submission');

        if (payload.submission === null) {
            return null;
        }
        const candidate = isPlainObject(payload.submission) ? payload.submission : payload;
        return parseStudentPlainTextSubmission(
            candidate,
            cleanTenantId,
            studentId,
            verifiedAssignment.id,
            authorizedOfferingIds,
            verifiedAssignment.offeringId,
            verifiedAssignment.maxScore
        );
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

export async function listMyAssignments(
    query: ListStudentAssignmentsQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentAssignmentListResponse> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    const { activeEnrollmentMap, authorizedOfferingIds, authorizedOfferingMap } =
        await loadAuthorizedLearningContext(cleanTenantId, studentId, signal);
    if (activeEnrollmentMap.size === 0 || authorizedOfferingIds.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment is required to access assignments.',
            403
        );
    }

    return fetchValidatedAssignmentListWithContext(
        query,
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        signal
    );
}

export const listMyStudentAssignments = listMyAssignments;

export async function getMyAssignmentById(
    assignmentId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal,
    preflightHint?: { offeringId?: string; page?: number; limit?: number }
): Promise<StudentAssignmentSummary> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    const cleanAssignmentId = parseRequiredString(assignmentId, 'assignmentId');
    const { activeEnrollmentMap, authorizedOfferingIds, authorizedOfferingMap } =
        await loadAuthorizedLearningContext(cleanTenantId, studentId, signal);
    if (activeEnrollmentMap.size === 0 || authorizedOfferingIds.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment is required to access assignment details.',
            403
        );
    }

    return fetchVerifiedAssignmentByIdWithContext(
        cleanAssignmentId,
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        signal,
        preflightHint
    );
}

export const getMyStudentAssignmentById = getMyAssignmentById;

export async function getMyAssignmentSubmission(
    assignmentId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal,
    preflightHint?: { offeringId?: string; page?: number; limit?: number }
): Promise<StudentPlainTextSubmission | null> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    const cleanAssignmentId = parseRequiredString(assignmentId, 'assignmentId');
    const { activeEnrollmentMap, authorizedOfferingIds, authorizedOfferingMap } =
        await loadAuthorizedLearningContext(cleanTenantId, studentId, signal);
    if (activeEnrollmentMap.size === 0 || authorizedOfferingIds.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment is required to access assignment submissions.',
            403
        );
    }

    const verifiedAssignment = await fetchVerifiedAssignmentByIdWithContext(
        cleanAssignmentId,
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        signal,
        preflightHint
    );

    return fetchVerifiedSubmissionForAssignment(
        verifiedAssignment,
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        signal
    );
}

export const getMyStudentAssignmentSubmission = getMyAssignmentSubmission;

/**
 * Plain-text assignment submission contract (Step 7.14).
 * Sends strictly `{ textResponse }` with an `Idempotency-Key` header and zero client identity or file fields.
 */
export async function submitPlainTextAssignment(
    assignmentId: string,
    request: SubmitPlainTextAssignmentRequest,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    options: SubmitPlainTextAssignmentOptions & {
        preflightHint?: { offeringId?: string; page?: number; limit?: number };
    }
): Promise<StudentPlainTextSubmission> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    const cleanAssignmentId = parseRequiredString(assignmentId, 'assignmentId');

    if (!isPlainObject(request)) {
        throw new ApiError('Plain-text assignment submission payload is required.', 400);
    }
    const textCheck = validatePlainTextSubmissionInput(request.textResponse);
    if (!textCheck.valid) {
        throw new ApiError(textCheck.error, 400);
    }

    const rawIdempotencyKey = (options as { idempotencyKey?: unknown } | undefined)?.idempotencyKey;
    const idempotencyKey = validateSubmissionIdempotencyKey(rawIdempotencyKey);
    if (!idempotencyKey) {
        throw new ApiError(
            typeof rawIdempotencyKey !== 'string' || rawIdempotencyKey.trim() === ''
                ? 'A valid submission Idempotency-Key is required before submitting coursework.'
                : 'Invalid submission Idempotency-Key; must be 8–128 printable alphanumeric/._- characters.',
            400
        );
    }

    const { activeEnrollmentMap, authorizedOfferingIds, authorizedOfferingMap } =
        await loadAuthorizedLearningContext(cleanTenantId, studentId, options?.signal);
    if (activeEnrollmentMap.size === 0 || authorizedOfferingIds.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment is required to submit coursework.',
            403
        );
    }

    const authoritativeAssignment = await fetchVerifiedAssignmentByIdWithContext(
        cleanAssignmentId,
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        options?.signal,
        options?.preflightHint
    );

    if (authoritativeAssignment.status !== 'PUBLISHED') {
        throw new ApiError('Submissions are closed for this assignment.', 409);
    }

    if (authoritativeAssignment.isPastDue === true) {
        throw new ApiError(
            authoritativeAssignment.lockReason?.trim() ||
                'Submission deadline has passed; Release 1 enforces a hard cutoff at dueAt.',
            409
        );
    }

    if (authoritativeAssignment.canSubmit === false) {
        throw new ApiError(
            authoritativeAssignment.lockReason?.trim() ||
                'Submissions are locked for this assignment.',
            409
        );
    }

    if (
        authoritativeAssignment.canSubmit !== true &&
        authoritativeAssignment.isPastDue !== false &&
        authoritativeAssignment.dueAt &&
        Date.now() > Date.parse(authoritativeAssignment.dueAt)
    ) {
        throw new ApiError(
            'Assignment deadline has passed; submission cannot proceed (server clock remains authoritative).',
            409
        );
    }

    const existingSubmission = await fetchVerifiedSubmissionForAssignment(
        authoritativeAssignment,
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        options?.signal
    );

    if (existingSubmission !== null) {
        if (existingSubmission.status === 'GRADED') {
            throw new ApiError('Submissions cannot be modified after grading.', 409);
        }
        const canResubmit =
            authoritativeAssignment.canResubmit === true ||
            existingSubmission.canResubmit === true;
        if (!canResubmit) {
            throw new ApiError(
                'An authoritative submission already exists and resubmission is not permitted.',
                409
            );
        }
    }

    const dto: SubmitPlainTextAssignmentRequest = {
        textResponse: textCheck.value,
    };

    try {
        const response = await apiClient.post<unknown>(
            API_ENDPOINTS.STUDENT.ASSIGNMENT_SUBMISSIONS(cleanAssignmentId),
            dto,
            {
                headers: {
                    'Idempotency-Key': idempotencyKey,
                },
                signal: options?.signal,
            }
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend assignment submission response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Submit plain-text assignment');
        assertNoForbiddenAdminAuditFields(payload, 'Submit plain-text assignment');
        assertNoForbiddenCourseworkFields(payload, 'Submit plain-text assignment');

        const candidate = isPlainObject(payload.submission) ? payload.submission : payload;
        const parsed = parseStudentPlainTextSubmission(
            candidate,
            cleanTenantId,
            studentId,
            cleanAssignmentId,
            authorizedOfferingIds,
            authoritativeAssignment.offeringId,
            authoritativeAssignment.maxScore
        );
        if (!parsed) {
            throw new ApiError(
                'Contract violation: Submission POST did not return an authoritative submitted record.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

const MAX_ASSESSMENT_PREFLIGHT_PAGES = 10;

async function fetchValidatedAssessmentListWithContext(
    query: ListStudentAssessmentsQuery,
    cleanTenantId: string,
    studentId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    authorizedOfferingMap: ReadonlyMap<string, StudentEnrolledCourseOffering>,
    signal?: AbortSignal
): Promise<StudentAssessmentListResponse> {
    const filterError = validateStudentAssessmentQueryFilters(query);
    if (filterError) {
        throw new ApiError(filterError, 400);
    }

    const params: Record<string, string | number | boolean> = {};
    if (query.offeringId?.trim()) {
        const cleanOffering = query.offeringId.trim();
        if (!authorizedOfferingIds.has(cleanOffering)) {
            throw new ApiError(
                'Forbidden: Offering filter is not associated with your active enrollments.',
                403
            );
        }
        params.offeringId = cleanOffering;
    }
    if (query.status) params.status = query.status;
    if (query.kind) params.kind = query.kind;
    if (typeof query.resultsPublished === 'boolean') {
        params.resultsPublished = query.resultsPublished;
    }
    if (query.search?.trim()) params.search = query.search.trim();
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.STUDENT.ASSESSMENTS, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseStudentAssessmentSummary(
                    item,
                    cleanTenantId,
                    studentId,
                    authorizedOfferingIds,
                    authorizedOfferingMap
                )
            );
            assertUniqueRecordIds(
                items.map((item) => item.id),
                'assessment'
            );
            return { tenantId: cleanTenantId, studentId, items };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student assessments response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student assessments');
        assertNoForbiddenStudentFields(payload, 'Student assessments');
        assertNoForbiddenAdminAuditFields(payload, 'Student assessments');
        assertNoForbiddenAssessmentFields(payload, 'Student assessments');

        const rawItems = Array.isArray(payload.assessments)
            ? payload.assessments
            : Array.isArray(payload.items)
              ? payload.items
              : null;
        if (!rawItems) {
            throw new ApiError('Backend student assessments response missing items array.', 502);
        }

        const items = rawItems.map((item) =>
            parseStudentAssessmentSummary(
                item,
                cleanTenantId,
                studentId,
                authorizedOfferingIds,
                authorizedOfferingMap
            )
        );
        assertUniqueRecordIds(
            items.map((item) => item.id),
            'assessment'
        );

        const pagination = parsePaginationMeta(payload.pagination, items.length, query.page, query.limit);
        return {
            tenantId: cleanTenantId,
            studentId,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

async function resolveVerifiedStudentAssessmentPreflight(
    cleanAssessmentId: string,
    cleanTenantId: string,
    studentId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    authorizedOfferingMap: ReadonlyMap<string, StudentEnrolledCourseOffering>,
    signal?: AbortSignal,
    preflightHint?: { offeringId?: string; page?: number; limit?: number }
): Promise<StudentAssessmentSummary> {
    const hintOfferingId = preflightHint?.offeringId?.trim() || undefined;
    if (hintOfferingId && !authorizedOfferingIds.has(hintOfferingId)) {
        throw new ApiError(
            'Forbidden: Assessment offering is not associated with your active enrollments.',
            403
        );
    }

    const firstPreflight = await fetchValidatedAssessmentListWithContext(
        {
            ...(hintOfferingId ? { offeringId: hintOfferingId } : {}),
            ...(preflightHint?.page !== undefined ? { page: preflightHint.page } : {}),
            ...(preflightHint?.limit !== undefined ? { limit: preflightHint.limit } : {}),
        },
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        signal
    );

    let matched = firstPreflight.items.find((item) => item.id === cleanAssessmentId);
    const hasMoreFromFirstPage = Boolean(
        firstPreflight.pagination &&
            firstPreflight.pagination.page < firstPreflight.pagination.totalPages
    );

    if (
        !matched &&
        preflightHint?.page === undefined &&
        hasMoreFromFirstPage &&
        firstPreflight.pagination
    ) {
        let currentPage = firstPreflight.pagination.page + 1;
        let hasNext = hasMoreFromFirstPage;
        let scannedPages = 1;
        while (
            hasNext &&
            scannedPages < MAX_ASSESSMENT_PREFLIGHT_PAGES &&
            !signal?.aborted
        ) {
            const nextPreflight = await fetchValidatedAssessmentListWithContext(
                {
                    ...(hintOfferingId ? { offeringId: hintOfferingId } : {}),
                    page: currentPage,
                    limit: firstPreflight.pagination.limit,
                },
                cleanTenantId,
                studentId,
                authorizedOfferingIds,
                authorizedOfferingMap,
                signal
            );
            matched = nextPreflight.items.find((item) => item.id === cleanAssessmentId);
            if (matched) break;
            scannedPages += 1;
            const hasMoreNext = Boolean(
                nextPreflight.pagination &&
                    nextPreflight.pagination.page < nextPreflight.pagination.totalPages
            );
            if (!hasMoreNext || !nextPreflight.pagination || nextPreflight.items.length === 0) {
                break;
            }
            currentPage = nextPreflight.pagination.page + 1;
            hasNext = hasMoreNext;
        }
    }

    if (!matched || !authorizedOfferingIds.has(matched.offeringId)) {
        throw new ApiError(
            'Forbidden: Selected assessment does not belong to your active enrolled course offerings.',
            403
        );
    }
    return matched;
}

async function fetchVerifiedAssessmentByIdWithContext(
    cleanAssessmentId: string,
    cleanTenantId: string,
    studentId: string,
    authorizedOfferingIds: ReadonlySet<string>,
    authorizedOfferingMap: ReadonlyMap<string, StudentEnrolledCourseOffering>,
    signal?: AbortSignal,
    preflightHint?: { offeringId?: string; page?: number; limit?: number }
): Promise<StudentAssessmentSummary> {
    const preflighted = await resolveVerifiedStudentAssessmentPreflight(
        cleanAssessmentId,
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        signal,
        preflightHint
    );

    try {
        const response = await apiClient.get<unknown>(
            API_ENDPOINTS.STUDENT.ASSESSMENT_BY_ID(cleanAssessmentId),
            { signal }
        );
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student assessment detail response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student assessment detail');
        assertNoForbiddenStudentFields(payload, 'Student assessment detail');
        assertNoForbiddenAdminAuditFields(payload, 'Student assessment detail');
        assertNoForbiddenAssessmentFields(payload, 'Student assessment detail');

        const candidate = isPlainObject(payload.assessment) ? payload.assessment : payload;
        const parsed = parseStudentAssessmentSummary(
            candidate,
            cleanTenantId,
            studentId,
            authorizedOfferingIds,
            authorizedOfferingMap
        );
        if (parsed.id !== cleanAssessmentId || parsed.id !== preflighted.id) {
            throw new ApiError('Security violation: Returned assessment ID mismatch.', 502);
        }
        if (
            parsed.offeringId !== preflighted.offeringId ||
            parsed.courseId !== preflighted.courseId
        ) {
            throw new ApiError(
                'Security violation: Returned assessment offering or course conflicts with verified enrollment context.',
                502
            );
        }
        if (parsed.status !== preflighted.status) {
            throw new ApiError(
                'Contract violation: Returned assessment status disagrees with preflighted state.',
                502
            );
        }
        return parsed;
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

export async function listMyAssessments(
    query: ListStudentAssessmentsQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentAssessmentListResponse> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    const { activeEnrollmentMap, authorizedOfferingIds, authorizedOfferingMap } =
        await loadAuthorizedLearningContext(cleanTenantId, studentId, signal);
    if (activeEnrollmentMap.size === 0 || authorizedOfferingIds.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment is required to access assessments.',
            403
        );
    }

    return fetchValidatedAssessmentListWithContext(
        query,
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        signal
    );
}

export const listMyStudentAssessments = listMyAssessments;

export async function getMyAssessmentById(
    assessmentId: string,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal,
    preflightHint?: { offeringId?: string; page?: number; limit?: number }
): Promise<StudentAssessmentSummary> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    const cleanAssessmentId = parseRequiredString(assessmentId, 'assessmentId');
    const { activeEnrollmentMap, authorizedOfferingIds, authorizedOfferingMap } =
        await loadAuthorizedLearningContext(cleanTenantId, studentId, signal);
    if (activeEnrollmentMap.size === 0 || authorizedOfferingIds.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment is required to access assessment details.',
            403
        );
    }

    return fetchVerifiedAssessmentByIdWithContext(
        cleanAssessmentId,
        cleanTenantId,
        studentId,
        authorizedOfferingIds,
        authorizedOfferingMap,
        signal,
        preflightHint
    );
}

export const getMyStudentAssessmentById = getMyAssessmentById;

export async function listMyAttendanceHistory(
    query: ListStudentAttendanceQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentAttendanceHistoryResponse> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);
    const { activeEnrollmentMap, authorizedOfferingIds, authorizedOfferingMap } =
        await loadAuthorizedLearningContext(cleanTenantId, studentId, signal);
    if (activeEnrollmentMap.size === 0 || authorizedOfferingIds.size === 0) {
        throw new ApiError(
            'Forbidden: An eligible ACTIVE enrollment is required to access attendance history.',
            403
        );
    }

    const params: Record<string, string | number> = {};
    if (query.offeringId?.trim()) {
        const cleanOffering = query.offeringId.trim();
        if (!authorizedOfferingIds.has(cleanOffering)) {
            throw new ApiError(
                'Forbidden: Offering filter is not associated with your active enrollments.',
                403
            );
        }
        params.offeringId = cleanOffering;
    }
    if (query.status !== undefined) {
        if (!isTeacherAttendanceStatus(query.status)) {
            throw new ApiError('Invalid student attendance status filter.', 400);
        }
        params.status = query.status;
    }

    const cleanFromDate = query.fromDate?.trim() ?? '';
    const cleanToDate = query.toDate?.trim() ?? '';
    if (cleanFromDate) {
        if (!isValidIsoDate(cleanFromDate) || !isValidTeacherCalendarDate(cleanFromDate)) {
            throw new ApiError('Invalid attendance filter fromDate; expected YYYY-MM-DD.', 400);
        }
        params.fromDate = cleanFromDate;
    }
    if (cleanToDate) {
        if (!isValidIsoDate(cleanToDate) || !isValidTeacherCalendarDate(cleanToDate)) {
            throw new ApiError('Invalid attendance filter toDate; expected YYYY-MM-DD.', 400);
        }
        params.toDate = cleanToDate;
    }
    if (cleanFromDate && cleanToDate && cleanFromDate > cleanToDate) {
        throw new ApiError('Invalid date range: fromDate cannot be later than toDate.', 400);
    }

    if (query.page !== undefined) {
        if (!Number.isInteger(query.page) || query.page < 1) {
            throw new ApiError('Invalid pagination page number.', 400);
        }
        params.page = query.page;
    }
    if (query.limit !== undefined) {
        if (!Number.isInteger(query.limit) || query.limit < 1) {
            throw new ApiError('Invalid pagination limit.', 400);
        }
        params.limit = query.limit;
    }

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.STUDENT.ATTENDANCE, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student attendance history response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student attendance history');
        assertNoForbiddenStudentFields(payload, 'Student attendance history response');
        assertNoForbiddenAdminAuditFields(payload, 'Student attendance history response');
        assertNoForbiddenAttendanceFields(payload, 'Student attendance history response', true);

        const rawItems = Array.isArray(payload.records)
            ? payload.records
            : Array.isArray(payload.items)
              ? payload.items
              : null;
        if (!rawItems) {
            throw new ApiError('Backend student attendance response missing items array.', 502);
        }

        const items = rawItems.map((item) =>
            parseStudentAttendanceRecordSummary(
                item,
                cleanTenantId,
                studentId,
                authorizedOfferingIds,
                authorizedOfferingMap
            )
        );
        assertUniqueRecordIds(
            items.map((item) => item.id),
            'attendance record'
        );

        const schoolTimezone = parseOptionalNullableString(
            payload.schoolTimezone,
            'attendance.schoolTimezone'
        );
        const pagination = parsePaginationMeta(payload.pagination, items.length, query.page, query.limit);
        const isPaginatedSlice = Boolean(
            pagination &&
                (pagination.total > items.length ||
                    pagination.totalPages > 1 ||
                    pagination.page < pagination.totalPages ||
                    pagination.page > 1)
        );

        let summary: StudentAttendanceHistoryResponse['summary'];
        let isSummaryComplete: boolean;

        if (payload.summary !== undefined && payload.summary !== null) {
            if (!isPlainObject(payload.summary)) {
                throw new ApiError('Invalid backend student attendance summary payload.', 502);
            }
            const rawSummary = payload.summary;
            const summaryWithoutAttendanceAbsentCount = Object.fromEntries(
                Object.entries(rawSummary).filter(([key]) => key !== 'absentCount')
            );
            assertNoForbiddenStudentFields(
                summaryWithoutAttendanceAbsentCount,
                'Student attendance summary'
            );
            assertNoForbiddenAdminAuditFields(rawSummary, 'Student attendance summary');
            assertNoForbiddenAttendanceFields(rawSummary, 'Student attendance summary');

            const totalSessions = parseRequiredStrictNonNegativeInt(
                rawSummary.totalSessions,
                'attendance.summary.totalSessions'
            );
            const presentCount = parseRequiredStrictNonNegativeInt(
                rawSummary.presentCount,
                'attendance.summary.presentCount'
            );
            const absentCount = parseRequiredStrictNonNegativeInt(
                rawSummary.absentCount,
                'attendance.summary.absentCount'
            );
            const lateCount = parseRequiredStrictNonNegativeInt(
                rawSummary.lateCount,
                'attendance.summary.lateCount'
            );
            const excusedCount = parseRequiredStrictNonNegativeInt(
                rawSummary.excusedCount,
                'attendance.summary.excusedCount'
            );

            if (presentCount + absentCount + lateCount + excusedCount !== totalSessions) {
                throw new ApiError(
                    'Contract violation: Student attendance summary status counts do not sum to totalSessions.',
                    502
                );
            }

            isSummaryComplete = parseOptionalStrictBoolean(
                rawSummary.isSummaryComplete,
                'attendance.summary.isSummaryComplete',
                true
            );
            summary = {
                totalSessions,
                presentCount,
                absentCount,
                lateCount,
                excusedCount,
                isSummaryComplete,
            };
        } else if (isPaginatedSlice) {
            // Never extrapolate an overall attendance summary from a partial paginated slice.
            summary = null;
            isSummaryComplete = false;
        } else {
            isSummaryComplete = true;
            summary = {
                totalSessions: items.length,
                presentCount: items.filter((r) => r.status === 'PRESENT').length,
                absentCount: items.filter((r) => r.status === 'ABSENT').length,
                lateCount: items.filter((r) => r.status === 'LATE').length,
                excusedCount: items.filter((r) => r.status === 'EXCUSED').length,
                isSummaryComplete: true,
            };
        }

        return {
            tenantId: cleanTenantId,
            studentId,
            ...(schoolTimezone !== undefined ? { schoolTimezone } : {}),
            summary,
            isSummaryComplete,
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

export const getMyStudentAttendanceHistory = listMyAttendanceHistory;

export async function getMyFinancialOverview(
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<StudentFinanceOverviewResponse> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.STUDENT.FINANCE_OVERVIEW, {
            signal,
        });
        const payload = response.data;
        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student financial overview response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student financial overview');
        assertNoForbiddenFinanceFieldsRecursive(payload, 'Student financial overview');

        const resTenantId = parseRequiredString(payload.tenantId, 'financeOverview.tenantId');
        assertMatchingTenantId(resTenantId, cleanTenantId, 'student financial overview');
        const resStudentId = parseRequiredString(payload.studentId, 'financeOverview.studentId');
        assertMatchingStudentOwnership(resStudentId, studentId, 'student financial overview');

        let balanceRaw: unknown;
        if (payload.balanceSummary !== undefined) {
            if (!isPlainObject(payload.balanceSummary)) {
                throw new ApiError('Invalid backend student balance summary payload.', 502);
            }
            balanceRaw = payload.balanceSummary;
        } else {
            balanceRaw = payload;
        }

        const balanceSummary = parseStudentReadOnlyBalanceSummary(
            balanceRaw,
            cleanTenantId,
            studentId
        );

        if (payload.currency !== undefined && payload.currency !== null) {
            const topCurrency = normalizeStudentFinanceCurrency(payload.currency);
            if (!topCurrency || topCurrency !== balanceSummary.currency) {
                throw new ApiError(
                    'Contract violation: Student financial overview currency mismatch.',
                    502
                );
            }
        }

        const rawFees = Array.isArray(payload.feeObligations)
            ? payload.feeObligations
            : Array.isArray(payload.fees)
              ? payload.fees
              : null;
        if (!rawFees) {
            throw new ApiError(
                'Backend student financial overview missing feeObligations array.',
                502
            );
        }

        const feeObligations = rawFees.map((item) =>
            parseStudentFeeObligationItem(
                item,
                cleanTenantId,
                studentId,
                balanceSummary.currency
            )
        );
        assertUniqueRecordIds(
            feeObligations.map((item) => item.id),
            'fee obligation'
        );

        const includesAllFees = parseOptionalStrictBoolean(
            payload.includesAllFeeObligations,
            'financeOverview.includesAllFeeObligations',
            true
        );
        if (includesAllFees) {
            const nonWaivedSum = sumSafeMinorUnits(
                feeObligations
                    .filter((fee) => fee.status !== 'WAIVED')
                    .map((fee) => fee.totalAmountMinor)
            );
            if (nonWaivedSum === null) {
                throw new ApiError(
                    'Contract violation: Student fee obligation sum overflow or invalid minor units.',
                    502
                );
            }
            if (nonWaivedSum !== balanceSummary.totalAssignedFeesMinor) {
                throw new ApiError(
                    'Contract violation: Total assigned fees contradicts the sum of non-WAIVED fee obligations.',
                    502
                );
            }
        }

        return {
            tenantId: resTenantId,
            studentId: resStudentId,
            currency: balanceSummary.currency,
            balanceSummary,
            feeObligations,
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

export async function listMyPaymentHistory(
    query: ListStudentPaymentsQuery,
    expectedTenantId: string | null,
    actor: AuthenticatedUser | null,
    signal?: AbortSignal
): Promise<ListStudentFinancialPaymentsResponse> {
    const { cleanTenantId, studentId } = assertStudentPortalSession(actor, expectedTenantId);

    const filterError = validateStudentPaymentQueryFilters(query);
    if (filterError) {
        throw new ApiError(filterError, 400);
    }

    const params: Record<string, string | number> = {};
    if (query.status) params.status = query.status;
    if (query.paymentMethod) params.paymentMethod = query.paymentMethod;
    if (typeof query.page === 'number' && query.page >= 1) params.page = query.page;
    if (typeof query.limit === 'number' && query.limit >= 1) params.limit = query.limit;

    try {
        const response = await apiClient.get<unknown>(API_ENDPOINTS.STUDENT.FINANCE_PAYMENTS, {
            params: Object.keys(params).length > 0 ? params : undefined,
            signal,
        });
        const payload = response.data;

        if (Array.isArray(payload)) {
            const items = payload.map((item) =>
                parseStudentPaymentHistoryItem(item, cleanTenantId, studentId)
            );
            assertUniqueRecordIds(
                items.map((item) => item.id),
                'payment'
            );
            let arrayCurrency: string | undefined;
            for (const item of items) {
                if (!arrayCurrency) {
                    arrayCurrency = item.currency;
                } else if (item.currency !== arrayCurrency) {
                    throw new ApiError(
                        'Contract violation: Multiple currencies detected in student payment history.',
                        502
                    );
                }
            }
            return {
                tenantId: cleanTenantId,
                studentId,
                ...(arrayCurrency ? { currency: arrayCurrency } : {}),
                items,
            };
        }

        if (!isPlainObject(payload)) {
            throw new ApiError('Invalid backend student payment history response.', 502);
        }
        assertEnvelopeHeader(payload, cleanTenantId, studentId, 'Student payment history');
        assertNoForbiddenFinanceFieldsRecursive(payload, 'Student payment history');

        let responseCurrency: string | undefined;
        if (payload.currency !== undefined && payload.currency !== null) {
            const cleanCurrency = normalizeStudentFinanceCurrency(payload.currency);
            if (!cleanCurrency) {
                throw new ApiError('Invalid backend student payment history currency code.', 502);
            }
            responseCurrency = cleanCurrency;
        }

        const rawItems = Array.isArray(payload.payments)
            ? payload.payments
            : Array.isArray(payload.items)
              ? payload.items
              : null;
        if (!rawItems) {
            throw new ApiError('Backend student payment history missing items array.', 502);
        }

        const items = rawItems.map((item) =>
            parseStudentPaymentHistoryItem(item, cleanTenantId, studentId)
        );
        assertUniqueRecordIds(
            items.map((item) => item.id),
            'payment'
        );

        let itemCurrency = responseCurrency;
        for (const item of items) {
            if (!itemCurrency) {
                itemCurrency = item.currency;
            } else if (item.currency !== itemCurrency) {
                throw new ApiError(
                    'Contract violation: Student payment currency mismatch across payment history records.',
                    502
                );
            }
        }

        const pagination = parsePaginationMeta(
            payload.pagination,
            items.length,
            query.page,
            query.limit
        );
        return {
            tenantId: cleanTenantId,
            studentId,
            ...(itemCurrency ? { currency: itemCurrency } : {}),
            items,
            ...(pagination ? { pagination } : {}),
        };
    } catch (error: unknown) {
        rethrowNormalizedApiError(error);
    }
}

export const listMyStudentPayments = listMyPaymentHistory;
export const listMyFinancialPayments = listMyPaymentHistory;

export type StudentAttendanceRecordParsed = StudentAttendanceRecordSummary;
export type StudentPaymentHistoryParsed = StudentFinancialPaymentSummary;
