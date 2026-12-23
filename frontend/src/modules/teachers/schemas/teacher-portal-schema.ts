import type { ValidationErrors } from '../../../services/api/api-error';
import type { AcademicCalendarStatus } from '../../academic/types/academic-structure.types';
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
    CreateTeacherAnnouncementRequest,
    CreateTeacherAssessmentRequest,
    CreateTeacherAttendanceSessionRequest,
    CreateTeacherCourseworkAssignmentRequest,
    TeacherAnnouncementFieldErrors,
    TeacherAnnouncementFormValues,
    TeacherAnnouncementOfferingSummary,
    TeacherAnnouncementStatus,
    TeacherAnnouncementSummary,
    TeacherAssessmentCreateStatus,
    TeacherAssessmentFieldErrors,
    TeacherAssessmentFormValues,
    TeacherAssessmentGradeEntryInput,
    TeacherAssessmentKind,
    TeacherAssessmentOfferingSummary,
    TeacherAssessmentScoreEntryStatus,
    TeacherAssessmentScorebookCounts,
    TeacherAssessmentStatus,
    TeacherAssessmentSummary,
    TeacherAssignedCourseRecord,
    TeacherAttendanceEntryInput,
    TeacherAttendanceOfferingSummary,
    TeacherAttendanceStatus,
    TeacherCourseworkCreateStatus,
    TeacherCourseworkFieldErrors,
    TeacherCourseworkFormValues,
    TeacherCourseworkStatus,
    TeacherSubmissionStatus,
    SaveTeacherAssessmentGradesRequest,
    UpdateTeacherAnnouncementRequest,
    UpdateTeacherAssessmentRequest,
    UpdateTeacherAttendanceSessionRequest,
    UpdateTeacherCourseworkAssignmentRequest,
} from '../types/teacher-portal.types';

export const TEACHER_PORTAL_LIMITS = {
    SEARCH_MAX: 100,
    TITLE_MIN: 2,
    TITLE_MAX: 150,
    DESCRIPTION_MAX: 4000,
    ANNOUNCEMENT_BODY_MIN: 1,
    ANNOUNCEMENT_BODY_MAX: 5000,
    FEEDBACK_MAX: 1000,
    ATTENDANCE_NOTE_MAX: 300,
    ASSESSMENT_REMARKS_MAX: 500,
    SCORE_MIN: 0,
    SCORE_MAX: 10000,
    ATTENDANCE_CORRECTION_REASON_MIN: 5,
    ATTENDANCE_CORRECTION_REASON_MAX: 300,
    ASSESSMENT_CORRECTION_REASON_MIN: 5,
    ASSESSMENT_CORRECTION_REASON_MAX: 300,
} as const;

export const TEACHER_ANNOUNCEMENT_STATUSES: readonly TeacherAnnouncementStatus[] = [
    'DRAFT',
    'PUBLISHED',
    'ARCHIVED',
];

export const TEACHER_ASSESSMENT_KINDS: readonly TeacherAssessmentKind[] = [
    'QUIZ',
    'EXAM',
    'TEST',
    'PROJECT',
    'PRACTICAL',
];

export const TEACHER_ASSESSMENT_STATUSES: readonly TeacherAssessmentStatus[] = [
    'DRAFT',
    'PUBLISHED',
    'CLOSED',
    'CANCELLED',
];

export const TEACHER_ASSESSMENT_CREATE_STATUSES: readonly TeacherAssessmentCreateStatus[] = [
    'DRAFT',
    'PUBLISHED',
];

export const TEACHER_SCORE_ENTRY_STATUSES: readonly TeacherAssessmentScoreEntryStatus[] = [
    'UNGRADED',
    'SCORED',
    'ABSENT',
    'EXEMPT',
];

export const TEACHER_ATTENDANCE_STATUSES: readonly TeacherAttendanceStatus[] = [
    'PRESENT',
    'ABSENT',
    'LATE',
    'EXCUSED',
];

export const TEACHER_COURSEWORK_STATUSES: readonly TeacherCourseworkStatus[] = [
    'DRAFT',
    'PUBLISHED',
    'CLOSED',
];

export const TEACHER_SUBMISSION_STATUSES: readonly TeacherSubmissionStatus[] = [
    'NOT_SUBMITTED',
    'SUBMITTED',
    'LATE',
    'GRADED',
    'RETURNED',
];

export function isTeacherAssignmentScope(value: unknown): value is TeacherAssignmentScope {
    return value === 'PROGRAM_COURSE' || value === 'STANDALONE_COURSE';
}

export function isTeacherProgramType(value: unknown): value is ProgramType {
    return value === 'GRADE_BASED' || value === 'SKILL_BASED';
}

export function isAcademicCalendarStatus(value: unknown): value is AcademicCalendarStatus {
    return (
        value === 'PLANNED' ||
        value === 'ACTIVE' ||
        value === 'COMPLETED' ||
        value === 'ARCHIVED'
    );
}

export function isOfferingLifecycleStatus(value: unknown): value is OfferingLifecycleStatus {
    return value === 'ACTIVE' || value === 'INACTIVE' || value === 'ARCHIVED';
}

export function isEnrollmentType(value: unknown): value is EnrollmentType {
    return (
        value === 'GRADE_BASED_PROGRAM' ||
        value === 'SKILL_BASED_PROGRAM' ||
        value === 'STANDALONE_COURSE'
    );
}

export function isEnrollmentLifecycleStatus(value: unknown): value is EnrollmentLifecycleStatus {
    return (
        value === 'PENDING' ||
        value === 'ACTIVE' ||
        value === 'SUSPENDED' ||
        value === 'COMPLETED' ||
        value === 'WITHDRAWN' ||
        value === 'REJECTED'
    );
}

export function isTeacherAttendanceStatus(value: unknown): value is TeacherAttendanceStatus {
    return (
        value === 'PRESENT' ||
        value === 'ABSENT' ||
        value === 'LATE' ||
        value === 'EXCUSED'
    );
}

export function isTeacherCourseworkStatus(value: unknown): value is TeacherCourseworkStatus {
    return value === 'DRAFT' || value === 'PUBLISHED' || value === 'CLOSED';
}

export function isTeacherAnnouncementStatus(value: unknown): value is TeacherAnnouncementStatus {
    return value === 'DRAFT' || value === 'PUBLISHED' || value === 'ARCHIVED';
}

export function isTeacherAssessmentKind(value: unknown): value is TeacherAssessmentKind {
    return (
        value === 'QUIZ' ||
        value === 'EXAM' ||
        value === 'TEST' ||
        value === 'PROJECT' ||
        value === 'PRACTICAL'
    );
}

export function isTeacherAssessmentStatus(value: unknown): value is TeacherAssessmentStatus {
    return (
        value === 'DRAFT' ||
        value === 'PUBLISHED' ||
        value === 'CLOSED' ||
        value === 'CANCELLED'
    );
}

