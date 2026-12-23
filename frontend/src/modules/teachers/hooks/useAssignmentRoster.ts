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
    listAssignmentStudentRoster,
} from '../services/teacher-portal-service';
import type { TeacherRosterStudentSummary } from '../types/teacher-portal.types';
import {
    deriveTeacherOwnerKey,
    deriveTeacherPortalSession,
    shouldCommitScopedTeacherResponse,
} from '../utils/teacher-owner-scope';

export type AssignmentRosterErrorKind =
    | 'NONE'
    | 'BACKEND_UNAVAILABLE'
    | 'PERMISSION_DENIED'
    | 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT'
    | 'AUTH_ERROR'
    | 'SECURITY_OR_CONTRACT'
    | 'REQUEST_FAILED';

export interface AssignmentRosterFilterState {
    page: number;
    limit: number;
    search: string;
}

export interface UseAssignmentRosterOptions {
    assignmentId: string | null;
    /** Must be true only once the selected assignment is verified to belong to the authenticated Teacher. */
    isAssignmentVerified: boolean;
}

export interface UseAssignmentRosterResult {
    students: TeacherRosterStudentSummary[];
    pagination: PaginationMeta | null;
    isLoading: boolean;
    error: string | null;
    errorKind: AssignmentRosterErrorKind;

    filters: AssignmentRosterFilterState;
    searchInput: string;
    setSearchInput: (value: string) => void;
    setPage: (page: number) => void;
    resetFilters: () => void;
    reload: () => void;

    hasRosterPermissions: boolean;
    isSchoolSessionValid: boolean;
}

export const DEFAULT_ASSIGNMENT_ROSTER_FILTERS: AssignmentRosterFilterState = {
    page: 1,
    limit: 20,
    search: '',
};

const ROSTER_SEARCH_DEBOUNCE_MS = 250;

interface ScopedRosterFilters extends AssignmentRosterFilterState {
    ownerKey: string | null;
    scopedAssignmentId: string | null;
}

interface ScopedSearchInput {
    ownerKey: string | null;
    scopedAssignmentId: string | null;
    value: string;
}

interface ScopedRosterPayload {
    ownerKey: string | null;
    requestKey: string | null;
    scopedAssignmentId: string | null;
    students: TeacherRosterStudentSummary[];
    pagination: PaginationMeta | null;
    error: string | null;
    errorKind: AssignmentRosterErrorKind;
}

const EMPTY_ROSTER_PAYLOAD: ScopedRosterPayload = {
    ownerKey: null,
    requestKey: null,
    scopedAssignmentId: null,
    students: [],
    pagination: null,
    error: null,
    errorKind: 'NONE',
};

