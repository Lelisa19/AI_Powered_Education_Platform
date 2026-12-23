import type { AuthenticatedUser } from '../../../types/auth';
import { ApiError } from '../../../services/api/api-error';
import {
    isAcademicCalendarStatus,
    isValidIsoDate,
} from '../../academic/schemas/academic-structure-schema';
import type { FeeAssignmentStatus, FeeCategory } from '../../accountants/types/accountant.types';
import {
    FINANCE_LIMITS,
    formatPaymentMethodLabel,
    formatPaymentStatusLabel,
    fromMinorUnits,
    isPaymentMethod,
    isPaymentStatus,
    toMinorUnits,
} from '../../accountants/schemas/accountant-schema';
import { formatCurrency } from '../../accountants/utils/currency-formatters';
import {
    formatEnrollmentStatusLabel,
    formatEnrollmentTypeLabel,
    isEnrollmentLifecycleStatus,
    isEnrollmentType,
} from '../../enrollment/schemas/enrollment-schema';
import {
    formatStaffDate,
    formatStaffDateTime,
    formatStudentStatusLabel,
    isStudentAccountStatus,
} from '../../students/schemas/student-management-schema';
import type { StudentRegistrationSource } from '../../students/types/student-management.types';
import {
    formatAssessmentKindLabel,
    formatAssessmentStatusLabel,
    formatAttendanceStatusLabel,
    formatCourseworkStatusLabel,
    formatScoreEntryStatusLabel,
    formatSubmissionStatusLabel,
    formatTeacherDateTimeDisplay,
    fromScoreHundredths,
    hasDisallowedAnnouncementControlChars,
    isOfferingLifecycleStatus,
    isTeacherAssessmentKind,
    isTeacherAssessmentStatus,
    isTeacherAssignmentScope,
    isTeacherAttendanceStatus,
    isTeacherProgramType,
    isTeacherScoreEntryStatus,
    isTeacherSubmissionStatus,
    isValidTeacherCalendarDate,
    parseDecimalScoreToHundredths,
    TEACHER_PORTAL_LIMITS,
    toScoreHundredths,
} from '../../teachers/schemas/teacher-portal-schema';
import type {
    ListStudentAssessmentsQuery,
    ListStudentPaymentsQuery,
    StudentAssessmentStatus,
    StudentAssessmentSummary,
    StudentAssignmentStatus,
    StudentAssignmentSummary,
    StudentFinancialPaymentMethod,
    StudentFinancialPaymentStatus,
    StudentPlainTextSubmission,
    StudentPortalAccessEvaluation,
    StudentPublishedAssessmentResult,
} from '../types/student-portal.types';
import type { TeacherAssessmentKind } from '../../teachers/types/teacher-portal.types';

export {
    FINANCE_LIMITS,
    TEACHER_PORTAL_LIMITS,
    formatAssessmentKindLabel,
    formatAssessmentStatusLabel,
    formatAttendanceStatusLabel,
    formatCourseworkStatusLabel,
    formatScoreEntryStatusLabel,
    formatCurrency,
    formatEnrollmentStatusLabel,
    formatEnrollmentTypeLabel,
    formatPaymentMethodLabel,
    formatPaymentStatusLabel,
    fromMinorUnits,
    formatStaffDate,
    formatStaffDateTime,
    formatStudentStatusLabel,
    formatSubmissionStatusLabel,
    formatTeacherDateTimeDisplay,
    fromScoreHundredths,
    hasDisallowedAnnouncementControlChars,
    isAcademicCalendarStatus,
    isEnrollmentLifecycleStatus,
    isEnrollmentType,
    isOfferingLifecycleStatus,
    isPaymentMethod,
    isPaymentStatus,
    isStudentAccountStatus,
    isTeacherAssessmentKind,
    isTeacherAssessmentStatus,
    isTeacherAssignmentScope,
    isTeacherAttendanceStatus,
    isTeacherProgramType,
    isTeacherScoreEntryStatus,
    isTeacherSubmissionStatus,
    isValidIsoDate,
    isValidTeacherCalendarDate,
    parseDecimalScoreToHundredths,
    toMinorUnits,
    toScoreHundredths,
};

export const STUDENT_PORTAL_LIMITS = {
    SUBMISSION_TEXT_MIN: 1,
    SUBMISSION_TEXT_MAX: 10000,
    CURRENCY_MAX: 10,
} as const;

const ISO_TIMESTAMP_PATTERN =
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

export function isValidStudentIsoTimestamp(value: string): boolean {
    const trimmed = value.trim();
    if (!ISO_TIMESTAMP_PATTERN.test(trimmed)) {
        return false;
    }
    const parsedMs = Date.parse(trimmed);
    return Number.isFinite(parsedMs);
}