export function isTeacherScoreEntryStatus(
    value: unknown
): value is TeacherAssessmentScoreEntryStatus {
    return (
        value === 'UNGRADED' ||
        value === 'SCORED' ||
        value === 'ABSENT' ||
        value === 'EXEMPT'
    );
}

export function isTeacherSubmissionStatus(value: unknown): value is TeacherSubmissionStatus {
    return (
        value === 'NOT_SUBMITTED' ||
        value === 'SUBMITTED' ||
        value === 'LATE' ||
        value === 'GRADED' ||
        value === 'RETURNED'
    );
}

/**
 * Validates strict calendar date strings in `YYYY-MM-DD` format.
 */
export function isValidTeacherCalendarDate(value: string): boolean {
    const trimmed = value.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) return false;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    if (month < 1 || month > 12 || day < 1 || day > 31) {
        return false;
    }

    const utcDate = new Date(Date.UTC(year, month - 1, day));
    return (
        utcDate.getUTCFullYear() === year &&
        utcDate.getUTCMonth() === month - 1 &&
        utcDate.getUTCDate() === day
    );
}

/**
 * Converts a finite numeric score to integer hundredths to prevent floating-point drift.
 */
export function toScoreHundredths(score: number): number {
    if (!Number.isFinite(score)) return 0;
    return Math.round((score + Number.EPSILON) * 100);
}

export function fromScoreHundredths(hundredths: number): number {
    if (!Number.isFinite(hundredths)) return 0;
    return hundredths / 100;
}

/**
 * Parses a decimal score input string directly into integer hundredths (max 2 decimal places)
 * and checks `[0, maxScore]` bounds without IEEE 754 drift.
 */
export function parseDecimalScoreToHundredths(
    rawValue: string,
    maxScore: number = TEACHER_PORTAL_LIMITS.SCORE_MAX
): { valid: true; hundredths: number } | { valid: false; error: string } {
    const trimmed = rawValue.trim();
    if (trimmed === '') {
        return { valid: false, error: 'Score is required.' };
    }

    if (!Number.isFinite(maxScore) || maxScore <= 0) {
        return { valid: false, error: 'Maximum score configuration is invalid.' };
    }

    const match = /^(\d+)(?:\.(\d+))?$/.exec(trimmed);
    if (!match) {
        return {
            valid: false,
            error: 'Enter a valid non-negative score (e.g. 85 or 85.5).',
        };
    }

    const wholePart = match[1];
    const fractionPart = match[2] ?? '';
    if (fractionPart.length > 2) {
        return {
            valid: false,
            error: 'Scores support at most 2 decimal places.',
        };
    }

    const hundredths = Number(`${wholePart}${fractionPart.padEnd(2, '0')}`);
    const maxHundredths = toScoreHundredths(maxScore);

    if (!Number.isSafeInteger(hundredths) || hundredths > maxHundredths) {
        return {
            valid: false,
            error: `Score must be between 0 and ${fromScoreHundredths(maxHundredths)}.`,
        };
    }

    return { valid: true, hundredths };
}

/**
 * Determines whether an academic year/term status appears closed to instructional edits.
 * Authoritative edit-lock enforcement resides on the backend.
 */
export function isAcademicPeriodOpenForInstruction(
    academicYearStatus?: AcademicCalendarStatus | null,
    termStatus?: AcademicCalendarStatus | null
): boolean {
    if (academicYearStatus === 'COMPLETED' || academicYearStatus === 'ARCHIVED') {
        return false;
    }
    if (termStatus === 'COMPLETED' || termStatus === 'ARCHIVED') {
        return false;
    }
    return true;
}

export function formatTeacherAssignmentScopeLabel(scope: TeacherAssignmentScope): string {
    return scope === 'PROGRAM_COURSE' ? 'Program Course' : 'Standalone Course';
}

export function formatTeacherAssignmentContextLabel(
    assignment: Pick<
        TeacherAssignedCourseRecord,
        'scope' | 'programName' | 'academicClassName' | 'sectionName' | 'academicYearName' | 'termName'
    >
): string {
    if (assignment.scope === 'STANDALONE_COURSE') {
        const parts = ['Standalone Course'];
        if (assignment.academicYearName) parts.push(assignment.academicYearName);
        if (assignment.termName) parts.push(assignment.termName);
        return parts.join(' • ');
    }

    const parts: string[] = [];
    if (assignment.programName) parts.push(assignment.programName);
    if (assignment.academicClassName) parts.push(assignment.academicClassName);
    if (assignment.sectionName) parts.push(`Section ${assignment.sectionName}`);
    if (assignment.academicYearName) parts.push(assignment.academicYearName);
    if (assignment.termName) parts.push(assignment.termName);
    return parts.length > 0 ? parts.join(' • ') : 'Program Course';
}

export function mapBackendTeacherPortalFieldErrors<T extends string>(
    validationErrors: ValidationErrors | undefined,
    allowedFields: readonly T[]
): Partial<Record<T, string>> {
    const result: Partial<Record<T, string>> = {};
    if (!validationErrors) return result;

    for (const field of allowedFields) {
        const errors = validationErrors[field];
        if (Array.isArray(errors) && errors.length > 0 && typeof errors[0] === 'string') {
            result[field] = errors[0];
        }
    }

    return result;
}

export function formatCourseworkStatusLabel(status: TeacherCourseworkStatus): string {
    switch (status) {
        case 'DRAFT':
            return 'Draft';
        case 'PUBLISHED':
            return 'Published';
        case 'CLOSED':
            return 'Closed';
    }
}

export function formatSubmissionStatusLabel(status: TeacherSubmissionStatus): string {
    switch (status) {
        case 'NOT_SUBMITTED':
            return 'Not Submitted';
        case 'SUBMITTED':
            return 'Submitted';
        case 'LATE':
            return 'Late';
        case 'GRADED':
            return 'Graded';
        case 'RETURNED':
            return 'Returned';
    }
}

