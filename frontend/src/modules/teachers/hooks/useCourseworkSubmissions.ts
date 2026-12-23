import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { SCHOOL_TEACHER_ROUTE_PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { usePermissions } from '../../../hooks/usePermissions';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import {
    formatTeacherPortalOperationError,
    isTeacherPortalBackendUnavailableError,
    isTeacherPortalSecurityOrContractError,
    listCourseworkAssignmentSubmissions,
} from '../services/teacher-portal-service';
import type {
    TeacherCourseworkAssignmentSummary,
    TeacherSubmissionStatus,
    TeacherSubmissionSummary,
} from '../types/teacher-portal.types';
import {
    deriveTeacherOwnerKey,
    deriveTeacherPortalSession,
    shouldCommitScopedTeacherResponse,
} from '../utils/teacher-owner-scope';

export type CourseworkSubmissionStatusFilter = 'ALL' | TeacherSubmissionStatus;

export type CourseworkSubmissionsErrorKind =
    | 'NONE'
    | 'BACKEND_UNAVAILABLE'
    | 'PERMISSION_DENIED'
    | 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT'
    | 'AUTH_ERROR'
    | 'SECURITY_OR_CONTRACT'
    | 'REQUEST_FAILED';

export interface AssignmentSubmissionsFilterState {
    page: number;
    limit: number;
    search: string;
    status: CourseworkSubmissionStatusFilter;
}

export interface UseCourseworkSubmissionsOptions {
    assignmentId: string | null;
    /** Must be true only once assignment ownership and tenant boundaries are verified. */
    isAssignmentVerified: boolean;
}

export interface UseCourseworkSubmissionsResult {
    submissions: TeacherSubmissionSummary[];
    verifiedAssignment: TeacherCourseworkAssignmentSummary | null;
    pagination: PaginationMeta | null;
    isLoading: boolean;
    error: string | null;
    errorKind: CourseworkSubmissionsErrorKind;

    filters: AssignmentSubmissionsFilterState;
    searchInput: string;
    setSearchInput: (value: string) => void;
    setStatusFilter: (status: CourseworkSubmissionStatusFilter) => void;
    setPage: (page: number) => void;
    resetFilters: () => void;
    reload: () => void;

    hasRequiredPermission: boolean;
    isSchoolSessionValid: boolean;
}

export const DEFAULT_ASSIGNMENT_SUBMISSIONS_FILTERS: AssignmentSubmissionsFilterState = {
    page: 1,
    limit: 20,
    search: '',
    status: 'ALL',
};

const SUBMISSION_SEARCH_DEBOUNCE_MS = 250;

interface ScopedSubmissionFilters extends AssignmentSubmissionsFilterState {
    ownerKey: string | null;
    scopedAssignmentId: string | null;
}

interface ScopedSubmissionSearch {
    ownerKey: string | null;
    scopedAssignmentId: string | null;
    value: string;
}

interface ScopedSubmissionPayload {
    ownerKey: string | null;
    requestKey: string | null;
    scopedAssignmentId: string | null;
    submissions: TeacherSubmissionSummary[];
    verifiedAssignment: TeacherCourseworkAssignmentSummary | null;
    pagination: PaginationMeta | null;
    error: string | null;
    errorKind: CourseworkSubmissionsErrorKind;
}

const EMPTY_SUBMISSION_PAYLOAD: ScopedSubmissionPayload = {
    ownerKey: null,
    requestKey: null,
    scopedAssignmentId: null,
    submissions: [],
    verifiedAssignment: null,
    pagination: null,
    error: null,
    errorKind: 'NONE',
};

export function useCourseworkSubmissions({
    assignmentId,
    isAssignmentVerified,
}: UseCourseworkSubmissionsOptions): UseCourseworkSubmissionsResult {
    const { user, isAuthenticated } = useAuth();
    const { tenantId, classification } = useTenantContext();
    const { hasAllPermissions, hasRole } = usePermissions();

    const isTeacherRole = hasRole('TEACHER');
    const hasRequiredPermission = hasAllPermissions([
        ...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSIGNMENTS,
    ]);
    const session = useMemo(
        () =>
            deriveTeacherPortalSession(
                user,
                tenantId,
                classification,
                isTeacherRole,
                isAuthenticated
            ),
        [classification, isAuthenticated, isTeacherRole, tenantId, user]
    );
    const { identity, isSchoolSessionValid } = session;

    const ownerKey = deriveTeacherOwnerKey(
        identity,
        hasRequiredPermission,
        SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSIGNMENTS.join('+')
    );

    const cleanAssignmentId = assignmentId?.trim() || null;
    const isEnabled = Boolean(ownerKey && isAssignmentVerified && cleanAssignmentId !== null);

    const [scopedFilters, setScopedFilters] = useState<ScopedSubmissionFilters>({
        ownerKey: null,
        scopedAssignmentId: null,
        ...DEFAULT_ASSIGNMENT_SUBMISSIONS_FILTERS,
    });
    const [scopedSearch, setScopedSearch] = useState<ScopedSubmissionSearch>({
        ownerKey: null,
        scopedAssignmentId: null,
        value: '',
    });
    const [scopedPayload, setScopedPayload] =
        useState<ScopedSubmissionPayload>(EMPTY_SUBMISSION_PAYLOAD);
    const [reloadCounter, setReloadCounter] = useState<number>(0);

    const activeOwnerRef = useRef<string | null>(ownerKey);
    const activeAssignmentIdRef = useRef<string | null>(cleanAssignmentId);
    const requestVersionRef = useRef<number>(0);
    const searchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const filters: AssignmentSubmissionsFilterState =
        isEnabled &&
        scopedFilters.ownerKey === ownerKey &&
        scopedFilters.scopedAssignmentId === cleanAssignmentId
            ? {
                  page: scopedFilters.page,
                  limit: scopedFilters.limit,
                  search: scopedFilters.search,
                  status: scopedFilters.status,
              }
            : DEFAULT_ASSIGNMENT_SUBMISSIONS_FILTERS;

    const searchInput =
        isEnabled &&
        scopedSearch.ownerKey === ownerKey &&
        scopedSearch.scopedAssignmentId === cleanAssignmentId
            ? scopedSearch.value
            : '';

    const activePayload: ScopedSubmissionPayload =
        isEnabled &&
        scopedPayload.ownerKey === ownerKey &&
        scopedPayload.scopedAssignmentId === cleanAssignmentId
            ? scopedPayload
            : EMPTY_SUBMISSION_PAYLOAD;

    useEffect(() => {
        activeOwnerRef.current = ownerKey;
        activeAssignmentIdRef.current = cleanAssignmentId;
        return () => {
            requestVersionRef.current += 1;
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
                searchDebounceTimerRef.current = null;
            }
        };
    }, [ownerKey, cleanAssignmentId]);

    const activeRequestKey =
        isEnabled && ownerKey && cleanAssignmentId
            ? `${ownerKey}|${cleanAssignmentId}|${reloadCounter}|${filters.page}|${filters.limit}|${filters.status}|${filters.search}`
            : null;

    const isLoading = Boolean(
        activeRequestKey && scopedPayload.requestKey !== activeRequestKey
    );

    const setSearchInput = useCallback(
        (value: string) => {
            if (!isEnabled || !ownerKey || !cleanAssignmentId) return;
            const capturedOwner = ownerKey;
            const targetId = cleanAssignmentId;
            setScopedSearch({
                ownerKey: capturedOwner,
                scopedAssignmentId: targetId,
                value,
            });
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
            }
            searchDebounceTimerRef.current = setTimeout(() => {
                searchDebounceTimerRef.current = null;
                if (
                    activeOwnerRef.current !== capturedOwner ||
                    activeAssignmentIdRef.current !== targetId
                ) {
                    return;
                }
                setScopedFilters((prev) => {
                    const base =
                        prev.ownerKey === capturedOwner && prev.scopedAssignmentId === targetId
                            ? prev
                            : {
                                  ownerKey: capturedOwner,
                                  scopedAssignmentId: targetId,
                                  ...DEFAULT_ASSIGNMENT_SUBMISSIONS_FILTERS,
                              };
                    if (base.search === value && base.page === 1) {
                        return base;
                    }
                    return {
                        ...base,
                        ownerKey: capturedOwner,
                        scopedAssignmentId: targetId,
                        search: value,
                        page: 1,
                    };
                });
            }, SUBMISSION_SEARCH_DEBOUNCE_MS);
        },
        [cleanAssignmentId, isEnabled, ownerKey]
    );

    const setStatusFilter = useCallback(
        (status: CourseworkSubmissionStatusFilter) => {
            if (!isEnabled || !ownerKey || !cleanAssignmentId) return;
            const targetId = cleanAssignmentId;
            setScopedFilters((prev) => {
                const base =
                    prev.ownerKey === ownerKey && prev.scopedAssignmentId === targetId
                        ? prev
                        : {
                              ownerKey,
                              scopedAssignmentId: targetId,
                              ...DEFAULT_ASSIGNMENT_SUBMISSIONS_FILTERS,
                          };
                return {
                    ...base,
                    ownerKey,
                    scopedAssignmentId: targetId,
                    status,
                    page: 1,
                };
            });
        },
        [cleanAssignmentId, isEnabled, ownerKey]
    );

    const setPage = useCallback(
        (page: number) => {
            if (!isEnabled || !ownerKey || !cleanAssignmentId) return;
            const targetId = cleanAssignmentId;
            setScopedFilters((prev) => {
                const base =
                    prev.ownerKey === ownerKey && prev.scopedAssignmentId === targetId
                        ? prev
                        : {
                              ownerKey,
                              scopedAssignmentId: targetId,
                              ...DEFAULT_ASSIGNMENT_SUBMISSIONS_FILTERS,
                          };
                return {
                    ...base,
                    ownerKey,
                    scopedAssignmentId: targetId,
                    page: Math.max(1, page),
                };
            });
        },
        [cleanAssignmentId, isEnabled, ownerKey]
    );

    const resetFilters = useCallback(() => {
        if (searchDebounceTimerRef.current !== null) {
            clearTimeout(searchDebounceTimerRef.current);
            searchDebounceTimerRef.current = null;
        }
        if (!isEnabled || !ownerKey || !cleanAssignmentId) return;
        setScopedSearch({
            ownerKey,
            scopedAssignmentId: cleanAssignmentId,
            value: '',
        });
        setScopedFilters({
            ownerKey,
            scopedAssignmentId: cleanAssignmentId,
            ...DEFAULT_ASSIGNMENT_SUBMISSIONS_FILTERS,
        });
    }, [cleanAssignmentId, isEnabled, ownerKey]);

    const reload = useCallback(() => {
        if (!isEnabled) return;
        setReloadCounter((prev) => prev + 1);
    }, [isEnabled]);

    useEffect(() => {
        const currentVersion = ++requestVersionRef.current;
        if (
            !isEnabled ||
            !identity ||
            !user ||
            !ownerKey ||
            !cleanAssignmentId ||
            !activeRequestKey
        ) {
            return;
        }

        const capturedOwner = ownerKey;
        const capturedAssignmentId = cleanAssignmentId;
        const abortController = new AbortController();

        listCourseworkAssignmentSubmissions(
            capturedAssignmentId,
            {
                page: filters.page,
                limit: filters.limit,
                search: filters.search.trim() || undefined,
                status: filters.status === 'ALL' ? undefined : filters.status,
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
                        requestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    ) ||
                    activeAssignmentIdRef.current !== capturedAssignmentId
                ) {
                    return;
                }

                if (response.courseworkAssignmentId !== capturedAssignmentId) {
                    setScopedPayload({
                        ownerKey: capturedOwner,
                        requestKey: activeRequestKey,
                        scopedAssignmentId: capturedAssignmentId,
                        submissions: [],
                        verifiedAssignment: null,
                        pagination: null,
                        errorKind: 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT',
                        error: 'Security violation: Submissions assignment ID did not match the selected assignment.',
                    });
                    return;
                }

                if (response.tenantId && response.tenantId.trim() !== identity.tenantId) {
                    setScopedPayload({
                        ownerKey: capturedOwner,
                        requestKey: activeRequestKey,
                        scopedAssignmentId: capturedAssignmentId,
                        submissions: [],
                        verifiedAssignment: null,
                        pagination: null,
                        errorKind: 'SECURITY_OR_CONTRACT',
                        error: 'Security violation: Submissions tenant did not match the active school.',
                    });
                    return;
                }

                if (response.teacherId && response.teacherId.trim() !== identity.teacherId) {
                    setScopedPayload({
                        ownerKey: capturedOwner,
                        requestKey: activeRequestKey,
                        scopedAssignmentId: capturedAssignmentId,
                        submissions: [],
                        verifiedAssignment: null,
                        pagination: null,
                        errorKind: 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT',
                        error: 'Security violation: Submissions teacher identity did not match your account.',
                    });
                    return;
                }

                setScopedPayload({
                    ownerKey: capturedOwner,
                    requestKey: activeRequestKey,
                    scopedAssignmentId: capturedAssignmentId,
                    submissions: response.items,
                    verifiedAssignment: response.assignment ?? null,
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
                        requestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    ) ||
                    activeAssignmentIdRef.current !== capturedAssignmentId
                ) {
                    return;
                }

                let nextKind: CourseworkSubmissionsErrorKind = 'REQUEST_FAILED';
                let nextError = formatTeacherPortalOperationError(
                    err,
                    'Unable to load student submissions.'
                );

                if (isTeacherPortalSecurityOrContractError(err)) {
                    const message = err instanceof Error ? err.message : '';
                    const isOwnershipViolation =
                        /teacher|assignment|does not belong/i.test(message);
                    nextKind = isOwnershipViolation
                        ? 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT'
                        : 'SECURITY_OR_CONTRACT';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Submission response failed tenant or ownership validation.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 401) {
                    nextKind = 'AUTH_ERROR';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Authentication failed while loading student submissions.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 403) {
                    nextKind = 'PERMISSION_DENIED';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Access Denied: You are not permitted to view submissions for this assignment.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 404) {
                    const isExplicitMissingAssignment =
                        !/cannot (get|post|put|patch|delete)/i.test(err.message) &&
                        !/(route|endpoint|not implemented|unavailable)/i.test(err.message) &&
                        /(not found|does not exist|unassigned|not assigned|unknown assignment)/i.test(
                            err.message
                        );
                    if (isExplicitMissingAssignment) {
                        nextKind = 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT';
                        nextError = formatTeacherPortalOperationError(
                            err,
                            'This assignment was not found or is not assigned to you.'
                        );
                    } else {
                        nextKind = 'BACKEND_UNAVAILABLE';
                        nextError =
                            'Assignment submissions endpoint (GET /lms/assignments/:assignmentId/submissions) is awaiting backend implementation.';
                    }
                } else if (isTeacherPortalBackendUnavailableError(err)) {
                    nextKind = 'BACKEND_UNAVAILABLE';
                    nextError =
                        'Assignment submissions endpoint (GET /lms/assignments/:assignmentId/submissions) is awaiting backend implementation.';
                }

                setScopedPayload({
                    ownerKey: capturedOwner,
                    requestKey: activeRequestKey,
                    scopedAssignmentId: capturedAssignmentId,
                    submissions: [],
                    verifiedAssignment: null,
                    pagination: null,
                    errorKind: nextKind,
                    error: nextError,
                });
            });

        return () => {
            abortController.abort();
        };
    }, [
        activeRequestKey,
        cleanAssignmentId,
        filters.limit,
        filters.page,
        filters.search,
        filters.status,
        identity,
        isEnabled,
        ownerKey,
        user,
    ]);

    return {
        submissions: activePayload.submissions,
        verifiedAssignment: activePayload.verifiedAssignment,
        pagination: activePayload.pagination,
        isLoading,
        error: activePayload.error,
        errorKind: activePayload.errorKind,
        filters,
        searchInput,
        setSearchInput,
        setStatusFilter,
        setPage,
        resetFilters,
        reload,
        hasRequiredPermission,
        isSchoolSessionValid,
    };
}