export function isStudentRegistrationSource(
    value: unknown
): value is StudentRegistrationSource {
    return value === 'SELF_REGISTRATION' || value === 'ADMIN_ACTIVATION';
}

export function isStudentAssignmentVisibleStatus(
    value: unknown
): value is StudentAssignmentStatus {
    return value === 'PUBLISHED' || value === 'CLOSED';
}

export function isStudentAssessmentVisibleStatus(
    value: unknown
): value is StudentAssessmentStatus {
    return value === 'PUBLISHED' || value === 'CLOSED';
}

export function isFeeCategory(value: unknown): value is FeeCategory {
    return (
        value === 'PROGRAM_TUITION' ||
        value === 'COURSE_FEE' ||
        value === 'REGISTRATION_FEE' ||
        value === 'EXAM_FEE' ||
        value === 'OTHER'
    );
}

export function isFeeAssignmentStatus(value: unknown): value is FeeAssignmentStatus {
    return (
        value === 'UNPAID' ||
        value === 'PARTIALLY_PAID' ||
        value === 'PAID' ||
        value === 'OVERDUE' ||
        value === 'WAIVED'
    );
}

export function isValidNonNegativeMoneyAmount(value: unknown): value is number {
    return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= FINANCE_LIMITS.AMOUNT_MAX
    );
}

const SUPPORTED_STUDENT_FINANCE_CURRENCIES = new Set<string>([
    'ETB',
    'USD',
    'EUR',
    'GBP',
    'KES',
    'UGX',
    'TZS',
    'RWF',
    'DJF',
    'ERN',
    'SOS',
    'SDG',
    'ZAR',
    'CAD',
    'AUD',
    'CHF',
    'JPY',
    'CNY',
    'INR',
    'AED',
    'SAR',
]);

export const FINANCE_AMOUNT_MAX_MINOR = FINANCE_LIMITS.AMOUNT_MAX * 100;

export function isValidMinorUnitsAmount(value: unknown, minMinor = 0): value is number {
    return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= minMinor &&
        value <= FINANCE_AMOUNT_MAX_MINOR
    );
}

export function isValidPositiveMinorUnitsAmount(value: unknown): value is number {
    return isValidMinorUnitsAmount(value, 1);
}

export function sumSafeMinorUnits(amounts: readonly number[]): number | null {
    let total = 0;
    for (const amount of amounts) {
        if (!isValidMinorUnitsAmount(amount, 0)) {
            return null;
        }
        const next = total + amount;
        if (!Number.isSafeInteger(next) || next < 0) {
            return null;
        }
        total = next;
    }
    return total;
}

export function isValidCurrencyCode(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim().toUpperCase();
    return /^[A-Z]{3}$/.test(trimmed) && SUPPORTED_STUDENT_FINANCE_CURRENCIES.has(trimmed);
}

export function normalizeStudentFinanceCurrency(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const normalized = value.trim().toUpperCase();
    return isValidCurrencyCode(normalized) ? normalized : null;
}

export function formatStudentMinorCurrency(
    minorUnits: number | null | undefined,
    currency = 'ETB'
): string {
    const cleanCurrency = normalizeStudentFinanceCurrency(currency) ?? 'ETB';
    if (
        minorUnits === null ||
        minorUnits === undefined ||
        typeof minorUnits !== 'number' ||
        !Number.isSafeInteger(minorUnits)
    ) {
        return 'Unavailable';
    }
    return formatCurrency(fromMinorUnits(minorUnits), {
        currency: cleanCurrency,
    });
}

export const STUDENT_FINANCIAL_PAYMENT_STATUSES: readonly StudentFinancialPaymentStatus[] = [
    'PENDING_VERIFICATION',
    'VERIFIED',
    'REJECTED',
];

export const STUDENT_FINANCIAL_PAYMENT_METHODS: readonly StudentFinancialPaymentMethod[] = [
    'TELEBIRR',
    'CBE_BIRR',
    'PAGUME',
    'CASH',
    'BANK_TRANSFER',
];

export function validateStudentPaymentQueryFilters(
    query: ListStudentPaymentsQuery
): string | null {
    if (query.status !== undefined && !isPaymentStatus(query.status)) {
        return 'Invalid student payment status filter.';
    }
    if (query.paymentMethod !== undefined && !isPaymentMethod(query.paymentMethod)) {
        return 'Invalid student payment method filter.';
    }
    if (
        query.page !== undefined &&
        (typeof query.page !== 'number' || !Number.isSafeInteger(query.page) || query.page < 1)
    ) {
        return 'Invalid payment history page number.';
    }
    if (
        query.limit !== undefined &&
        (typeof query.limit !== 'number' ||
            !Number.isSafeInteger(query.limit) ||
            query.limit < 1 ||
            query.limit > 100)
    ) {
        return 'Invalid payment history page limit.';
    }
    return null;
}