export function formatTeacherDateTimeDisplay(isoString: string | null | undefined): string {
    if (!isoString) return 'Not set';
    const parsed = new Date(isoString);
    if (Number.isNaN(parsed.getTime())) {
        return isoString;
    }
    return parsed.toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function padTwoDigits(value: number): string {
    return String(value).padStart(2, '0');
}

export function toDateTimeLocalInputValue(isoString: string | null | undefined): string {
    if (!isoString) return '';
    const parsed = new Date(isoString);
    if (Number.isNaN(parsed.getTime())) return '';

    const year = parsed.getFullYear();
    const month = padTwoDigits(parsed.getMonth() + 1);
    const day = padTwoDigits(parsed.getDate());
    const hours = padTwoDigits(parsed.getHours());
    const minutes = padTwoDigits(parsed.getMinutes());
    return `${year}-${month}-${day}T${hours}:${minutes}`;
}

export function parseDateTimeLocalInputToIso(
    rawValue: string
): { valid: true; iso: string | null } | { valid: false; error: string } {
    const trimmed = rawValue.trim();
    if (trimmed === '') {
        return { valid: true, iso: null };
    }

    const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(trimmed);
    if (!match) {
        return {
            valid: false,
            error: 'Enter a valid due date and time.',
        };
    }

    const [, datePart, hourPart, minutePart] = match;
    if (!isValidTeacherCalendarDate(datePart)) {
        return {
            valid: false,
            error: 'Due date is not a valid calendar date.',
        };
    }

    const hour = Number(hourPart);
    const minute = Number(minutePart);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
        return {
            valid: false,
            error: 'Due time must use valid 24-hour clock values.',
        };
    }

    const [year, month, day] = datePart.split('-').map(Number);
    const localDate = new Date(year, month - 1, day, hour, minute, 0, 0);
    if (
        Number.isNaN(localDate.getTime()) ||
        localDate.getFullYear() !== year ||
        localDate.getMonth() !== month - 1 ||
        localDate.getDate() !== day
    ) {
        return {
            valid: false,
            error: 'Due date and time could not be resolved cleanly.',
        };
    }

    return { valid: true, iso: localDate.toISOString() };
}

export function createEmptyCourseworkFormValues(
    defaultTeacherAssignmentId = ''
): TeacherCourseworkFormValues {
    return {
        teacherAssignmentId: defaultTeacherAssignmentId,
        title: '',
        description: '',
        status: 'DRAFT',
        dueDateLocal: '',
        maxScore: '',
    };
}

export function toCourseworkFormValues(assignment: {
    teacherAssignmentId: string;
    title: string;
    description?: string | null;
    status: TeacherCourseworkStatus;
    dueAt?: string | null;
    maxScore?: number | null;
}): TeacherCourseworkFormValues {
    return {
        teacherAssignmentId: assignment.teacherAssignmentId,
        title: assignment.title,
        description: assignment.description ?? '',
        status: assignment.status,
        dueDateLocal: toDateTimeLocalInputValue(assignment.dueAt),
        maxScore:
            typeof assignment.maxScore === 'number' && Number.isFinite(assignment.maxScore)
                ? String(assignment.maxScore)
                : '',
    };
}

function validateCourseworkCommonFields(values: TeacherCourseworkFormValues): {
    errors: TeacherCourseworkFieldErrors;
    title: string;
    description: string | null;
    dueAt: string | null;
    maxScore: number | null;
} {
    const errors: TeacherCourseworkFieldErrors = {};

    const cleanTitle = values.title.trim();
    if (!cleanTitle) {
        errors.title = 'Assignment title is required.';
    } else if (cleanTitle.length < TEACHER_PORTAL_LIMITS.TITLE_MIN) {
        errors.title = `Title must be at least ${TEACHER_PORTAL_LIMITS.TITLE_MIN} characters.`;
    } else if (cleanTitle.length > TEACHER_PORTAL_LIMITS.TITLE_MAX) {
        errors.title = `Title must not exceed ${TEACHER_PORTAL_LIMITS.TITLE_MAX} characters.`;
    }

    const cleanDescription = values.description.trim();
    if (cleanDescription.length > TEACHER_PORTAL_LIMITS.DESCRIPTION_MAX) {
        errors.description = `Instructions must not exceed ${TEACHER_PORTAL_LIMITS.DESCRIPTION_MAX} characters.`;
    }

    const dueResult = parseDateTimeLocalInputToIso(values.dueDateLocal);
    if (!dueResult.valid) {
        errors.dueDateLocal = dueResult.error;
    }

    let parsedMaxScore: number | null = null;
    const rawMaxScore = values.maxScore.trim();
    if (rawMaxScore !== '') {
        const scoreCheck = parseDecimalScoreToHundredths(
            rawMaxScore,
            TEACHER_PORTAL_LIMITS.SCORE_MAX
        );
        if (!scoreCheck.valid) {
            errors.maxScore = scoreCheck.error;
        } else if (scoreCheck.hundredths <= 0) {
            errors.maxScore = 'Maximum points must be greater than 0.';
        } else {
            parsedMaxScore = fromScoreHundredths(scoreCheck.hundredths);
        }
    }

    return {
        errors,
        title: cleanTitle,
        description: cleanDescription || null,
        dueAt: dueResult.valid ? dueResult.iso : null,
        maxScore: parsedMaxScore,
    };
}

export function validateCourseworkCreateForm(
    values: TeacherCourseworkFormValues
):
    | { valid: true; payload: CreateTeacherCourseworkAssignmentRequest }
    | { valid: false; errors: TeacherCourseworkFieldErrors } {
    const common = validateCourseworkCommonFields(values);
    const errors: TeacherCourseworkFieldErrors = { ...common.errors };

    const cleanTeacherAssignmentId = values.teacherAssignmentId.trim();
    if (!cleanTeacherAssignmentId) {
        errors.teacherAssignmentId = 'Select one of your assigned classes or courses.';
    }

    if (values.status !== 'DRAFT' && values.status !== 'PUBLISHED') {
        errors.status = 'New assignments must start as Draft or Published.';
    }

    if (Object.keys(errors).length > 0) {
        return { valid: false, errors };
    }

    return {
        valid: true,
        payload: {
            teacherAssignmentId: cleanTeacherAssignmentId,
            title: common.title,
            description: common.description,
            status: values.status as TeacherCourseworkCreateStatus,
            dueAt: common.dueAt,
            maxScore: common.maxScore,
        },
    };
}

export function validateCourseworkUpdateForm(
    values: TeacherCourseworkFormValues
):
    | { valid: true; payload: UpdateTeacherCourseworkAssignmentRequest }
    | { valid: false; errors: TeacherCourseworkFieldErrors } {
    const common = validateCourseworkCommonFields(values);
    const errors: TeacherCourseworkFieldErrors = { ...common.errors };

    if (!isTeacherCourseworkStatus(values.status)) {
        errors.status = 'Select a valid assignment status.';
    }

    if (Object.keys(errors).length > 0) {
        return { valid: false, errors };
    }

    return {
        valid: true,
        payload: {
            title: common.title,
            description: common.description,
            status: values.status,
            dueAt: common.dueAt,
            maxScore: common.maxScore,
        },
    };
}

// ==================== Step 7.5B Release 1 Attendance Helpers & Validation ====================

export interface AttendanceDraftEntry {
    studentId: string;
    enrollmentId: string;
    status: TeacherAttendanceStatus | null;
    note: string;
}

export function formatAttendanceStatusLabel(status: TeacherAttendanceStatus): string {
    switch (status) {
        case 'PRESENT':
            return 'Present';
        case 'ABSENT':
            return 'Absent';
        case 'LATE':
            return 'Late';
        case 'EXCUSED':
            return 'Excused';
    }
}

