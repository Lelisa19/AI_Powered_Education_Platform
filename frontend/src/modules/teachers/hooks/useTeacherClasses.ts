import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { SCHOOL_TEACHER_ROUTE_PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { usePermissions } from '../../../hooks/usePermissions';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import type { TeacherAssignmentScope } from '../../programs-courses/types/programs-courses.types';
import {
    formatTeacherPortalOperationError,
    getMyTeachingAssignmentById,
    isTeacherPortalBackendUnavailableError,
    isTeacherPortalSecurityOrContractError,
    listMyTeachingAssignments,
} from '../services/teacher-portal-service';
import type { TeacherAssignedCourseRecord } from '../types/teacher-portal.types';
import {
    deriveTeacherOwnerKey,
    deriveTeacherPortalSession,
    shouldCommitScopedTeacherResponse,
} from '../utils/teacher-owner-scope';
import type { TeacherPortalErrorKind } from './useTeacherDashboard';

export type TeacherClassesScopeFilter = 'ALL' | TeacherAssignmentScope;

export interface TeacherClassesFilterState {
    page: number;
    limit: number;
    search: string;
    scope: TeacherClassesScopeFilter;
}

export type TeacherAssignmentDetailErrorKind =
    | 'NONE'
    | 'BACKEND_UNAVAILABLE'
    | 'INVALID_OR_UNAUTHORIZED'
    | 'PERMISSION_DENIED'
    | 'AUTH_ERROR'
    | 'SECURITY_OR_CONTRACT'
    | 'REQUEST_FAILED';

export interface UseTeacherClassesOptions {
    selectedAssignmentId?: string | null;
}

export interface UseTeacherClassesResult {
    assignments: TeacherAssignedCourseRecord[];
    pagination: PaginationMeta | null;
    isLoading: boolean;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
    authOrTenantError: string | null;

    filters: TeacherClassesFilterState;
    searchInput: string;
    setSearchInput: (value: string) => void;
    setScopeFilter: (scope: TeacherClassesScopeFilter) => void;
    setPage: (page: number) => void;
    resetFilters: () => void;
    reload: () => void;

    // Selected assignment detail (`getMyTeachingAssignmentById`)
    selectedAssignmentId: string | null;
    selectedAssignmentSummary: TeacherAssignedCourseRecord | null;
    selectedAssignmentDetail: TeacherAssignedCourseRecord | null;
    isDetailLoading: boolean;
    detailError: string | null;
    detailErrorKind: TeacherAssignmentDetailErrorKind;
    retryAssignmentDetail: () => void;

    // Permissions
    hasRequiredPermission: boolean;
    canViewStudentRoster: boolean;
    isSchoolSessionValid: boolean;
    tenantId: string | null;
    schoolName: string | null;
}

export const DEFAULT_TEACHER_CLASSES_FILTERS: TeacherClassesFilterState = {
    page: 1,
    limit: 12,
    search: '',
    scope: 'ALL',
};

const SEARCH_DEBOUNCE_MS = 250;

interface ScopedClassesListState {
    ownerKey: string | null;
    requestKey: string | null;
    assignments: TeacherAssignedCourseRecord[];
    pagination: PaginationMeta | null;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
}

interface ScopedClassesFilterState {
    ownerKey: string | null;
    filters: TeacherClassesFilterState;
}

interface ScopedClassesSearchInputState {
    ownerKey: string | null;
    value: string;
}

interface ScopedAssignmentDetailState {
    ownerKey: string | null;
    requestKey: string | null;
    assignmentId: string | null;
    detail: TeacherAssignedCourseRecord | null;
    error: string | null;
    errorKind: TeacherAssignmentDetailErrorKind;
}

export function useTeacherClasses(
    options: UseTeacherClassesOptions = {}
): UseTeacherClassesResult {
    const cleanSelectedAssignmentId = options.selectedAssignmentId?.trim() || null;

    const { user, isAuthenticated } = useAuth();
    const { tenantId, schoolName, classification } = useTenantContext();
    const { hasAllPermissions, hasRole } = usePermissions();

    const isTeacherRole = hasRole('TEACHER');
    const hasRequiredPermission = hasAllPermissions([...SCHOOL_TEACHER_ROUTE_PERMISSIONS.CLASSES]);
    const canViewStudentRoster = hasAllPermissions([
        ...SCHOOL_TEACHER_ROUTE_PERMISSIONS.CLASSES_ROSTER,
    ]);

    const session = useMemo(
        () =>
            deriveTeacherPortalSession(
                user,
                tenantId,
                classification,
                isTeacherRole,
                isAuthenticated,
                {
                    invalidAccountOrRole:
                        'Access Denied: Only SCHOOL TEACHER accounts can access assigned classes.',
                    missingTenant:
                        'Verified school tenant context is required to load assigned classes.',
                }
            ),
        [classification, isAuthenticated, isTeacherRole, tenantId, user]
    );
    const { identity, isSchoolSessionValid, authOrTenantError } = session;

    const ownerKey = deriveTeacherOwnerKey(
        identity,
        hasRequiredPermission,
        SCHOOL_TEACHER_ROUTE_PERMISSIONS.CLASSES.join('+')
    );

    const [filterState, setFilterState] = useState<ScopedClassesFilterState>({
        ownerKey: null,
        filters: DEFAULT_TEACHER_CLASSES_FILTERS,
    });
    const [searchInputState, setSearchInputState] = useState<ScopedClassesSearchInputState>({
        ownerKey: null,
        value: '',
    });

    const [listState, setListState] = useState<ScopedClassesListState>({
        ownerKey: null,
        requestKey: null,
        assignments: [],
        pagination: null,
        error: null,
        errorKind: 'NONE',
    });
    const [listReloadCounter, setListReloadCounter] = useState<number>(0);

    const [detailState, setDetailState] = useState<ScopedAssignmentDetailState>({
        ownerKey: null,
        requestKey: null,
        assignmentId: null,
        detail: null,
        error: null,
        errorKind: 'NONE',
    });
    const [detailReloadCounter, setDetailReloadCounter] = useState<number>(0);

    const activeOwnerRef = useRef<string | null>(ownerKey);
    const listRequestVersionRef = useRef<number>(0);
    const detailRequestVersionRef = useRef<number>(0);
    const searchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const filters =
        ownerKey && filterState.ownerKey === ownerKey
            ? filterState.filters
            : DEFAULT_TEACHER_CLASSES_FILTERS;
    const searchInput =
        ownerKey && searchInputState.ownerKey === ownerKey ? searchInputState.value : '';

    const currentListKey = ownerKey
        ? `${ownerKey}|${listReloadCounter}|${filters.page}|${filters.limit}|${filters.scope}|${filters.search}`
        : null;

    const isLoading = Boolean(currentListKey && listState.requestKey !== currentListKey);

    const currentDetailKey =
        ownerKey && cleanSelectedAssignmentId
            ? `${ownerKey}|${cleanSelectedAssignmentId}|${detailReloadCounter}`
            : null;

    const isDetailLoading = Boolean(
        currentDetailKey && detailState.requestKey !== currentDetailKey
    );

    useEffect(() => {
        activeOwnerRef.current = ownerKey;
        return () => {
            listRequestVersionRef.current += 1;
            detailRequestVersionRef.current += 1;
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
                searchDebounceTimerRef.current = null;
            }
        };
    }, [ownerKey]);

    const setSearchInput = useCallback(
        (value: string) => {
            if (!ownerKey) return;
            const capturedOwner = ownerKey;
            setSearchInputState({ ownerKey: capturedOwner, value });
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
            }
            searchDebounceTimerRef.current = setTimeout(() => {
                searchDebounceTimerRef.current = null;
                if (activeOwnerRef.current !== capturedOwner) return;
                setFilterState((prev) => {
                    const base =
                        prev.ownerKey === capturedOwner
                            ? prev.filters
                            : DEFAULT_TEACHER_CLASSES_FILTERS;
                    if (base.search === value && base.page === 1) {
                        return prev.ownerKey === capturedOwner
                            ? prev
                            : { ownerKey: capturedOwner, filters: base };
                    }
                    return {
                        ownerKey: capturedOwner,
                        filters: { ...base, search: value, page: 1 },
                    };
                });
            }, SEARCH_DEBOUNCE_MS);
        },
        [ownerKey]
    );

    const setScopeFilter = useCallback(
        (scope: TeacherClassesScopeFilter) => {
            if (!ownerKey) return;
            setFilterState((prev) => {
                const base =
                    prev.ownerKey === ownerKey ? prev.filters : DEFAULT_TEACHER_CLASSES_FILTERS;
                return {
                    ownerKey,
                    filters: {
                        ...base,
                        scope,
                        page: 1,
                    },
                };
            });
        },
        [ownerKey]
    );

    const setPage = useCallback(
        (page: number) => {
            if (!ownerKey) return;
            setFilterState((prev) => {
                const base =
                    prev.ownerKey === ownerKey ? prev.filters : DEFAULT_TEACHER_CLASSES_FILTERS;
                return {
                    ownerKey,
                    filters: {
                        ...base,
                        page: Math.max(1, page),
                    },
                };
            });
        },
        [ownerKey]
    );

    const resetFilters = useCallback(() => {
        if (searchDebounceTimerRef.current !== null) {
            clearTimeout(searchDebounceTimerRef.current);
            searchDebounceTimerRef.current = null;
        }
        if (!ownerKey) return;
        setSearchInputState({ ownerKey, value: '' });
        setFilterState({
            ownerKey,
            filters: DEFAULT_TEACHER_CLASSES_FILTERS,
        });
    }, [ownerKey]);

    const reload = useCallback(() => {
        if (!ownerKey) return;
        setListReloadCounter((prev) => prev + 1);
    }, [ownerKey]);

    const retryAssignmentDetail = useCallback(() => {
        if (!ownerKey || !cleanSelectedAssignmentId) return;
        setDetailReloadCounter((prev) => prev + 1);
    }, [cleanSelectedAssignmentId, ownerKey]);

    // Fetch assigned classes/courses list
    useEffect(() => {
        const currentVersion = ++listRequestVersionRef.current;
        if (!identity || !user || !ownerKey || !currentListKey) {
            return;
        }

        const capturedOwner = ownerKey;
        const abortController = new AbortController();

        listMyTeachingAssignments(
            {
                page: filters.page,
                limit: filters.limit,
                search: filters.search.trim() || undefined,
                scope: filters.scope === 'ALL' ? undefined : filters.scope,
            },
            identity.tenantId,
            user,
            abortController.signal
        )
            .then((response) => {
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeOwnerRef.current,
                        capturedOwner,
                        listRequestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setListState({
                    ownerKey: capturedOwner,
                    requestKey: currentListKey,
                    assignments: response.items,
                    pagination: response.pagination ?? null,
                    error: null,
                    errorKind: 'NONE',
                });
            })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeOwnerRef.current,
                        capturedOwner,
                        listRequestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                let nextKind: TeacherPortalErrorKind = 'REQUEST_FAILED';
                let nextError = formatTeacherPortalOperationError(
                    err,
                    'Unable to load your assigned courses and classes.'
                );

                if (isTeacherPortalSecurityOrContractError(err)) {
                    nextKind = 'SECURITY_OR_CONTRACT';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Assigned classes payload failed security or contract validation.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 401) {
                    nextKind = 'AUTH_ERROR';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Your school session expired or could not be authenticated.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 403) {
                    nextKind = 'PERMISSION_DENIED';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Access Denied: courses.read permission is required to view assigned classes.'
                    );
                } else if (isTeacherPortalBackendUnavailableError(err)) {
                    nextKind = 'BACKEND_UNAVAILABLE';
                    nextError =
                        'Teacher assignments endpoint (GET /teacher/assignments) is awaiting backend implementation.';
                }

                setListState({
                    ownerKey: capturedOwner,
                    requestKey: currentListKey,
                    assignments: [],
                    pagination: null,
                    error: nextError,
                    errorKind: nextKind,
                });
            });

        return () => {
            abortController.abort();
        };
    }, [
        filters.limit,
        filters.page,
        filters.scope,
        filters.search,
        identity,
        ownerKey,
        currentListKey,
        user,
    ]);

    // Fetch single assignment detail & verify teacher ownership (`getMyTeachingAssignmentById`)
    useEffect(() => {
        const currentVersion = ++detailRequestVersionRef.current;
        if (!identity || !user || !ownerKey || !cleanSelectedAssignmentId || !currentDetailKey) {
            return;
        }

        const capturedOwner = ownerKey;
        const capturedAssignmentId = cleanSelectedAssignmentId;
        const abortController = new AbortController();

        getMyTeachingAssignmentById(
            capturedAssignmentId,
            identity.tenantId,
            user,
            abortController.signal
        )
            .then((detail) => {
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeOwnerRef.current,
                        capturedOwner,
                        detailRequestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setDetailState({
                    ownerKey: capturedOwner,
                    requestKey: currentDetailKey,
                    assignmentId: capturedAssignmentId,
                    detail,
                    error: null,
                    errorKind: 'NONE',
                });
            })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeOwnerRef.current,
                        capturedOwner,
                        detailRequestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                let nextKind: TeacherAssignmentDetailErrorKind = 'REQUEST_FAILED';
                let nextError = formatTeacherPortalOperationError(
                    err,
                    'Unable to load teaching assignment details.'
                );

                if (isTeacherPortalSecurityOrContractError(err)) {
                    nextKind = 'SECURITY_OR_CONTRACT';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Teaching assignment failed tenant or instructor ownership checks.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 401) {
                    nextKind = 'AUTH_ERROR';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Session authentication failed while loading assignment details.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 403) {
                    nextKind = 'PERMISSION_DENIED';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'You are not authorized to inspect this teaching assignment.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 404) {
                    const isExplicitMissingAssignment =
                        !/cannot (get|post|put|patch|delete)/i.test(err.message) &&
                        !/(route|endpoint|not implemented|unavailable)/i.test(err.message) &&
                        /(not found|does not exist|unassigned|not assigned|unknown assignment)/i.test(
                            err.message
                        );
                    if (isExplicitMissingAssignment) {
                        nextKind = 'INVALID_OR_UNAUTHORIZED';
                        nextError =
                            'This teaching assignment was not found or is not assigned to your teacher account.';
                    } else {
                        nextKind = 'BACKEND_UNAVAILABLE';
                        nextError =
                            'Teaching assignment detail endpoint (GET /teacher/assignments/:assignmentId) is awaiting backend implementation, or this assignment is unavailable.';
                    }
                } else if (isTeacherPortalBackendUnavailableError(err)) {
                    nextKind = 'BACKEND_UNAVAILABLE';
                    nextError =
                        'Teaching assignment detail endpoint (GET /teacher/assignments/:assignmentId) is awaiting backend implementation.';
                }

                setDetailState({
                    ownerKey: capturedOwner,
                    requestKey: currentDetailKey,
                    assignmentId: capturedAssignmentId,
                    detail: null,
                    error: nextError,
                    errorKind: nextKind,
                });
            });

        return () => {
            abortController.abort();
        };
    }, [cleanSelectedAssignmentId, currentDetailKey, identity, ownerKey, user]);

    const isListOwned = Boolean(ownerKey) && listState.ownerKey === ownerKey;
    const ownedAssignments = isListOwned ? listState.assignments : [];

    const scopedDetail =
        ownerKey &&
        cleanSelectedAssignmentId &&
        detailState.ownerKey === ownerKey &&
        detailState.assignmentId === cleanSelectedAssignmentId
            ? detailState
            : null;

    const selectedAssignmentSummary =
        cleanSelectedAssignmentId && ownerKey
            ? (ownedAssignments.find((item) => item.id === cleanSelectedAssignmentId) ??
              scopedDetail?.detail ??
              null)
            : null;

    return {
        assignments: ownedAssignments,
        pagination: isListOwned ? listState.pagination : null,
        isLoading,
        error: isListOwned ? listState.error : null,
        errorKind: isListOwned ? listState.errorKind : 'NONE',
        authOrTenantError,
        filters,
        searchInput,
        setSearchInput,
        setScopeFilter,
        setPage,
        resetFilters,
        reload,
        selectedAssignmentId: ownerKey ? cleanSelectedAssignmentId : null,
        selectedAssignmentSummary,
        selectedAssignmentDetail: scopedDetail?.detail ?? null,
        isDetailLoading,
        detailError: scopedDetail?.error ?? null,
        detailErrorKind: scopedDetail?.errorKind ?? 'NONE',
        retryAssignmentDetail,
        hasRequiredPermission,
        canViewStudentRoster,
        isSchoolSessionValid,
        tenantId: identity ? identity.tenantId : null,
        schoolName: isSchoolSessionValid ? (schoolName ?? null) : null,
    };
}