export function formatStudentFeeCategoryLabel(category: FeeCategory): string {
    switch (category) {
        case 'PROGRAM_TUITION':
            return 'Program Tuition';
        case 'COURSE_FEE':
            return 'Course Fee';
        case 'REGISTRATION_FEE':
            return 'Registration Fee';
        case 'EXAM_FEE':
            return 'Exam Fee';
        case 'OTHER':
            return 'Other Fee';
    }
}

export function formatStudentFeeStatusLabel(status: FeeAssignmentStatus): string {
    switch (status) {
        case 'UNPAID':
            return 'Unpaid';
        case 'PARTIALLY_PAID':
            return 'Partially Paid';
        case 'PAID':
            return 'Paid';
        case 'OVERDUE':
            return 'Overdue';
        case 'WAIVED':
            return 'Waived';
    }
}

export function getStudentPaymentStatusNotice(status: StudentFinancialPaymentStatus): string {
    switch (status) {
        case 'VERIFIED':
            return 'Verified — credited toward your assigned balance.';
        case 'PENDING_VERIFICATION':
            return 'Pending Verification — does not reduce your outstanding balance until verified by the school accountant.';
        case 'REJECTED':
            return 'Rejected — contact your school accountant for clarification.';
    }
}

/**
 * Evaluates whether the authenticated session may enter normal Student Portal workspaces,
 * restricted pending-account status UI, or must fail closed.
 *
 * Notice: Frontend evaluation enforces UI boundaries only; the backend must enforce the exact
 * same account status, policy, and active-enrollment rules on every API request.
 */
export function resolveStudentPortalAccess(
    user: AuthenticatedUser | null,
    tenantAllowPendingPolicy = false
): StudentPortalAccessEvaluation {
    if (
        !user ||
        user.accountType !== 'SCHOOL' ||
        !user.roles.includes('STUDENT') ||
        typeof user.tenantId !== 'string' ||
        user.tenantId.trim() === '' ||
        typeof user.id !== 'string' ||
        user.id.trim() === ''
    ) {
        return {
            mode: 'DENIED_SESSION',
            canAccessPortal: false,
            canAccessProtectedResources: false,
            accountStatus: null,
            allowPendingPolicy: false,
            title: 'Student Session Required',
            message: 'Sign in with a verified school Student account to continue.',
        };
    }

    // Session policy takes precedence when supplied as a boolean via `/auth/me`; otherwise defaults fail-closed.
    const allowPendingPolicy =
        typeof user.allowPendingStudentPortalAccess === 'boolean'
            ? user.allowPendingStudentPortalAccess
            : tenantAllowPendingPolicy === true;

    const status = user.status;
    if (!isStudentAccountStatus(status)) {
        return {
            mode: 'DENIED_MISSING_STATUS',
            canAccessPortal: false,
            canAccessProtectedResources: false,
            accountStatus: null,
            allowPendingPolicy,
            title: 'Account Status Verification Required',
            message:
                'Protected Student Portal features fail closed when the authenticated Student account status is missing or unverified.',
        };
    }

    if (status === 'ACTIVE') {
        return {
            mode: 'FULL_PORTAL',
            canAccessPortal: true,
            canAccessProtectedResources: true,
            accountStatus: 'ACTIVE',
            allowPendingPolicy,
            title: 'Active Student Account',
            message: 'Your Student account is active. Learning access depends on eligible active enrollments.',
        };
    }

    if (status === 'PENDING_ACTIVATION' || status === 'PENDING_APPROVAL') {
        if (allowPendingPolicy) {
            return {
                mode: 'RESTRICTED_PENDING',
                canAccessPortal: true,
                canAccessProtectedResources: false,
                accountStatus: status,
                allowPendingPolicy: true,
                title:
                    status === 'PENDING_ACTIVATION'
                        ? 'Account Activation Pending'
                        : 'Registration Approval Pending',
                message:
                    status === 'PENDING_ACTIVATION'
                        ? 'Your Student account is awaiting email activation. Courses, assignments, assessments, attendance, and financial records remain locked until your account becomes ACTIVE.'
                        : 'Your registration is pending School Admin approval. Learning courses, assessments, attendance, and financial records remain locked until your account is approved and activated.',
            };
        }

        return {
            mode: 'DENIED_PENDING',
            canAccessPortal: false,
            canAccessProtectedResources: false,
            accountStatus: status,
            allowPendingPolicy: false,
            title:
                status === 'PENDING_ACTIVATION'
                    ? 'Account Activation Required'
                    : 'Registration Pending Approval',
            message:
                'Student Portal access is currently disabled for pending accounts under school policy. Contact your school administration after activation or approval.',
        };
    }

    if (status === 'SUSPENDED') {
        return {
            mode: 'DENIED_SUSPENDED',
            canAccessPortal: false,
            canAccessProtectedResources: false,
            accountStatus: 'SUSPENDED',
            allowPendingPolicy,
            title: 'Student Account Suspended',
            message:
                'Your Student account is currently suspended. Protected Student Portal access is disabled.',
        };
    }

    return {
        mode: 'DENIED_REJECTED',
        canAccessPortal: false,
        canAccessProtectedResources: false,
        accountStatus: 'REJECTED',
        allowPendingPolicy,
        title: 'Registration Not Approved',
        message:
            'This student registration has been rejected and cannot access Student Portal workspaces.',
    };
}