export function formatTeacherAttendanceOfferingContextLabel(
    offering: Pick<
        TeacherAttendanceOfferingSummary,
        'scope' | 'programName' | 'academicClassName' | 'sectionName' | 'academicYearName' | 'termName'
    >
): string {
    return formatTeacherAssignmentContextLabel({
        scope: offering.scope,
        programName: offering.programName,
        academicClassName: offering.academicClassName,
        sectionName: offering.sectionName,
        academicYearName: offering.academicYearName,
        termName: offering.termName,
    });
}

/**
 * Computes today's YYYY-MM-DD calendar date inside the school's configured IANA timezone
 * when available, falling back cleanly to browser local date when timezone metadata is not yet supplied.
 */
export function resolveSchoolCalendarToday(options: {
    schoolToday?: string | null;
    schoolTimezone?: string | null;
}): {
    todayIso: string;
    source: 'BACKEND_DATE' | 'SCHOOL_TIMEZONE' | 'BROWSER_LOCAL_FALLBACK';
    resolvedTimezone: string | null;
} {
    const cleanBackendToday = options.schoolToday?.trim() || '';
    if (cleanBackendToday && isValidTeacherCalendarDate(cleanBackendToday)) {
        return {
            todayIso: cleanBackendToday,
            source: 'BACKEND_DATE',
            resolvedTimezone: options.schoolTimezone?.trim() || null,
        };
    }

    const cleanTz = options.schoolTimezone?.trim() || '';
    if (cleanTz) {
        try {
            const formatted = new Intl.DateTimeFormat('en-CA', {
                timeZone: cleanTz,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
            }).format(new Date());
            if (isValidTeacherCalendarDate(formatted)) {
                return {
                    todayIso: formatted,
                    source: 'SCHOOL_TIMEZONE',
                    resolvedTimezone: cleanTz,
                };
            }
        } catch {
            // Fall through safely if an unrecognized timezone string is returned
        }
    }

    const now = new Date();
    const localIso = `${now.getFullYear()}-${padTwoDigits(now.getMonth() + 1)}-${padTwoDigits(now.getDate())}`;
    return {
        todayIso: localIso,
        source: 'BROWSER_LOCAL_FALLBACK',
        resolvedTimezone: null,
    };
}

export function isFutureAttendanceDate(
    attendanceDate: string,
    referenceTodayIso: string
): boolean {
    if (!isValidTeacherCalendarDate(attendanceDate) || !isValidTeacherCalendarDate(referenceTodayIso)) {
        return false;
    }
    return attendanceDate.trim() > referenceTodayIso.trim();
}

export function validateAttendanceDateSelection(
    attendanceDate: string,
    referenceTodayIso: string
): string | null {
    const clean = attendanceDate.trim();
    if (!clean) {
        return 'Attendance date is required.';
    }
    if (!isValidTeacherCalendarDate(clean)) {
        return 'Enter a valid calendar date in YYYY-MM-DD format.';
    }
    if (isFutureAttendanceDate(clean, referenceTodayIso)) {
        return `Future attendance dates are not permitted (school calendar date: ${referenceTodayIso}).`;
    }
    return null;
}

export function computeAttendanceDraftCounts(entries: readonly AttendanceDraftEntry[]): {
    presentCount: number;
    absentCount: number;
    lateCount: number;
    excusedCount: number;
    unmarkedCount: number;
    totalCount: number;
} {
    let presentCount = 0;
    let absentCount = 0;
    let lateCount = 0;
    let excusedCount = 0;
    let unmarkedCount = 0;

    for (const entry of entries) {
        switch (entry.status) {
            case 'PRESENT':
                presentCount += 1;
                break;
            case 'ABSENT':
                absentCount += 1;
                break;
            case 'LATE':
                lateCount += 1;
                break;
            case 'EXCUSED':
                excusedCount += 1;
                break;
            default:
                unmarkedCount += 1;
                break;
        }
    }

    return {
        presentCount,
        absentCount,
        lateCount,
        excusedCount,
        unmarkedCount,
        totalCount: entries.length,
    };
}

export type InitialAttendanceValidationResult =
    | { valid: true; payload: CreateTeacherAttendanceSessionRequest }
    | {
          valid: false;
          generalError?: string;
          dateError?: string;
          studentNoteErrors: Record<string, string>;
          unmarkedStudentIds: string[];
      };

export function validateInitialAttendanceSubmission(options: {
    offeringId: string;
    attendanceDate: string;
    referenceTodayIso: string;
    entries: readonly AttendanceDraftEntry[];
}): InitialAttendanceValidationResult {
    const cleanOfferingId = options.offeringId.trim();
    const cleanDate = options.attendanceDate.trim();
    const studentNoteErrors: Record<string, string> = {};
    const unmarkedStudentIds: string[] = [];

    if (!cleanOfferingId) {
        return {
            valid: false,
            generalError: 'Select an authorized teaching offering before submitting attendance.',
            studentNoteErrors,
            unmarkedStudentIds,
        };
    }

    const dateError = validateAttendanceDateSelection(cleanDate, options.referenceTodayIso);
    if (dateError) {
        return {
            valid: false,
            generalError: dateError,
            dateError,
            studentNoteErrors,
            unmarkedStudentIds,
        };
    }

    if (options.entries.length === 0) {
        return {
            valid: false,
            generalError: 'Cannot submit an attendance sheet with zero eligible students.',
            studentNoteErrors,
            unmarkedStudentIds,
        };
    }

    const validatedEntries: TeacherAttendanceEntryInput[] = [];
    for (const entry of options.entries) {
        if (!entry.status || !isTeacherAttendanceStatus(entry.status)) {
            unmarkedStudentIds.push(entry.studentId);
        }

        const cleanNote = entry.note.trim();
        if (cleanNote.length > TEACHER_PORTAL_LIMITS.ATTENDANCE_NOTE_MAX) {
            studentNoteErrors[entry.studentId] =
                `Note must not exceed ${TEACHER_PORTAL_LIMITS.ATTENDANCE_NOTE_MAX} characters.`;
        }

        if (entry.status && isTeacherAttendanceStatus(entry.status)) {
            validatedEntries.push({
                studentId: entry.studentId,
                enrollmentId: entry.enrollmentId,
                status: entry.status,
                note: cleanNote || null,
            });
        }
    }

    if (unmarkedStudentIds.length > 0 || Object.keys(studentNoteErrors).length > 0) {
        return {
            valid: false,
            generalError:
                unmarkedStudentIds.length > 0
                    ? `All ${options.entries.length} eligible student(s) must receive an explicit status before submission (${unmarkedStudentIds.length} still unmarked). Missing attendance is never automatically marked Absent.`
                    : 'Resolve the highlighted note validation errors before submitting.',
            studentNoteErrors,
            unmarkedStudentIds,
        };
    }

    return {
        valid: true,
        payload: {
            offeringId: cleanOfferingId,
            attendanceDate: cleanDate,
            entries: validatedEntries,
        },
    };
}

