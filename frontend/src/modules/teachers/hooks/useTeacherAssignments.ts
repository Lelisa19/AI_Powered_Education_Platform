import { useCallback, useEffect, useRef, useState } from 'react';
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
    createMyCourseworkAssignment,
    formatTeacherPortalOperationError,
    getMyCourseworkAssignmentById,
    isTeacherPortalBackendUnavailableError,
    isTeacherPortalSecurityOrContractError,
    listMyCourseworkAssignments,
    listMyTeachingAssignments,
    updateMyCourseworkAssignment,
} from '../services/teacher-portal-service';
import type {
    CreateTeacherCourseworkAssignmentRequest,
    TeacherAssignedCourseRecord,
    TeacherCourseworkAssignmentSummary,
    TeacherCourseworkFieldErrors,
    TeacherCourseworkStatus,
    UpdateTeacherCourseworkAssignmentRequest,
} from '../types/teacher-portal.types';
import type { TeacherPortalErrorKind } from './useTeacherDashboard';

export type TeacherCourseworkStatusFilter = 'ALL' | TeacherCourseworkStatus;

export interface TeacherCourseworkFilterState {
    page: number;
    limit: number;
    search: string;
    status: TeacherCourseworkStatusFilter;
    teacherAssignmentId: string;
}

export type TeacherCourseworkDetailErrorKind =
    | 'NONE'
    | 'BACKEND_UNAVAILABLE'
    | 'INVALID_OR_UNAUTHORIZED'
    | 'PERMISSION_DENIED'
    | 'AUTH_ERROR'
    | 'SECURITY_OR_CONTRACT'
    | 'REQUEST_FAILED';

export interface CourseworkSubmitResult {
    ok: boolean;
    assignment?: TeacherCourseworkAssignmentSummary;
    errorMessage?: string;
    isBackendUnavailable?: boolean;
    fieldErrors?: TeacherCourseworkFieldErrors;
}

export interface EditVerificationResult {
    ok: boolean;
    assignment?: TeacherCourseworkAssignmentSummary;
    errorMessage?: string;
    errorKind?: TeacherCourseworkDetailErrorKind;
}

export interface UseTeacherAssignmentsOptions {
    selectedAssignmentId?: string | null;
}

export interface UseTeacherAssignmentsResult {
    assignments: TeacherCourseworkAssignmentSummary[];
    pagination: PaginationMeta | null;
    isLoading: boolean;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
    authOrTenantError: string | null;

    // Teacher's own eligible courses/classes (when `courses.read` is held)
    teachingAssignments: TeacherAssignedCourseRecord[];
    isTeachingAssignmentsLoading: boolean;
    teachingAssignmentsError: string | null;
    isTeachingAssignmentsBackendUnavailable: boolean;

    filters: TeacherCourseworkFilterState;
    searchInput: string;
    setSearchInput: (value: string) => void;
    setStatusFilter: (status: TeacherCourseworkStatusFilter) => void;
    setTeacherAssignmentFilter: (teacherAssignmentId: string) => void;
    setPage: (page: number) => void;
    resetFilters: () => void;
    reload: () => void;

    // Selected coursework assignment detail & verified ownership before submissions/edit
    selectedAssignmentId: string | null;
    selectedAssignmentSummary: TeacherCourseworkAssignmentSummary | null;
    selectedAssignmentDetail: TeacherCourseworkAssignmentSummary | null;
    isDetailLoading: boolean;
    isDetailOwnershipVerified: boolean;
    detailError: string | null;
    detailErrorKind: TeacherCourseworkDetailErrorKind;
    retryAssignmentDetail: () => void;

    // Create / Verify & Edit mutations (strictly excluding grading)
    isSubmitting: boolean;
    isVerifyingEdit: boolean;
    submitCreateAssignment: (
        payload: CreateTeacherCourseworkAssignmentRequest
    ) => Promise<CourseworkSubmitResult>;
    verifyAssignmentForEdit: (assignmentId: string) => Promise<EditVerificationResult>;
    submitUpdateAssignment: (
        assignmentId: string,
        payload: UpdateTeacherCourseworkAssignmentRequest
    ) => Promise<CourseworkSubmitResult>;

    // Permissions
    canReadAssignments: boolean;
    canCreateAssignments: boolean;
    canUpdateAssignments: boolean;
    canReadCourses: boolean;
    isSchoolSessionValid: boolean;
    tenantId: string | null;
    schoolName: string | null;
}

