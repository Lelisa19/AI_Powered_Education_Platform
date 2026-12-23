import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { PERMISSIONS, SCHOOL_TEACHER_ROUTE_PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { usePermissions } from '../../../hooks/usePermissions';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import { mapBackendTeacherPortalFieldErrors } from '../schemas/teacher-portal-schema';
import {
    deriveTeacherOwnerKey,
    deriveTeacherPortalSession,
    shouldCommitScopedTeacherResponse,
} from '../utils/teacher-owner-scope';
import {
    createMyAssessment,
    deleteDraftAssessment,
    formatTeacherPortalOperationError,
    getMyAssessmentById,
    isTeacherPortalBackendUnavailableError,
    isTeacherPortalSecurityOrContractError,
    listMyAssessmentOfferings,
    listMyAssessments,
    publishAssessmentResults,
    updateMyAssessment,
} from '../services/teacher-portal-service';
import type {
    CreateTeacherAssessmentRequest,
    TeacherAssessmentFieldErrors,
    TeacherAssessmentKind,
    TeacherAssessmentOfferingSummary,
    TeacherAssessmentStatus,
    TeacherAssessmentSummary,
    UpdateTeacherAssessmentRequest,
} from '../types/teacher-portal.types';
import type { TeacherPortalErrorKind } from './useTeacherDashboard';

export type TeacherAssessmentStatusFilter = 'ALL' | TeacherAssessmentStatus;
export type TeacherAssessmentKindFilter = 'ALL' | TeacherAssessmentKind;

export interface TeacherAssessmentFilterState {
    page: number;
    limit: number;
    search: string;
    status: TeacherAssessmentStatusFilter;
    kind: TeacherAssessmentKindFilter;
    offeringId: string;
}

export type TeacherAssessmentDetailErrorKind =
    | 'NONE'
    | 'BACKEND_UNAVAILABLE'
    | 'INVALID_OR_UNAUTHORIZED'
    | 'PERMISSION_DENIED'
    | 'AUTH_ERROR'
    | 'SECURITY_OR_CONTRACT'
    | 'REQUEST_FAILED';

export interface AssessmentSubmitResult {
    ok: boolean;
    assessment?: TeacherAssessmentSummary;
    errorMessage?: string;
    isBackendUnavailable?: boolean;
    fieldErrors?: TeacherAssessmentFieldErrors;
}

export interface AssessmentActionResult {
    ok: boolean;
    deletedId?: string;
    assessment?: TeacherAssessmentSummary;
    errorMessage?: string;
    isBackendUnavailable?: boolean;
}

export interface AssessmentEditVerificationResult {
    ok: boolean;
    assessment?: TeacherAssessmentSummary;
    errorMessage?: string;
    errorKind?: TeacherAssessmentDetailErrorKind;
}

export const DEFAULT_TEACHER_ASSESSMENT_FILTERS: TeacherAssessmentFilterState = {
    page: 1,
    limit: 12,
    search: '',
    status: 'ALL',
    kind: 'ALL',
    offeringId: '',
};

const SEARCH_DEBOUNCE_MS = 250;

const EMPTY_ASSESSMENTS: TeacherAssessmentSummary[] = [];
const EMPTY_OFFERINGS: TeacherAssessmentOfferingSummary[] = [];

interface ScopedDetailState {
    ownerKey: string | null;
    assessmentId: string | null;
    detail: TeacherAssessmentSummary | null;
    isOwnershipVerified: boolean;
    error: string | null;
    errorKind: TeacherAssessmentDetailErrorKind;
}

interface ScopedListState {
    ownerKey: string | null;
    items: TeacherAssessmentSummary[];
    pagination: PaginationMeta | null;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
    settledCycleKey: string;
}

interface ScopedOfferingsState {
    ownerKey: string | null;
    items: TeacherAssessmentOfferingSummary[];
    error: string | null;
    isBackendUnavailable: boolean;
    settledCycleKey: string;
}

interface ScopedFiltersState {
    ownerKey: string | null;
    filters: TeacherAssessmentFilterState;
}

interface ScopedSearchInputState {
    ownerKey: string | null;
    value: string;
}

interface ScopedActionActiveState {
    ownerKey: string | null;
    active: boolean;
}

const INITIAL_LIST_STATE: ScopedListState = {
    ownerKey: null,
    items: EMPTY_ASSESSMENTS,
    pagination: null,
    error: null,
    errorKind: 'NONE',
    settledCycleKey: '',
};

const INITIAL_OFFERINGS_STATE: ScopedOfferingsState = {
    ownerKey: null,
    items: EMPTY_OFFERINGS,
    error: null,
    isBackendUnavailable: false,
    settledCycleKey: '',
};

const INITIAL_DETAIL_STATE: ScopedDetailState = {
    ownerKey: null,
    assessmentId: null,
    detail: null,
    isOwnershipVerified: false,
    error: null,
    errorKind: 'NONE',
};

function classifyListFetchError(
    err: unknown,
    unavailableMessage: string
): { kind: TeacherPortalErrorKind; message: string } {
    if (isTeacherPortalSecurityOrContractError(err)) {
        return {
            kind: 'SECURITY_OR_CONTRACT',
            message: formatTeacherPortalOperationError(
                err,
                'Backend assessment payload failed tenant or ownership validation.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 401) {
        return {
            kind: 'AUTH_ERROR',
            message: formatTeacherPortalOperationError(
                err,
                'Your authentication session is no longer valid.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 403) {
        return {
            kind: 'PERMISSION_DENIED',
            message: formatTeacherPortalOperationError(
                err,
                'You do not have permission to access Teacher Assessments.'
            ),
        };
    }

    if (isTeacherPortalBackendUnavailableError(err)) {
        return { kind: 'BACKEND_UNAVAILABLE', message: unavailableMessage };
    }

    return {
        kind: 'REQUEST_FAILED',
        message: formatTeacherPortalOperationError(err, 'Unable to load assessments.'),
    };
}

function classifyDetailFetchError(err: unknown): {
    kind: TeacherAssessmentDetailErrorKind;
    message: string;
} {
    if (isTeacherPortalSecurityOrContractError(err)) {
        return {
            kind: 'SECURITY_OR_CONTRACT',
            message: formatTeacherPortalOperationError(
                err,
                'Assessment response failed tenant or ownership validation.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 401) {
        return {
            kind: 'AUTH_ERROR',
            message: formatTeacherPortalOperationError(
                err,
                'Session authentication failed while loading assessment details.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 403) {
        return {
            kind: 'PERMISSION_DENIED',
            message: formatTeacherPortalOperationError(
                err,
                'You are not authorized to view this assessment.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 404) {
        const isExplicitMissing =
            !/cannot (get|post|put|patch|delete)/i.test(err.message) &&
            !/(route|endpoint|not implemented|unavailable)/i.test(err.message) &&
            /(not found|does not exist|unassigned|not assigned|unknown assessment)/i.test(
                err.message
            );
        if (isExplicitMissing) {
            return {
                kind: 'INVALID_OR_UNAUTHORIZED',
                message: 'This assessment was not found or does not belong to your offerings.',
            };
        }
        return {
            kind: 'BACKEND_UNAVAILABLE',
            message:
                'Assessment detail endpoint (GET /lms/assessments/:id) is awaiting backend implementation, or the requested assessment is unavailable.',
        };
    }

    if (isTeacherPortalBackendUnavailableError(err)) {
        return {
            kind: 'BACKEND_UNAVAILABLE',
            message:
                'Assessment detail endpoint (GET /lms/assessments/:id) is awaiting backend implementation.',
        };
    }

    return {
        kind: 'REQUEST_FAILED',
        message: formatTeacherPortalOperationError(err, 'Unable to verify assessment details.'),
    };
}

export interface UseTeacherAssessmentsOptions {
    selectedAssessmentId?: string | null;
}

export interface UseTeacherAssessmentsResult {
    authOrTenantError: string | null;
    isSchoolSessionValid: boolean;
    tenantId: string | null;
    schoolName: string | null;

    canReadAssessments: boolean;
    canCreateAssessments: boolean;
    canUpdateAssessments: boolean;
    canDeleteAssessments: boolean;
    canGradeAssessments: boolean;

    // Authorized canonical offerings (under assessments.read only)
    offerings: TeacherAssessmentOfferingSummary[];
    isOfferingsLoading: boolean;
    offeringsError: string | null;
    isOfferingsBackendUnavailable: boolean;
    reloadOfferings: () => void;

    // Directory list & filters
    assessments: TeacherAssessmentSummary[];
    pagination: PaginationMeta | null;
    isLoading: boolean;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
    filters: TeacherAssessmentFilterState;
    searchInput: string;
    setSearchInput: (value: string) => void;
    setStatusFilter: (status: TeacherAssessmentStatusFilter) => void;
    setKindFilter: (kind: TeacherAssessmentKindFilter) => void;
    setOfferingFilter: (offeringId: string) => void;
    setPage: (page: number) => void;
    resetFilters: () => void;
    reloadList: () => void;

    // Selected detail & ownership verification
    selectedAssessmentId: string | null;
    selectedAssessmentSummary: TeacherAssessmentSummary | null;
    selectedAssessmentDetail: TeacherAssessmentSummary | null;
    isDetailLoading: boolean;
    isDetailOwnershipVerified: boolean;
    detailError: string | null;
    detailErrorKind: TeacherAssessmentDetailErrorKind;
    retryAssessmentDetail: () => void;
    applyAssessmentUpdateToCache: (updated: TeacherAssessmentSummary) => void;

    // Mutations
    isSubmitting: boolean;
    isVerifyingEdit: boolean;
    submitCreateAssessment: (
        payload: CreateTeacherAssessmentRequest
    ) => Promise<AssessmentSubmitResult>;
    verifyAssessmentForEdit: (assessmentId: string) => Promise<AssessmentEditVerificationResult>;
    submitUpdateAssessment: (
        assessmentId: string,
        payload: UpdateTeacherAssessmentRequest
    ) => Promise<AssessmentSubmitResult>;
    submitPublishResults: (
        assessmentId: string,
        resultsPublished: boolean
    ) => Promise<AssessmentActionResult>;
    submitDeleteDraftAssessment: (assessmentId: string) => Promise<AssessmentActionResult>;
}

function mapAssessmentSubmitFieldErrors(
    err: ApiError
): TeacherAssessmentFieldErrors | undefined {
    if (!err.validationErrors) return undefined;

    const mapped = mapBackendTeacherPortalFieldErrors(err.validationErrors, [
        'offeringId',
        'title',
        'kind',
        'description',
        'scheduledDate',
        'maxScoreInput',
        'status',
    ]);

    const maxScoreError = err.validationErrors.maxScore;
    if (
        !mapped.maxScoreInput &&
        Array.isArray(maxScoreError) &&
        typeof maxScoreError[0] === 'string'
    ) {
        mapped.maxScoreInput = maxScoreError[0];
    }

    return Object.keys(mapped).length > 0 ? mapped : undefined;
}

export function useTeacherAssessments(
    options: UseTeacherAssessmentsOptions = {}
): UseTeacherAssessmentsResult {
    const { user, isAuthenticated } = useAuth();
    const { tenantId, schoolName, classification } = useTenantContext();
    const { hasAllPermissions, hasPermission, hasRole } = usePermissions();

    const cleanSelectedAssessmentId = options.selectedAssessmentId?.trim() || null;

    const isTeacher = hasRole('TEACHER');
    const canReadAssessments = hasAllPermissions([
        ...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSESSMENTS,
    ]);
    const canCreateAssessments = hasPermission(PERMISSIONS.ASSESSMENTS.CREATE);
    const canUpdateAssessments = hasPermission(PERMISSIONS.ASSESSMENTS.UPDATE);
    const canDeleteAssessments = hasPermission(PERMISSIONS.ASSESSMENTS.DELETE);
    const canGradeAssessments = hasPermission(PERMISSIONS.ASSESSMENTS.GRADE);

    const session = deriveTeacherPortalSession(
        user,
        tenantId,
        classification,
        isTeacher,
        isAuthenticated,
        {
            unauthenticated: 'Sign in with a Teacher account to continue.',
            invalidAccountOrRole:
                'Teacher portal access requires a SCHOOL account with the canonical TEACHER role.',
            missingTenant: 'Assessments are only accessible within an active school tenant.',
            mismatchedTenant:
                'Authenticated session tenant does not match active school context.',
            missingUserId: 'Authenticated teacher identity is missing or invalid.',
        }
    );

    const verifiedTenantId = session.identity?.tenantId ?? null;
    const verifiedTeacherId = session.identity?.teacherId ?? null;
    const activeIdentityKey = session.identity?.identityKey ?? null;

    const isSchoolSessionValid = session.isSchoolSessionValid && canReadAssessments;
    const authOrTenantError =
        session.authOrTenantError ??
        (!canReadAssessments
            ? 'You do not have permission (assessments.read) to view Assessments.'
            : null);

    const readOwnerKey = deriveTeacherOwnerKey(
        session.identity,
        canReadAssessments,
        SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSESSMENTS.join('+')
    );
    const createOwnerKey = deriveTeacherOwnerKey(
        session.identity,
        canReadAssessments && canCreateAssessments,
        `${SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSESSMENTS.join('+')}+${PERMISSIONS.ASSESSMENTS.CREATE}`
    );
    const updateOwnerKey = deriveTeacherOwnerKey(
        session.identity,
        canReadAssessments && canUpdateAssessments,
        `${SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSESSMENTS.join('+')}+${PERMISSIONS.ASSESSMENTS.UPDATE}`
    );
    const deleteOwnerKey = deriveTeacherOwnerKey(
        session.identity,
        canReadAssessments && canDeleteAssessments,
        `${SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSESSMENTS.join('+')}+${PERMISSIONS.ASSESSMENTS.DELETE}`
    );

    const [filtersState, setFiltersState] = useState<ScopedFiltersState>({
        ownerKey: null,
        filters: DEFAULT_TEACHER_ASSESSMENT_FILTERS,
    });
    const [searchInputState, setSearchInputState] = useState<ScopedSearchInputState>({
        ownerKey: null,
        value: '',
    });
    const [reloadToken, setReloadToken] = useState(0);
    const [offeringsReloadToken, setOfferingsReloadToken] = useState(0);
    const [detailReloadToken, setDetailReloadToken] = useState(0);

    // Assessments directory state
    const [listState, setListState] = useState<ScopedListState>(INITIAL_LIST_STATE);

    // Canonical offerings state
    const [offeringsState, setOfferingsState] =
        useState<ScopedOfferingsState>(INITIAL_OFFERINGS_STATE);

    // Selected detail state
    const [scopedDetail, setScopedDetail] = useState<ScopedDetailState>(INITIAL_DETAIL_STATE);
    const [settledDetailCycleKey, setSettledDetailCycleKey] = useState('');

    // Mutations state
    const [submitUiState, setSubmitUiState] = useState<ScopedActionActiveState>({
        ownerKey: null,
        active: false,
    });
    const [verifyEditUiState, setVerifyEditUiState] = useState<ScopedActionActiveState>({
        ownerKey: null,
        active: false,
    });

    const listVersionRef = useRef(0);
    const offeringsVersionRef = useRef(0);
    const detailVersionRef = useRef(0);
    const activeIdentityRef = useRef<string | null>(activeIdentityKey);
    const activeReadOwnerRef = useRef<string | null>(readOwnerKey);
    const activeCreateOwnerRef = useRef<string | null>(createOwnerKey);
    const activeUpdateOwnerRef = useRef<string | null>(updateOwnerKey);
    const activeDeleteOwnerRef = useRef<string | null>(deleteOwnerKey);
    const inFlightSubmitIdentityRef = useRef<string | null>(null);
    const searchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const verifyEditAbortControllerRef = useRef<AbortController | null>(null);

    const filters =
        readOwnerKey && filtersState.ownerKey === readOwnerKey
            ? filtersState.filters
            : DEFAULT_TEACHER_ASSESSMENT_FILTERS;

    const searchInput =
        readOwnerKey && searchInputState.ownerKey === readOwnerKey ? searchInputState.value : '';

    const isOfferingsOwned = Boolean(readOwnerKey && offeringsState.ownerKey === readOwnerKey);
    const offerings = isOfferingsOwned ? offeringsState.items : EMPTY_OFFERINGS;
    const offeringsError = isOfferingsOwned ? offeringsState.error : null;
    const isOfferingsBackendUnavailable = isOfferingsOwned
        ? offeringsState.isBackendUnavailable
        : false;
    const settledOfferingsCycleKey = isOfferingsOwned ? offeringsState.settledCycleKey : '';

    const isListOwned = Boolean(readOwnerKey && listState.ownerKey === readOwnerKey);
    const assessments = isListOwned ? listState.items : EMPTY_ASSESSMENTS;
    const pagination = isListOwned ? listState.pagination : null;
    const listError = isListOwned ? listState.error : null;
    const listErrorKind = isListOwned ? listState.errorKind : 'NONE';
    const settledListCycleKey = isListOwned ? listState.settledCycleKey : '';

    const activeListCycleKey = readOwnerKey
        ? `${readOwnerKey}::${filters.page}::${filters.limit}::${filters.search}::${filters.status}::${filters.kind}::${filters.offeringId}::${reloadToken}`
        : '';

    const activeOfferingsCycleKey = readOwnerKey
        ? `${readOwnerKey}::${offeringsReloadToken}`
        : '';

    const activeDetailCycleKey =
        readOwnerKey && cleanSelectedAssessmentId
            ? `${readOwnerKey}::${cleanSelectedAssessmentId}::${detailReloadToken}`
            : '';

    const isDetailOwned = Boolean(
        readOwnerKey &&
            cleanSelectedAssessmentId &&
            scopedDetail.ownerKey === readOwnerKey &&
            scopedDetail.assessmentId === cleanSelectedAssessmentId
    );

    const isSubmitting = Boolean(
        activeIdentityKey && submitUiState.ownerKey === activeIdentityKey && submitUiState.active
    );
    const isVerifyingEdit = Boolean(
        updateOwnerKey &&
            verifyEditUiState.ownerKey === updateOwnerKey &&
            verifyEditUiState.active
    );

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
                    setSubmitUiState((prev) =>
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
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
                searchDebounceTimerRef.current = null;
            }
            listVersionRef.current += 1;
            offeringsVersionRef.current += 1;
            detailVersionRef.current += 1;
            if (readOwnerKey) {
                queueMicrotask(() => {
                    setListState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_LIST_STATE : prev
                    );
                    setOfferingsState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_OFFERINGS_STATE : prev
                    );
                    setScopedDetail((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_DETAIL_STATE : prev
                    );
                    setFiltersState((prev) =>
                        prev.ownerKey === readOwnerKey
                            ? { ownerKey: null, filters: DEFAULT_TEACHER_ASSESSMENT_FILTERS }
                            : prev
                    );
                    setSearchInputState((prev) =>
                        prev.ownerKey === readOwnerKey ? { ownerKey: null, value: '' } : prev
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
            verifyEditAbortControllerRef.current?.abort();
            verifyEditAbortControllerRef.current = null;
            if (updateOwnerKey) {
                queueMicrotask(() => {
                    setVerifyEditUiState((prev) =>
                        prev.ownerKey === updateOwnerKey ? { ownerKey: null, active: false } : prev
                    );
                });
            }
        };
    }, [updateOwnerKey]);

    useEffect(() => {
        activeDeleteOwnerRef.current = deleteOwnerKey;
        return () => {
            if (activeDeleteOwnerRef.current === deleteOwnerKey) {
                activeDeleteOwnerRef.current = null;
            }
        };
    }, [deleteOwnerKey]);

    useEffect(() => {
        return () => {
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
            }
            verifyEditAbortControllerRef.current?.abort();
        };
    }, []);

    // Fetch canonical offerings under assessments.read
    useEffect(() => {
        if (!activeOfferingsCycleKey || !readOwnerKey || !verifiedTenantId || !verifiedTeacherId) {
            return;
        }

        const capturedOwnerKey = readOwnerKey;
        const capturedCycleKey = activeOfferingsCycleKey;
        const version = ++offeringsVersionRef.current;
        const controller = new AbortController();

        void (async () => {
            try {
                const response = await listMyAssessmentOfferings(
                    verifiedTenantId,
                    user,
                    controller.signal
                );
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        offeringsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setOfferingsState({
                    ownerKey: capturedOwnerKey,
                    items: response.items,
                    error: null,
                    isBackendUnavailable: false,
                    settledCycleKey: capturedCycleKey,
                });
            } catch (err: unknown) {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        offeringsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                const classified = classifyListFetchError(
                    err,
                    'Assessment offerings endpoint (GET /lms/assessments/offerings) is awaiting backend implementation.'
                );
                setOfferingsState({
                    ownerKey: capturedOwnerKey,
                    items: EMPTY_OFFERINGS,
                    error: classified.message,
                    isBackendUnavailable: classified.kind === 'BACKEND_UNAVAILABLE',
                    settledCycleKey: capturedCycleKey,
                });
            }
        })();

        return () => {
            controller.abort();
        };
    }, [activeOfferingsCycleKey, readOwnerKey, user, verifiedTeacherId, verifiedTenantId]);

    // Fetch assessments directory
    useEffect(() => {
        if (!activeListCycleKey || !readOwnerKey || !verifiedTenantId || !verifiedTeacherId) {
            return;
        }

        const capturedOwnerKey = readOwnerKey;
        const capturedCycleKey = activeListCycleKey;
        const version = ++listVersionRef.current;
        const controller = new AbortController();

        void (async () => {
            try {
                const response = await listMyAssessments(
                    {
                        page: filters.page,
                        limit: filters.limit,
                        ...(filters.search ? { search: filters.search } : {}),
                        ...(filters.status !== 'ALL' ? { status: filters.status } : {}),
                        ...(filters.kind !== 'ALL' ? { kind: filters.kind } : {}),
                        ...(filters.offeringId ? { offeringId: filters.offeringId } : {}),
                    },
                    verifiedTenantId,
                    user,
                    controller.signal
                );

                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        listVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setListState({
                    ownerKey: capturedOwnerKey,
                    items: response.items,
                    pagination: response.pagination ?? {
                        page: filters.page,
                        limit: filters.limit,
                        total: response.items.length,
                        totalPages: Math.max(1, Math.ceil(response.items.length / filters.limit)),
                    },
                    error: null,
                    errorKind: 'NONE',
                    settledCycleKey: capturedCycleKey,
                });
            } catch (err: unknown) {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        listVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                const classified = classifyListFetchError(
                    err,
                    'Assessments endpoint (GET /lms/assessments) is awaiting backend implementation.'
                );
                setListState({
                    ownerKey: capturedOwnerKey,
                    items: EMPTY_ASSESSMENTS,
                    pagination: null,
                    error: classified.message,
                    errorKind: classified.kind,
                    settledCycleKey: capturedCycleKey,
                });
            }
        })();

        return () => {
            controller.abort();
        };
    }, [
        activeListCycleKey,
        filters.kind,
        filters.limit,
        filters.offeringId,
        filters.page,
        filters.search,
        filters.status,
        readOwnerKey,
        user,
        verifiedTeacherId,
        verifiedTenantId,
    ]);

    // Fetch selected assessment detail for fail-closed ownership verification
    useEffect(() => {
        if (
            !activeDetailCycleKey ||
            !cleanSelectedAssessmentId ||
            !readOwnerKey ||
            !verifiedTenantId ||
            !verifiedTeacherId
        ) {
            return;
        }

        const capturedOwnerKey = readOwnerKey;
        const capturedAssessmentId = cleanSelectedAssessmentId;
        const capturedCycleKey = activeDetailCycleKey;
        const version = ++detailVersionRef.current;
        const controller = new AbortController();

        void (async () => {
            try {
                const detail = await getMyAssessmentById(
                    capturedAssessmentId,
                    verifiedTenantId,
                    user,
                    controller.signal
                );

                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        detailVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setScopedDetail({
                    ownerKey: capturedOwnerKey,
                    assessmentId: capturedAssessmentId,
                    detail,
                    isOwnershipVerified: true,
                    error: null,
                    errorKind: 'NONE',
                });
                setSettledDetailCycleKey(capturedCycleKey);
            } catch (err: unknown) {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        detailVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                const classified = classifyDetailFetchError(err);
                setScopedDetail({
                    ownerKey: capturedOwnerKey,
                    assessmentId: capturedAssessmentId,
                    detail: null,
                    isOwnershipVerified: false,
                    error: classified.message,
                    errorKind: classified.kind,
                });
                setSettledDetailCycleKey(capturedCycleKey);
            }
        })();

        return () => {
            controller.abort();
        };
    }, [
        activeDetailCycleKey,
        cleanSelectedAssessmentId,
        readOwnerKey,
        user,
        verifiedTeacherId,
        verifiedTenantId,
    ]);

    const applyAssessmentUpdateForOwner = useCallback(
        (targetOwnerKey: string | null, updated: TeacherAssessmentSummary) => {
            if (!targetOwnerKey || activeReadOwnerRef.current !== targetOwnerKey) {
                return;
            }
            setListState((prev) => {
                if (prev.ownerKey !== targetOwnerKey) return prev;
                return {
                    ...prev,
                    items: prev.items.map((item) => (item.id === updated.id ? updated : item)),
                };
            });
            setScopedDetail((prev) => {
                if (prev.ownerKey !== targetOwnerKey || prev.assessmentId !== updated.id) {
                    return prev;
                }
                return {
                    ownerKey: targetOwnerKey,
                    assessmentId: updated.id,
                    detail: updated,
                    isOwnershipVerified: true,
                    error: null,
                    errorKind: 'NONE',
                };
            });
        },
        []
    );

    const applyAssessmentUpdateToCache = useCallback(
        (updated: TeacherAssessmentSummary) => {
            applyAssessmentUpdateForOwner(activeReadOwnerRef.current, updated);
        },
        [applyAssessmentUpdateForOwner]
    );

    const setSearchInput = useCallback(
        (value: string) => {
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
                searchDebounceTimerRef.current = null;
            }
            if (!readOwnerKey) return;

            const capturedOwnerKey = readOwnerKey;
            setSearchInputState({ ownerKey: capturedOwnerKey, value });
            const trimmed = value.trim();
            searchDebounceTimerRef.current = setTimeout(() => {
                searchDebounceTimerRef.current = null;
                if (activeReadOwnerRef.current !== capturedOwnerKey) return;
                setFiltersState((prev) => {
                    const base =
                        prev.ownerKey === capturedOwnerKey
                            ? prev.filters
                            : DEFAULT_TEACHER_ASSESSMENT_FILTERS;
                    if (prev.ownerKey === capturedOwnerKey && base.search === trimmed) {
                        return prev;
                    }
                    return {
                        ownerKey: capturedOwnerKey,
                        filters: { ...base, page: 1, search: trimmed },
                    };
                });
            }, SEARCH_DEBOUNCE_MS);
        },
        [readOwnerKey]
    );

    const setStatusFilter = useCallback(
        (status: TeacherAssessmentStatusFilter) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;
            setFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey
                        ? prev.filters
                        : DEFAULT_TEACHER_ASSESSMENT_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: { ...base, page: 1, status },
                };
            });
        },
        [readOwnerKey]
    );

    const setKindFilter = useCallback(
        (kind: TeacherAssessmentKindFilter) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;
            setFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey
                        ? prev.filters
                        : DEFAULT_TEACHER_ASSESSMENT_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: { ...base, page: 1, kind },
                };
            });
        },
        [readOwnerKey]
    );

    const setOfferingFilter = useCallback(
        (offeringId: string) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;
            setFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey
                        ? prev.filters
                        : DEFAULT_TEACHER_ASSESSMENT_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: { ...base, page: 1, offeringId },
                };
            });
        },
        [readOwnerKey]
    );

    const setPage = useCallback(
        (page: number) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;
            setFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey
                        ? prev.filters
                        : DEFAULT_TEACHER_ASSESSMENT_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: { ...base, page: Math.max(1, page) },
                };
            });
        },
        [readOwnerKey]
    );

    const resetFilters = useCallback(() => {
        if (searchDebounceTimerRef.current !== null) {
            clearTimeout(searchDebounceTimerRef.current);
            searchDebounceTimerRef.current = null;
        }
        if (!readOwnerKey) return;
        setSearchInputState({ ownerKey: readOwnerKey, value: '' });
        setFiltersState({ ownerKey: readOwnerKey, filters: DEFAULT_TEACHER_ASSESSMENT_FILTERS });
    }, [readOwnerKey]);

    const reloadList = useCallback(() => {
        if (!readOwnerKey) return;
        setReloadToken((n) => n + 1);
    }, [readOwnerKey]);

    const reloadOfferings = useCallback(() => {
        if (!readOwnerKey) return;
        setOfferingsReloadToken((n) => n + 1);
    }, [readOwnerKey]);

    const retryAssessmentDetail = useCallback(() => {
        if (!readOwnerKey || !cleanSelectedAssessmentId) return;
        setDetailReloadToken((n) => n + 1);
    }, [cleanSelectedAssessmentId, readOwnerKey]);

    const submitCreateAssessment = useCallback(
        async (payload: CreateTeacherAssessmentRequest): Promise<AssessmentSubmitResult> => {
            if (!createOwnerKey || !readOwnerKey || !activeIdentityKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorMessage: 'You do not have permission to create assessments.',
                };
            }
            if (inFlightSubmitIdentityRef.current === activeIdentityKey) {
                return { ok: false, errorMessage: 'Another request is already in progress.' };
            }

            const capturedIdentityKey = activeIdentityKey;
            const capturedCreateOwnerKey = createOwnerKey;
            const capturedReadOwnerKey = readOwnerKey;

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitUiState({ ownerKey: capturedIdentityKey, active: true });
            try {
                const created = await createMyAssessment(payload, verifiedTenantId, user);
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeCreateOwnerRef.current !== capturedCreateOwnerKey ||
                    activeReadOwnerRef.current !== capturedReadOwnerKey
                ) {
                    return {
                        ok: false,
                        errorMessage: 'Session or permission changed while creating assessment.',
                    };
                }
                setReloadToken((n) => n + 1);
                return { ok: true, assessment: created };
            } catch (err: unknown) {
                if (err instanceof ApiError && err.validationErrors) {
                    const mapped = mapAssessmentSubmitFieldErrors(err);
                    return {
                        ok: false,
                        errorMessage: formatTeacherPortalOperationError(
                            err,
                            'Resolve the highlighted validation errors.'
                        ),
                        fieldErrors: mapped,
                    };
                }
                return {
                    ok: false,
                    isBackendUnavailable: isTeacherPortalBackendUnavailableError(err),
                    errorMessage: formatTeacherPortalOperationError(
                        err,
                        'Unable to create assessment.'
                    ),
                };
            } finally {
                if (inFlightSubmitIdentityRef.current === capturedIdentityKey) {
                    inFlightSubmitIdentityRef.current = null;
                }
                setSubmitUiState((prev) =>
                    prev.ownerKey === capturedIdentityKey
                        ? { ownerKey: capturedIdentityKey, active: false }
                        : prev
                );
            }
        },
        [activeIdentityKey, createOwnerKey, readOwnerKey, user, verifiedTenantId]
    );

    const verifyAssessmentForEdit = useCallback(
        async (assessmentId: string): Promise<AssessmentEditVerificationResult> => {
            const cleanId = assessmentId.trim();
            if (!cleanId) {
                return {
                    ok: false,
                    errorKind: 'INVALID_OR_UNAUTHORIZED',
                    errorMessage: 'Assessment identifier is required.',
                };
            }
            if (!updateOwnerKey || !readOwnerKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorKind: 'PERMISSION_DENIED',
                    errorMessage: 'You do not have permission to edit assessments.',
                };
            }

            const existingVerified =
                scopedDetail.ownerKey === readOwnerKey &&
                scopedDetail.assessmentId === cleanId &&
                scopedDetail.isOwnershipVerified &&
                scopedDetail.detail
                    ? scopedDetail.detail
                    : null;

            if (existingVerified) {
                return { ok: true, assessment: existingVerified };
            }

            const capturedUpdateOwnerKey = updateOwnerKey;
            const capturedReadOwnerKey = readOwnerKey;
            verifyEditAbortControllerRef.current?.abort();
            const controller = new AbortController();
            verifyEditAbortControllerRef.current = controller;
            setVerifyEditUiState({ ownerKey: capturedUpdateOwnerKey, active: true });

            try {
                const verified = await getMyAssessmentById(
                    cleanId,
                    verifiedTenantId,
                    user,
                    controller.signal
                );
                if (
                    controller.signal.aborted ||
                    activeUpdateOwnerRef.current !== capturedUpdateOwnerKey ||
                    activeReadOwnerRef.current !== capturedReadOwnerKey
                ) {
                    return {
                        ok: false,
                        errorKind: 'REQUEST_FAILED',
                        errorMessage: 'Assessment verification cancelled.',
                    };
                }
                setScopedDetail({
                    ownerKey: capturedReadOwnerKey,
                    assessmentId: cleanId,
                    detail: verified,
                    isOwnershipVerified: true,
                    error: null,
                    errorKind: 'NONE',
                });
                return { ok: true, assessment: verified };
            } catch (err: unknown) {
                if (err instanceof ApiError && err.isCancellation) {
                    return {
                        ok: false,
                        errorKind: 'REQUEST_FAILED',
                        errorMessage: 'Assessment verification cancelled.',
                    };
                }
                const classified = classifyDetailFetchError(err);
                return {
                    ok: false,
                    errorKind: classified.kind,
                    errorMessage: classified.message,
                };
            } finally {
                if (verifyEditAbortControllerRef.current === controller) {
                    verifyEditAbortControllerRef.current = null;
                    setVerifyEditUiState((prev) =>
                        prev.ownerKey === capturedUpdateOwnerKey
                            ? { ownerKey: capturedUpdateOwnerKey, active: false }
                            : prev
                    );
                }
            }
        },
        [readOwnerKey, scopedDetail, updateOwnerKey, user, verifiedTenantId]
    );

    const submitUpdateAssessment = useCallback(
        async (
            assessmentId: string,
            payload: UpdateTeacherAssessmentRequest
        ): Promise<AssessmentSubmitResult> => {
            if (!updateOwnerKey || !readOwnerKey || !activeIdentityKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorMessage: 'You do not have permission to update assessments.',
                };
            }
            if (inFlightSubmitIdentityRef.current === activeIdentityKey) {
                return { ok: false, errorMessage: 'Another request is already in progress.' };
            }

            const capturedIdentityKey = activeIdentityKey;
            const capturedUpdateOwnerKey = updateOwnerKey;
            const capturedReadOwnerKey = readOwnerKey;

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitUiState({ ownerKey: capturedIdentityKey, active: true });
            try {
                const updated = await updateMyAssessment(
                    assessmentId,
                    payload,
                    verifiedTenantId,
                    user
                );
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeUpdateOwnerRef.current !== capturedUpdateOwnerKey ||
                    activeReadOwnerRef.current !== capturedReadOwnerKey
                ) {
                    return {
                        ok: false,
                        errorMessage: 'Session or permission changed while updating assessment.',
                    };
                }
                applyAssessmentUpdateForOwner(capturedReadOwnerKey, updated);
                setReloadToken((n) => n + 1);
                return { ok: true, assessment: updated };
            } catch (err: unknown) {
                if (err instanceof ApiError && err.validationErrors) {
                    const mapped = mapAssessmentSubmitFieldErrors(err);
                    return {
                        ok: false,
                        errorMessage: formatTeacherPortalOperationError(
                            err,
                            'Resolve the highlighted validation errors.'
                        ),
                        fieldErrors: mapped,
                    };
                }
                return {
                    ok: false,
                    isBackendUnavailable: isTeacherPortalBackendUnavailableError(err),
                    errorMessage: formatTeacherPortalOperationError(
                        err,
                        'Unable to update assessment.'
                    ),
                };
            } finally {
                if (inFlightSubmitIdentityRef.current === capturedIdentityKey) {
                    inFlightSubmitIdentityRef.current = null;
                }
                setSubmitUiState((prev) =>
                    prev.ownerKey === capturedIdentityKey
                        ? { ownerKey: capturedIdentityKey, active: false }
                        : prev
                );
            }
        },
        [
            activeIdentityKey,
            applyAssessmentUpdateForOwner,
            readOwnerKey,
            updateOwnerKey,
            user,
            verifiedTenantId,
        ]
    );

    const submitPublishResults = useCallback(
        async (assessmentId: string, resultsPublished: boolean): Promise<AssessmentActionResult> => {
            if (!updateOwnerKey || !readOwnerKey || !activeIdentityKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorMessage: 'You do not have permission to update result publication.',
                };
            }
            if (inFlightSubmitIdentityRef.current === activeIdentityKey) {
                return { ok: false, errorMessage: 'Another request is already in progress.' };
            }

            const capturedIdentityKey = activeIdentityKey;
            const capturedUpdateOwnerKey = updateOwnerKey;
            const capturedReadOwnerKey = readOwnerKey;

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitUiState({ ownerKey: capturedIdentityKey, active: true });
            try {
                const updated = await publishAssessmentResults(
                    assessmentId,
                    { resultsPublished },
                    verifiedTenantId,
                    user
                );
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeUpdateOwnerRef.current !== capturedUpdateOwnerKey ||
                    activeReadOwnerRef.current !== capturedReadOwnerKey
                ) {
                    return {
                        ok: false,
                        errorMessage:
                            'Session or permission changed while updating assessment result publication.',
                    };
                }
                applyAssessmentUpdateForOwner(capturedReadOwnerKey, updated);
                setReloadToken((n) => n + 1);
                return { ok: true, assessment: updated };
            } catch (err: unknown) {
                return {
                    ok: false,
                    isBackendUnavailable: isTeacherPortalBackendUnavailableError(err),
                    errorMessage: formatTeacherPortalOperationError(
                        err,
                        'Unable to update assessment result publication.'
                    ),
                };
            } finally {
                if (inFlightSubmitIdentityRef.current === capturedIdentityKey) {
                    inFlightSubmitIdentityRef.current = null;
                }
                setSubmitUiState((prev) =>
                    prev.ownerKey === capturedIdentityKey
                        ? { ownerKey: capturedIdentityKey, active: false }
                        : prev
                );
            }
        },
        [
            activeIdentityKey,
            applyAssessmentUpdateForOwner,
            readOwnerKey,
            updateOwnerKey,
            user,
            verifiedTenantId,
        ]
    );

    const submitDeleteDraftAssessment = useCallback(
        async (assessmentId: string): Promise<AssessmentActionResult> => {
            if (!deleteOwnerKey || !readOwnerKey || !activeIdentityKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorMessage: 'You do not have permission to delete assessments.',
                };
            }
            if (inFlightSubmitIdentityRef.current === activeIdentityKey) {
                return { ok: false, errorMessage: 'Another request is already in progress.' };
            }

            const capturedIdentityKey = activeIdentityKey;
            const capturedDeleteOwnerKey = deleteOwnerKey;
            const capturedReadOwnerKey = readOwnerKey;

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitUiState({ ownerKey: capturedIdentityKey, active: true });
            try {
                const result = await deleteDraftAssessment(assessmentId, verifiedTenantId, user);
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeDeleteOwnerRef.current !== capturedDeleteOwnerKey ||
                    activeReadOwnerRef.current !== capturedReadOwnerKey
                ) {
                    return {
                        ok: false,
                        errorMessage:
                            'Session or permission changed while deleting draft assessment.',
                    };
                }
                setListState((prev) => {
                    if (prev.ownerKey !== capturedReadOwnerKey) return prev;
                    return {
                        ...prev,
                        items: prev.items.filter((item) => item.id !== result.deletedId),
                    };
                });
                setScopedDetail((prev) =>
                    prev.ownerKey === capturedReadOwnerKey && prev.assessmentId === result.deletedId
                        ? INITIAL_DETAIL_STATE
                        : prev
                );
                setReloadToken((n) => n + 1);
                return { ok: true, deletedId: result.deletedId };
            } catch (err: unknown) {
                return {
                    ok: false,
                    isBackendUnavailable: isTeacherPortalBackendUnavailableError(err),
                    errorMessage: formatTeacherPortalOperationError(
                        err,
                        'Unable to delete draft assessment.'
                    ),
                };
            } finally {
                if (inFlightSubmitIdentityRef.current === capturedIdentityKey) {
                    inFlightSubmitIdentityRef.current = null;
                }
                setSubmitUiState((prev) =>
                    prev.ownerKey === capturedIdentityKey
                        ? { ownerKey: capturedIdentityKey, active: false }
                        : prev
                );
            }
        },
        [activeIdentityKey, deleteOwnerKey, readOwnerKey, user, verifiedTenantId]
    );

    const selectedAssessmentSummary = useMemo(
        () => assessments.find((item) => item.id === cleanSelectedAssessmentId) ?? null,
        [assessments, cleanSelectedAssessmentId]
    );

    return {
        authOrTenantError,
        isSchoolSessionValid,
        tenantId: verifiedTenantId,
        schoolName: session.isSchoolSessionValid ? (schoolName ?? null) : null,

        canReadAssessments,
        canCreateAssessments,
        canUpdateAssessments,
        canDeleteAssessments,
        canGradeAssessments,

        offerings,
        isOfferingsLoading: Boolean(
            activeOfferingsCycleKey &&
                (!isOfferingsOwned || settledOfferingsCycleKey !== activeOfferingsCycleKey)
        ),
        offeringsError,
        isOfferingsBackendUnavailable,
        reloadOfferings,

        assessments,
        pagination,
        isLoading: Boolean(
            activeListCycleKey && (!isListOwned || settledListCycleKey !== activeListCycleKey)
        ),
        error: readOwnerKey ? listError : authOrTenantError,
        errorKind: listErrorKind,
        filters,
        searchInput,
        setSearchInput,
        setStatusFilter,
        setKindFilter,
        setOfferingFilter,
        setPage,
        resetFilters,
        reloadList,

        selectedAssessmentId: readOwnerKey ? cleanSelectedAssessmentId : null,
        selectedAssessmentSummary,
        selectedAssessmentDetail: isDetailOwned ? scopedDetail.detail : null,
        isDetailLoading: Boolean(
            activeDetailCycleKey && (!isDetailOwned || settledDetailCycleKey !== activeDetailCycleKey)
        ),
        isDetailOwnershipVerified: isDetailOwned ? scopedDetail.isOwnershipVerified : false,
        detailError: isDetailOwned ? scopedDetail.error : null,
        detailErrorKind: isDetailOwned ? scopedDetail.errorKind : 'NONE',
        retryAssessmentDetail,
        applyAssessmentUpdateToCache,

        isSubmitting,
        isVerifyingEdit,
        submitCreateAssessment,
        verifyAssessmentForEdit,
        submitUpdateAssessment,
        submitPublishResults,
        submitDeleteDraftAssessment,
    };
}