export type AttendanceCorrectionValidationResult =
    | { valid: true; payload: UpdateTeacherAttendanceSessionRequest }
    | {
          valid: false;
          generalError?: string;
          reasonError?: string;
          studentNoteErrors: Record<string, string>;
      };

export function validateAttendanceCorrectionSubmission(options: {
    isEditable: boolean;
    entries: readonly AttendanceDraftEntry[];
    baselineByStudentId: Readonly<
        Record<string, { status: TeacherAttendanceStatus; note: string }>
    >;
    correctionReason: string;
}): AttendanceCorrectionValidationResult {
    const studentNoteErrors: Record<string, string> = {};

    if (!options.isEditable) {
        return {
            valid: false,
            generalError:
                'This attendance session is locked and cannot be edited.',
            studentNoteErrors,
        };
    }

    const cleanReason = options.correctionReason.trim();
    let reasonError: string | undefined;
    if (!cleanReason) {
        reasonError = 'A correction reason is required when modifying submitted attendance.';
    } else if (cleanReason.length < TEACHER_PORTAL_LIMITS.ATTENDANCE_CORRECTION_REASON_MIN) {
        reasonError = `Correction reason must be at least ${TEACHER_PORTAL_LIMITS.ATTENDANCE_CORRECTION_REASON_MIN} characters.`;
    } else if (cleanReason.length > TEACHER_PORTAL_LIMITS.ATTENDANCE_CORRECTION_REASON_MAX) {
        reasonError = `Correction reason must not exceed ${TEACHER_PORTAL_LIMITS.ATTENDANCE_CORRECTION_REASON_MAX} characters.`;
    }

    const validatedEntries: TeacherAttendanceEntryInput[] = [];
    let hasChanges = false;
    let missingStatusCount = 0;

    for (const entry of options.entries) {
        if (!entry.status || !isTeacherAttendanceStatus(entry.status)) {
            missingStatusCount += 1;
            continue;
        }

        const cleanNote = entry.note.trim();
        if (cleanNote.length > TEACHER_PORTAL_LIMITS.ATTENDANCE_NOTE_MAX) {
            studentNoteErrors[entry.studentId] =
                `Note must not exceed ${TEACHER_PORTAL_LIMITS.ATTENDANCE_NOTE_MAX} characters.`;
        }

        const baseline = options.baselineByStudentId[entry.studentId];
        if (!baseline || baseline.status !== entry.status || baseline.note !== cleanNote) {
            hasChanges = true;
        }

        validatedEntries.push({
            studentId: entry.studentId,
            enrollmentId: entry.enrollmentId,
            status: entry.status,
            note: cleanNote || null,
        });
    }

    if (missingStatusCount > 0) {
        return {
            valid: false,
            reasonError,
            studentNoteErrors,
            generalError: `${missingStatusCount} attendance row(s) are missing a valid status.`,
        };
    }

    if (!hasChanges) {
        return {
            valid: false,
            reasonError,
            studentNoteErrors,
            generalError:
                'Modify at least one student attendance status or note before saving corrections.',
        };
    }

    if (reasonError || Object.keys(studentNoteErrors).length > 0) {
        return {
            valid: false,
            reasonError,
            studentNoteErrors,
            generalError: reasonError ?? 'Resolve the highlighted note errors before saving.',
        };
    }

    return {
        valid: true,
        payload: {
            correctionReason: cleanReason,
            entries: validatedEntries,
        },
    };
}

// ==================== Step 7.6B Assessment Helpers & Validation ====================

export interface AssessmentScorebookDraftEntry {
    studentId: string;
    enrollmentId: string;
    entryStatus: TeacherAssessmentScoreEntryStatus;
    scoreInput: string;
    remarks: string;
}

export interface AssessmentScorebookBaselineEntry {
    entryStatus: TeacherAssessmentScoreEntryStatus;
    score: number | null;
    remarks: string;
}

export function formatAssessmentKindLabel(kind: TeacherAssessmentKind): string {
    switch (kind) {
        case 'QUIZ':
            return 'Quiz';
        case 'EXAM':
            return 'Exam';
        case 'TEST':
            return 'Test';
        case 'PROJECT':
            return 'Project';
        case 'PRACTICAL':
            return 'Practical';
    }
}

export function formatAssessmentStatusLabel(status: TeacherAssessmentStatus): string {
    switch (status) {
        case 'DRAFT':
            return 'Draft';
        case 'PUBLISHED':
            return 'Published';
        case 'CLOSED':
            return 'Closed';
        case 'CANCELLED':
            return 'Cancelled';
    }
}

export function formatScoreEntryStatusLabel(status: TeacherAssessmentScoreEntryStatus): string {
    switch (status) {
        case 'UNGRADED':
            return 'Ungraded';
        case 'SCORED':
            return 'Scored';
        case 'ABSENT':
            return 'Absent';
        case 'EXEMPT':
            return 'Exempt';
    }
}

export function formatAssessmentContextLabel(
    item: Pick<
        TeacherAssessmentOfferingSummary,
        'scope' | 'programName' | 'academicClassName' | 'sectionName' | 'academicYearName' | 'termName'
    >
): string {
    return formatTeacherAssignmentContextLabel({
        scope: item.scope,
        programName: item.programName,
        academicClassName: item.academicClassName,
        sectionName: item.sectionName,
        academicYearName: item.academicYearName,
        termName: item.termName,
    });
}

export function formatAssessmentOfferingOptionLabel(
    offering: TeacherAssessmentOfferingSummary
): string {
    const courseLabel = offering.courseCode
        ? `${offering.courseTitle} (${offering.courseCode})`
        : offering.courseTitle;
    const contextLabel = formatAssessmentContextLabel(offering);
    return contextLabel ? `${courseLabel} - ${contextLabel}` : courseLabel;
}

export function createEmptyAssessmentFormValues(
    defaultOfferingId = ''
): TeacherAssessmentFormValues {
    return {
        offeringId: defaultOfferingId,
        title: '',
        kind: 'QUIZ',
        description: '',
        scheduledDate: '',
        maxScoreInput: '100',
        status: 'DRAFT',
    };
}

export function toAssessmentFormValues(
    assessment: Pick<
        TeacherAssessmentSummary,
        'offeringId' | 'title' | 'kind' | 'description' | 'scheduledDate' | 'maxScore' | 'status'
    >
): TeacherAssessmentFormValues {
    return {
        offeringId: assessment.offeringId,
        title: assessment.title,
        kind: assessment.kind,
        description: assessment.description ?? '',
        scheduledDate: assessment.scheduledDate ?? '',
        maxScoreInput: Number.isFinite(assessment.maxScore)
            ? String(fromScoreHundredths(toScoreHundredths(assessment.maxScore)))
            : '',
        status: assessment.status,
    };
}