/**
 * Validates plain-text student assignment submission content (Step 7.10 foundation contract).
 */
export function validatePlainTextSubmissionInput(
    rawText: unknown
): { valid: true; value: string } | { valid: false; error: string } {
    if (typeof rawText !== 'string') {
        return { valid: false, error: 'Submission response text is required.' };
    }
    const cleanText = rawText.trim();
    if (cleanText.length < STUDENT_PORTAL_LIMITS.SUBMISSION_TEXT_MIN) {
        return { valid: false, error: 'Enter your assignment response before submitting.' };
    }
    if (hasDisallowedAnnouncementControlChars(cleanText)) {
        return {
            valid: false,
            error: 'Submission text contains unsupported control characters.',
        };
    }
    if (cleanText.length > STUDENT_PORTAL_LIMITS.SUBMISSION_TEXT_MAX) {
        return {
            valid: false,
            error: `Submission response must not exceed ${STUDENT_PORTAL_LIMITS.SUBMISSION_TEXT_MAX} characters.`,
        };
    }
    return { valid: true, value: cleanText };
}

export type StudentPortalErrorKind =
    | 'NONE'
    | 'BACKEND_UNAVAILABLE'
    | 'AUTH_ERROR'
    | 'FORBIDDEN'
    | 'SECURITY_OR_CONTRACT'
    | 'REQUEST_FAILED';

export function formatStudentEnrollmentContextLabel(item: {
    academicYearName?: string | null;
    termName?: string | null;
    academicClassName?: string | null;
    sectionName?: string | null;
}): string {
    const parts: string[] = [];
    if (item.academicClassName) parts.push(item.academicClassName);
    if (item.sectionName) parts.push(item.sectionName);
    if (item.academicYearName) parts.push(item.academicYearName);
    if (item.termName) parts.push(item.termName);
    return parts.join(' • ');
}

export function classifyStudentPortalError(
    err: unknown,
    unavailableMessage: string,
    fallbackMessage: string,
    isUnavailable: (error: unknown) => boolean,
    isSecurityOrContract: (error: unknown) => boolean
): { kind: StudentPortalErrorKind; message: string } {
    if (isSecurityOrContract(err)) {
        return {
            kind: 'SECURITY_OR_CONTRACT',
            message:
                err instanceof ApiError && err.message
                    ? err.message
                    : 'Backend response failed student ownership or tenant validation.',
        };
    }
    if (err instanceof ApiError && err.statusCode === 401) {
        return {
            kind: 'AUTH_ERROR',
            message: err.message || 'Your school session could not be verified.',
        };
    }
    if (err instanceof ApiError && err.statusCode === 403) {
        return {
            kind: 'FORBIDDEN',
            message: err.message || 'Access to this Student Portal resource is forbidden.',
        };
    }
    if (isUnavailable(err)) {
        return {
            kind: 'BACKEND_UNAVAILABLE',
            message: unavailableMessage,
        };
    }
    return {
        kind: 'REQUEST_FAILED',
        message: err instanceof ApiError && err.message ? err.message : fallbackMessage,
    };
}

// ==================== Step 7.12 Course Announcements & Attendance Schemas ====================

export const STUDENT_ANNOUNCEMENT_TEXT_LIMITS = {
    SEARCH_MAX: 100,
    TITLE_MIN: 2,
    TITLE_MAX: 150,
    BODY_MIN: 1,
    BODY_MAX: 5000,
} as const;