export const DEFAULT_TEACHER_COURSEWORK_FILTERS: TeacherCourseworkFilterState = {
    page: 1,
    limit: 12,
    search: '',
    status: 'ALL',
    teacherAssignmentId: '',
};

const SEARCH_DEBOUNCE_MS = 250;
const TEACHING_ASSIGNMENTS_SELECTOR_LIMIT = 100;

interface ScopedDetailState {
    ownerKey: string | null;
    assignmentId: string | null;
    detail: TeacherCourseworkAssignmentSummary | null;
    isOwnershipVerified: boolean;
    error: string | null;
    errorKind: TeacherCourseworkDetailErrorKind;
}

interface ScopedListState {
    ownerKey: string | null;
    assignments: TeacherCourseworkAssignmentSummary[];
    pagination: PaginationMeta | null;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
    settledListKey: string | null;
}

interface ScopedTeachingAssignmentsState {
    ownerKey: string | null;
    items: TeacherAssignedCourseRecord[];
    error: string | null;
    isBackendUnavailable: boolean;
    settledTeachingKey: string | null;
}

interface ScopedFiltersState {
    ownerKey: string | null;
    filters: TeacherCourseworkFilterState;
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
    assignments: [],
    pagination: null,
    error: null,
    errorKind: 'NONE',
    settledListKey: null,
};

const INITIAL_TEACHING_STATE: ScopedTeachingAssignmentsState = {
    ownerKey: null,
    items: [],
    error: null,
    isBackendUnavailable: false,
    settledTeachingKey: null,
};

const INITIAL_DETAIL_STATE: ScopedDetailState = {
    ownerKey: null,
    assignmentId: null,
    detail: null,
    isOwnershipVerified: false,
    error: null,
    errorKind: 'NONE',
};

