import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { PERMISSIONS, SCHOOL_TEACHER_ROUTE_PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { usePermissions } from '../../../hooks/usePermissions';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import {
    type AttendanceDraftEntry,
    computeAttendanceDraftCounts,
    isAcademicPeriodOpenForInstruction,
    resolveSchoolCalendarToday,
    validateAttendanceCorrectionSubmission,
    validateAttendanceDateSelection,
    validateInitialAttendanceSubmission,
} from '../schemas/teacher-portal-schema';
import {
    createMyAttendanceSession,
    formatTeacherPortalOperationError,
    getMyAttendanceSheet,
    isTeacherPortalBackendUnavailableError,
    isTeacherPortalSecurityOrContractError,
    listMyAttendanceHistory,
    listMyAttendanceOfferings,
    updateMyAttendanceSession,
} from '../services/teacher-portal-service';
import type {
    TeacherAttendanceHistoryItem,
    TeacherAttendanceOfferingSummary,
    TeacherAttendanceSessionResponse,
    TeacherAttendanceStatus,
} from '../types/teacher-portal.types';
import {
    deriveTeacherOwnerKey,
    deriveTeacherPortalSession,
    shouldCommitScopedTeacherResponse,
} from '../utils/teacher-owner-scope';
import type { TeacherPortalErrorKind } from './useTeacherDashboard';

export type AttendanceWorkspaceTab = 'SHEET' | 'HISTORY';

export type AttendancePendingNavigation =
    | { kind: 'OFFERING'; offeringId: string }
    | { kind: 'DATE'; attendanceDate: string }
    | { kind: 'TAB'; tab: AttendanceWorkspaceTab }
    | { kind: 'HISTORY_OPEN'; offeringId: string; attendanceDate: string };

export interface AttendanceRowViewModel {
    studentId: string;
    enrollmentId: string;
    studentName: string;
    studentCode: string | null;
    enrollmentContextLabel: string | null;
    enrollmentStatus?: string;
    status: TeacherAttendanceStatus | null;
    note: string;
    recordedAt?: string | null;
    correctionReason?: string | null;
    isUnmarkedError: boolean;
    noteError?: string;
}

export interface AttendanceHistoryFilterState {
    offeringId: string;
    fromDate: string;
    toDate: string;
    page: number;
    limit: number;
}

export interface UseTeacherAttendanceResult {
    // Session & Permissions
    authOrTenantError: string | null;
    isSchoolSessionValid: boolean;
    schoolName: string | null;
    canReadAttendance: boolean;
    canCreateAttendance: boolean;
    canUpdateAttendance: boolean;

    // Navigation Tab & Dirty Guard
    activeTab: AttendanceWorkspaceTab;
    requestTabChange: (tab: AttendanceWorkspaceTab) => void;
    pendingNavigation: AttendancePendingNavigation | null;
    confirmPendingNavigation: () => void;
    dismissPendingNavigation: () => void;
    hasUnsavedChanges: boolean;

    // Authorized Offerings
    offerings: TeacherAttendanceOfferingSummary[];
    selectedOfferingId: string | null;
    selectedOffering: TeacherAttendanceOfferingSummary | null;
    isOfferingsLoading: boolean;
    offeringsError: string | null;
    offeringsErrorKind: TeacherPortalErrorKind;
    reloadOfferings: () => void;
    requestOfferingChange: (nextOfferingId: string) => void;

    // School Timezone & Date Selection
    selectedDate: string;
    schoolTodayIso: string;
    schoolTimezone: string | null;
    schoolTimezoneSource: 'BACKEND_DATE' | 'SCHOOL_TIMEZONE' | 'BROWSER_LOCAL_FALLBACK';
    dateError: string | null;
    requestDateChange: (nextDate: string) => void;

    // Active Attendance Sheet & Draft Editing
    sheet: TeacherAttendanceSessionResponse | null;
    isSheetLoading: boolean;
    sheetError: string | null;
    sheetErrorKind: TeacherPortalErrorKind;
    reloadSheet: () => void;
    rows: AttendanceRowViewModel[];
    counts: {
        presentCount: number;
        absentCount: number;
        lateCount: number;
        excusedCount: number;
        unmarkedCount: number;
        totalCount: number;
    };
    isPeriodReadOnlyWarning: boolean;
    isSessionRecorded: boolean;
    canStartInitialSubmission: boolean;
    canEnterCorrectionMode: boolean;
    isCorrectionMode: boolean;
    enterCorrectionMode: () => void;
    cancelCorrectionMode: () => void;
    correctionReason: string;
    setCorrectionReason: (reason: string) => void;
    correctionReasonError: string | null;
    setStudentStatus: (studentId: string, status: TeacherAttendanceStatus) => void;
    setStudentNote: (studentId: string, note: string) => void;
    markAllPresentExplicit: () => void;

    // Review Confirmation & Submission
    isReviewModalOpen: boolean;
    openSubmissionReview: () => void;
    closeSubmissionReview: () => void;
    confirmSubmitAttendance: () => Promise<void>;
    isSubmitting: boolean;
    validationError: string | null;
    submitError: string | null;
    submitErrorIsBackendUnavailable: boolean;
    actionNotice: { tone: 'success' | 'info'; message: string } | null;
    dismissActionNotice: () => void;

    // Historical Attendance Directory
    historyItems: TeacherAttendanceHistoryItem[];
    historyPagination: PaginationMeta | null;
    isHistoryLoading: boolean;
    historyError: string | null;
    historyErrorKind: TeacherPortalErrorKind;
    historyFilters: AttendanceHistoryFilterState;
    setHistoryOfferingFilter: (offeringId: string) => void;
    setHistoryDateRange: (fromDate: string, toDate: string) => void;
    setHistoryPage: (page: number) => void;
    resetHistoryFilters: () => void;
    reloadHistory: () => void;
    openSessionFromHistory: (item: TeacherAttendanceHistoryItem) => void;
}

const DEFAULT_HISTORY_FILTERS: AttendanceHistoryFilterState = {
    offeringId: '',
    fromDate: '',
    toDate: '',
    page: 1,
    limit: 15,
};

const EMPTY_OFFERINGS: TeacherAttendanceOfferingSummary[] = [];
const EMPTY_HISTORY_ITEMS: TeacherAttendanceHistoryItem[] = [];

interface ScopedTabState {
    ownerKey: string | null;
    activeTab: AttendanceWorkspaceTab;
    pendingNavigation: AttendancePendingNavigation | null;
}

interface ScopedSelectionState {
    ownerKey: string | null;
    explicitOfferingId: string | null;
    selectedDateOverride: string | null;
}

interface ScopedOfferingsState {
    ownerKey: string | null;
    items: TeacherAttendanceOfferingSummary[];
    timezone: string | null;
    today: string | null;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
    settledKey: string | null;
}

interface ScopedSheetState {
    ownerKey: string | null;
    sheetKey: string | null;
    response: TeacherAttendanceSessionResponse | null;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
    settledKey: string | null;
}

interface ScopedHistoryState {
    ownerKey: string | null;
    items: TeacherAttendanceHistoryItem[];
    pagination: PaginationMeta | null;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
    settledKey: string | null;
}

interface ScopedHistoryFiltersState {
    ownerKey: string | null;
    filters: AttendanceHistoryFilterState;
}

interface ScopedReviewModalState {
    ownerKey: string | null;
    isOpen: boolean;
}

interface ScopedSubmitFeedbackState {
    ownerKey: string | null;
    submitError: string | null;
    submitErrorIsBackendUnavailable: boolean;
    actionNotice: { tone: 'success' | 'info'; message: string } | null;
}

interface ScopedActionActiveState {
    ownerKey: string | null;
    active: boolean;
}

interface ScopedDraftOverrides {
    ownerKey: string | null;
    draftKey: string;
    isCorrectionMode: boolean;
    correctionReason: string;
    entriesByStudentId: Record<
        string,
        { status?: TeacherAttendanceStatus; note?: string }
    >;
}

interface ScopedValidationState {
    ownerKey: string | null;
    draftKey: string;
    generalError: string | null;
    reasonError: string | null;
    unmarkedStudentIds: string[];
    studentNoteErrors: Record<string, string>;
}

const INITIAL_TAB_STATE: ScopedTabState = {
    ownerKey: null,
    activeTab: 'SHEET',
    pendingNavigation: null,
};

const INITIAL_SELECTION_STATE: ScopedSelectionState = {
    ownerKey: null,
    explicitOfferingId: null,
    selectedDateOverride: null,
};

const INITIAL_OFFERINGS_STATE: ScopedOfferingsState = {
    ownerKey: null,
    items: EMPTY_OFFERINGS,
    timezone: null,
    today: null,
    error: null,
    errorKind: 'NONE',
    settledKey: null,
};

const INITIAL_SHEET_STATE: ScopedSheetState = {
    ownerKey: null,
    sheetKey: null,
    response: null,
    error: null,
    errorKind: 'NONE',
    settledKey: null,
};

const INITIAL_HISTORY_STATE: ScopedHistoryState = {
    ownerKey: null,
    items: EMPTY_HISTORY_ITEMS,
    pagination: null,
    error: null,
    errorKind: 'NONE',
    settledKey: null,
};

const INITIAL_REVIEW_MODAL_STATE: ScopedReviewModalState = {
    ownerKey: null,
    isOpen: false,
};

const INITIAL_SUBMIT_FEEDBACK_STATE: ScopedSubmitFeedbackState = {
    ownerKey: null,
    submitError: null,
    submitErrorIsBackendUnavailable: false,
    actionNotice: null,
};

const INITIAL_DRAFT_OVERRIDES: ScopedDraftOverrides = {
    ownerKey: null,
    draftKey: '',
    isCorrectionMode: false,
    correctionReason: '',
    entriesByStudentId: {},
};

const INITIAL_VALIDATION_STATE: ScopedValidationState = {
    ownerKey: null,
    draftKey: '',
    generalError: null,
    reasonError: null,
    unmarkedStudentIds: [],
    studentNoteErrors: {},
};

function classifyAttendanceError(
    err: unknown,
    backendUnavailableMessage: string,
    defaultFallbackMessage: string
): { kind: TeacherPortalErrorKind; message: string } {
    if (isTeacherPortalSecurityOrContractError(err)) {
        return {
            kind: 'SECURITY_OR_CONTRACT',
            message: formatTeacherPortalOperationError(
                err,
                'Attendance response failed tenant, teacher, or offering validation.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 401) {
        return {
            kind: 'AUTH_ERROR',
            message: formatTeacherPortalOperationError(
                err,
                'Authentication failed while accessing attendance records.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 403) {
        return {
            kind: 'PERMISSION_DENIED',
            message: formatTeacherPortalOperationError(
                err,
                'Access Denied: You do not have permission for this attendance action.'
            ),
        };
    }

    if (isTeacherPortalBackendUnavailableError(err)) {
        return {
            kind: 'BACKEND_UNAVAILABLE',
            message: backendUnavailableMessage,
        };
    }

    return {
        kind: 'REQUEST_FAILED',
        message: formatTeacherPortalOperationError(err, defaultFallbackMessage),
    };
}

export function useTeacherAttendance(): UseTeacherAttendanceResult {
    const { user, isAuthenticated } = useAuth();
    const { tenantId, schoolName, classification } = useTenantContext();
    const { hasPermission, hasAllPermissions, hasRole } = usePermissions();

    const isTeacherRole = hasRole('TEACHER');
    const canReadAttendance = hasAllPermissions([...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ATTENDANCE]);
    const canCreateAttendance = hasPermission(PERMISSIONS.ATTENDANCE.CREATE);
    const canUpdateAttendance = hasPermission(PERMISSIONS.ATTENDANCE.UPDATE);

    const { identity, isSchoolSessionValid, authOrTenantError } = deriveTeacherPortalSession(
        user,
        tenantId,
        classification,
        isTeacherRole,
        isAuthenticated,
        {
            unauthenticated: 'An authenticated school teacher session is required.',
            invalidAccountOrRole:
                'Access Denied: Only SCHOOL TEACHER accounts can access attendance.',
            missingTenant: 'Verified school tenant context is required to manage attendance.',
            mismatchedTenant:
                'Tenant validation failed: Session tenant does not match the active school.',
        }
    );

    const verifiedTenantId = identity?.tenantId ?? null;
    const verifiedTeacherId = identity?.teacherId ?? null;
    const activeIdentityKey = identity?.identityKey ?? null;

    const readOwnerKey = deriveTeacherOwnerKey(
        identity,
        canReadAttendance,
        SCHOOL_TEACHER_ROUTE_PERMISSIONS.ATTENDANCE.join('+')
    );
    const createOwnerKey = deriveTeacherOwnerKey(
        identity,
        canReadAttendance && canCreateAttendance,
        `${SCHOOL_TEACHER_ROUTE_PERMISSIONS.ATTENDANCE.join('+')}+${PERMISSIONS.ATTENDANCE.CREATE}`
    );
    const updateOwnerKey = deriveTeacherOwnerKey(
        identity,
        canReadAttendance && canUpdateAttendance,
        `${SCHOOL_TEACHER_ROUTE_PERMISSIONS.ATTENDANCE.join('+')}+${PERMISSIONS.ATTENDANCE.UPDATE}`
    );

    const isAuthorized = readOwnerKey !== null;

    const [tabState, setTabState] = useState<ScopedTabState>(INITIAL_TAB_STATE);
    const [selectionState, setSelectionState] =
        useState<ScopedSelectionState>(INITIAL_SELECTION_STATE);

    // Offerings state
    const [offeringsState, setOfferingsState] =
        useState<ScopedOfferingsState>(INITIAL_OFFERINGS_STATE);
    const [offeringsReloadCounter, setOfferingsReloadCounter] = useState<number>(0);

    // Sheet state
    const [sheetState, setSheetState] = useState<ScopedSheetState>(INITIAL_SHEET_STATE);
    const [sheetReloadCounter, setSheetReloadCounter] = useState<number>(0);

    // Draft & Validation states keyed strictly to `${readOwnerKey}::${activeOfferingId}::${selectedDate}::${sheetReloadCounter}::${updatedAt}`
    const [draftOverrides, setDraftOverrides] =
        useState<ScopedDraftOverrides>(INITIAL_DRAFT_OVERRIDES);
    const [validationState, setValidationState] =
        useState<ScopedValidationState>(INITIAL_VALIDATION_STATE);

    // Review & Submit states
    const [reviewModalState, setReviewModalState] =
        useState<ScopedReviewModalState>(INITIAL_REVIEW_MODAL_STATE);
    const [submitActiveState, setSubmitActiveState] = useState<ScopedActionActiveState>({
        ownerKey: null,
        active: false,
    });
    const [submitFeedbackState, setSubmitFeedbackState] = useState<ScopedSubmitFeedbackState>(
        INITIAL_SUBMIT_FEEDBACK_STATE
    );

    // History state
    const [historyFiltersState, setHistoryFiltersState] = useState<ScopedHistoryFiltersState>({
        ownerKey: null,
        filters: DEFAULT_HISTORY_FILTERS,
    });
    const [historyState, setHistoryState] = useState<ScopedHistoryState>(INITIAL_HISTORY_STATE);
    const [historyReloadCounter, setHistoryReloadCounter] = useState<number>(0);

    const offeringsVersionRef = useRef<number>(0);
    const sheetVersionRef = useRef<number>(0);
    const historyVersionRef = useRef<number>(0);
    const activeIdentityRef = useRef<string | null>(activeIdentityKey);
    const activeReadOwnerRef = useRef<string | null>(readOwnerKey);
    const activeCreateOwnerRef = useRef<string | null>(createOwnerKey);
    const activeUpdateOwnerRef = useRef<string | null>(updateOwnerKey);
    const inFlightSubmitIdentityRef = useRef<string | null>(null);

    const isTabOwned = Boolean(readOwnerKey && tabState.ownerKey === readOwnerKey);
    const activeTab: AttendanceWorkspaceTab = isTabOwned ? tabState.activeTab : 'SHEET';
    const pendingNavigation = isTabOwned ? tabState.pendingNavigation : null;

    const isSelectionOwned = Boolean(readOwnerKey && selectionState.ownerKey === readOwnerKey);
    const explicitOfferingId = isSelectionOwned ? selectionState.explicitOfferingId : null;
    const selectedDateOverride = isSelectionOwned ? selectionState.selectedDateOverride : null;

    const isOfferingsOwned = Boolean(readOwnerKey && offeringsState.ownerKey === readOwnerKey);
    const offerings = isOfferingsOwned ? offeringsState.items : EMPTY_OFFERINGS;
    const offeringsTimezone = isOfferingsOwned ? offeringsState.timezone : null;
    const offeringsToday = isOfferingsOwned ? offeringsState.today : null;
    const offeringsError = isOfferingsOwned ? offeringsState.error : null;
    const offeringsErrorKind = isOfferingsOwned ? offeringsState.errorKind : 'NONE';
    const settledOfferingsKey = isOfferingsOwned ? offeringsState.settledKey : null;

    const isHistoryFiltersOwned = Boolean(
        readOwnerKey && historyFiltersState.ownerKey === readOwnerKey
    );
    const historyFilters = isHistoryFiltersOwned
        ? historyFiltersState.filters
        : DEFAULT_HISTORY_FILTERS;

    const isHistoryOwned = Boolean(readOwnerKey && historyState.ownerKey === readOwnerKey);
    const historyItems = isHistoryOwned ? historyState.items : EMPTY_HISTORY_ITEMS;
    const historyPagination = isHistoryOwned ? historyState.pagination : null;
    const historyError = isHistoryOwned ? historyState.error : null;
    const historyErrorKind = isHistoryOwned ? historyState.errorKind : 'NONE';
    const settledHistoryKey = isHistoryOwned ? historyState.settledKey : null;

    const isSubmitting = Boolean(
        activeIdentityKey &&
            submitActiveState.ownerKey === activeIdentityKey &&
            submitActiveState.active
    );

    const isFeedbackOwned = Boolean(readOwnerKey && submitFeedbackState.ownerKey === readOwnerKey);
    const submitError = isFeedbackOwned ? submitFeedbackState.submitError : null;
    const submitErrorIsBackendUnavailable = isFeedbackOwned
        ? submitFeedbackState.submitErrorIsBackendUnavailable
        : false;
    const actionNotice = isFeedbackOwned ? submitFeedbackState.actionNotice : null;

    useEffect(() => {
        activeIdentityRef.current = activeIdentityKey;
        return () => {
            if (activeIdentityRef.current === activeIdentityKey) {
                activeIdentityRef.current = null;
            }
            if (activeIdentityKey && inFlightSubmitIdentityRef.current === activeIdentityKey) {
                inFlightSubmitIdentityRef.current = null;
            }
            if (activeIdentityKey) {
                queueMicrotask(() => {
                    setSubmitActiveState((prev) =>
                        prev.ownerKey === activeIdentityKey
                            ? { ownerKey: null, active: false }
                            : prev
                    );
                });
            }
        };
    }, [activeIdentityKey]);

    useEffect(() => {
        activeReadOwnerRef.current = readOwnerKey;
        return () => {
            if (activeReadOwnerRef.current === readOwnerKey) {
                activeReadOwnerRef.current = null;
            }
            offeringsVersionRef.current += 1;
            sheetVersionRef.current += 1;
            historyVersionRef.current += 1;
            if (readOwnerKey) {
                queueMicrotask(() => {
                    setTabState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_TAB_STATE : prev
                    );
                    setSelectionState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_SELECTION_STATE : prev
                    );
                    setOfferingsState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_OFFERINGS_STATE : prev
                    );
                    setSheetState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_SHEET_STATE : prev
                    );
                    setDraftOverrides((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_DRAFT_OVERRIDES : prev
                    );
                    setValidationState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_VALIDATION_STATE : prev
                    );
                    setReviewModalState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_REVIEW_MODAL_STATE : prev
                    );
                    setSubmitFeedbackState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_SUBMIT_FEEDBACK_STATE : prev
                    );
                    setHistoryFiltersState((prev) =>
                        prev.ownerKey === readOwnerKey
                            ? { ownerKey: null, filters: DEFAULT_HISTORY_FILTERS }
                            : prev
                    );
                    setHistoryState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_HISTORY_STATE : prev
                    );
                });
            }
        };
    }, [readOwnerKey]);

    useEffect(() => {
        activeCreateOwnerRef.current = createOwnerKey;
        return () => {
            if (activeCreateOwnerRef.current === createOwnerKey) {
                activeCreateOwnerRef.current = null;
            }
        };
    }, [createOwnerKey]);

    useEffect(() => {
        activeUpdateOwnerRef.current = updateOwnerKey;
        return () => {
            if (activeUpdateOwnerRef.current === updateOwnerKey) {
                activeUpdateOwnerRef.current = null;
            }
        };
    }, [updateOwnerKey]);

    // Derive authoritative verified offering selection (never accept arbitrary client strings)
    const verifiedHistoryOffering = useMemo(
        () =>
            explicitOfferingId
                ? (historyItems.find((item) => item.offeringId === explicitOfferingId) ?? null)
                : null,
        [explicitOfferingId, historyItems]
    );

    const activeOfferingId = useMemo(() => {
        if (explicitOfferingId) {
            const matchesOffering = offerings.some(
                (item) => item.offeringId === explicitOfferingId
            );
            if (matchesOffering || verifiedHistoryOffering) {
                return explicitOfferingId;
            }
        }
        return offerings[0]?.offeringId ?? null;
    }, [explicitOfferingId, offerings, verifiedHistoryOffering]);

    const selectedOffering = useMemo(
        () => offerings.find((item) => item.offeringId === activeOfferingId) ?? null,
        [activeOfferingId, offerings]
    );

    const activeOfferingsFetchKey = readOwnerKey
        ? `attendance-offerings:${readOwnerKey}:${offeringsReloadCounter}`
        : 'attendance-offerings:disabled';
    const isOfferingsLoading = Boolean(readOwnerKey && settledOfferingsKey !== activeOfferingsFetchKey);

    // Resolve school local calendar today (prefers backend date -> school IANA timezone -> local fallback)
    const activeSheetRaw =
        readOwnerKey &&
        sheetState.ownerKey === readOwnerKey &&
        sheetState.sheetKey &&
        sheetState.response &&
        sheetState.response.offeringId === activeOfferingId
            ? sheetState.response
            : null;

    const schoolCalendar = useMemo(
        () =>
            resolveSchoolCalendarToday({
                schoolToday:
                    activeSheetRaw?.schoolToday ??
                    selectedOffering?.schoolToday ??
                    offeringsToday,
                schoolTimezone:
                    activeSheetRaw?.schoolTimezone ??
                    selectedOffering?.schoolTimezone ??
                    offeringsTimezone,
            }),
        [
            activeSheetRaw?.schoolToday,
            activeSheetRaw?.schoolTimezone,
            offeringsToday,
            offeringsTimezone,
            selectedOffering?.schoolToday,
            selectedOffering?.schoolTimezone,
        ]
    );

    const selectedDate = selectedDateOverride ?? schoolCalendar.todayIso;
    const dateError = validateAttendanceDateSelection(selectedDate, schoolCalendar.todayIso);

    const currentSheetQueryKey =
        readOwnerKey && activeOfferingId && dateError === null
            ? `attendance-sheet:${readOwnerKey}:${activeOfferingId}:${selectedDate}:${sheetReloadCounter}`
            : 'attendance-sheet:disabled';

    const isSheetOwned = Boolean(
        readOwnerKey &&
            sheetState.ownerKey === readOwnerKey &&
            sheetState.sheetKey === currentSheetQueryKey
    );

    const isSheetLoading = Boolean(
        readOwnerKey &&
            activeOfferingId &&
            dateError === null &&
            (!isSheetOwned || sheetState.settledKey !== currentSheetQueryKey)
    );

    const activeSheetResponse = isSheetOwned ? sheetState.response : null;
    const activeSheetError = isSheetOwned ? sheetState.error : null;
    const activeSheetErrorKind: TeacherPortalErrorKind = isSheetOwned ? sheetState.errorKind : 'NONE';

    // 1. Fetch Teacher's Attendance-Eligible Offerings (`GET /lms/attendance/offerings`)
    useEffect(() => {
        if (!readOwnerKey || !verifiedTenantId || !verifiedTeacherId) {
            return;
        }

        const capturedOwnerKey = readOwnerKey;
        const currentVersion = ++offeringsVersionRef.current;
        const abortController = new AbortController();
        const cycleKey = `attendance-offerings:${capturedOwnerKey}:${offeringsReloadCounter}`;

        listMyAttendanceOfferings(verifiedTenantId, user, abortController.signal)
            .then((res) => {
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        offeringsVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setOfferingsState({
                    ownerKey: capturedOwnerKey,
                    items: res.items,
                    timezone: res.schoolTimezone ?? null,
                    today: res.schoolToday ?? null,
                    error: null,
                    errorKind: 'NONE',
                    settledKey: cycleKey,
                });
            })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        offeringsVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                const classified = classifyAttendanceError(
                    err,
                    'Attendance offerings endpoint (GET /lms/attendance/offerings) is awaiting backend implementation.',
                    'Unable to load authorized teaching offerings for attendance.'
                );
                setOfferingsState({
                    ownerKey: capturedOwnerKey,
                    items: EMPTY_OFFERINGS,
                    timezone: null,
                    today: null,
                    error: classified.message,
                    errorKind: classified.kind,
                    settledKey: cycleKey,
                });
            });

        return () => {
            abortController.abort();
        };
    }, [offeringsReloadCounter, readOwnerKey, user, verifiedTeacherId, verifiedTenantId]);

    // 2. Fetch Attendance Sheet & Eligible Roster (`GET /lms/attendance`)
    useEffect(() => {
        if (
            !readOwnerKey ||
            !verifiedTenantId ||
            !verifiedTeacherId ||
            !activeOfferingId ||
            dateError !== null
        ) {
            return;
        }

        const capturedOwnerKey = readOwnerKey;
        const capturedOfferingId = activeOfferingId;
        const capturedDate = selectedDate;
        const currentVersion = ++sheetVersionRef.current;
        const abortController = new AbortController();
        const cycleKey = `attendance-sheet:${capturedOwnerKey}:${capturedOfferingId}:${capturedDate}:${sheetReloadCounter}`;

        getMyAttendanceSheet(
            capturedOfferingId,
            capturedDate,
            verifiedTenantId,
            user,
            abortController.signal
        )
            .then((res) => {
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        sheetVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setSheetState({
                    ownerKey: capturedOwnerKey,
                    sheetKey: cycleKey,
                    response: res,
                    error: null,
                    errorKind: 'NONE',
                    settledKey: cycleKey,
                });
            })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        sheetVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                const classified = classifyAttendanceError(
                    err,
                    'Attendance sheet endpoint (GET /lms/attendance) is awaiting backend implementation.',
                    'Unable to load attendance sheet for the selected offering and date.'
                );
                setSheetState({
                    ownerKey: capturedOwnerKey,
                    sheetKey: cycleKey,
                    response: null,
                    error: classified.message,
                    errorKind: classified.kind,
                    settledKey: cycleKey,
                });
            });

        return () => {
            abortController.abort();
        };
    }, [
        activeOfferingId,
        dateError,
        readOwnerKey,
        selectedDate,
        sheetReloadCounter,
        user,
        verifiedTeacherId,
        verifiedTenantId,
    ]);

    // 3. Fetch Historical Attendance (`GET /lms/attendance/history`) when on History tab
    const activeHistoryFetchKey =
        readOwnerKey && activeTab === 'HISTORY'
            ? `attendance-history:${readOwnerKey}:${historyReloadCounter}:${historyFilters.offeringId}:${historyFilters.fromDate}:${historyFilters.toDate}:${historyFilters.page}:${historyFilters.limit}`
            : 'attendance-history:disabled';
    const isHistoryLoading = Boolean(
        readOwnerKey &&
            activeTab === 'HISTORY' &&
            (!isHistoryOwned || settledHistoryKey !== activeHistoryFetchKey)
    );

    useEffect(() => {
        if (!readOwnerKey || !verifiedTenantId || !verifiedTeacherId || activeTab !== 'HISTORY') {
            return;
        }

        const capturedOwnerKey = readOwnerKey;
        const currentVersion = ++historyVersionRef.current;
        const abortController = new AbortController();
        const cycleKey = `attendance-history:${capturedOwnerKey}:${historyReloadCounter}:${historyFilters.offeringId}:${historyFilters.fromDate}:${historyFilters.toDate}:${historyFilters.page}:${historyFilters.limit}`;

        listMyAttendanceHistory(
            {
                offeringId: historyFilters.offeringId.trim() || undefined,
                fromDate: historyFilters.fromDate.trim() || undefined,
                toDate: historyFilters.toDate.trim() || undefined,
                page: historyFilters.page,
                limit: historyFilters.limit,
            },
            verifiedTenantId,
            user,
            abortController.signal
        )
            .then((res) => {
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        historyVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setHistoryState({
                    ownerKey: capturedOwnerKey,
                    items: res.items,
                    pagination: res.pagination ?? null,
                    error: null,
                    errorKind: 'NONE',
                    settledKey: cycleKey,
                });
            })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        historyVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                const classified = classifyAttendanceError(
                    err,
                    'Attendance history endpoint (GET /lms/attendance/history) is awaiting backend implementation.',
                    'Unable to load attendance history.'
                );
                setHistoryState({
                    ownerKey: capturedOwnerKey,
                    items: EMPTY_HISTORY_ITEMS,
                    pagination: null,
                    error: classified.message,
                    errorKind: classified.kind,
                    settledKey: cycleKey,
                });
            });

        return () => {
            abortController.abort();
        };
    }, [
        activeTab,
        historyFilters.fromDate,
        historyFilters.limit,
        historyFilters.offeringId,
        historyFilters.page,
        historyFilters.toDate,
        historyReloadCounter,
        readOwnerKey,
        user,
        verifiedTeacherId,
        verifiedTenantId,
    ]);

    // Derive effective draft entries, validation markers, and unsaved-changes state synchronously
    const currentDraftKey = `${readOwnerKey ?? 'unscoped'}::${activeOfferingId ?? ''}::${selectedDate}::${sheetReloadCounter}::${activeSheetResponse?.session?.updatedAt ?? ''}`;
    const isSessionRecorded = Boolean(activeSheetResponse?.session);
    const activeOverrides =
        readOwnerKey &&
        draftOverrides.ownerKey === readOwnerKey &&
        draftOverrides.draftKey === currentDraftKey
            ? draftOverrides
            : null;
    const isCorrectionMode = Boolean(
        isSessionRecorded &&
            activeSheetResponse?.session?.isEditable &&
            canUpdateAttendance &&
            activeOverrides?.isCorrectionMode
    );
    const correctionReason = isCorrectionMode ? (activeOverrides?.correctionReason ?? '') : '';

    const activeValidation =
        readOwnerKey &&
        validationState.ownerKey === readOwnerKey &&
        validationState.draftKey === currentDraftKey
            ? validationState
            : null;

    const { rows, draftEntries, baselineByStudentId, hasUnsavedChanges } = useMemo(() => {
        if (!activeSheetResponse) {
            return {
                rows: [] as AttendanceRowViewModel[],
                draftEntries: [] as AttendanceDraftEntry[],
                baselineByStudentId: {} as Record<
                    string,
                    { status: TeacherAttendanceStatus; note: string }
                >,
                hasUnsavedChanges: false,
            };
        }

        const unmarkedSet = new Set(activeValidation?.unmarkedStudentIds ?? []);
        const noteErrorMap = activeValidation?.studentNoteErrors ?? {};
        const baselineMap: Record<
            string,
            { status: TeacherAttendanceStatus; note: string }
        > = {};
        const computedRows: AttendanceRowViewModel[] = [];
        const entries: AttendanceDraftEntry[] = [];
        let dirty = false;

        if (activeSheetResponse.session) {
            for (const record of activeSheetResponse.records) {
                const baselineNote = record.note ?? '';
                baselineMap[record.studentId] = {
                    status: record.status,
                    note: baselineNote,
                };
                const override = activeOverrides?.entriesByStudentId[record.studentId];
                const effectiveStatus = isCorrectionMode
                    ? (override?.status ?? record.status)
                    : record.status;
                const effectiveNote = isCorrectionMode
                    ? (override?.note ?? baselineNote)
                    : baselineNote;

                if (
                    isCorrectionMode &&
                    (effectiveStatus !== record.status ||
                        effectiveNote.trim() !== baselineNote.trim())
                ) {
                    dirty = true;
                }

                entries.push({
                    studentId: record.studentId,
                    enrollmentId: record.enrollmentId,
                    status: effectiveStatus,
                    note: effectiveNote,
                });
                computedRows.push({
                    studentId: record.studentId,
                    enrollmentId: record.enrollmentId,
                    studentName: record.studentName,
                    studentCode: record.studentCode ?? null,
                    enrollmentContextLabel: record.enrollmentType ?? null,
                    enrollmentStatus: record.enrollmentStatus,
                    status: effectiveStatus,
                    note: effectiveNote,
                    recordedAt: record.recordedAt,
                    correctionReason: record.correctionReason,
                    isUnmarkedError: unmarkedSet.has(record.studentId),
                    noteError: noteErrorMap[record.studentId],
                });
            }
            if (isCorrectionMode && correctionReason.trim() !== '') {
                dirty = true;
            }
        } else {
            for (const student of activeSheetResponse.eligibleStudents) {
                const override = activeOverrides?.entriesByStudentId[student.studentId];
                const effectiveStatus = override?.status ?? null;
                const effectiveNote = override?.note ?? '';
                if (effectiveStatus !== null || effectiveNote.trim() !== '') {
                    dirty = true;
                }

                const contextParts = [
                    student.programName,
                    student.academicClassName,
                    student.sectionName ? `Section ${student.sectionName}` : null,
                ].filter(Boolean);

                entries.push({
                    studentId: student.studentId,
                    enrollmentId: student.enrollmentId,
                    status: effectiveStatus,
                    note: effectiveNote,
                });
                computedRows.push({
                    studentId: student.studentId,
                    enrollmentId: student.enrollmentId,
                    studentName: `${student.firstName} ${student.lastName}`.trim(),
                    studentCode: student.studentCode ?? null,
                    enrollmentContextLabel:
                        contextParts.length > 0 ? contextParts.join(' • ') : null,
                    enrollmentStatus: student.enrollmentStatus,
                    status: effectiveStatus,
                    note: effectiveNote,
                    isUnmarkedError: unmarkedSet.has(student.studentId),
                    noteError: noteErrorMap[student.studentId],
                });
            }
        }

        return {
            rows: computedRows,
            draftEntries: entries,
            baselineByStudentId: baselineMap,
            hasUnsavedChanges: dirty,
        };
    }, [
        activeOverrides,
        activeSheetResponse,
        activeValidation?.studentNoteErrors,
        activeValidation?.unmarkedStudentIds,
        correctionReason,
        isCorrectionMode,
    ]);

    const counts = useMemo(() => computeAttendanceDraftCounts(draftEntries), [draftEntries]);

    const isPeriodReadOnlyWarning = useMemo(() => {
        const yearStatus =
            activeSheetResponse?.academicYearStatus ?? selectedOffering?.academicYearStatus;
        const termStatus = activeSheetResponse?.termStatus ?? selectedOffering?.termStatus;
        return !isAcademicPeriodOpenForInstruction(yearStatus, termStatus);
    }, [
        activeSheetResponse?.academicYearStatus,
        activeSheetResponse?.termStatus,
        selectedOffering?.academicYearStatus,
        selectedOffering?.termStatus,
    ]);

    const canStartInitialSubmission = Boolean(
        activeSheetResponse &&
            !activeSheetResponse.session &&
            canCreateAttendance &&
            dateError === null &&
            activeSheetResponse.eligibleStudents.length > 0
    );

    const canEnterCorrectionMode = Boolean(
        activeSheetResponse?.session &&
            activeSheetResponse.session.isEditable &&
            canUpdateAttendance
    );

    const isReviewModalOpen = Boolean(
        readOwnerKey &&
            reviewModalState.ownerKey === readOwnerKey &&
            reviewModalState.isOpen &&
            (isSessionRecorded ? isCorrectionMode : canCreateAttendance)
    );

    // Navigation & Dirty-State Protection Handlers
    const applyNavigation = useCallback(
        (nav: AttendancePendingNavigation) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;

            setSubmitFeedbackState((prev) => ({
                ownerKey: capturedOwnerKey,
                submitError: null,
                submitErrorIsBackendUnavailable: false,
                actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
            }));
            setReviewModalState({ ownerKey: capturedOwnerKey, isOpen: false });
            setDraftOverrides(INITIAL_DRAFT_OVERRIDES);
            setValidationState(INITIAL_VALIDATION_STATE);

            switch (nav.kind) {
                case 'OFFERING':
                    setSelectionState((prev) => ({
                        ownerKey: capturedOwnerKey,
                        explicitOfferingId: nav.offeringId,
                        selectedDateOverride:
                            prev.ownerKey === capturedOwnerKey ? prev.selectedDateOverride : null,
                    }));
                    break;
                case 'DATE':
                    setSelectionState((prev) => ({
                        ownerKey: capturedOwnerKey,
                        explicitOfferingId:
                            prev.ownerKey === capturedOwnerKey ? prev.explicitOfferingId : null,
                        selectedDateOverride: nav.attendanceDate,
                    }));
                    break;
                case 'TAB':
                    setTabState({
                        ownerKey: capturedOwnerKey,
                        activeTab: nav.tab,
                        pendingNavigation: null,
                    });
                    break;
                case 'HISTORY_OPEN':
                    setSelectionState({
                        ownerKey: capturedOwnerKey,
                        explicitOfferingId: nav.offeringId,
                        selectedDateOverride: nav.attendanceDate,
                    });
                    setTabState({
                        ownerKey: capturedOwnerKey,
                        activeTab: 'SHEET',
                        pendingNavigation: null,
                    });
                    break;
            }
        },
        [readOwnerKey]
    );

    const requestOfferingChange = useCallback(
        (nextOfferingId: string) => {
            if (!readOwnerKey || !nextOfferingId || nextOfferingId === activeOfferingId) return;
            const capturedOwnerKey = readOwnerKey;
            const nav: AttendancePendingNavigation = {
                kind: 'OFFERING',
                offeringId: nextOfferingId,
            };
            if (hasUnsavedChanges) {
                setTabState((prev) => ({
                    ownerKey: capturedOwnerKey,
                    activeTab: prev.ownerKey === capturedOwnerKey ? prev.activeTab : 'SHEET',
                    pendingNavigation: nav,
                }));
            } else {
                applyNavigation(nav);
            }
        },
        [activeOfferingId, applyNavigation, hasUnsavedChanges, readOwnerKey]
    );

    const requestDateChange = useCallback(
        (nextDate: string) => {
            if (!readOwnerKey || nextDate === selectedDate) return;
            const capturedOwnerKey = readOwnerKey;
            const nav: AttendancePendingNavigation = {
                kind: 'DATE',
                attendanceDate: nextDate,
            };
            if (hasUnsavedChanges) {
                setTabState((prev) => ({
                    ownerKey: capturedOwnerKey,
                    activeTab: prev.ownerKey === capturedOwnerKey ? prev.activeTab : 'SHEET',
                    pendingNavigation: nav,
                }));
            } else {
                applyNavigation(nav);
            }
        },
        [applyNavigation, hasUnsavedChanges, readOwnerKey, selectedDate]
    );

    const requestTabChange = useCallback(
        (tab: AttendanceWorkspaceTab) => {
            if (!readOwnerKey || tab === activeTab) return;
            const capturedOwnerKey = readOwnerKey;
            const nav: AttendancePendingNavigation = { kind: 'TAB', tab };
            if (hasUnsavedChanges) {
                setTabState((prev) => ({
                    ownerKey: capturedOwnerKey,
                    activeTab: prev.ownerKey === capturedOwnerKey ? prev.activeTab : 'SHEET',
                    pendingNavigation: nav,
                }));
            } else {
                applyNavigation(nav);
            }
        },
        [activeTab, applyNavigation, hasUnsavedChanges, readOwnerKey]
    );

    const openSessionFromHistory = useCallback(
        (item: TeacherAttendanceHistoryItem) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;
            const nav: AttendancePendingNavigation = {
                kind: 'HISTORY_OPEN',
                offeringId: item.offeringId,
                attendanceDate: item.attendanceDate,
            };
            if (hasUnsavedChanges) {
                setTabState((prev) => ({
                    ownerKey: capturedOwnerKey,
                    activeTab: prev.ownerKey === capturedOwnerKey ? prev.activeTab : 'SHEET',
                    pendingNavigation: nav,
                }));
            } else {
                applyNavigation(nav);
            }
        },
        [applyNavigation, hasUnsavedChanges, readOwnerKey]
    );

    const confirmPendingNavigation = useCallback(() => {
        if (!readOwnerKey || !pendingNavigation) return;
        const capturedOwnerKey = readOwnerKey;
        const nav = pendingNavigation;
        setTabState((prev) => ({
            ownerKey: capturedOwnerKey,
            activeTab: prev.ownerKey === capturedOwnerKey ? prev.activeTab : 'SHEET',
            pendingNavigation: null,
        }));
        applyNavigation(nav);
    }, [applyNavigation, pendingNavigation, readOwnerKey]);

    const dismissPendingNavigation = useCallback(() => {
        if (!readOwnerKey) return;
        const capturedOwnerKey = readOwnerKey;
        setTabState((prev) => ({
            ownerKey: capturedOwnerKey,
            activeTab: prev.ownerKey === capturedOwnerKey ? prev.activeTab : 'SHEET',
            pendingNavigation: null,
        }));
    }, [readOwnerKey]);

    // Draft Manipulation Handlers
    const updateEntryOverride = useCallback(
        (
            studentId: string,
            patch: { status?: TeacherAttendanceStatus; note?: string }
        ) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;

            setSubmitFeedbackState((prev) => ({
                ownerKey: capturedOwnerKey,
                submitError: null,
                submitErrorIsBackendUnavailable: false,
                actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
            }));
            setDraftOverrides((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey && prev.draftKey === currentDraftKey
                        ? prev
                        : {
                              ownerKey: capturedOwnerKey,
                              draftKey: currentDraftKey,
                              isCorrectionMode,
                              correctionReason: '',
                              entriesByStudentId: {},
                          };
                return {
                    ...base,
                    entriesByStudentId: {
                        ...base.entriesByStudentId,
                        [studentId]: {
                            ...base.entriesByStudentId[studentId],
                            ...patch,
                        },
                    },
                };
            });

            if (activeValidation) {
                setValidationState((prev) => {
                    if (prev.ownerKey !== capturedOwnerKey || prev.draftKey !== currentDraftKey) {
                        return prev;
                    }
                    const nextUnmarked =
                        patch.status !== undefined
                            ? prev.unmarkedStudentIds.filter((id) => id !== studentId)
                            : prev.unmarkedStudentIds;
                    const nextNoteErrors = { ...prev.studentNoteErrors };
                    if (patch.note !== undefined) {
                        delete nextNoteErrors[studentId];
                    }
                    return {
                        ...prev,
                        generalError: null,
                        unmarkedStudentIds: nextUnmarked,
                        studentNoteErrors: nextNoteErrors,
                    };
                });
            }
        },
        [activeValidation, currentDraftKey, isCorrectionMode, readOwnerKey]
    );

    const setStudentStatus = useCallback(
        (studentId: string, status: TeacherAttendanceStatus) => {
            if (!readOwnerKey) return;
            if (isSessionRecorded && !isCorrectionMode) return;
            if (!isSessionRecorded && !canCreateAttendance) return;
            updateEntryOverride(studentId, { status });
        },
        [
            canCreateAttendance,
            isCorrectionMode,
            isSessionRecorded,
            readOwnerKey,
            updateEntryOverride,
        ]
    );

    const setStudentNote = useCallback(
        (studentId: string, note: string) => {
            if (!readOwnerKey) return;
            if (isSessionRecorded && !isCorrectionMode) return;
            if (!isSessionRecorded && !canCreateAttendance) return;
            updateEntryOverride(studentId, { note });
        },
        [
            canCreateAttendance,
            isCorrectionMode,
            isSessionRecorded,
            readOwnerKey,
            updateEntryOverride,
        ]
    );

    const markAllPresentExplicit = useCallback(() => {
        if (!readOwnerKey || !activeSheetResponse) return;
        if (isSessionRecorded && !isCorrectionMode) return;
        if (!isSessionRecorded && !canCreateAttendance) return;

        const capturedOwnerKey = readOwnerKey;
        setSubmitFeedbackState((prev) => ({
            ownerKey: capturedOwnerKey,
            submitError: null,
            submitErrorIsBackendUnavailable: false,
            actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
        }));
        setDraftOverrides((prev) => {
            const base =
                prev.ownerKey === capturedOwnerKey && prev.draftKey === currentDraftKey
                    ? prev
                    : {
                          ownerKey: capturedOwnerKey,
                          draftKey: currentDraftKey,
                          isCorrectionMode,
                          correctionReason: '',
                          entriesByStudentId: {},
                      };
            const nextEntries = { ...base.entriesByStudentId };
            for (const row of rows) {
                nextEntries[row.studentId] = {
                    ...nextEntries[row.studentId],
                    status: 'PRESENT',
                };
            }
            return {
                ...base,
                entriesByStudentId: nextEntries,
            };
        });
        setValidationState({
            ownerKey: capturedOwnerKey,
            draftKey: currentDraftKey,
            generalError: null,
            reasonError: null,
            unmarkedStudentIds: [],
            studentNoteErrors: activeValidation?.studentNoteErrors ?? {},
        });
    }, [
        activeSheetResponse,
        activeValidation?.studentNoteErrors,
        canCreateAttendance,
        currentDraftKey,
        isCorrectionMode,
        isSessionRecorded,
        readOwnerKey,
        rows,
    ]);

    const enterCorrectionMode = useCallback(() => {
        if (!readOwnerKey || !canEnterCorrectionMode) return;
        const capturedOwnerKey = readOwnerKey;
        setSubmitFeedbackState({
            ownerKey: capturedOwnerKey,
            submitError: null,
            submitErrorIsBackendUnavailable: false,
            actionNotice: null,
        });
        setDraftOverrides({
            ownerKey: capturedOwnerKey,
            draftKey: currentDraftKey,
            isCorrectionMode: true,
            correctionReason: '',
            entriesByStudentId: {},
        });
        setValidationState({
            ownerKey: capturedOwnerKey,
            draftKey: currentDraftKey,
            generalError: null,
            reasonError: null,
            unmarkedStudentIds: [],
            studentNoteErrors: {},
        });
    }, [canEnterCorrectionMode, currentDraftKey, readOwnerKey]);

    const cancelCorrectionMode = useCallback(() => {
        if (!readOwnerKey) return;
        const capturedOwnerKey = readOwnerKey;
        setSubmitFeedbackState((prev) => ({
            ownerKey: capturedOwnerKey,
            submitError: null,
            submitErrorIsBackendUnavailable: false,
            actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
        }));
        setReviewModalState({ ownerKey: capturedOwnerKey, isOpen: false });
        setDraftOverrides(INITIAL_DRAFT_OVERRIDES);
        setValidationState(INITIAL_VALIDATION_STATE);
    }, [readOwnerKey]);

    const setCorrectionReason = useCallback(
        (reason: string) => {
            if (!readOwnerKey || !canUpdateAttendance) return;
            const capturedOwnerKey = readOwnerKey;
            setSubmitFeedbackState((prev) => ({
                ownerKey: capturedOwnerKey,
                submitError: null,
                submitErrorIsBackendUnavailable: false,
                actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
            }));
            setDraftOverrides((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey && prev.draftKey === currentDraftKey
                        ? prev
                        : {
                              ownerKey: capturedOwnerKey,
                              draftKey: currentDraftKey,
                              isCorrectionMode: true,
                              correctionReason: '',
                              entriesByStudentId: {},
                          };
                return {
                    ...base,
                    correctionReason: reason,
                };
            });
            setValidationState((prev) =>
                prev.ownerKey === capturedOwnerKey && prev.draftKey === currentDraftKey
                    ? { ...prev, generalError: null, reasonError: null }
                    : prev
            );
        },
        [canUpdateAttendance, currentDraftKey, readOwnerKey]
    );

    // Review Confirmation & Submit Actions
    const openSubmissionReview = useCallback(() => {
        if (!readOwnerKey || !activeSheetResponse || !activeOfferingId) return;
        const capturedOwnerKey = readOwnerKey;
        setSubmitFeedbackState((prev) => ({
            ownerKey: capturedOwnerKey,
            submitError: null,
            submitErrorIsBackendUnavailable: false,
            actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
        }));

        if (!activeSheetResponse.session) {
            if (!canCreateAttendance) return;
            const check = validateInitialAttendanceSubmission({
                offeringId: activeOfferingId,
                attendanceDate: selectedDate,
                referenceTodayIso: schoolCalendar.todayIso,
                entries: draftEntries,
            });
            if (!check.valid) {
                setValidationState({
                    ownerKey: capturedOwnerKey,
                    draftKey: currentDraftKey,
                    generalError: check.generalError ?? null,
                    reasonError: null,
                    unmarkedStudentIds: check.unmarkedStudentIds,
                    studentNoteErrors: check.studentNoteErrors,
                });
                return;
            }
        } else {
            if (!isCorrectionMode || !canUpdateAttendance) return;
            const check = validateAttendanceCorrectionSubmission({
                isEditable: activeSheetResponse.session.isEditable,
                entries: draftEntries,
                baselineByStudentId,
                correctionReason,
            });
            if (!check.valid) {
                setValidationState({
                    ownerKey: capturedOwnerKey,
                    draftKey: currentDraftKey,
                    generalError: check.generalError ?? null,
                    reasonError: check.reasonError ?? null,
                    unmarkedStudentIds: [],
                    studentNoteErrors: check.studentNoteErrors,
                });
                return;
            }
        }

        setValidationState({
            ownerKey: capturedOwnerKey,
            draftKey: currentDraftKey,
            generalError: null,
            reasonError: null,
            unmarkedStudentIds: [],
            studentNoteErrors: {},
        });
        setReviewModalState({ ownerKey: capturedOwnerKey, isOpen: true });
    }, [
        activeOfferingId,
        activeSheetResponse,
        baselineByStudentId,
        canCreateAttendance,
        canUpdateAttendance,
        correctionReason,
        currentDraftKey,
        draftEntries,
        isCorrectionMode,
        readOwnerKey,
        schoolCalendar.todayIso,
        selectedDate,
    ]);

    const closeSubmissionReview = useCallback(() => {
        if (isSubmitting || !readOwnerKey) return;
        setReviewModalState({ ownerKey: readOwnerKey, isOpen: false });
    }, [isSubmitting, readOwnerKey]);

    const confirmSubmitAttendance = useCallback(async () => {
        if (
            !readOwnerKey ||
            !activeIdentityKey ||
            !verifiedTenantId ||
            !verifiedTeacherId ||
            !activeSheetResponse ||
            !activeOfferingId
        ) {
            return;
        }
        if (inFlightSubmitIdentityRef.current === activeIdentityKey) return;

        const capturedOwnerKey = readOwnerKey;
        const capturedIdentityKey = activeIdentityKey;
        const capturedCreateOwnerKey = createOwnerKey;
        const capturedUpdateOwnerKey = updateOwnerKey;
        const capturedSheetQueryKey = currentSheetQueryKey;
        const capturedDate = selectedDate;

        setSubmitFeedbackState((prev) => ({
            ownerKey: capturedOwnerKey,
            submitError: null,
            submitErrorIsBackendUnavailable: false,
            actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
        }));

        const existingSession = activeSheetResponse.session;

        if (!existingSession) {
            if (!createOwnerKey) {
                setSubmitFeedbackState((prev) => ({
                    ownerKey: capturedOwnerKey,
                    submitError: 'You do not have permission (attendance.create) to submit attendance.',
                    submitErrorIsBackendUnavailable: false,
                    actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
                }));
                return;
            }

            const check = validateInitialAttendanceSubmission({
                offeringId: activeOfferingId,
                attendanceDate: capturedDate,
                referenceTodayIso: schoolCalendar.todayIso,
                entries: draftEntries,
            });
            if (!check.valid) {
                setReviewModalState({ ownerKey: capturedOwnerKey, isOpen: false });
                setValidationState({
                    ownerKey: capturedOwnerKey,
                    draftKey: currentDraftKey,
                    generalError: check.generalError ?? null,
                    reasonError: null,
                    unmarkedStudentIds: check.unmarkedStudentIds,
                    studentNoteErrors: check.studentNoteErrors,
                });
                return;
            }

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitActiveState({ ownerKey: capturedIdentityKey, active: true });
            try {
                const created = await createMyAttendanceSession(
                    check.payload,
                    verifiedTenantId,
                    user
                );
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeReadOwnerRef.current !== capturedOwnerKey ||
                    activeCreateOwnerRef.current !== capturedCreateOwnerKey
                ) {
                    return;
                }
                setReviewModalState({ ownerKey: capturedOwnerKey, isOpen: false });
                setDraftOverrides(INITIAL_DRAFT_OVERRIDES);
                setValidationState(INITIAL_VALIDATION_STATE);
                setSheetState({
                    ownerKey: capturedOwnerKey,
                    sheetKey: capturedSheetQueryKey,
                    response: created,
                    error: null,
                    errorKind: 'NONE',
                    settledKey: capturedSheetQueryKey,
                });
                setHistoryReloadCounter((prev) => prev + 1);
                setSubmitFeedbackState({
                    ownerKey: capturedOwnerKey,
                    submitError: null,
                    submitErrorIsBackendUnavailable: false,
                    actionNotice: {
                        tone: 'success',
                        message: `Attendance recorded atomically for ${capturedDate}.`,
                    },
                });
            } catch (err: unknown) {
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeReadOwnerRef.current !== capturedOwnerKey
                ) {
                    return;
                }
                if (isTeacherPortalBackendUnavailableError(err)) {
                    setSubmitFeedbackState((prev) => ({
                        ownerKey: capturedOwnerKey,
                        submitError:
                            'Attendance submission endpoint (POST /lms/attendance) is awaiting backend implementation.',
                        submitErrorIsBackendUnavailable: true,
                        actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
                    }));
                } else {
                    setSubmitFeedbackState((prev) => ({
                        ownerKey: capturedOwnerKey,
                        submitError: formatTeacherPortalOperationError(
                            err,
                            'Unable to submit attendance sheet.'
                        ),
                        submitErrorIsBackendUnavailable: false,
                        actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
                    }));
                }
            } finally {
                if (inFlightSubmitIdentityRef.current === capturedIdentityKey) {
                    inFlightSubmitIdentityRef.current = null;
                }
                setSubmitActiveState((prev) =>
                    prev.ownerKey === capturedIdentityKey
                        ? { ownerKey: capturedIdentityKey, active: false }
                        : prev
                );
            }
            return;
        }

        // Correction (`PATCH`) workflow
        if (!updateOwnerKey || !existingSession.isEditable || !isCorrectionMode) {
            setSubmitFeedbackState((prev) => ({
                ownerKey: capturedOwnerKey,
                submitError:
                    existingSession.lockReason || 'This attendance session cannot be modified.',
                submitErrorIsBackendUnavailable: false,
                actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
            }));
            return;
        }

        const check = validateAttendanceCorrectionSubmission({
            isEditable: existingSession.isEditable,
            entries: draftEntries,
            baselineByStudentId,
            correctionReason,
        });
        if (!check.valid) {
            setReviewModalState({ ownerKey: capturedOwnerKey, isOpen: false });
            setValidationState({
                ownerKey: capturedOwnerKey,
                draftKey: currentDraftKey,
                generalError: check.generalError ?? null,
                reasonError: check.reasonError ?? null,
                unmarkedStudentIds: [],
                studentNoteErrors: check.studentNoteErrors,
            });
            return;
        }

        inFlightSubmitIdentityRef.current = capturedIdentityKey;
        setSubmitActiveState({ ownerKey: capturedIdentityKey, active: true });
        try {
            const updated = await updateMyAttendanceSession(
                existingSession.id,
                activeOfferingId,
                capturedDate,
                check.payload,
                verifiedTenantId,
                user
            );
            if (
                activeIdentityRef.current !== capturedIdentityKey ||
                activeReadOwnerRef.current !== capturedOwnerKey ||
                activeUpdateOwnerRef.current !== capturedUpdateOwnerKey
            ) {
                return;
            }
            setReviewModalState({ ownerKey: capturedOwnerKey, isOpen: false });
            setDraftOverrides(INITIAL_DRAFT_OVERRIDES);
            setValidationState(INITIAL_VALIDATION_STATE);
            setSheetState({
                ownerKey: capturedOwnerKey,
                sheetKey: capturedSheetQueryKey,
                response: updated,
                error: null,
                errorKind: 'NONE',
                settledKey: capturedSheetQueryKey,
            });
            setHistoryReloadCounter((prev) => prev + 1);
            setSubmitFeedbackState({
                ownerKey: capturedOwnerKey,
                submitError: null,
                submitErrorIsBackendUnavailable: false,
                actionNotice: {
                    tone: 'success',
                    message: `Attendance corrections saved for ${capturedDate}.`,
                },
            });
        } catch (err: unknown) {
            if (
                activeIdentityRef.current !== capturedIdentityKey ||
                activeReadOwnerRef.current !== capturedOwnerKey
            ) {
                return;
            }
            if (isTeacherPortalBackendUnavailableError(err)) {
                setSubmitFeedbackState((prev) => ({
                    ownerKey: capturedOwnerKey,
                    submitError:
                        'Attendance correction endpoint (PATCH /lms/attendance/:sessionId) is awaiting backend implementation.',
                    submitErrorIsBackendUnavailable: true,
                    actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
                }));
            } else {
                setSubmitFeedbackState((prev) => ({
                    ownerKey: capturedOwnerKey,
                    submitError: formatTeacherPortalOperationError(
                        err,
                        'Unable to save attendance corrections.'
                    ),
                    submitErrorIsBackendUnavailable: false,
                    actionNotice: prev.ownerKey === capturedOwnerKey ? prev.actionNotice : null,
                }));
            }
        } finally {
            if (inFlightSubmitIdentityRef.current === capturedIdentityKey) {
                inFlightSubmitIdentityRef.current = null;
            }
            setSubmitActiveState((prev) =>
                prev.ownerKey === capturedIdentityKey
                    ? { ownerKey: capturedIdentityKey, active: false }
                    : prev
            );
        }
    }, [
        activeIdentityKey,
        activeOfferingId,
        activeSheetResponse,
        baselineByStudentId,
        correctionReason,
        createOwnerKey,
        currentDraftKey,
        currentSheetQueryKey,
        draftEntries,
        isCorrectionMode,
        readOwnerKey,
        schoolCalendar.todayIso,
        selectedDate,
        updateOwnerKey,
        user,
        verifiedTeacherId,
        verifiedTenantId,
    ]);

    const reloadOfferings = useCallback(() => {
        if (!readOwnerKey) return;
        setOfferingsReloadCounter((prev) => prev + 1);
    }, [readOwnerKey]);

    const reloadSheet = useCallback(() => {
        if (!readOwnerKey || !activeOfferingId || dateError !== null) return;
        setSheetReloadCounter((prev) => prev + 1);
    }, [activeOfferingId, dateError, readOwnerKey]);

    const setHistoryOfferingFilter = useCallback(
        (offeringId: string) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;
            setHistoryFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey ? prev.filters : DEFAULT_HISTORY_FILTERS;
                return { ownerKey: capturedOwnerKey, filters: { ...base, offeringId, page: 1 } };
            });
        },
        [readOwnerKey]
    );

    const setHistoryDateRange = useCallback(
        (fromDate: string, toDate: string) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;
            setHistoryFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey ? prev.filters : DEFAULT_HISTORY_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: { ...base, fromDate, toDate, page: 1 },
                };
            });
        },
        [readOwnerKey]
    );

    const setHistoryPage = useCallback(
        (page: number) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;
            setHistoryFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey ? prev.filters : DEFAULT_HISTORY_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: { ...base, page: Math.max(1, page) },
                };
            });
        },
        [readOwnerKey]
    );

    const resetHistoryFilters = useCallback(() => {
        if (!readOwnerKey) return;
        setHistoryFiltersState({ ownerKey: readOwnerKey, filters: DEFAULT_HISTORY_FILTERS });
    }, [readOwnerKey]);

    const reloadHistory = useCallback(() => {
        if (!readOwnerKey) return;
        setHistoryReloadCounter((prev) => prev + 1);
    }, [readOwnerKey]);

    const dismissActionNotice = useCallback(() => {
        if (!readOwnerKey) return;
        const capturedOwnerKey = readOwnerKey;
        setSubmitFeedbackState((prev) => ({
            ownerKey: capturedOwnerKey,
            submitError: prev.ownerKey === capturedOwnerKey ? prev.submitError : null,
            submitErrorIsBackendUnavailable:
                prev.ownerKey === capturedOwnerKey ? prev.submitErrorIsBackendUnavailable : false,
            actionNotice: null,
        }));
    }, [readOwnerKey]);

    return {
        authOrTenantError,
        isSchoolSessionValid,
        schoolName: isSchoolSessionValid ? (schoolName ?? null) : null,
        canReadAttendance,
        canCreateAttendance,
        canUpdateAttendance,
        activeTab,
        requestTabChange,
        pendingNavigation,
        confirmPendingNavigation,
        dismissPendingNavigation,
        hasUnsavedChanges,
        offerings,
        selectedOfferingId: readOwnerKey ? activeOfferingId : null,
        selectedOffering: readOwnerKey ? selectedOffering : null,
        isOfferingsLoading,
        offeringsError,
        offeringsErrorKind,
        reloadOfferings,
        requestOfferingChange,
        selectedDate,
        schoolTodayIso: schoolCalendar.todayIso,
        schoolTimezone: schoolCalendar.resolvedTimezone,
        schoolTimezoneSource: schoolCalendar.source,
        dateError,
        requestDateChange,
        sheet: activeSheetResponse,
        isSheetLoading,
        sheetError: activeSheetError,
        sheetErrorKind: activeSheetErrorKind,
        reloadSheet,
        rows,
        counts,
        isPeriodReadOnlyWarning,
        isSessionRecorded,
        canStartInitialSubmission,
        canEnterCorrectionMode,
        isCorrectionMode,
        enterCorrectionMode,
        cancelCorrectionMode,
        correctionReason,
        setCorrectionReason,
        correctionReasonError:
            isAuthorized && isCorrectionMode ? (activeValidation?.reasonError ?? null) : null,
        setStudentStatus,
        setStudentNote,
        markAllPresentExplicit,
        isReviewModalOpen,
        openSubmissionReview,
        closeSubmissionReview,
        confirmSubmitAttendance,
        isSubmitting,
        validationError: isAuthorized ? (activeValidation?.generalError ?? null) : null,
        submitError,
        submitErrorIsBackendUnavailable,
        actionNotice,
        dismissActionNotice,
        historyItems,
        historyPagination,
        isHistoryLoading,
        historyError,
        historyErrorKind,
        historyFilters,
        setHistoryOfferingFilter,
        setHistoryDateRange,
        setHistoryPage,
        resetHistoryFilters,
        reloadHistory,
        openSessionFromHistory,
    };
}
