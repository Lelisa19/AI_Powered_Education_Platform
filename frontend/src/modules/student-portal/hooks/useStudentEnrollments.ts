import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useAuth } from '../../../hooks/useAuth';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import type {
    EnrollmentLifecycleStatus,
    EnrollmentType,
} from '../../enrollment/types/enrollment.types';
import {
    classifyStudentPortalError,
    deriveStudentPortalIdentityKey,
    resolveStudentPortalAccess,
    type StudentPortalErrorKind,
} from '../schemas/student-portal-schema';
import {
    formatStudentPortalOperationError,
    getMyStudentEnrollmentHistory,
    isStudentPortalBackendUnavailableError,
    isStudentPortalSecurityOrContractError,
    listMyStudentEnrollments,
} from '../services/student-portal-service';
import type {
    ListStudentEnrollmentsQuery,
    StudentPortalAccessEvaluation,
    StudentSelfEnrollmentHistoryResponse,
    StudentSelfEnrollmentSummary,
} from '../types/student-portal.types';

export type StudentEnrollmentStatusFilter = 'ALL' | EnrollmentLifecycleStatus;
export type StudentEnrollmentTypeFilter = 'ALL' | EnrollmentType;

export interface StudentEnrollmentFilterState {
    page: number;
    limit: number;
    search: string;
    status: StudentEnrollmentStatusFilter;
    enrollmentType: StudentEnrollmentTypeFilter;
}

export const DEFAULT_STUDENT_ENROLLMENT_FILTERS: StudentEnrollmentFilterState = {
    page: 1,
    limit: 20,
    search: '',
    status: 'ALL',
    enrollmentType: 'ALL',
};

const SEARCH_DEBOUNCE_MS = 250;

export interface ScopedStudentEnrollmentFilterState {
    ownerKey: string;
    filters: StudentEnrollmentFilterState;
    searchInput: string;
}

export function selectScopedEnrollmentFilters(
    identityKey: string,
    filterState: ScopedStudentEnrollmentFilterState
): {
    filters: StudentEnrollmentFilterState;
    searchInput: string;
} {
    const matchesOwner = Boolean(identityKey) && filterState.ownerKey === identityKey;
    return {
        filters: matchesOwner ? filterState.filters : DEFAULT_STUDENT_ENROLLMENT_FILTERS,
        searchInput: matchesOwner ? filterState.searchInput : '',
    };
}

export interface UseStudentEnrollmentsResult {
    enrollments: StudentSelfEnrollmentSummary[];
    activeEnrollments: StudentSelfEnrollmentSummary[];
    historicalEnrollments: StudentSelfEnrollmentSummary[];
    pagination: PaginationMeta | null;
    isLoading: boolean;
    error: string | null;
    errorKind: StudentPortalErrorKind;
    access: StudentPortalAccessEvaluation;
    filters: StudentEnrollmentFilterState;
    searchInput: string;
    setSearchInput: (value: string) => void;
    setStatusFilter: (status: StudentEnrollmentStatusFilter) => void;
    setEnrollmentTypeFilter: (type: StudentEnrollmentTypeFilter) => void;
    setPage: (page: number) => void;
    resetFilters: () => void;
    reload: () => void;

    // On-demand read-only section transfer history
    selectedHistoryEnrollment: StudentSelfEnrollmentSummary | null;
    historyDetail: StudentSelfEnrollmentHistoryResponse | null;
    isHistoryLoading: boolean;
    historyError: string | null;
    openEnrollmentHistory: (enrollment: StudentSelfEnrollmentSummary) => void;
    retryEnrollmentHistory: () => void;
    closeEnrollmentHistory: () => void;
}