function classifyDetailFetchError(err: unknown): {
    kind: TeacherCourseworkDetailErrorKind;
    message: string;
} {
    if (isTeacherPortalSecurityOrContractError(err)) {
        return {
            kind: 'SECURITY_OR_CONTRACT',
            message: formatTeacherPortalOperationError(
                err,
                'Assignment response failed tenant or ownership validation.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 401) {
        return {
            kind: 'AUTH_ERROR',
            message: formatTeacherPortalOperationError(
                err,
                'Session authentication failed while loading assignment details.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 403) {
        return {
            kind: 'PERMISSION_DENIED',
            message: formatTeacherPortalOperationError(
                err,
                'You are not authorized to access this assignment.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 404) {
        const isExplicitMissingAssignment =
            !/cannot (get|post|put|patch|delete)/i.test(err.message) &&
            !/(route|endpoint|not implemented|unavailable)/i.test(err.message) &&
            /(not found|does not exist|unassigned|not assigned|unknown assignment)/i.test(
                err.message
            );
        if (isExplicitMissingAssignment) {
            return {
                kind: 'INVALID_OR_UNAUTHORIZED',
                message: 'This assignment was not found or does not belong to your account.',
            };
        }
        return {
            kind: 'BACKEND_UNAVAILABLE',
            message:
                'Assignment detail endpoint (GET /lms/assignments/:id) is awaiting backend implementation, or the requested assignment is unavailable.',
        };
    }

    if (isTeacherPortalBackendUnavailableError(err)) {
        return {
            kind: 'BACKEND_UNAVAILABLE',
            message:
                'Assignment detail endpoint (GET /lms/assignments/:id) is awaiting backend implementation.',
        };
    }

    return {
        kind: 'REQUEST_FAILED',
        message: formatTeacherPortalOperationError(err, 'Unable to load assignment details.'),
    };
}

function mapCourseworkSubmitFieldErrors(err: ApiError): TeacherCourseworkFieldErrors | undefined {
    if (!err.validationErrors) return undefined;

    const mapped = mapBackendTeacherPortalFieldErrors(err.validationErrors, [
        'teacherAssignmentId',
        'title',
        'description',
        'status',
        'maxScore',
        'dueDateLocal',
    ]);

    const dueAtError = err.validationErrors.dueAt;
    if (!mapped.dueDateLocal && Array.isArray(dueAtError) && typeof dueAtError[0] === 'string') {
        mapped.dueDateLocal = dueAtError[0];
    }

    return Object.keys(mapped).length > 0 ? mapped : undefined;
}

export function useTeacherAssignments(
    options: UseTeacherAssignmentsOptions = {}
): UseTeacherAssignmentsResult {
    const cleanSelectedAssignmentId = options.selectedAssignmentId?.trim() || null;

    const { user, isAuthenticated } = useAuth();
    const { tenantId, schoolName, classification } = useTenantContext();
    const { hasPermission, hasAllPermissions, hasRole } = usePermissions();

    const isTeacherRole = hasRole('TEACHER');
    const canReadAssignments = hasAllPermissions([...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSIGNMENTS]);
    const canCreateAssignments = hasPermission(PERMISSIONS.ASSIGNMENTS.CREATE);
    const canUpdateAssignments = hasPermission(PERMISSIONS.ASSIGNMENTS.UPDATE);
    const canReadCourses = hasPermission(PERMISSIONS.COURSES.READ);

    const { identity, isSchoolSessionValid, authOrTenantError } = deriveTeacherPortalSession(
        user,
        tenantId,
        classification,
        isTeacherRole,
        isAuthenticated,
        {
            unauthenticated: 'An authenticated school teacher session is required.',
            invalidAccountOrRole:
                'Access Denied: Only SCHOOL TEACHER accounts can access assignments.',
            missingTenant: 'Verified school tenant context is required to manage assignments.',
            mismatchedTenant:
                'Tenant validation failed: Session tenant does not match the active school.',
        }
    );

    const verifiedTenantId = identity?.tenantId ?? null;
    const verifiedTeacherId = identity?.teacherId ?? null;
    const activeIdentityKey = identity?.identityKey ?? null;

    const listOwnerKey = deriveTeacherOwnerKey(
        identity,
        canReadAssignments,
        SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSIGNMENTS.join('+')
    );
    const teachingOwnerKey = deriveTeacherOwnerKey(
        identity,
        canReadAssignments && canReadCourses,
        `${SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSIGNMENTS.join('+')}+${PERMISSIONS.COURSES.READ}`
    );
    const createOwnerKey = deriveTeacherOwnerKey(
        identity,
        canCreateAssignments,
        PERMISSIONS.ASSIGNMENTS.CREATE
    );
    const updateOwnerKey = deriveTeacherOwnerKey(
        identity,
        canUpdateAssignments,
        PERMISSIONS.ASSIGNMENTS.UPDATE
    );

    const [filtersState, setFiltersState] = useState<ScopedFiltersState>({
        ownerKey: null,
        filters: DEFAULT_TEACHER_COURSEWORK_FILTERS,
    });
    const [searchInputState, setSearchInputState] = useState<ScopedSearchInputState>({
        ownerKey: null,
        value: '',
    });

    const [listState, setListState] = useState<ScopedListState>(INITIAL_LIST_STATE);
    const [listReloadCounter, setListReloadCounter] = useState<number>(0);

    const [teachingState, setTeachingState] =
        useState<ScopedTeachingAssignmentsState>(INITIAL_TEACHING_STATE);

    const [detailState, setDetailState] = useState<ScopedDetailState>(INITIAL_DETAIL_STATE);
    const [settledDetailKey, setSettledDetailKey] = useState<string | null>(null);
    const [detailReloadCounter, setDetailReloadCounter] = useState<number>(0);

    const [submitUiState, setSubmitUiState] = useState<ScopedActionActiveState>({
        ownerKey: null,
        active: false,
    });
    const [verifyEditUiState, setVerifyEditUiState] = useState<ScopedActionActiveState>({
        ownerKey: null,
        active: false,
    });

    const listRequestVersionRef = useRef<number>(0);
    const teachingRequestVersionRef = useRef<number>(0);
    const detailRequestVersionRef = useRef<number>(0);
    const activeIdentityRef = useRef<string | null>(activeIdentityKey);
    const activeListOwnerRef = useRef<string | null>(listOwnerKey);
    const activeTeachingOwnerRef = useRef<string | null>(teachingOwnerKey);
    const activeCreateOwnerRef = useRef<string | null>(createOwnerKey);
    const activeUpdateOwnerRef = useRef<string | null>(updateOwnerKey);
    const inFlightSubmitIdentityRef = useRef<string | null>(null);
    const searchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const editAbortControllerRef = useRef<AbortController | null>(null);

    const filters =
        listOwnerKey && filtersState.ownerKey === listOwnerKey
            ? filtersState.filters
            : DEFAULT_TEACHER_COURSEWORK_FILTERS;

    const searchInput =
        listOwnerKey && searchInputState.ownerKey === listOwnerKey
            ? searchInputState.value
            : '';

    const isListOwned = Boolean(listOwnerKey && listState.ownerKey === listOwnerKey);
    const assignments = isListOwned ? listState.assignments : [];
    const pagination = isListOwned ? listState.pagination : null;
    const error = isListOwned ? listState.error : null;
    const errorKind = isListOwned ? listState.errorKind : 'NONE';
    const settledListKey = isListOwned ? listState.settledListKey : null;

    const isTeachingOwned = Boolean(teachingOwnerKey && teachingState.ownerKey === teachingOwnerKey);
    const teachingAssignments = isTeachingOwned ? teachingState.items : [];
    const teachingAssignmentsError = isTeachingOwned ? teachingState.error : null;
    const isTeachingAssignmentsBackendUnavailable = isTeachingOwned
        ? teachingState.isBackendUnavailable
        : false;
    const settledTeachingKey = isTeachingOwned ? teachingState.settledTeachingKey : null;

    const currentListKey = listOwnerKey
        ? `teacher-lms-assignments:${listOwnerKey}:${listReloadCounter}:${filters.page}:${filters.limit}:${filters.status}:${filters.teacherAssignmentId}:${filters.search}`
        : 'teacher-lms-assignments:disabled';

    const isLoading = Boolean(listOwnerKey && settledListKey !== currentListKey);

    const currentTeachingKey = teachingOwnerKey
        ? `teacher-own-assignments-select:${teachingOwnerKey}:${listReloadCounter}`
        : 'teacher-own-assignments-select:disabled';

    const isTeachingAssignmentsLoading = Boolean(
        teachingOwnerKey && settledTeachingKey !== currentTeachingKey
    );

    const currentDetailKey =
        listOwnerKey && cleanSelectedAssignmentId
            ? `teacher-lms-detail:${listOwnerKey}:${cleanSelectedAssignmentId}:${canReadCourses}:${detailReloadCounter}`
            : 'teacher-lms-detail:disabled';

    const isDetailOwned = Boolean(
        listOwnerKey &&
            cleanSelectedAssignmentId &&
            detailState.ownerKey === listOwnerKey &&
            detailState.assignmentId === cleanSelectedAssignmentId
    );
    const isDetailLoading = Boolean(
        listOwnerKey &&
            cleanSelectedAssignmentId &&
            (!isDetailOwned || settledDetailKey !== currentDetailKey)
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
                        prev.ownerKey === activeIdentityKey ? { ownerKey: null, active: false } : prev
                    );
                });
            }
        };
    }, [activeIdentityKey]);

    useEffect(() => {
        activeListOwnerRef.current = listOwnerKey;
        return () => {
            if (activeListOwnerRef.current === listOwnerKey) {
                activeListOwnerRef.current = null;
            }
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
                searchDebounceTimerRef.current = null;
            }
            listRequestVersionRef.current += 1;
            detailRequestVersionRef.current += 1;
            if (listOwnerKey) {
                queueMicrotask(() => {
                    setListState((prev) =>
                        prev.ownerKey === listOwnerKey ? INITIAL_LIST_STATE : prev
                    );
                    setDetailState((prev) =>
                        prev.ownerKey === listOwnerKey ? INITIAL_DETAIL_STATE : prev
                    );
                    setFiltersState((prev) =>
                        prev.ownerKey === listOwnerKey
                            ? { ownerKey: null, filters: DEFAULT_TEACHER_COURSEWORK_FILTERS }
                            : prev
                    );
                    setSearchInputState((prev) =>
                        prev.ownerKey === listOwnerKey ? { ownerKey: null, value: '' } : prev
                    );
                });
            }
        };
    }, [listOwnerKey]);

    useEffect(() => {
        activeTeachingOwnerRef.current = teachingOwnerKey;
        return () => {
            if (activeTeachingOwnerRef.current === teachingOwnerKey) {
                activeTeachingOwnerRef.current = null;
            }
            teachingRequestVersionRef.current += 1;
            if (teachingOwnerKey) {
                queueMicrotask(() => {
                    setTeachingState((prev) =>
                        prev.ownerKey === teachingOwnerKey ? INITIAL_TEACHING_STATE : prev
                    );
                });
            }
        };
    }, [teachingOwnerKey]);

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
            editAbortControllerRef.current?.abort();
            editAbortControllerRef.current = null;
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
        return () => {
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
            }
            editAbortControllerRef.current?.abort();
        };
    }, []);

    const setSearchInput = useCallback(
        (value: string) => {
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
                searchDebounceTimerRef.current = null;
            }
            if (!listOwnerKey) return;

            const capturedOwnerKey = listOwnerKey;
            setSearchInputState({ ownerKey: capturedOwnerKey, value });
            searchDebounceTimerRef.current = setTimeout(() => {
                searchDebounceTimerRef.current = null;
                if (activeListOwnerRef.current !== capturedOwnerKey) return;
                setFiltersState((prev) => {
                    const base =
                        prev.ownerKey === capturedOwnerKey
                            ? prev.filters
                            : DEFAULT_TEACHER_COURSEWORK_FILTERS;
                    if (prev.ownerKey === capturedOwnerKey && base.search === value && base.page === 1) {
                        return prev;
                    }
                    return {
                        ownerKey: capturedOwnerKey,
                        filters: { ...base, search: value, page: 1 },
                    };
                });
            }, SEARCH_DEBOUNCE_MS);
        },
        [listOwnerKey]
    );

    const setStatusFilter = useCallback(
        (status: TeacherCourseworkStatusFilter) => {
            if (!listOwnerKey) return;
            const capturedOwnerKey = listOwnerKey;
            setFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey
                        ? prev.filters
                        : DEFAULT_TEACHER_COURSEWORK_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: {
                        ...base,
                        status,
                        page: 1,
                    },
                };
            });
        },
        [listOwnerKey]
    );

    const setTeacherAssignmentFilter = useCallback(
        (teacherAssignmentId: string) => {
            if (!listOwnerKey) return;
            const capturedOwnerKey = listOwnerKey;
            setFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey
                        ? prev.filters
                        : DEFAULT_TEACHER_COURSEWORK_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: {
                        ...base,
                        teacherAssignmentId,
                        page: 1,
                    },
                };
            });
        },
        [listOwnerKey]
    );

    const setPage = useCallback(
        (page: number) => {
            if (!listOwnerKey) return;
            const capturedOwnerKey = listOwnerKey;
            setFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey
                        ? prev.filters
                        : DEFAULT_TEACHER_COURSEWORK_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: {
                        ...base,
                        page: Math.max(1, page),
                    },
                };
            });
        },
        [listOwnerKey]
    );

    const resetFilters = useCallback(() => {
        if (searchDebounceTimerRef.current !== null) {
            clearTimeout(searchDebounceTimerRef.current);
            searchDebounceTimerRef.current = null;
        }
        if (!listOwnerKey) return;
        setSearchInputState({ ownerKey: listOwnerKey, value: '' });
        setFiltersState({ ownerKey: listOwnerKey, filters: DEFAULT_TEACHER_COURSEWORK_FILTERS });
    }, [listOwnerKey]);

    const reload = useCallback(() => {
        if (!listOwnerKey) return;
        setListReloadCounter((prev) => prev + 1);
    }, [listOwnerKey]);

    const retryAssignmentDetail = useCallback(() => {
        if (!listOwnerKey || !cleanSelectedAssignmentId) return;
        setDetailReloadCounter((prev) => prev + 1);
    }, [cleanSelectedAssignmentId, listOwnerKey]);

    // 1. Fetch Teacher's Coursework Assignment Directory (`GET /lms/assignments`)
    useEffect(() => {
        if (!listOwnerKey || !verifiedTenantId || !verifiedTeacherId) {
            return;
        }

        const capturedOwnerKey = listOwnerKey;
        const currentVersion = ++listRequestVersionRef.current;
        const abortController = new AbortController();
        const cycleKey = `teacher-lms-assignments:${capturedOwnerKey}:${listReloadCounter}:${filters.page}:${filters.limit}:${filters.status}:${filters.teacherAssignmentId}:${filters.search}`;

        listMyCourseworkAssignments(
            {
                page: filters.page,
                limit: filters.limit,
                search: filters.search.trim() || undefined,
                status: filters.status === 'ALL' ? undefined : filters.status,
                teacherAssignmentId: filters.teacherAssignmentId.trim() || undefined,
            },
            verifiedTenantId,
            user,
            abortController.signal
        )
            .then((response) => {
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeListOwnerRef.current,
                        capturedOwnerKey,
                        listRequestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setListState({
                    ownerKey: capturedOwnerKey,
                    assignments: response.items,
                    pagination: response.pagination ?? null,
                    error: null,
                    errorKind: 'NONE',
                    settledListKey: cycleKey,
                });
            })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeListOwnerRef.current,
                        capturedOwnerKey,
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
                    'Unable to load coursework assignments.'
                );

                if (isTeacherPortalSecurityOrContractError(err)) {
                    nextKind = 'SECURITY_OR_CONTRACT';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Assignments response failed tenant or teacher ownership validation.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 401) {
                    nextKind = 'AUTH_ERROR';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Authentication failed while loading assignments.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 403) {
                    nextKind = 'PERMISSION_DENIED';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Access Denied: assignments.read permission is required to view assignments.'
                    );
                } else if (isTeacherPortalBackendUnavailableError(err)) {
                    nextKind = 'BACKEND_UNAVAILABLE';
                    nextError =
                        'Coursework assignments endpoint (GET /lms/assignments) is awaiting backend implementation.';
                }

                setListState({
                    ownerKey: capturedOwnerKey,
                    assignments: [],
                    pagination: null,
                    error: nextError,
                    errorKind: nextKind,
                    settledListKey: cycleKey,
                });
            });

        return () => {
            abortController.abort();
        };
    }, [
        filters.limit,
        filters.page,
        filters.search,
        filters.status,
        filters.teacherAssignmentId,
        listOwnerKey,
        listReloadCounter,
        user,
        verifiedTeacherId,
        verifiedTenantId,
    ]);

    // 2. Fetch Teacher's Own Teaching Assignments (`GET /teacher/assignments`) when `courses.read` is granted
    useEffect(() => {
        if (!teachingOwnerKey || !verifiedTenantId || !verifiedTeacherId) {
            return;
        }

        const capturedOwnerKey = teachingOwnerKey;
        const currentVersion = ++teachingRequestVersionRef.current;
        const abortController = new AbortController();
        const cycleKey = `teacher-own-assignments-select:${capturedOwnerKey}:${listReloadCounter}`;

        listMyTeachingAssignments(
            { page: 1, limit: TEACHING_ASSIGNMENTS_SELECTOR_LIMIT },
            verifiedTenantId,
            user,
            abortController.signal
        )
            .then((response) => {
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeTeachingOwnerRef.current,
                        capturedOwnerKey,
                        teachingRequestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setTeachingState({
                    ownerKey: capturedOwnerKey,
                    items: response.items,
                    error: null,
                    isBackendUnavailable: false,
                    settledTeachingKey: cycleKey,
                });
            })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeTeachingOwnerRef.current,
                        capturedOwnerKey,
                        teachingRequestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                if (isTeacherPortalBackendUnavailableError(err)) {
                    setTeachingState({
                        ownerKey: capturedOwnerKey,
                        items: [],
                        error: 'Teaching assignments endpoint (GET /teacher/assignments) is awaiting backend implementation.',
                        isBackendUnavailable: true,
                        settledTeachingKey: cycleKey,
                    });
                } else {
                    setTeachingState({
                        ownerKey: capturedOwnerKey,
                        items: [],
                        error: formatTeacherPortalOperationError(
                            err,
                            'Unable to load your teaching assignments.'
                        ),
                        isBackendUnavailable: false,
                        settledTeachingKey: cycleKey,
                    });
                }
            });

        return () => {
            abortController.abort();
        };
    }, [listReloadCounter, teachingOwnerKey, user, verifiedTeacherId, verifiedTenantId]);

    // 3. Verify Selected Coursework Assignment Detail & Authoritative Ownership BEFORE allowing Submissions / Edit
    useEffect(() => {
        if (!listOwnerKey || !cleanSelectedAssignmentId || !verifiedTenantId || !verifiedTeacherId) {
            return;
        }

        const capturedOwnerKey = listOwnerKey;
        const capturedAssignmentId = cleanSelectedAssignmentId;
        const currentVersion = ++detailRequestVersionRef.current;
        const abortController = new AbortController();
        const cycleKey = `teacher-lms-detail:${capturedOwnerKey}:${capturedAssignmentId}:${canReadCourses}:${detailReloadCounter}`;

        getMyCourseworkAssignmentById(
            capturedAssignmentId,
            verifiedTenantId,
            user,
            abortController.signal
        )
            .then((record) => {
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeListOwnerRef.current,
                        capturedOwnerKey,
                        detailRequestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setDetailState({
                    ownerKey: capturedOwnerKey,
                    assignmentId: capturedAssignmentId,
                    detail: record,
                    isOwnershipVerified: true,
                    error: null,
                    errorKind: 'NONE',
                });
                setSettledDetailKey(cycleKey);
            })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeListOwnerRef.current,
                        capturedOwnerKey,
                        detailRequestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                const classified = classifyDetailFetchError(err);
                setDetailState({
                    ownerKey: capturedOwnerKey,
                    assignmentId: capturedAssignmentId,
                    detail: null,
                    isOwnershipVerified: false,
                    error: classified.message,
                    errorKind: classified.kind,
                });
                setSettledDetailKey(cycleKey);
            });

        return () => {
            abortController.abort();
        };
    }, [
        canReadCourses,
        cleanSelectedAssignmentId,
        detailReloadCounter,
        listOwnerKey,
        user,
        verifiedTeacherId,
        verifiedTenantId,
    ]);

    const submitCreateAssignment = useCallback(
        async (
            payload: CreateTeacherCourseworkAssignmentRequest
        ): Promise<CourseworkSubmitResult> => {
            if (!createOwnerKey || !activeIdentityKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorMessage: 'You do not have permission to create assignments.',
                };
            }

            if (inFlightSubmitIdentityRef.current === activeIdentityKey) {
                return { ok: false, errorMessage: 'Submission is already in progress.' };
            }

            const capturedIdentityKey = activeIdentityKey;
            const capturedCreateOwnerKey = createOwnerKey;
            const capturedListOwnerKey = listOwnerKey;

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitUiState({ ownerKey: capturedIdentityKey, active: true });

            try {
                const response = await createMyCourseworkAssignment(
                    payload,
                    verifiedTenantId,
                    user
                );
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeCreateOwnerRef.current !== capturedCreateOwnerKey
                ) {
                    return {
                        ok: false,
                        errorMessage: 'Session or permission changed while creating assignment.',
                    };
                }
                if (capturedListOwnerKey && activeListOwnerRef.current === capturedListOwnerKey) {
                    setListReloadCounter((prev) => prev + 1);
                }
                return {
                    ok: true,
                    assignment: response.assignment,
                };
            } catch (err: unknown) {
                if (err instanceof ApiError && err.isCancellation) {
                    return { ok: false, errorMessage: 'Request was cancelled.' };
                }

                const fieldErrors =
                    err instanceof ApiError ? mapCourseworkSubmitFieldErrors(err) : undefined;

                if (isTeacherPortalBackendUnavailableError(err)) {
                    return {
                        ok: false,
                        isBackendUnavailable: true,
                        errorMessage:
                            'Create assignment endpoint (POST /lms/assignments) is awaiting backend implementation.',
                    };
                }

                return {
                    ok: false,
                    errorMessage: formatTeacherPortalOperationError(
                        err,
                        'Unable to create assignment.'
                    ),
                    fieldErrors,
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
        [activeIdentityKey, createOwnerKey, listOwnerKey, user, verifiedTenantId]
    );

    const verifyAssignmentForEdit = useCallback(
        async (assignmentId: string): Promise<EditVerificationResult> => {
            const cleanId = assignmentId.trim();
            if (!cleanId) {
                return {
                    ok: false,
                    errorKind: 'INVALID_OR_UNAUTHORIZED',
                    errorMessage: 'Assignment identifier is required.',
                };
            }

            if (!updateOwnerKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorKind: 'PERMISSION_DENIED',
                    errorMessage:
                        'Access Denied: assignments.update permission is required to edit assignments.',
                };
            }

            const capturedUpdateOwnerKey = updateOwnerKey;
            editAbortControllerRef.current?.abort();
            const controller = new AbortController();
            editAbortControllerRef.current = controller;
            setVerifyEditUiState({ ownerKey: capturedUpdateOwnerKey, active: true });

            try {
                const verifiedRecord = await getMyCourseworkAssignmentById(
                    cleanId,
                    verifiedTenantId,
                    user,
                    controller.signal
                );

                if (
                    controller.signal.aborted ||
                    activeUpdateOwnerRef.current !== capturedUpdateOwnerKey
                ) {
                    return {
                        ok: false,
                        errorKind: 'REQUEST_FAILED',
                        errorMessage: 'Assignment verification cancelled.',
                    };
                }

                return {
                    ok: true,
                    assignment: verifiedRecord,
                };
            } catch (err: unknown) {
                if (err instanceof ApiError && err.isCancellation) {
                    return {
                        ok: false,
                        errorKind: 'REQUEST_FAILED',
                        errorMessage: 'Assignment verification cancelled.',
                    };
                }
                const classified = classifyDetailFetchError(err);
                return {
                    ok: false,
                    errorKind: classified.kind,
                    errorMessage: classified.message,
                };
            } finally {
                if (editAbortControllerRef.current === controller) {
                    editAbortControllerRef.current = null;
                    setVerifyEditUiState((prev) =>
                        prev.ownerKey === capturedUpdateOwnerKey
                            ? { ownerKey: capturedUpdateOwnerKey, active: false }
                            : prev
                    );
                }
            }
        },
        [updateOwnerKey, user, verifiedTenantId]
    );

    const submitUpdateAssignment = useCallback(
        async (
            assignmentId: string,
            payload: UpdateTeacherCourseworkAssignmentRequest
        ): Promise<CourseworkSubmitResult> => {
            if (!updateOwnerKey || !activeIdentityKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorMessage: 'You do not have permission to update assignments.',
                };
            }

            if (inFlightSubmitIdentityRef.current === activeIdentityKey) {
                return { ok: false, errorMessage: 'Update is already in progress.' };
            }

            const capturedIdentityKey = activeIdentityKey;
            const capturedUpdateOwnerKey = updateOwnerKey;
            const capturedListOwnerKey = listOwnerKey;
            const capturedSelectedId = cleanSelectedAssignmentId;

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitUiState({ ownerKey: capturedIdentityKey, active: true });

            try {
                const response = await updateMyCourseworkAssignment(
                    assignmentId,
                    payload,
                    verifiedTenantId,
                    user
                );
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeUpdateOwnerRef.current !== capturedUpdateOwnerKey
                ) {
                    return {
                        ok: false,
                        errorMessage: 'Session or permission changed while updating assignment.',
                    };
                }
                if (capturedListOwnerKey && activeListOwnerRef.current === capturedListOwnerKey) {
                    setListReloadCounter((prev) => prev + 1);
                    if (capturedSelectedId === assignmentId.trim()) {
                        setDetailReloadCounter((prev) => prev + 1);
                    }
                }
                return {
                    ok: true,
                    assignment: response.assignment,
                };
            } catch (err: unknown) {
                if (err instanceof ApiError && err.isCancellation) {
                    return { ok: false, errorMessage: 'Update request was cancelled.' };
                }

                const fieldErrors =
                    err instanceof ApiError ? mapCourseworkSubmitFieldErrors(err) : undefined;

                if (isTeacherPortalBackendUnavailableError(err)) {
                    return {
                        ok: false,
                        isBackendUnavailable: true,
                        errorMessage:
                            'Update assignment endpoint (PATCH /lms/assignments/:id) is awaiting backend implementation.',
                    };
                }

                return {
                    ok: false,
                    errorMessage: formatTeacherPortalOperationError(
                        err,
                        'Unable to save assignment changes.'
                    ),
                    fieldErrors,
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
            cleanSelectedAssignmentId,
            listOwnerKey,
            updateOwnerKey,
            user,
            verifiedTenantId,
        ]
    );

    const scopedDetail = isDetailOwned ? detailState : null;

    const selectedAssignmentSummary =
        cleanSelectedAssignmentId && listOwnerKey
            ? (assignments.find((item) => item.id === cleanSelectedAssignmentId) ??
              scopedDetail?.detail ??
              null)
            : null;

    return {
        assignments,
        pagination,
        isLoading,
        error,
        errorKind,
        authOrTenantError,
        teachingAssignments,
        isTeachingAssignmentsLoading,
        teachingAssignmentsError,
        isTeachingAssignmentsBackendUnavailable,
        filters,
        searchInput,
        setSearchInput,
        setStatusFilter,
        setTeacherAssignmentFilter,
        setPage,
        resetFilters,
        reload,
        selectedAssignmentId: listOwnerKey ? cleanSelectedAssignmentId : null,
        selectedAssignmentSummary,
        selectedAssignmentDetail: listOwnerKey ? (scopedDetail?.detail ?? null) : null,
        isDetailLoading,
        isDetailOwnershipVerified: Boolean(listOwnerKey && scopedDetail?.isOwnershipVerified),
        detailError: listOwnerKey ? (scopedDetail?.error ?? null) : null,
        detailErrorKind: listOwnerKey ? (scopedDetail?.errorKind ?? 'NONE') : 'NONE',
        retryAssignmentDetail,
        isSubmitting,
        isVerifyingEdit,
        submitCreateAssignment,
        verifyAssignmentForEdit,
        submitUpdateAssignment,
        canReadAssignments,
        canCreateAssignments,
        canUpdateAssignments,
        canReadCourses,
        isSchoolSessionValid,
        tenantId: verifiedTenantId,
        schoolName: isSchoolSessionValid ? (schoolName ?? null) : null,
    };
}