export const STUDENT_ATTENDANCE_STATUSES = [
    'PRESENT',
    'ABSENT',
    'LATE',
    'EXCUSED',
] as const;

export function isStudentAnnouncementContentValid(title: string, body: string): boolean {
    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (
        cleanTitle.length < STUDENT_ANNOUNCEMENT_TEXT_LIMITS.TITLE_MIN ||
        cleanTitle.length > STUDENT_ANNOUNCEMENT_TEXT_LIMITS.TITLE_MAX ||
        cleanTitle.includes('\n') ||
        cleanTitle.includes('\r') ||
        hasDisallowedAnnouncementControlChars(cleanTitle)
    ) {
        return false;
    }
    if (
        cleanBody.length < STUDENT_ANNOUNCEMENT_TEXT_LIMITS.BODY_MIN ||
        cleanBody.length > STUDENT_ANNOUNCEMENT_TEXT_LIMITS.BODY_MAX ||
        hasDisallowedAnnouncementControlChars(cleanBody)
    ) {
        return false;
    }
    return true;
}

export function validateStudentAnnouncementSearchFilter(search: string): string | null {
    const cleanSearch = search.trim();
    if (!cleanSearch) return null;
    if (hasDisallowedAnnouncementControlChars(cleanSearch)) {
        return 'Search query contains unsupported control characters.';
    }
    if (cleanSearch.length > STUDENT_ANNOUNCEMENT_TEXT_LIMITS.SEARCH_MAX) {
        return `Search query cannot exceed ${STUDENT_ANNOUNCEMENT_TEXT_LIMITS.SEARCH_MAX} characters.`;
    }
    return null;
}

export function validateStudentAttendanceDateRange(
    fromDate?: string,
    toDate?: string
): string | null {
    const cleanFrom = fromDate?.trim() ?? '';
    const cleanTo = toDate?.trim() ?? '';

    if (cleanFrom && !isValidTeacherCalendarDate(cleanFrom)) {
        return 'From date must be a valid calendar date (YYYY-MM-DD).';
    }
    if (cleanTo && !isValidTeacherCalendarDate(cleanTo)) {
        return 'To date must be a valid calendar date (YYYY-MM-DD).';
    }
    if (cleanFrom && cleanTo && cleanFrom > cleanTo) {
        return 'From date cannot be later than To date.';
    }
    return null;
}

export function formatStudentCalendarDateDisplay(value?: string | null): string {
    const clean = value?.trim();
    if (!clean) return '—';
    if (!isValidTeacherCalendarDate(clean)) return '—';
    const [yearRaw, monthRaw, dayRaw] = clean.split('-');
    const year = Number(yearRaw);
    const month = Number(monthRaw);
    const day = Number(dayRaw);
    const utcDate = new Date(Date.UTC(year, month - 1, day));
    if (Number.isNaN(utcDate.getTime())) return clean;
    return utcDate.toLocaleDateString('en-US', {
        timeZone: 'UTC',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
}

export function formatStudentTimestampDisplay(value?: string | null): string {
    if (!value) return '—';
    const clean = value.trim();
    if (!clean || !isValidStudentIsoTimestamp(clean)) return '—';
    return formatTeacherDateTimeDisplay(clean);
}

export interface StudentPortalUiError {
    kind: StudentPortalErrorKind;
    title: string;
    message: string;
    isRetryable: boolean;
}

export function toStudentPortalUiError(classified: {
    kind: StudentPortalErrorKind;
    message: string;
}): StudentPortalUiError {
    switch (classified.kind) {
        case 'BACKEND_UNAVAILABLE':
            return {
                kind: classified.kind,
                title: 'Student Endpoint Unavailable',
                message: classified.message,
                isRetryable: true,
            };
        case 'SECURITY_OR_CONTRACT':
            return {
                kind: classified.kind,
                title: 'Verification Failed',
                message: classified.message,
                isRetryable: false,
            };
        case 'FORBIDDEN':
            return {
                kind: classified.kind,
                title: 'Access Restricted',
                message: classified.message,
                isRetryable: false,
            };
        case 'AUTH_ERROR':
            return {
                kind: classified.kind,
                title: 'Session Verification Required',
                message: classified.message,
                isRetryable: false,
            };
        default:
            return {
                kind: classified.kind,
                title: 'Unable to Load Records',
                message: classified.message,
                isRetryable: true,
            };
    }
}

// ==================== Step 7.14 Assignments & Submissions Schemas ====================

export const STUDENT_ASSIGNMENT_VISIBLE_STATUSES: readonly StudentAssignmentStatus[] = [
    'PUBLISHED',
    'CLOSED',
];

export const STUDENT_IDEMPOTENCY_KEY_LIMITS = {
    MIN: 8,
    MAX: 128,
} as const;

export function validateStudentAssignmentSearchFilter(search: string): string | null {
    const cleanSearch = search.trim();
    if (!cleanSearch) return null;
    if (hasDisallowedAnnouncementControlChars(cleanSearch)) {
        return 'Search query contains unsupported control characters.';
    }
    if (cleanSearch.length > TEACHER_PORTAL_LIMITS.SEARCH_MAX) {
        return `Search query cannot exceed ${TEACHER_PORTAL_LIMITS.SEARCH_MAX} characters.`;
    }
    return null;
}

export function generateSubmissionIdempotencyKey(): string {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
        return `stu-sub-${globalThis.crypto.randomUUID()}`;
    }
    const rand = Math.random().toString(36).slice(2, 12);
    return `stu-sub-${Date.now().toString(36)}-${rand}`;
}

export function validateSubmissionIdempotencyKey(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (
        trimmed.length < STUDENT_IDEMPOTENCY_KEY_LIMITS.MIN ||
        trimmed.length > STUDENT_IDEMPOTENCY_KEY_LIMITS.MAX
    ) {
        return null;
    }
    if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) {
        return null;
    }
    return trimmed;
}