function validateAssessmentCommonFields(values: TeacherAssessmentFormValues): {
    errors: TeacherAssessmentFieldErrors;
    title: string;
    kind: TeacherAssessmentKind;
    description: string | null;
    scheduledDate: string | null;
    maxScore: number | null;
} {
    const errors: TeacherAssessmentFieldErrors = {};

    const cleanTitle = values.title.trim();
    if (!cleanTitle) {
        errors.title = 'Assessment title is required.';
    } else if (cleanTitle.length < TEACHER_PORTAL_LIMITS.TITLE_MIN) {
        errors.title = `Title must be at least ${TEACHER_PORTAL_LIMITS.TITLE_MIN} characters.`;
    } else if (cleanTitle.length > TEACHER_PORTAL_LIMITS.TITLE_MAX) {
        errors.title = `Title must not exceed ${TEACHER_PORTAL_LIMITS.TITLE_MAX} characters.`;
    }

    if (!isTeacherAssessmentKind(values.kind)) {
        errors.kind = 'Select a valid assessment type.';
    }

    const cleanDescription = values.description.trim();
    if (cleanDescription.length > TEACHER_PORTAL_LIMITS.DESCRIPTION_MAX) {
        errors.description = `Description must not exceed ${TEACHER_PORTAL_LIMITS.DESCRIPTION_MAX} characters.`;
    }

    const cleanScheduledDate = values.scheduledDate.trim();
    if (cleanScheduledDate && !isValidTeacherCalendarDate(cleanScheduledDate)) {
        errors.scheduledDate = 'Scheduled date must be a valid calendar date (YYYY-MM-DD).';
    }

    let parsedMaxScore: number | null = null;
    const rawMaxScore = values.maxScoreInput.trim();
    if (!rawMaxScore) {
        errors.maxScoreInput = 'Maximum score is required.';
    } else {
        const scoreCheck = parseDecimalScoreToHundredths(
            rawMaxScore,
            TEACHER_PORTAL_LIMITS.SCORE_MAX
        );
        if (!scoreCheck.valid) {
            errors.maxScoreInput = scoreCheck.error;
        } else if (scoreCheck.hundredths <= 0) {
            errors.maxScoreInput = 'Maximum score must be greater than 0.';
        } else {
            parsedMaxScore = fromScoreHundredths(scoreCheck.hundredths);
        }
    }

    return {
        errors,
        title: cleanTitle,
        kind: values.kind,
        description: cleanDescription || null,
        scheduledDate: cleanScheduledDate || null,
        maxScore: parsedMaxScore,
    };
}

export function validateAssessmentCreateForm(
    values: TeacherAssessmentFormValues,
    options?: {
        selectedOffering?: TeacherAssessmentOfferingSummary | null;
    }
):
    | { valid: true; payload: CreateTeacherAssessmentRequest }
    | { valid: false; errors: TeacherAssessmentFieldErrors } {
    const common = validateAssessmentCommonFields(values);
    const errors: TeacherAssessmentFieldErrors = { ...common.errors };

    const cleanOfferingId = values.offeringId.trim();
    if (!cleanOfferingId) {
        errors.offeringId = 'Select an assigned course offering.';
    } else if (options?.selectedOffering) {
        const offering = options.selectedOffering;
        if (
            offering.isPeriodLocked ||
            !isAcademicPeriodOpenForInstruction(offering.academicYearStatus, offering.termStatus)
        ) {
            errors.offeringId =
                offering.lockReason ||
                'Assessments cannot be created for a completed or archived academic period.';
        }
    }

    if (values.status !== 'DRAFT' && values.status !== 'PUBLISHED') {
        errors.status = 'New assessments can only be created as Draft or Published.';
    }

    if (Object.keys(errors).length > 0 || common.maxScore === null) {
        return { valid: false, errors };
    }

    return {
        valid: true,
        payload: {
            offeringId: cleanOfferingId,
            title: common.title,
            kind: common.kind,
            description: common.description,
            scheduledDate: common.scheduledDate,
            maxScore: common.maxScore,
            status: values.status as TeacherAssessmentCreateStatus,
        },
    };
}

export function validateAssessmentUpdateForm(
    values: TeacherAssessmentFormValues,
    originalAssessment: Pick<
        TeacherAssessmentSummary,
        'title' | 'kind' | 'description' | 'scheduledDate' | 'maxScore' | 'status'
    >
):
    | { valid: true; payload: UpdateTeacherAssessmentRequest }
    | { valid: false; errors: TeacherAssessmentFieldErrors; generalError?: string } {
    const common = validateAssessmentCommonFields(values);
    const errors: TeacherAssessmentFieldErrors = { ...common.errors };

    if (!isTeacherAssessmentStatus(values.status)) {
        errors.status = 'Select a valid assessment status.';
    }

    if (Object.keys(errors).length > 0 || common.maxScore === null) {
        return { valid: false, errors };
    }

    const origTitle = originalAssessment.title.trim();
    const origDesc = (originalAssessment.description ?? '').trim();
    const origDate = (originalAssessment.scheduledDate ?? '').trim();
    const origMaxHundredths = toScoreHundredths(originalAssessment.maxScore);
    const nextMaxHundredths = toScoreHundredths(common.maxScore);

    const payload: UpdateTeacherAssessmentRequest = {};
    if (common.title !== origTitle) payload.title = common.title;
    if (common.kind !== originalAssessment.kind) payload.kind = common.kind;
    if ((common.description ?? '') !== origDesc) payload.description = common.description;
    if ((common.scheduledDate ?? '') !== origDate) payload.scheduledDate = common.scheduledDate;
    if (nextMaxHundredths !== origMaxHundredths) payload.maxScore = common.maxScore;
    if (values.status !== originalAssessment.status) payload.status = values.status;

    if (Object.keys(payload).length === 0) {
        return {
            valid: false,
            errors: {},
            generalError: 'Modify at least one assessment detail before saving.',
        };
    }

    return { valid: true, payload };
}

export function computeAssessmentScorebookCounts(
    entries: readonly Pick<AssessmentScorebookDraftEntry, 'entryStatus'>[]
): TeacherAssessmentScorebookCounts {
    let scoredCount = 0;
    let ungradedCount = 0;
    let absentCount = 0;
    let exemptCount = 0;

    for (const entry of entries) {
        switch (entry.entryStatus) {
            case 'SCORED':
                scoredCount += 1;
                break;
            case 'UNGRADED':
                ungradedCount += 1;
                break;
            case 'ABSENT':
                absentCount += 1;
                break;
            case 'EXEMPT':
                exemptCount += 1;
                break;
        }
    }

    return {
        totalParticipants: entries.length,
        scoredCount,
        ungradedCount,
        absentCount,
        exemptCount,
    };
}

