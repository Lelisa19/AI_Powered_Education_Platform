import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useAuth } from '../../../hooks/useAuth';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import type { TeacherAssignmentScope } from '../../programs-courses/types/programs-courses.types';
import {
    classifyStudentPortalError,
    deriveStudentPortalIdentityKey,
    resolveStudentPortalAccess,
    type StudentPortalErrorKind,
} from '../schemas/student-portal-schema';
import {
    formatStudentPortalOperationError,
    getMyCourseByOfferingId,
    isStudentPortalBackendUnavailableError,
    isStudentPortalSecurityOrContractError,
    listMyStudentCourses,
} from '../services/student-portal-service';
import type {
    ListStudentCoursesQuery,
    StudentEnrolledCourseOffering,
    StudentPortalAccessEvaluation,
} from '../types/student-portal.types';

export type StudentCourseScopeFilter = 'ALL' | TeacherAssignmentScope;

export interface StudentCourseFilterState {
    page: number;
    limit: number;
    search: string;
    scope: StudentCourseScopeFilter;
}

export const DEFAULT_STUDENT_COURSE_FILTERS: StudentCourseFilterState = {
    page: 1,
    limit: 12,
    search: '',
    scope: 'ALL',
};

const SEARCH_DEBOUNCE_MS = 250;

export interface ScopedStudentCourseFilterState {
    ownerKey: string;
    filters: StudentCourseFilterState;
    searchInput: string;
}

export function selectScopedCourseFilters(
    identityKey: string,
    filterState: ScopedStudentCourseFilterState
): {
    filters: StudentCourseFilterState;
    searchInput: string;
} {
    const matchesOwner = Boolean(identityKey) && filterState.ownerKey === identityKey;
    return {
        filters: matchesOwner ? filterState.filters : DEFAULT_STUDENT_COURSE_FILTERS,
        searchInput: matchesOwner ? filterState.searchInput : '',
    };
}

export interface UseStudentCoursesOptions {
    selectedOfferingId?: string | null;
}

export interface UseStudentCoursesResult {
    courses: StudentEnrolledCourseOffering[];
    pagination: PaginationMeta | null;
    isLoading: boolean;
    hasNoActiveEnrollment: boolean;
    error: string | null;
    errorKind: StudentPortalErrorKind;
    access: StudentPortalAccessEvaluation;
    filters: StudentCourseFilterState;
    searchInput: string;
    setSearchInput: (value: string) => void;
    setScopeFilter: (scope: StudentCourseScopeFilter) => void;
    setPage: (page: number) => void;
    resetFilters: () => void;
    reload: () => void;

    // Selected course detail (`GET /student/courses/:offeringId`)
    selectedOfferingId: string | null;
    selectedCourseDetail: StudentEnrolledCourseOffering | null;
    isDetailLoading: boolean;
    isDetailVerified: boolean;
    detailError: string | null;
    detailErrorKind: StudentPortalErrorKind;
    retryCourseDetail: () => void;
}