export function isValidStudentAssignmentScore(
    score: unknown,
    maxScore?: number | null
): score is number {
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0) {
        return false;
    }
    const ceiling =
        typeof maxScore === 'number' && Number.isFinite(maxScore) && maxScore > 0
            ? maxScore
            : TEACHER_PORTAL_LIMITS.SCORE_MAX;
    if (ceiling > TEACHER_PORTAL_LIMITS.SCORE_MAX) {
        return false;
    }
    const scoreText = score.toString();
    const check = parseDecimalScoreToHundredths(scoreText, ceiling);
    return check.valid;
}

export function formatStudentAssignmentDueDisplay(
    dueAt?: string | null,
    schoolTimezone?: string | null
): {
    label: string;
    timezoneNote: string | null;
} {
    const clean = dueAt?.trim();
    if (!clean || !isValidStudentIsoTimestamp(clean)) {
        return { label: 'No due date', timezoneNote: null };
    }
    const tz = schoolTimezone?.trim() || null;
    if (tz) {
        try {
            const formatted = new Date(clean).toLocaleString('en-US', {
                timeZone: tz,
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
            });
            return { label: formatted, timezoneNote: `School timezone (${tz})` };
        } catch {
            // Fall through safely to browser local timezone display
        }
    }
    return {
        label: formatTeacherDateTimeDisplay(clean),
        timezoneNote: 'Your local device timezone (server enforces authoritative UTC deadline)',
    };
}

export interface StudentSubmissionEligibilityEvaluation {
    canShowEditor: boolean;
    canSubmitAction: boolean;
    isReadOnlyClosed: boolean;
    isPastDueBlock: boolean;
    isLockedAfterGrade: boolean;
    isAlreadySubmittedLocked: boolean;
    isResubmitAllowed: boolean;
    lockMessage: string | null;
}