export function useAssignmentRoster({
    assignmentId,
    isAssignmentVerified,
}: UseAssignmentRosterOptions): UseAssignmentRosterResult {
    const { user, isAuthenticated } = useAuth();
    const { tenantId, classification } = useTenantContext();
    const { hasAllPermissions, hasRole } = usePermissions();

    const isTeacherRole = hasRole('TEACHER');
    const hasRosterPermissions = hasAllPermissions([
        ...SCHOOL_TEACHER_ROUTE_PERMISSIONS.CLASSES_ROSTER,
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
        hasRosterPermissions,
        SCHOOL_TEACHER_ROUTE_PERMISSIONS.CLASSES_ROSTER.join('+')
    );

    const cleanAssignmentId = assignmentId?.trim() || null;
    const isEnabled = Boolean(ownerKey && isAssignmentVerified && cleanAssignmentId !== null);

    const [scopedFilters, setScopedFilters] = useState<ScopedRosterFilters>({
        ownerKey: null,
        scopedAssignmentId: null,
        ...DEFAULT_ASSIGNMENT_ROSTER_FILTERS,
    });
    const [scopedSearchInput, setScopedSearchInput] = useState<ScopedSearchInput>({
        ownerKey: null,
        scopedAssignmentId: null,
        value: '',
    });
    const [scopedPayload, setScopedPayload] = useState<ScopedRosterPayload>(EMPTY_ROSTER_PAYLOAD);
    const [reloadCounter, setReloadCounter] = useState<number>(0);

    const activeOwnerRef = useRef<string | null>(ownerKey);
    const activeAssignmentIdRef = useRef<string | null>(cleanAssignmentId);
    const requestVersionRef = useRef<number>(0);
    const searchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const filters: AssignmentRosterFilterState =
        isEnabled &&
        scopedFilters.ownerKey === ownerKey &&
        scopedFilters.scopedAssignmentId === cleanAssignmentId
            ? {
                  page: scopedFilters.page,
                  limit: scopedFilters.limit,
                  search: scopedFilters.search,
              }
            : DEFAULT_ASSIGNMENT_ROSTER_FILTERS;

    const searchInput =
        isEnabled &&
        scopedSearchInput.ownerKey === ownerKey &&
        scopedSearchInput.scopedAssignmentId === cleanAssignmentId
            ? scopedSearchInput.value
            : '';

    const activePayload: ScopedRosterPayload =
        isEnabled &&
        scopedPayload.ownerKey === ownerKey &&
        scopedPayload.scopedAssignmentId === cleanAssignmentId
            ? scopedPayload
            : EMPTY_ROSTER_PAYLOAD;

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
            ? `${ownerKey}|${cleanAssignmentId}|${reloadCounter}|${filters.page}|${filters.limit}|${filters.search}`
            : null;

    const isLoading = Boolean(
        activeRequestKey && scopedPayload.requestKey !== activeRequestKey
    );

    const setSearchInput = useCallback(
        (value: string) => {
            if (!isEnabled || !ownerKey || !cleanAssignmentId) return;
            const capturedOwner = ownerKey;
            const targetAssignmentId = cleanAssignmentId;
            setScopedSearchInput({
                ownerKey: capturedOwner,
                scopedAssignmentId: targetAssignmentId,
                value,
            });
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
            }
            searchDebounceTimerRef.current = setTimeout(() => {
                searchDebounceTimerRef.current = null;
                if (
                    activeOwnerRef.current !== capturedOwner ||
                    activeAssignmentIdRef.current !== targetAssignmentId
                ) {
                    return;
                }
                setScopedFilters((prev) => {
                    const base =
                        prev.ownerKey === capturedOwner &&
                        prev.scopedAssignmentId === targetAssignmentId
                            ? prev
                            : {
                                  ownerKey: capturedOwner,
                                  scopedAssignmentId: targetAssignmentId,
                                  ...DEFAULT_ASSIGNMENT_ROSTER_FILTERS,
                              };
                    if (base.search === value && base.page === 1) {
                        return base;
                    }
                    return {
                        ...base,
                        ownerKey: capturedOwner,
                        scopedAssignmentId: targetAssignmentId,
                        search: value,
                        page: 1,
                    };
                });
            }, ROSTER_SEARCH_DEBOUNCE_MS);
        },
        [cleanAssignmentId, isEnabled, ownerKey]
    );

    const setPage = useCallback(
        (page: number) => {
            if (!isEnabled || !ownerKey || !cleanAssignmentId) return;
            const targetAssignmentId = cleanAssignmentId;
            setScopedFilters((prev) => {
                const base =
                    prev.ownerKey === ownerKey &&
                    prev.scopedAssignmentId === targetAssignmentId
                        ? prev
                        : {
                              ownerKey,
                              scopedAssignmentId: targetAssignmentId,
                              ...DEFAULT_ASSIGNMENT_ROSTER_FILTERS,
                          };
                return {
                    ...base,
                    ownerKey,
                    scopedAssignmentId: targetAssignmentId,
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
        setScopedSearchInput({
            ownerKey,
            scopedAssignmentId: cleanAssignmentId,
            value: '',
        });
        setScopedFilters({
            ownerKey,
            scopedAssignmentId: cleanAssignmentId,
            ...DEFAULT_ASSIGNMENT_ROSTER_FILTERS,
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

        listAssignmentStudentRoster(
            capturedAssignmentId,
            {
                page: filters.page,
                limit: filters.limit,
                search: filters.search.trim() || undefined,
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

                if (response.assignmentId !== capturedAssignmentId) {
                    setScopedPayload({
                        ownerKey: capturedOwner,
                        requestKey: activeRequestKey,
                        scopedAssignmentId: capturedAssignmentId,
                        students: [],
                        pagination: null,
                        errorKind: 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT',
                        error: 'Security violation: Roster response assignment ID did not match the selected teaching assignment.',
                    });
                    return;
                }

                if (response.tenantId && response.tenantId.trim() !== identity.tenantId) {
                    setScopedPayload({
                        ownerKey: capturedOwner,
                        requestKey: activeRequestKey,
                        scopedAssignmentId: capturedAssignmentId,
                        students: [],
                        pagination: null,
                        errorKind: 'SECURITY_OR_CONTRACT',
                        error: 'Security violation: Roster response tenant did not match the active school.',
                    });
                    return;
                }

                if (response.teacherId && response.teacherId.trim() !== identity.teacherId) {
                    setScopedPayload({
                        ownerKey: capturedOwner,
                        requestKey: activeRequestKey,
                        scopedAssignmentId: capturedAssignmentId,
                        students: [],
                        pagination: null,
                        errorKind: 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT',
                        error: 'Security violation: Roster response teacher identity did not match your account.',
                    });
                    return;
                }

                setScopedPayload({
                    ownerKey: capturedOwner,
                    requestKey: activeRequestKey,
                    scopedAssignmentId: capturedAssignmentId,
                    students: response.items,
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

                let nextKind: AssignmentRosterErrorKind = 'REQUEST_FAILED';
                let nextError = formatTeacherPortalOperationError(
                    err,
                    'Unable to load the assignment student roster.'
                );

                if (isTeacherPortalSecurityOrContractError(err)) {
                    const message = err instanceof Error ? err.message : '';
                    const isOwnershipOrAssignmentViolation =
                        /teacher|assignment|does not belong/i.test(message);
                    nextKind = isOwnershipOrAssignmentViolation
                        ? 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT'
                        : 'SECURITY_OR_CONTRACT';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Student roster response failed tenant or teacher ownership validation.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 401) {
                    nextKind = 'AUTH_ERROR';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Authentication failed while requesting the student roster.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 403) {
                    nextKind = 'PERMISSION_DENIED';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Access Denied: You are not permitted to access this assignment roster.'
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
                            'This teaching assignment is not available or is no longer assigned to you.'
                        );
                    } else {
                        nextKind = 'BACKEND_UNAVAILABLE';
                        nextError =
                            'Assignment student roster endpoint (GET /teacher/assignments/:assignmentId/students) is awaiting backend implementation.';
                    }
                } else if (isTeacherPortalBackendUnavailableError(err)) {
                    nextKind = 'BACKEND_UNAVAILABLE';
                    nextError =
                        'Assignment student roster endpoint (GET /teacher/assignments/:assignmentId/students) is awaiting backend implementation.';
                }

                setScopedPayload({
                    ownerKey: capturedOwner,
                    requestKey: activeRequestKey,
                    scopedAssignmentId: capturedAssignmentId,
                    students: [],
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
        identity,
        isEnabled,
        ownerKey,
        user,
    ]);

    return {
        students: activePayload.students,
        pagination: activePayload.pagination,
        isLoading,
        error: activePayload.error,
        errorKind: activePayload.errorKind,
        filters,
        searchInput,
        setSearchInput,
        setPage,
        resetFilters,
        reload,
        hasRosterPermissions,
        isSchoolSessionValid,
    };
}