export function validateAssessmentScorebookSave(options: {
    isResultsPublished: boolean;
    hasResultsEverBeenPublished: boolean;
    maxScore: number;
    entries: readonly AssessmentScorebookDraftEntry[];
    baselineByStudentId: Record<string, AssessmentScorebookBaselineEntry>;
    correctionReason: string;
}):
    | { valid: true; payload: SaveTeacherAssessmentGradesRequest }
    | {
          valid: false;
          generalError: string;
          reasonError?: string;
          studentScoreErrors: Record<string, string>;
          studentRemarkErrors: Record<string, string>;
      } {
    const studentScoreErrors: Record<string, string> = {};
    const studentRemarkErrors: Record<string, string> = {};
    const validatedEntries: TeacherAssessmentGradeEntryInput[] = [];

    if (!Array.isArray(options.entries) || options.entries.length === 0) {
        return {
            valid: false,
            studentScoreErrors,
            studentRemarkErrors,
            generalError: 'At least one participant entry is required before saving scores.',
        };
    }

    const seenStudentIds = new Set<string>();
    const seenEnrollmentIds = new Set<string>();
    let hasChanges = false;
    let duplicateErrorMessage: string | undefined;

    for (const entry of options.entries) {
        const cleanStudentId = typeof entry.studentId === 'string' ? entry.studentId.trim() : '';
        const cleanEnrollmentId =
            typeof entry.enrollmentId === 'string' ? entry.enrollmentId.trim() : '';

        if (!cleanStudentId || !cleanEnrollmentId) {
            return {
                valid: false,
                studentScoreErrors,
                studentRemarkErrors,
                generalError: 'Every scorebook entry must include valid studentId and enrollmentId.',
            };
        }

        if (seenStudentIds.has(cleanStudentId)) {
            duplicateErrorMessage =
                'Duplicate student detected in scorebook batch; each student may appear only once.';
        }
        seenStudentIds.add(cleanStudentId);

        if (seenEnrollmentIds.has(cleanEnrollmentId)) {
            duplicateErrorMessage =
                duplicateErrorMessage ??
                'Duplicate enrollment detected in scorebook batch; each enrollment may appear only once.';
        }
        seenEnrollmentIds.add(cleanEnrollmentId);

        if (!isTeacherScoreEntryStatus(entry.entryStatus)) {
            studentScoreErrors[cleanStudentId] = 'Unrecognized score state.';
            continue;
        }

        const cleanRemarks = entry.remarks.trim();
        if (cleanRemarks.length > TEACHER_PORTAL_LIMITS.ASSESSMENT_REMARKS_MAX) {
            studentRemarkErrors[cleanStudentId] =
                `Remarks must not exceed ${TEACHER_PORTAL_LIMITS.ASSESSMENT_REMARKS_MAX} characters.`;
        }

        let resolvedScore: number | null = null;
        if (entry.entryStatus === 'SCORED') {
            const scoreCheck = parseDecimalScoreToHundredths(entry.scoreInput, options.maxScore);
            if (!scoreCheck.valid) {
                studentScoreErrors[cleanStudentId] = scoreCheck.error;
            } else {
                resolvedScore = fromScoreHundredths(scoreCheck.hundredths);
            }
        } else {
            // Non-scored states must always persist null rather than auto-zeroing scores.
            resolvedScore = null;
        }

        const baseline = options.baselineByStudentId[cleanStudentId];
        const baselineScoreHundredths =
            baseline && baseline.score !== null ? toScoreHundredths(baseline.score) : null;
        const nextScoreHundredths =
            resolvedScore !== null ? toScoreHundredths(resolvedScore) : null;

        const rowChanged =
            !baseline ||
            baseline.entryStatus !== entry.entryStatus ||
            baselineScoreHundredths !== nextScoreHundredths ||
            baseline.remarks !== cleanRemarks;

        if (rowChanged) {
            hasChanges = true;
        }

        validatedEntries.push({
            studentId: cleanStudentId,
            enrollmentId: cleanEnrollmentId,
            entryStatus: entry.entryStatus,
            score: resolvedScore,
            remarks: cleanRemarks || null,
        });
    }

    if (duplicateErrorMessage) {
        return {
            valid: false,
            studentScoreErrors,
            studentRemarkErrors,
            generalError: duplicateErrorMessage,
        };
    }

    const cleanReason = options.correctionReason.trim();
    const isPostPublicationRequired =
        options.isResultsPublished || options.hasResultsEverBeenPublished;
    let reasonError: string | undefined;

    if (isPostPublicationRequired && hasChanges) {
        if (!cleanReason) {
            reasonError =
                'Enter a correction reason (5–300 characters) when entering or editing scores after results have been published.';
        } else if (cleanReason.length < TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MIN) {
            reasonError = `Correction reason must be at least ${TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MIN} characters.`;
        } else if (cleanReason.length > TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MAX) {
            reasonError = `Correction reason must not exceed ${TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MAX} characters.`;
        }
    } else if (cleanReason.length > 0) {
        if (cleanReason.length < TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MIN) {
            reasonError = `Correction reason must be at least ${TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MIN} characters.`;
        } else if (cleanReason.length > TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MAX) {
            reasonError = `Correction reason must not exceed ${TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MAX} characters.`;
        }
    }

    if (!hasChanges) {
        return {
            valid: false,
            reasonError,
            studentScoreErrors,
            studentRemarkErrors,
            generalError: 'Modify at least one student score, status, or remark before saving.',
        };
    }

    if (
        reasonError ||
        Object.keys(studentScoreErrors).length > 0 ||
        Object.keys(studentRemarkErrors).length > 0
    ) {
        return {
            valid: false,
            reasonError,
            studentScoreErrors,
            studentRemarkErrors,
            generalError:
                reasonError ?? 'Resolve the highlighted scorebook validation errors before saving.',
        };
    }

    return {
        valid: true,
        payload: {
            ...(cleanReason ? { correctionReason: cleanReason } : {}),
            entries: validatedEntries,
        },
    };
}

// ==================== Step 7.8 Course Announcements Helpers & Validation ====================

// eslint-disable-next-line no-control-regex
const DISALLOWED_ANNOUNCEMENT_CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function hasDisallowedAnnouncementControlChars(value: string): boolean {
    return DISALLOWED_ANNOUNCEMENT_CONTROL_CHAR_REGEX.test(value);
}