export function evaluateStudentAssignmentSubmissionState(
    assignment: Pick<
        StudentAssignmentSummary,
        'status' | 'dueAt' | 'canSubmit' | 'canResubmit' | 'isPastDue' | 'lockReason'
    >,
    submission: Pick<StudentPlainTextSubmission, 'status' | 'canResubmit'> | null
): StudentSubmissionEligibilityEvaluation {
    if (assignment.status === 'CLOSED') {
        return {
            canShowEditor: false,
            canSubmitAction: false,
            isReadOnlyClosed: true,
            isPastDueBlock: false,
            isLockedAfterGrade: false,
            isAlreadySubmittedLocked: false,
            isResubmitAllowed: false,
            lockMessage:
                assignment.lockReason?.trim() ||
                'This assignment is CLOSED. Instructions and any existing submission remain read-only.',
        };
    }

    if (submission && submission.status === 'GRADED') {
        return {
            canShowEditor: false,
            canSubmitAction: false,
            isReadOnlyClosed: false,
            isPastDueBlock: false,
            isLockedAfterGrade: true,
            isAlreadySubmittedLocked: true,
            isResubmitAllowed: false,
            lockMessage:
                'This submission has already been GRADED and is permanently locked against student edits.',
        };
    }

    if (assignment.isPastDue === true) {
        return {
            canShowEditor: false,
            canSubmitAction: false,
            isReadOnlyClosed: false,
            isPastDueBlock: true,
            isLockedAfterGrade: false,
            isAlreadySubmittedLocked: false,
            isResubmitAllowed: false,
            lockMessage:
                assignment.lockReason?.trim() ||
                'The assignment deadline has passed. Submissions are blocked under Release 1 hard cutoff rules.',
        };
    }

    if (assignment.canSubmit === false) {
        return {
            canShowEditor: false,
            canSubmitAction: false,
            isReadOnlyClosed: false,
            isPastDueBlock: false,
            isLockedAfterGrade: false,
            isAlreadySubmittedLocked: submission !== null,
            isResubmitAllowed: false,
            lockMessage:
                assignment.lockReason?.trim() ||
                'Submissions are currently locked by backend policy for this assignment.',
        };
    }

    if (
        assignment.canSubmit !== true &&
        assignment.isPastDue !== false &&
        assignment.dueAt &&
        isValidStudentIsoTimestamp(assignment.dueAt) &&
        Date.now() > Date.parse(assignment.dueAt)
    ) {
        return {
            canShowEditor: false,
            canSubmitAction: false,
            isReadOnlyClosed: false,
            isPastDueBlock: true,
            isLockedAfterGrade: false,
            isAlreadySubmittedLocked: false,
            isResubmitAllowed: false,
            lockMessage:
                'The due date has passed according to your clock; hard cutoff blocks submissions past the deadline (server clock remains authoritative).',
        };
    }

    const explicitResubmit =
        assignment.canResubmit === true || submission?.canResubmit === true;

    if (submission !== null && !explicitResubmit) {
        return {
            canShowEditor: false,
            canSubmitAction: false,
            isReadOnlyClosed: false,
            isPastDueBlock: false,
            isLockedAfterGrade: false,
            isAlreadySubmittedLocked: true,
            isResubmitAllowed: false,
            lockMessage:
                submission.status === 'RETURNED'
                    ? 'Your submission was marked Returned (informational). Resubmission is enabled only when the backend explicitly grants resubmission permission.'
                    : 'Your authoritative submission has been recorded. Resubmission is not enabled for this assignment.',
        };
    }

    return {
        canShowEditor: true,
        canSubmitAction: true,
        isReadOnlyClosed: false,
        isPastDueBlock: false,
        isLockedAfterGrade: false,
        isAlreadySubmittedLocked: false,
        isResubmitAllowed: submission !== null && explicitResubmit,
        lockMessage: null,
    };
}

// ==================== Step 7.15 Assessments & Published Results Schemas ====================

export const STUDENT_ASSESSMENT_VISIBLE_STATUSES: readonly StudentAssessmentStatus[] = [
    'PUBLISHED',
    'CLOSED',
];

export const STUDENT_ASSESSMENT_KINDS: readonly TeacherAssessmentKind[] = [
    'QUIZ',
    'EXAM',
    'TEST',
    'PROJECT',
    'PRACTICAL',
];

export const validateStudentAssessmentSearchFilter = validateStudentAssignmentSearchFilter;

export function isValidStudentAssessmentMaxScore(maxScore: unknown): maxScore is number {
    if (typeof maxScore !== 'number' || !Number.isFinite(maxScore) || maxScore <= 0) {
        return false;
    }
    if (maxScore > TEACHER_PORTAL_LIMITS.SCORE_MAX) {
        return false;
    }
    return parseDecimalScoreToHundredths(
        maxScore.toString(),
        TEACHER_PORTAL_LIMITS.SCORE_MAX
    ).valid;
}

export function isValidStudentAssessmentScore(
    score: unknown,
    maxScore?: number | null
): score is number {
    if (maxScore !== undefined && maxScore !== null && !isValidStudentAssessmentMaxScore(maxScore)) {
        return false;
    }
    return isValidStudentAssignmentScore(score, maxScore);
}

export function validateStudentAssessmentQueryFilters(
    query: ListStudentAssessmentsQuery
): string | null {
    if (query.status !== undefined && !isStudentAssessmentVisibleStatus(query.status)) {
        return 'Invalid student assessment status filter.';
    }
    if (query.kind !== undefined && !isTeacherAssessmentKind(query.kind)) {
        return 'Invalid student assessment kind filter.';
    }
    if (
        query.resultsPublished !== undefined &&
        typeof query.resultsPublished !== 'boolean'
    ) {
        return 'Invalid student assessment result publication filter.';
    }
    if (query.offeringId !== undefined) {
        const cleanOffering = query.offeringId.trim();
        if (cleanOffering && hasDisallowedAnnouncementControlChars(cleanOffering)) {
            return 'Course offering filter contains unsupported characters.';
        }
    }
    if (query.search !== undefined) {
        return validateStudentAssessmentSearchFilter(query.search);
    }
    return null;
}