export function useStudentEnrollments(): UseStudentEnrollmentsResult {
    const { user } = useAuth();
    const { tenantId, classification, allowPendingStudentPortalAccess } = useTenantContext();

    const portalIdentityKey = deriveStudentPortalIdentityKey(user, tenantId, classification);
    const cleanTenantId = portalIdentityKey && typeof tenantId === 'string' ? tenantId.trim() : null;
    const access = resolveStudentPortalAccess(user, allowPendingStudentPortalAccess);
    const isSessionValid = access.canAccessProtectedResources && Boolean(portalIdentityKey);

    const identityKey = isSessionValid && portalIdentityKey ? portalIdentityKey : '';

    const [trackedIdentityKey, setTrackedIdentityKey] = useState(identityKey);
    const [filterState, setFilterState] = useState<ScopedStudentEnrollmentFilterState>({
        ownerKey: identityKey,
        filters: DEFAULT_STUDENT_ENROLLMENT_FILTERS,
        searchInput: '',
    });
    if (trackedIdentityKey !== identityKey) {
        setTrackedIdentityKey(identityKey);
        setFilterState({
            ownerKey: identityKey,
            filters: DEFAULT_STUDENT_ENROLLMENT_FILTERS,
            searchInput: '',
        });
    }
    const { filters, searchInput } = selectScopedEnrollmentFilters(identityKey, filterState);
    const [reloadToken, setReloadToken] = useState(0);

    const [listState, setListState] = useState<{
        ownerKey: string;
        items: StudentSelfEnrollmentSummary[];
        pagination: PaginationMeta | null;
        error: string | null;
        errorKind: StudentPortalErrorKind;
        settledCycleKey: string;
    }>({
        ownerKey: '',
        items: [],
        pagination: null,
        error: null,
        errorKind: 'NONE',
        settledCycleKey: '',
    });

    const [historyState, setHistoryState] = useState<{
        ownerKey: string;
        enrollment: StudentSelfEnrollmentSummary | null;
        detail: StudentSelfEnrollmentHistoryResponse | null;
        isLoading: boolean;
        error: string | null;
    }>({
        ownerKey: '',
        enrollment: null,
        detail: null,
        isLoading: false,
        error: null,
    });

    const listVersionRef = useRef(0);
    const historyVersionRef = useRef(0);
    const historyAbortRef = useRef<AbortController | null>(null);

    const activeCycleKey = identityKey
        ? `${identityKey}::${filters.page}::${filters.limit}::${filters.search}::${filters.status}::${filters.enrollmentType}::${reloadToken}`
        : '';

    useEffect(() => {
        if (!identityKey) return;
        const trimmed = searchInput.trim();
        if (trimmed === filters.search) return;

        const timer = window.setTimeout(() => {
            setFilterState((prev) => {
                if (prev.ownerKey !== identityKey) return prev;
                if (prev.filters.search === trimmed) return prev;
                return {
                    ...prev,
                    filters: { ...prev.filters, page: 1, search: trimmed },
                };
            });
        }, SEARCH_DEBOUNCE_MS);

        return () => window.clearTimeout(timer);
    }, [identityKey, searchInput, filters.search]);

    // Cancel any in-flight history request if owner identity changes or unmount occurs.
    useEffect(() => {
        return () => {
            historyAbortRef.current?.abort();
        };
    }, [identityKey]);

    useEffect(() => {
        if (!activeCycleKey || !isSessionValid || !cleanTenantId || !user) {
            return;
        }

        const version = ++listVersionRef.current;
        const controller = new AbortController();

        const query: ListStudentEnrollmentsQuery = {
            page: filters.page,
            limit: filters.limit,
            ...(filters.search ? { search: filters.search } : {}),
            ...(filters.status !== 'ALL' ? { status: filters.status } : {}),
            ...(filters.enrollmentType !== 'ALL' ? { enrollmentType: filters.enrollmentType } : {}),
        };

        void (async () => {
            try {
                const response = await listMyStudentEnrollments(
                    query,
                    cleanTenantId,
                    user,
                    controller.signal
                );
                if (controller.signal.aborted || listVersionRef.current !== version) return;

                setListState({
                    ownerKey: identityKey,
                    items: response.items,
                    pagination: response.pagination ?? null,
                    error: null,
                    errorKind: 'NONE',
                    settledCycleKey: activeCycleKey,
                });
            } catch (err: unknown) {
                if (controller.signal.aborted || listVersionRef.current !== version) return;
                if (err instanceof ApiError && err.isCancellation) return;

                const classified = classifyStudentPortalError(
                    err,
                    'Student enrollments endpoint (GET /student/enrollments) is awaiting backend implementation.',
                    formatStudentPortalOperationError(err, 'Unable to load your enrollments right now.'),
                    isStudentPortalBackendUnavailableError,
                    isStudentPortalSecurityOrContractError
                );

                setListState({
                    ownerKey: identityKey,
                    items: [],
                    pagination: null,
                    error: classified.message,
                    errorKind: classified.kind,
                    settledCycleKey: activeCycleKey,
                });
            }
        })();

        return () => controller.abort();
    }, [
        activeCycleKey,
        cleanTenantId,
        filters.enrollmentType,
        filters.limit,
        filters.page,
        filters.search,
        filters.status,
        identityKey,
        isSessionValid,
        user,
    ]);

    const loadHistoryFor = useCallback(
        async (enrollment: StudentSelfEnrollmentSummary) => {
            if (!isSessionValid || !cleanTenantId || !user) return;

            historyAbortRef.current?.abort();
            const controller = new AbortController();
            historyAbortRef.current = controller;
            const version = ++historyVersionRef.current;

            setHistoryState({
                ownerKey: identityKey,
                enrollment,
                detail: null,
                isLoading: true,
                error: null,
            });

            try {
                const detail = await getMyStudentEnrollmentHistory(
                    enrollment.id,
                    cleanTenantId,
                    user,
                    controller.signal
                );
                if (controller.signal.aborted || historyVersionRef.current !== version) return;

                setHistoryState({
                    ownerKey: identityKey,
                    enrollment,
                    detail,
                    isLoading: false,
                    error: null,
                });
            } catch (err: unknown) {
                if (controller.signal.aborted || historyVersionRef.current !== version) return;
                if (err instanceof ApiError && err.isCancellation) return;

                const classified = classifyStudentPortalError(
                    err,
                    'Enrollment history endpoint (GET /student/enrollments/:enrollmentId/history) is awaiting backend implementation.',
                    formatStudentPortalOperationError(
                        err,
                        'Unable to load enrollment transfer history.'
                    ),
                    isStudentPortalBackendUnavailableError,
                    isStudentPortalSecurityOrContractError
                );

                setHistoryState({
                    ownerKey: identityKey,
                    enrollment,
                    detail: null,
                    isLoading: false,
                    error: classified.message,
                });
            }
        },
        [cleanTenantId, identityKey, isSessionValid, user]
    );

    const openEnrollmentHistory = useCallback(
        (enrollment: StudentSelfEnrollmentSummary) => {
            void loadHistoryFor(enrollment);
        },
        [loadHistoryFor]
    );

    const retryEnrollmentHistory = useCallback(() => {
        if (historyState.ownerKey === identityKey && historyState.enrollment) {
            void loadHistoryFor(historyState.enrollment);
        }
    }, [historyState.enrollment, historyState.ownerKey, identityKey, loadHistoryFor]);

    const closeEnrollmentHistory = useCallback(() => {
        historyAbortRef.current?.abort();
        historyVersionRef.current += 1;
        setHistoryState({
            ownerKey: '',
            enrollment: null,
            detail: null,
            isLoading: false,
            error: null,
        });
    }, []);

    const setSearchInput = useCallback(
        (value: string) => {
            if (!identityKey) return;
            setFilterState((prev) => ({
                ownerKey: identityKey,
                searchInput: value,
                filters:
                    prev.ownerKey === identityKey
                        ? prev.filters
                        : DEFAULT_STUDENT_ENROLLMENT_FILTERS,
            }));
        },
        [identityKey]
    );

    const setStatusFilter = useCallback(
        (status: StudentEnrollmentStatusFilter) => {
            if (!identityKey) return;
            setFilterState((prev) => ({
                ownerKey: identityKey,
                searchInput: prev.ownerKey === identityKey ? prev.searchInput : '',
                filters:
                    prev.ownerKey === identityKey
                        ? { ...prev.filters, page: 1, status }
                        : { ...DEFAULT_STUDENT_ENROLLMENT_FILTERS, page: 1, status },
            }));
        },
        [identityKey]
    );

    const setEnrollmentTypeFilter = useCallback(
        (enrollmentType: StudentEnrollmentTypeFilter) => {
            if (!identityKey) return;
            setFilterState((prev) => ({
                ownerKey: identityKey,
                searchInput: prev.ownerKey === identityKey ? prev.searchInput : '',
                filters:
                    prev.ownerKey === identityKey
                        ? { ...prev.filters, page: 1, enrollmentType }
                        : { ...DEFAULT_STUDENT_ENROLLMENT_FILTERS, page: 1, enrollmentType },
            }));
        },
        [identityKey]
    );

    const setPage = useCallback(
        (page: number) => {
            if (!identityKey) return;
            setFilterState((prev) => ({
                ownerKey: identityKey,
                searchInput: prev.ownerKey === identityKey ? prev.searchInput : '',
                filters:
                    prev.ownerKey === identityKey
                        ? { ...prev.filters, page: Math.max(1, page) }
                        : { ...DEFAULT_STUDENT_ENROLLMENT_FILTERS, page: Math.max(1, page) },
            }));
        },
        [identityKey]
    );

    const resetFilters = useCallback(() => {
        setFilterState({
            ownerKey: identityKey,
            filters: DEFAULT_STUDENT_ENROLLMENT_FILTERS,
            searchInput: '',
        });
    }, [identityKey]);

    const reload = useCallback(() => {
        if (!isSessionValid) return;
        setReloadToken((n) => n + 1);
    }, [isSessionValid]);

    const matchesOwner = Boolean(identityKey) && listState.ownerKey === identityKey;
    const enrollments = useMemo(
        () => (matchesOwner ? listState.items : []),
        [listState.items, matchesOwner]
    );

    const activeEnrollments = useMemo(
        () => enrollments.filter((item) => item.status === 'ACTIVE'),
        [enrollments]
    );

    const historicalEnrollments = useMemo(
        () => enrollments.filter((item) => item.status !== 'ACTIVE'),
        [enrollments]
    );

    const historyMatchesOwner = Boolean(identityKey) && historyState.ownerKey === identityKey;

    return {
        enrollments,
        activeEnrollments,
        historicalEnrollments,
        pagination: matchesOwner ? listState.pagination : null,
        isLoading: Boolean(activeCycleKey) && listState.settledCycleKey !== activeCycleKey,
        error: matchesOwner ? listState.error : null,
        errorKind: matchesOwner ? listState.errorKind : 'NONE',
        access,
        filters,
        searchInput,
        setSearchInput,
        setStatusFilter,
        setEnrollmentTypeFilter,
        setPage,
        resetFilters,
        reload,
        selectedHistoryEnrollment: historyMatchesOwner ? historyState.enrollment : null,
        historyDetail: historyMatchesOwner ? historyState.detail : null,
        isHistoryLoading: historyMatchesOwner ? historyState.isLoading : false,
        historyError: historyMatchesOwner ? historyState.error : null,
        openEnrollmentHistory,
        retryEnrollmentHistory,
        closeEnrollmentHistory,
    };
}