export function validateAnnouncementTitleText(
    rawTitle: unknown
): { valid: true; value: string } | { valid: false; error: string } {
    if (typeof rawTitle !== 'string') {
        return { valid: false, error: 'Announcement title is required.' };
    }
    const cleanTitle = rawTitle.trim();
    if (!cleanTitle) {
        return { valid: false, error: 'Announcement title is required.' };
    }
    if (
        hasDisallowedAnnouncementControlChars(cleanTitle) ||
        cleanTitle.includes('\n') ||
        cleanTitle.includes('\r')
    ) {
        return {
            valid: false,
            error: 'Announcement title cannot contain control characters or line breaks.',
        };
    }
    if (cleanTitle.length < TEACHER_PORTAL_LIMITS.TITLE_MIN) {
        return {
            valid: false,
            error: `Title must be at least ${TEACHER_PORTAL_LIMITS.TITLE_MIN} characters.`,
        };
    }
    if (cleanTitle.length > TEACHER_PORTAL_LIMITS.TITLE_MAX) {
        return {
            valid: false,
            error: `Title must not exceed ${TEACHER_PORTAL_LIMITS.TITLE_MAX} characters.`,
        };
    }
    return { valid: true, value: cleanTitle };
}

export function validateAnnouncementBodyText(
    rawBody: unknown
): { valid: true; value: string } | { valid: false; error: string } {
    if (typeof rawBody !== 'string') {
        return { valid: false, error: 'Announcement message body is required.' };
    }
    const cleanBody = rawBody.trim();
    if (cleanBody.length < TEACHER_PORTAL_LIMITS.ANNOUNCEMENT_BODY_MIN) {
        return { valid: false, error: 'Announcement message body is required.' };
    }
    if (hasDisallowedAnnouncementControlChars(cleanBody)) {
        return {
            valid: false,
            error: 'Announcement message contains unsupported control characters.',
        };
    }
    if (cleanBody.length > TEACHER_PORTAL_LIMITS.ANNOUNCEMENT_BODY_MAX) {
        return {
            valid: false,
            error: `Announcement message must not exceed ${TEACHER_PORTAL_LIMITS.ANNOUNCEMENT_BODY_MAX} characters.`,
        };
    }
    return { valid: true, value: cleanBody };
}

export function formatAnnouncementStatusLabel(status: TeacherAnnouncementStatus): string {
    switch (status) {
        case 'DRAFT':
            return 'Draft';
        case 'PUBLISHED':
            return 'Published';
        case 'ARCHIVED':
            return 'Archived';
    }
}

export function formatAnnouncementContextLabel(
    item: Pick<
        TeacherAnnouncementOfferingSummary,
        'scope' | 'programName' | 'academicClassName' | 'sectionName' | 'academicYearName' | 'termName'
    >
): string {
    return formatTeacherAssignmentContextLabel({
        scope: item.scope,
        programName: item.programName,
        academicClassName: item.academicClassName,
        sectionName: item.sectionName,
        academicYearName: item.academicYearName,
        termName: item.termName,
    });
}

export function formatAnnouncementOfferingOptionLabel(
    offering: TeacherAnnouncementOfferingSummary
): string {
    const courseLabel = offering.courseCode
        ? `${offering.courseTitle} (${offering.courseCode})`
        : offering.courseTitle;
    const contextLabel = formatAnnouncementContextLabel(offering);
    return contextLabel ? `${courseLabel} - ${contextLabel}` : courseLabel;
}

export function createEmptyAnnouncementFormValues(
    defaultOfferingId = ''
): TeacherAnnouncementFormValues {
    return {
        offeringId: defaultOfferingId,
        title: '',
        body: '',
    };
}

export function toAnnouncementFormValues(
    announcement: Pick<TeacherAnnouncementSummary, 'offeringId' | 'title' | 'body'>
): TeacherAnnouncementFormValues {
    return {
        offeringId: announcement.offeringId,
        title: announcement.title,
        body: announcement.body,
    };
}

export function validateAnnouncementCreateForm(
    values: TeacherAnnouncementFormValues,
    options?: {
        selectedOffering?: TeacherAnnouncementOfferingSummary | null;
        publishImmediately?: boolean;
        canCreate?: boolean;
        canPublish?: boolean;
    }
):
    | { valid: true; payload: CreateTeacherAnnouncementRequest }
    | { valid: false; errors: TeacherAnnouncementFieldErrors; generalError?: string } {
    const errors: TeacherAnnouncementFieldErrors = {};

    const cleanOfferingId = values.offeringId.trim();
    if (!cleanOfferingId) {
        errors.offeringId = 'Select an assigned course offering.';
    } else if (options?.selectedOffering) {
        const offering = options.selectedOffering;
        if (
            offering.isPeriodLocked ||
            !isAcademicPeriodOpenForInstruction(offering.academicYearStatus, offering.termStatus)
        ) {
            errors.offeringId =
                offering.lockReason ||
                'Announcements cannot be created for a completed or archived academic period.';
        }
    }

    const titleCheck = validateAnnouncementTitleText(values.title);
    if (!titleCheck.valid) {
        errors.title = titleCheck.error;
    }

    const bodyCheck = validateAnnouncementBodyText(values.body);
    if (!bodyCheck.valid) {
        errors.body = bodyCheck.error;
    }

    if (options?.canCreate === false) {
        return {
            valid: false,
            errors,
            generalError: 'You do not have permission (announcements.create) to create announcements.',
        };
    }

    if (options?.publishImmediately && options?.canPublish === false) {
        return {
            valid: false,
            errors,
            generalError:
                'Creating and immediately publishing requires both announcements.create and announcements.publish.',
        };
    }

    if (Object.keys(errors).length > 0 || !titleCheck.valid || !bodyCheck.valid) {
        return { valid: false, errors };
    }

    return {
        valid: true,
        payload: {
            offeringId: cleanOfferingId,
            title: titleCheck.value,
            body: bodyCheck.value,
            status: options?.publishImmediately ? 'PUBLISHED' : 'DRAFT',
        },
    };
}

export function validateAnnouncementUpdateForm(
    values: TeacherAnnouncementFormValues,
    originalAnnouncement: Pick<TeacherAnnouncementSummary, 'title' | 'body'>
):
    | { valid: true; payload: UpdateTeacherAnnouncementRequest }
    | { valid: false; errors: TeacherAnnouncementFieldErrors; generalError?: string } {
    const errors: TeacherAnnouncementFieldErrors = {};

    const titleCheck = validateAnnouncementTitleText(values.title);
    if (!titleCheck.valid) {
        errors.title = titleCheck.error;
    }

    const bodyCheck = validateAnnouncementBodyText(values.body);
    if (!bodyCheck.valid) {
        errors.body = bodyCheck.error;
    }

    if (Object.keys(errors).length > 0 || !titleCheck.valid || !bodyCheck.valid) {
        return { valid: false, errors };
    }

    const origTitle = originalAnnouncement.title.trim();
    const origBody = originalAnnouncement.body.trim();

    const payload: UpdateTeacherAnnouncementRequest = {};
    if (titleCheck.value !== origTitle) payload.title = titleCheck.value;
    if (bodyCheck.value !== origBody) payload.body = bodyCheck.value;

    if (Object.keys(payload).length === 0) {
        return {
            valid: false,
            errors: {},
            generalError: 'Modify the title or message body before saving.',
        };
    }

    return { valid: true, payload };
}