export interface StudentAssessmentDisplayEvaluation {
    publicationState: 'PUBLISHED_WITH_RESULT' | 'PUBLISHED_NO_RESULT' | 'AWAITING_RESULTS';
    isClosedReadOnly: boolean;
    statusLabel: string;
    statusDescription: string;
}

export function evaluateStudentAssessmentDisplayState(
    assessment: Pick<StudentAssessmentSummary, 'status' | 'resultsPublished' | 'ownResult'>
): StudentAssessmentDisplayEvaluation {
    const isClosedReadOnly = assessment.status === 'CLOSED';
    if (!assessment.resultsPublished) {
        return {
            publicationState: 'AWAITING_RESULTS',
            isClosedReadOnly,
            statusLabel: isClosedReadOnly
                ? 'Closed • Results Not Yet Published'
                : 'Awaiting Results Publication',
            statusDescription: isClosedReadOnly
                ? 'This assessment is closed (read-only). Your score and feedback will remain hidden until your instructor officially publishes results.'
                : 'Your score and feedback remain withheld until results are officially published.',
        };
    }

    if (assessment.ownResult === null) {
        return {
            publicationState: 'PUBLISHED_NO_RESULT',
            isClosedReadOnly,
            statusLabel: 'Results Published • No Individual Entry',
            statusDescription:
                'Results have been published for this assessment, but no individual result entry was recorded for your account.',
        };
    }

    return {
        publicationState: 'PUBLISHED_WITH_RESULT',
        isClosedReadOnly,
        statusLabel: 'Results Published',
        statusDescription:
            'Official published result for your authenticated Student account (read-only).',
    };
}

export function formatStudentAssessmentScoreValue(value: number): string {
    if (!Number.isFinite(value)) return '—';
    return String(fromScoreHundredths(toScoreHundredths(value)));
}

export function formatStudentAssessmentScoreSummary(
    assessment: Pick<StudentAssessmentSummary, 'resultsPublished' | 'ownResult' | 'maxScore'>
): string | null {
    if (!assessment.resultsPublished || !assessment.ownResult) {
        return null;
    }
    const result: StudentPublishedAssessmentResult = assessment.ownResult;
    if (result.entryStatus === 'SCORED' && typeof result.score === 'number') {
        return `${formatStudentAssessmentScoreValue(result.score)} / ${formatStudentAssessmentScoreValue(result.maxScore)}`;
    }
    return formatScoreEntryStatusLabel(result.entryStatus);
}

export function formatStudentAssessmentScheduleDisplay(
    assessment: Pick<StudentAssessmentSummary, 'scheduledDate' | 'dueAt' | 'schoolTimezone'>
): {
    dateLabel: string;
    dueLabel: string | null;
    timezoneNote: string | null;
} {
    const cleanDate = assessment.scheduledDate?.trim();
    const dateLabel =
        cleanDate && isValidTeacherCalendarDate(cleanDate)
            ? formatStudentCalendarDateDisplay(cleanDate)
            : 'Date not specified';
    if (assessment.dueAt && isValidStudentIsoTimestamp(assessment.dueAt)) {
        const dueDisplay = formatStudentAssignmentDueDisplay(
            assessment.dueAt,
            assessment.schoolTimezone
        );
        return {
            dateLabel,
            dueLabel: dueDisplay.label,
            timezoneNote: dueDisplay.timezoneNote,
        };
    }
    return {
        dateLabel,
        dueLabel: null,
        timezoneNote: null,
    };
}

export function deriveStudentPortalIdentityKey(
    user: AuthenticatedUser | null,
    tenantId: string | null | undefined,
    classification?: string | null
): string | null {
    if (classification !== 'SCHOOL') {
        return null;
    }
    if (
        !user ||
        user.accountType !== 'SCHOOL' ||
        !Array.isArray(user.roles) ||
        !user.roles.includes('STUDENT') ||
        user.status !== 'ACTIVE'
    ) {
        return null;
    }
    const cleanTenant = typeof tenantId === 'string' ? tenantId.trim() : '';
    const cleanUserTenant = typeof user.tenantId === 'string' ? user.tenantId.trim() : '';
    const cleanUserId = typeof user.id === 'string' ? user.id.trim() : '';
    if (!cleanTenant || !cleanUserTenant || !cleanUserId || cleanUserTenant !== cleanTenant) {
        return null;
    }
    return `${cleanTenant}::${cleanUserId}`;
}