export function useStudentCourses(
    options: UseStudentCoursesOptions = {}
): UseStudentCoursesResult {
    const { user } = useAuth();
    const { tenantId, classification, allowPendingStudentPortalAccess } = useTenantContext();

    const cleanSelectedOfferingId = options.selectedOfferingId?.trim() || null;

    const portalIdentityKey = deriveStudentPortalIdentityKey(user, tenantId, classification);
    const cleanTenantId = portalIdentityKey && typeof tenantId === 'string' ? tenantId.trim() : null;
    const access = resolveStudentPortalAccess(user, allowPendingStudentPortalAccess);
    const isSessionValid = access.canAccessProtectedResources && Boolean(portalIdentityKey);

    const identityKey = isSessionValid && portalIdentityKey ? portalIdentityKey : '';

    const [trackedIdentityKey, setTrackedIdentityKey] = useState(identityKey);
    const [filterState, setFilterState] = useState<ScopedStudentCourseFilterState>({
        ownerKey: identityKey,
        filters: DEFAULT_STUDENT_COURSE_FILTERS,
        searchInput: '',
    });
    if (trackedIdentityKey !== identityKey) {
        setTrackedIdentityKey(identityKey);
        setFilterState({
            ownerKey: identityKey,
            filters: DEFAULT_STUDENT_COURSE_FILTERS,
            searchInput: '',
        });
    }
    const { filters, searchInput } = selectScopedCourseFilters(identityKey, filterState);
    const [reloadToken, setReloadToken] = useState(0);
    const [detailReloadToken, setDetailReloadToken] = useState(0);

    const [listState, setListState] = useState<{
        ownerKey: string;
        items: StudentEnrolledCourseOffering[];
        pagination: PaginationMeta | null;
        hasNoActiveEnrollment: boolean;
        error: string | null;
        errorKind: StudentPortalErrorKind;
        settledCycleKey: string;
    }>({
        ownerKey: '',
        items: [],
        pagination: null,
        hasNoActiveEnrollment: false,
        error: null,
        errorKind: 'NONE',
        settledCycleKey: '',
    });

    const [detailState, setDetailState] = useState<{
        ownerKey: string;
        offeringId: string | null;
        detail: StudentEnrolledCourseOffering | null;
        isVerified: boolean;
        error: string | null;
        errorKind: StudentPortalErrorKind;
        settledCycleKey: string;
    }>({
        ownerKey: '',
        offeringId: null,
        detail: null,
        isVerified: false,
        error: null,
        errorKind: 'NONE',
        settledCycleKey: '',
    });

    const listVersionRef = useRef(0);
    const detailVersionRef = useRef(0);

    const activeListCycleKey = identityKey
        ? `${identityKey}::${filters.page}::${filters.limit}::${filters.search}::${filters.scope}::${reloadToken}`
        : '';

    const activeDetailCycleKey =
        identityKey && cleanSelectedOfferingId
            ? `${identityKey}::${cleanSelectedOfferingId}::${detailReloadToken}`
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

    // Fetch verified enrolled courses
    useEffect(() => {
        if (!activeListCycleKey || !isSessionValid || !cleanTenantId || !user) {
            return;
        }

        const version = ++listVersionRef.current;
        const controller = new AbortController();

        const query: ListStudentCoursesQuery = {
            page: filters.page,
            limit: filters.limit,
            ...(filters.search ? { search: filters.search } : {}),
            ...(filters.scope !== 'ALL' ? { scope: filters.scope } : {}),
        };

        void (async () => {
            try {
                const response = await listMyStudentCourses(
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
                    hasNoActiveEnrollment: false,
                    error: null,
                    errorKind: 'NONE',
                    settledCycleKey: activeListCycleKey,
                });
            } catch (err: unknown) {
                if (controller.signal.aborted || listVersionRef.current !== version) return;
                if (err instanceof ApiError && err.isCancellation) return;

                const isNoActiveEnrollment =
                    err instanceof ApiError &&
                    err.statusCode === 403 &&
                    /ACTIVE enrollment is required/i.test(err.message);

                const classified = classifyStudentPortalError(
                    err,
                    'Student courses endpoint (GET /student/courses) is awaiting backend implementation.',
                    formatStudentPortalOperationError(
                        err,
                        'Unable to load your enrolled courses right now.'
                    ),
                    isStudentPortalBackendUnavailableError,
                    isStudentPortalSecurityOrContractError
                );

                setListState({
                    ownerKey: identityKey,
                    items: [],
                    pagination: null,
                    hasNoActiveEnrollment: isNoActiveEnrollment,
                    error: isNoActiveEnrollment ? null : classified.message,
                    errorKind: isNoActiveEnrollment ? 'NONE' : classified.kind,
                    settledCycleKey: activeListCycleKey,
                });
            }
        })();

        return () => controller.abort();
    }, [
        activeListCycleKey,
        cleanTenantId,
        filters.limit,
        filters.page,
        filters.scope,
        filters.search,
        identityKey,
        isSessionValid,
        user,
    ]);

    // Fetch & strictly re-validate single course offering detail against active enrollments
    useEffect(() => {
        if (
            !activeDetailCycleKey ||
            !cleanSelectedOfferingId ||
            !isSessionValid ||
            !cleanTenantId ||
            !user
        ) {
            return;
        }

        const version = ++detailVersionRef.current;
        const controller = new AbortController();

        void (async () => {
            try {
                const detail = await getMyCourseByOfferingId(
                    cleanSelectedOfferingId,
                    cleanTenantId,
                    user,
                    controller.signal
                );
                if (controller.signal.aborted || detailVersionRef.current !== version) return;

                setDetailState({
                    ownerKey: identityKey,
                    offeringId: cleanSelectedOfferingId,
                    detail,
                    isVerified: true,
                    error: null,
                    errorKind: 'NONE',
                    settledCycleKey: activeDetailCycleKey,
                });
            } catch (err: unknown) {
                if (controller.signal.aborted || detailVersionRef.current !== version) return;
                if (err instanceof ApiError && err.isCancellation) return;

                const classified = classifyStudentPortalError(
                    err,
                    'Student course detail endpoint (GET /student/courses/:offeringId) is awaiting backend implementation.',
                    formatStudentPortalOperationError(
                        err,
                        'Unable to verify course offering ownership and details.'
                    ),
                    isStudentPortalBackendUnavailableError,
                    isStudentPortalSecurityOrContractError
                );

                setDetailState({
                    ownerKey: identityKey,
                    offeringId: cleanSelectedOfferingId,
                    detail: null,
                    isVerified: false,
                    error: classified.message,
                    errorKind: classified.kind,
                    settledCycleKey: activeDetailCycleKey,
                });
            }
        })();

        return () => controller.abort();
    }, [activeDetailCycleKey, cleanSelectedOfferingId, cleanTenantId, identityKey, isSessionValid, user]);

    const setSearchInput = useCallback(
        (value: string) => {
            if (!identityKey) return;
            setFilterState((prev) => ({
                ownerKey: identityKey,
                searchInput: value,
                filters:
                    prev.ownerKey === identityKey
                        ? prev.filters
                        : DEFAULT_STUDENT_COURSE_FILTERS,
            }));
        },
        [identityKey]
    );

    const setScopeFilter = useCallback(
        (scope: StudentCourseScopeFilter) => {
            if (!identityKey) return;
            setFilterState((prev) => ({
                ownerKey: identityKey,
                searchInput: prev.ownerKey === identityKey ? prev.searchInput : '',
                filters:
                    prev.ownerKey === identityKey
                        ? { ...prev.filters, page: 1, scope }
                        : { ...DEFAULT_STUDENT_COURSE_FILTERS, page: 1, scope },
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
                        : { ...DEFAULT_STUDENT_COURSE_FILTERS, page: Math.max(1, page) },
            }));
        },
        [identityKey]
    );

    const resetFilters = useCallback(() => {
        setFilterState({
            ownerKey: identityKey,
            filters: DEFAULT_STUDENT_COURSE_FILTERS,
            searchInput: '',
        });
    }, [identityKey]);

    const reload = useCallback(() => {
        if (!isSessionValid) return;
        setReloadToken((n) => n + 1);
    }, [isSessionValid]);

    const retryCourseDetail = useCallback(() => {
        if (!isSessionValid || !cleanSelectedOfferingId) return;
        setDetailReloadToken((n) => n + 1);
    }, [cleanSelectedOfferingId, isSessionValid]);

    const matchesOwner = Boolean(identityKey) && listState.ownerKey === identityKey;
    const courses = useMemo(
        () => (matchesOwner ? listState.items : []),
        [listState.items, matchesOwner]
    );

    const detailMatchesOwner =
        Boolean(identityKey) &&
        Boolean(cleanSelectedOfferingId) &&
        detailState.ownerKey === identityKey &&
        detailState.offeringId === cleanSelectedOfferingId;

    return {
        courses,
        pagination: matchesOwner ? listState.pagination : null,
        isLoading: Boolean(activeListCycleKey) && listState.settledCycleKey !== activeListCycleKey,
        hasNoActiveEnrollment: matchesOwner ? listState.hasNoActiveEnrollment : false,
        error: matchesOwner ? listState.error : null,
        errorKind: matchesOwner ? listState.errorKind : 'NONE',
        access,
        filters,
        searchInput,
        setSearchInput,
        setScopeFilter,
        setPage,
        resetFilters,
        reload,
        selectedOfferingId: cleanSelectedOfferingId,
        selectedCourseDetail: detailMatchesOwner ? detailState.detail : null,
        isDetailLoading:
            Boolean(activeDetailCycleKey) && detailState.settledCycleKey !== activeDetailCycleKey,
        isDetailVerified: detailMatchesOwner ? detailState.isVerified : false,
        detailError: detailMatchesOwner ? detailState.error : null,
        detailErrorKind: detailMatchesOwner ? detailState.errorKind : 'NONE',
        retryCourseDetail,
    };
}
