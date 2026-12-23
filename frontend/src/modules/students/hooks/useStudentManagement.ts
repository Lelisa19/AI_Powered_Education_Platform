import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { PERMISSIONS } from '../../../constants/permissions';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import type { AuthenticatedUser } from '../../../types/auth';
import {
    deriveSchoolOwnerKey,
    deriveVerifiedSchoolOwnerIdentity,
    shouldCommitScopedOwnerResponse,
} from '../../../utils/school-owner-scope';
import {
    evaluateRegistrationDecisionEligibility,
    evaluateStudentStatusToggleEligibility,
    toStudentProfileFormValues,
    validateStudentActionReason,
} from '../schemas/student-management-schema';
import {
    createStudent,
    formatStudentOperationError,
    getStudentById,
    isStudentBackendUnavailableError,
    listStudents,
    submitStudentRegistrationDecision,
    updateStudentAccountStatus,
    updateStudentProfile,
} from '../services/student-management-service';
import type {
    CreateStudentRequest,
    StudentAccountStatusFilter,
    StudentDetailRecord,
    StudentDirectoryItem,
    StudentProfileFormValues,
    UpdateStudentProfileRequest,
} from '../types/student-management.types';

export interface StudentManagementPermissions {
    canReadStudents: boolean;
    canCreateStudents: boolean;
    canUpdateStudents: boolean;
    canApproveStudents: boolean;
    canDisableStudents: boolean;
}

export interface StudentFetchError {
    message: string;
    isBackendUnavailable: boolean;
}

export interface StudentSubmitOutcome {
    ok: boolean;
    errorMessage: string | null;
    isBackendUnavailable: boolean;
    error: unknown;
}

export interface StudentDirectoryQueryState {
    page: number;
    limit: number;
    search: string;
    status: StudentAccountStatusFilter;
}

export interface StudentApprovalsQueryState {
    page: number;
    limit: number;
    search: string;
}

const DEFAULT_DIRECTORY_QUERY: StudentDirectoryQueryState = {
    page: 1,
    limit: 10,
    search: '',
    status: 'ALL',
};

const DEFAULT_APPROVALS_QUERY: StudentApprovalsQueryState = {
    page: 1,
    limit: 10,
    search: '',
};

interface ScopedQueryState<T> {
    ownerKey: string | null;
    query: T;
}

interface ScopedStudentListState {
    ownerKey: string | null;
    requestKey: string | null;
    items: StudentDirectoryItem[];
    pagination: PaginationMeta | null;
    error: StudentFetchError | null;
}

interface ScopedStudentDetailState {
    ownerKey: string | null;
    selectedSummary: StudentDirectoryItem | null;
    detailRecord: StudentDetailRecord | null;
    hasVerifiedProfile: boolean;
    isLoadingDetail: boolean;
    detailError: StudentFetchError | null;
}

interface ScopedStudentActionState {
    ownerKey: string | null;
    isMutating: boolean;
    pageNotice: string | null;
    pageError: StudentFetchError | null;
}

const EMPTY_LIST_ITEMS: StudentDirectoryItem[] = [];

const EMPTY_LIST_STATE: ScopedStudentListState = {
    ownerKey: null,
    requestKey: null,
    items: EMPTY_LIST_ITEMS,
    pagination: null,
    error: null,
};

const EMPTY_DETAIL_STATE: ScopedStudentDetailState = {
    ownerKey: null,
    selectedSummary: null,
    detailRecord: null,
    hasVerifiedProfile: false,
    isLoadingDetail: false,
    detailError: null,
};

const EMPTY_ACTION_STATE: ScopedStudentActionState = {
    ownerKey: null,
    isMutating: false,
    pageNotice: null,
    pageError: null,
};

function isAbortOrCancellation(error: unknown, signal: AbortSignal): boolean {
    return (
        signal.aborted ||
        (error instanceof ApiError && error.isCancellation) ||
        (error as { name?: string } | null)?.name === 'AbortError'
    );
}

function toFetchError(error: unknown, fallback: string): StudentFetchError {
    return {
        message: formatStudentOperationError(error, fallback),
        isBackendUnavailable: isStudentBackendUnavailableError(error),
    };
}

export function useStudentManagement(options: {
    actor: AuthenticatedUser | null;
    tenantId: string | null;
    enabled: boolean;
    permissions: StudentManagementPermissions;
}) {
    const { actor, tenantId, enabled, permissions } = options;
    const { classification } = useTenantContext();

    const identity = useMemo(
        () => deriveVerifiedSchoolOwnerIdentity(actor, tenantId, classification),
        [actor, tenantId, classification]
    );

    const verifiedTenantId = identity?.tenantId ?? null;
    const canAccessApprovalsQueue =
        permissions.canReadStudents || permissions.canApproveStudents;

    const sessionOwnerKey = deriveSchoolOwnerKey(identity, enabled, 'students.session');
    const directoryOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && permissions.canReadStudents,
        'students.directory'
    );
    const approvalsOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && canAccessApprovalsQueue,
        'students.approvals'
    );
    const detailPermissionScope = [
        permissions.canReadStudents ? 'students.read' : '',
        permissions.canApproveStudents ? 'students.approve' : '',
    ]
        .filter(Boolean)
        .join('|');
    const detailOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && canAccessApprovalsQueue,
        `students.detail:${detailPermissionScope}`
    );

    const [directoryQueryState, setDirectoryQueryState] = useState<
        ScopedQueryState<StudentDirectoryQueryState>
    >({
        ownerKey: null,
        query: DEFAULT_DIRECTORY_QUERY,
    });
    const [approvalsQueryState, setApprovalsQueryState] = useState<
        ScopedQueryState<StudentApprovalsQueryState>
    >({
        ownerKey: null,
        query: DEFAULT_APPROVALS_QUERY,
    });
    const [reloadCounter, setReloadCounter] = useState(0);

    // Full Directory State (`students.read`)
    const [directoryState, setDirectoryState] =
        useState<ScopedStudentListState>(EMPTY_LIST_STATE);

    // Pending Registration Approval Queue (`students.read` or `students.approve`)
    const [approvalsState, setApprovalsState] =
        useState<ScopedStudentListState>(EMPTY_LIST_STATE);

    // Selected Detail Inspection & Profile State
    const [detailState, setDetailState] =
        useState<ScopedStudentDetailState>(EMPTY_DETAIL_STATE);

    // Mutations
    const [actionState, setActionState] =
        useState<ScopedStudentActionState>(EMPTY_ACTION_STATE);

    const sessionVersionRef = useRef(0);
    const directoryVersionRef = useRef(0);
    const approvalsVersionRef = useRef(0);
    const detailAbortRef = useRef<AbortController | null>(null);
    const detailSeqRef = useRef(0);
    const activeSessionOwnerRef = useRef<string | null>(null);
    const activeDirectoryOwnerRef = useRef<string | null>(null);
    const activeApprovalsOwnerRef = useRef<string | null>(null);
    const activeDetailOwnerRef = useRef<string | null>(null);
    const inFlightMutationOwnerRef = useRef<string | null>(null);

    const directoryQuery =
        directoryOwnerKey && directoryQueryState.ownerKey === directoryOwnerKey
            ? directoryQueryState.query
            : DEFAULT_DIRECTORY_QUERY;

    const approvalsQuery =
        approvalsOwnerKey && approvalsQueryState.ownerKey === approvalsOwnerKey
            ? approvalsQueryState.query
            : DEFAULT_APPROVALS_QUERY;

    const setDirectoryQuery = useCallback<Dispatch<SetStateAction<StudentDirectoryQueryState>>>(
        (updater) => {
            if (!directoryOwnerKey) return;
            const capturedOwner = directoryOwnerKey;
            setDirectoryQueryState((prev) => {
                const base =
                    prev.ownerKey === capturedOwner ? prev.query : DEFAULT_DIRECTORY_QUERY;
                const nextQuery = typeof updater === 'function' ? updater(base) : updater;
                return { ownerKey: capturedOwner, query: nextQuery };
            });
        },
        [directoryOwnerKey]
    );

    const setApprovalsQuery = useCallback<Dispatch<SetStateAction<StudentApprovalsQueryState>>>(
        (updater) => {
            if (!approvalsOwnerKey) return;
            const capturedOwner = approvalsOwnerKey;
            setApprovalsQueryState((prev) => {
                const base =
                    prev.ownerKey === capturedOwner ? prev.query : DEFAULT_APPROVALS_QUERY;
                const nextQuery = typeof updater === 'function' ? updater(base) : updater;
                return { ownerKey: capturedOwner, query: nextQuery };
            });
        },
        [approvalsOwnerKey]
    );

    useEffect(() => {
        activeSessionOwnerRef.current = sessionOwnerKey;
        return () => {
            if (activeSessionOwnerRef.current === sessionOwnerKey) {
                activeSessionOwnerRef.current = null;
            }
            sessionVersionRef.current += 1;
            if (sessionOwnerKey && inFlightMutationOwnerRef.current === sessionOwnerKey) {
                inFlightMutationOwnerRef.current = null;
            }
            if (sessionOwnerKey) {
                queueMicrotask(() => {
                    setActionState((prev) =>
                        prev.ownerKey === sessionOwnerKey ? EMPTY_ACTION_STATE : prev
                    );
                });
            }
        };
    }, [sessionOwnerKey]);

    useEffect(() => {
        activeDirectoryOwnerRef.current = directoryOwnerKey;
        return () => {
            if (activeDirectoryOwnerRef.current === directoryOwnerKey) {
                activeDirectoryOwnerRef.current = null;
            }
            directoryVersionRef.current += 1;
            if (directoryOwnerKey) {
                queueMicrotask(() => {
                    setDirectoryState((prev) =>
                        prev.ownerKey === directoryOwnerKey ? EMPTY_LIST_STATE : prev
                    );
                    setDirectoryQueryState((prev) =>
                        prev.ownerKey === directoryOwnerKey
                            ? { ownerKey: null, query: DEFAULT_DIRECTORY_QUERY }
                            : prev
                    );
                });
            }
        };
    }, [directoryOwnerKey]);

    useEffect(() => {
        activeApprovalsOwnerRef.current = approvalsOwnerKey;
        return () => {
            if (activeApprovalsOwnerRef.current === approvalsOwnerKey) {
                activeApprovalsOwnerRef.current = null;
            }
            approvalsVersionRef.current += 1;
            if (approvalsOwnerKey) {
                queueMicrotask(() => {
                    setApprovalsState((prev) =>
                        prev.ownerKey === approvalsOwnerKey ? EMPTY_LIST_STATE : prev
                    );
                    setApprovalsQueryState((prev) =>
                        prev.ownerKey === approvalsOwnerKey
                            ? { ownerKey: null, query: DEFAULT_APPROVALS_QUERY }
                            : prev
                    );
                });
            }
        };
    }, [approvalsOwnerKey]);

    useEffect(() => {
        activeDetailOwnerRef.current = detailOwnerKey;
        return () => {
            if (activeDetailOwnerRef.current === detailOwnerKey) {
                activeDetailOwnerRef.current = null;
            }
            detailAbortRef.current?.abort();
            detailAbortRef.current = null;
            detailSeqRef.current += 1;
            if (detailOwnerKey) {
                queueMicrotask(() => {
                    setDetailState((prev) =>
                        prev.ownerKey === detailOwnerKey ? EMPTY_DETAIL_STATE : prev
                    );
                });
            }
        };
    }, [detailOwnerKey]);

    const directoryLoadKey =
        directoryOwnerKey && verifiedTenantId
            ? JSON.stringify({
                  scope: 'directory',
                  ownerKey: directoryOwnerKey,
                  reloadCounter,
                  page: directoryQuery.page,
                  limit: directoryQuery.limit,
                  search: directoryQuery.search.trim(),
                  status: directoryQuery.status,
              })
            : null;

    useEffect(() => {
        if (!directoryLoadKey || !directoryOwnerKey || !verifiedTenantId || !actor) return;

        const controller = new AbortController();
        const capturedOwner = directoryOwnerKey;
        const capturedRequestKey = directoryLoadKey;
        const version = ++directoryVersionRef.current;

        listStudents(
            {
                page: directoryQuery.page,
                limit: directoryQuery.limit,
                ...(directoryQuery.search.trim() !== ''
                    ? { search: directoryQuery.search.trim() }
                    : {}),
                ...(directoryQuery.status !== 'ALL' ? { status: directoryQuery.status } : {}),
            },
            verifiedTenantId,
            actor,
            controller.signal
        )
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeDirectoryOwnerRef.current,
                        capturedOwner,
                        directoryVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setDirectoryState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequestKey,
                    items: res.items,
                    pagination: res.pagination,
                    error: null,
                });
            })
            .catch((error: unknown) => {
                if (isAbortOrCancellation(error, controller.signal)) return;
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeDirectoryOwnerRef.current,
                        capturedOwner,
                        directoryVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setDirectoryState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequestKey,
                    items: EMPTY_LIST_ITEMS,
                    pagination: null,
                    error: toFetchError(error, 'Unable to load student directory.'),
                });
            });

        return () => controller.abort();
    }, [actor, directoryLoadKey, directoryOwnerKey, directoryQuery, verifiedTenantId]);

    const approvalsLoadKey =
        approvalsOwnerKey && verifiedTenantId
            ? JSON.stringify({
                  scope: 'approvals',
                  ownerKey: approvalsOwnerKey,
                  reloadCounter,
                  page: approvalsQuery.page,
                  limit: approvalsQuery.limit,
                  search: approvalsQuery.search.trim(),
              })
            : null;

    useEffect(() => {
        if (!approvalsLoadKey || !approvalsOwnerKey || !verifiedTenantId || !actor) return;

        const controller = new AbortController();
        const capturedOwner = approvalsOwnerKey;
        const capturedRequestKey = approvalsLoadKey;
        const version = ++approvalsVersionRef.current;

        listStudents(
            {
                page: approvalsQuery.page,
                limit: approvalsQuery.limit,
                status: 'PENDING_APPROVAL',
                ...(approvalsQuery.search.trim() !== ''
                    ? { search: approvalsQuery.search.trim() }
                    : {}),
            },
            verifiedTenantId,
            actor,
            controller.signal
        )
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeApprovalsOwnerRef.current,
                        capturedOwner,
                        approvalsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setApprovalsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequestKey,
                    items: res.items,
                    pagination: res.pagination,
                    error: null,
                });
            })
            .catch((error: unknown) => {
                if (isAbortOrCancellation(error, controller.signal)) return;
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeApprovalsOwnerRef.current,
                        capturedOwner,
                        approvalsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setApprovalsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequestKey,
                    items: EMPTY_LIST_ITEMS,
                    pagination: null,
                    error: toFetchError(error, 'Unable to load pending student registrations.'),
                });
            });

        return () => controller.abort();
    }, [actor, approvalsLoadKey, approvalsOwnerKey, approvalsQuery, verifiedTenantId]);

    const isDirectoryOwned =
        Boolean(directoryOwnerKey) && directoryState.ownerKey === directoryOwnerKey;
    const isApprovalsOwned =
        Boolean(approvalsOwnerKey) && approvalsState.ownerKey === approvalsOwnerKey;
    const isDetailPermittedForRecord =
        permissions.canReadStudents ||
        (permissions.canApproveStudents &&
            detailState.selectedSummary?.status === 'PENDING_APPROVAL');
    const isDetailOwned =
        Boolean(detailOwnerKey) &&
        detailState.ownerKey === detailOwnerKey &&
        isDetailPermittedForRecord;
    const isActionOwned = Boolean(sessionOwnerKey) && actionState.ownerKey === sessionOwnerKey;

    const effectiveStudents = isDirectoryOwned ? directoryState.items : EMPTY_LIST_ITEMS;
    const effectiveDirectoryPagination = isDirectoryOwned ? directoryState.pagination : null;
    const effectiveDirectoryError = isDirectoryOwned ? directoryState.error : null;

    const effectivePendingStudents = isApprovalsOwned ? approvalsState.items : EMPTY_LIST_ITEMS;
    const effectiveApprovalsPagination = isApprovalsOwned ? approvalsState.pagination : null;
    const effectiveApprovalsError = isApprovalsOwned ? approvalsState.error : null;

    const effectiveSelectedSummary = isDetailOwned ? detailState.selectedSummary : null;
    const effectiveDetailRecord = isDetailOwned ? detailState.detailRecord : null;
    const effectiveHasVerifiedProfile = isDetailOwned ? detailState.hasVerifiedProfile : false;
    const effectiveIsLoadingDetail = isDetailOwned ? detailState.isLoadingDetail : false;
    const effectiveDetailError = isDetailOwned ? detailState.detailError : null;

    const isLoadingDirectory = Boolean(
        directoryLoadKey &&
            !(isDirectoryOwned && directoryState.requestKey === directoryLoadKey)
    );
    const isLoadingApprovals = Boolean(
        approvalsLoadKey &&
            !(isApprovalsOwned && approvalsState.requestKey === approvalsLoadKey)
    );

    const reloadAll = useCallback(() => {
        if (!activeSessionOwnerRef.current) return;
        setReloadCounter((c) => c + 1);
    }, []);

    const fetchStudentDetail = useCallback(
        (summary: StudentDirectoryItem) => {
            const capturedOwner = detailOwnerKey;
            if (!capturedOwner || !verifiedTenantId || !actor) return;

            detailAbortRef.current?.abort();
            const controller = new AbortController();
            detailAbortRef.current = controller;
            const seq = ++detailSeqRef.current;

            setDetailState({
                ownerKey: capturedOwner,
                selectedSummary: summary,
                detailRecord: null,
                hasVerifiedProfile: false,
                isLoadingDetail: true,
                detailError: null,
            });

            getStudentById(summary.id, verifiedTenantId, actor, controller.signal)
                .then((fresh) => {
                    if (
                        !shouldCommitScopedOwnerResponse(
                            activeDetailOwnerRef.current,
                            capturedOwner,
                            detailSeqRef.current,
                            seq,
                            controller.signal.aborted
                        )
                    ) {
                        return;
                    }
                    setDetailState({
                        ownerKey: capturedOwner,
                        selectedSummary: fresh,
                        detailRecord: fresh,
                        hasVerifiedProfile: true,
                        isLoadingDetail: false,
                        detailError: null,
                    });
                })
                .catch((error: unknown) => {
                    if (isAbortOrCancellation(error, controller.signal)) return;
                    if (
                        !shouldCommitScopedOwnerResponse(
                            activeDetailOwnerRef.current,
                            capturedOwner,
                            detailSeqRef.current,
                            seq,
                            controller.signal.aborted
                        )
                    ) {
                        return;
                    }
                    setDetailState((prev) =>
                        prev.ownerKey === capturedOwner
                            ? {
                                  ...prev,
                                  isLoadingDetail: false,
                                  detailError: toFetchError(
                                      error,
                                      'Unable to load full student profile.'
                                  ),
                              }
                            : prev
                    );
                });
        },
        [actor, detailOwnerKey, verifiedTenantId]
    );

    const openStudentDetails = useCallback(
        (summary: StudentDirectoryItem) => {
            if (!detailOwnerKey) return;
            if (!permissions.canReadStudents) {
                if (!permissions.canApproveStudents || summary.status !== 'PENDING_APPROVAL') {
                    return;
                }
            }
            fetchStudentDetail(summary);
        },
        [detailOwnerKey, fetchStudentDetail, permissions.canApproveStudents, permissions.canReadStudents]
    );

    const retrySelectedStudentDetails = useCallback(() => {
        if (!effectiveSelectedSummary) return;
        fetchStudentDetail(effectiveSelectedSummary);
    }, [effectiveSelectedSummary, fetchStudentDetail]);

    const closeStudentDetails = useCallback(() => {
        detailAbortRef.current?.abort();
        detailAbortRef.current = null;
        detailSeqRef.current += 1;
        setDetailState(EMPTY_DETAIL_STATE);
    }, []);

    useEffect(() => {
        return () => {
            detailAbortRef.current?.abort();
            detailSeqRef.current += 1;
        };
    }, []);

    const clearPageFeedback = useCallback(() => {
        const activeOwner = activeSessionOwnerRef.current;
        if (!activeOwner) return;
        setActionState((prev) =>
            prev.ownerKey === activeOwner ? { ...prev, pageNotice: null, pageError: null } : prev
        );
    }, []);

    const runMutation = useCallback(
        async (
            hasPerm: boolean,
            permissionName: string,
            task: (capturedContext: {
                sessionOwner: string;
                sessionVersion: number;
                tenantId: string;
                actor: AuthenticatedUser;
            }) => Promise<string>
        ): Promise<StudentSubmitOutcome> => {
            const capturedSessionOwner = sessionOwnerKey;
            const capturedSessionVersion = sessionVersionRef.current;

            if (!capturedSessionOwner || !verifiedTenantId || !actor) {
                const msg = 'Verified school session is required.';
                return { ok: false, errorMessage: msg, isBackendUnavailable: false, error: null };
            }
            if (!hasPerm) {
                const msg = `Access Denied: Requires ${permissionName} permission.`;
                setActionState((prev) =>
                    prev.ownerKey === capturedSessionOwner || !prev.ownerKey
                        ? {
                              ownerKey: capturedSessionOwner,
                              isMutating: false,
                              pageNotice: null,
                              pageError: { message: msg, isBackendUnavailable: false },
                          }
                        : prev
                );
                return { ok: false, errorMessage: msg, isBackendUnavailable: false, error: null };
            }
            if (inFlightMutationOwnerRef.current === capturedSessionOwner) {
                const msg = 'Another student management operation is currently in progress.';
                return { ok: false, errorMessage: msg, isBackendUnavailable: false, error: null };
            }

            inFlightMutationOwnerRef.current = capturedSessionOwner;
            setActionState({
                ownerKey: capturedSessionOwner,
                isMutating: true,
                pageNotice: null,
                pageError: null,
            });

            try {
                const message = await task({
                    sessionOwner: capturedSessionOwner,
                    sessionVersion: capturedSessionVersion,
                    tenantId: verifiedTenantId,
                    actor,
                });
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeSessionOwnerRef.current,
                        capturedSessionOwner,
                        sessionVersionRef.current,
                        capturedSessionVersion,
                        false
                    )
                ) {
                    return {
                        ok: false,
                        errorMessage:
                            'Verified school session changed before student operation completed.',
                        isBackendUnavailable: false,
                        error: null,
                    };
                }
                setActionState({
                    ownerKey: capturedSessionOwner,
                    isMutating: false,
                    pageNotice: message,
                    pageError: null,
                });
                return { ok: true, errorMessage: null, isBackendUnavailable: false, error: null };
            } catch (error: unknown) {
                const mapped = toFetchError(error, 'Student operation failed.');
                if (
                    shouldCommitScopedOwnerResponse(
                        activeSessionOwnerRef.current,
                        capturedSessionOwner,
                        sessionVersionRef.current,
                        capturedSessionVersion,
                        false
                    )
                ) {
                    setActionState({
                        ownerKey: capturedSessionOwner,
                        isMutating: false,
                        pageNotice: null,
                        pageError: mapped,
                    });
                }
                return {
                    ok: false,
                    errorMessage: mapped.message,
                    isBackendUnavailable: mapped.isBackendUnavailable,
                    error,
                };
            } finally {
                if (inFlightMutationOwnerRef.current === capturedSessionOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                setActionState((prev) =>
                    prev.ownerKey === capturedSessionOwner
                        ? { ...prev, isMutating: false }
                        : prev
                );
            }
        },
        [actor, sessionOwnerKey, verifiedTenantId]
    );

    const createStudentAccount = useCallback(
        (payload: CreateStudentRequest) =>
            runMutation(
                permissions.canCreateStudents,
                PERMISSIONS.STUDENTS.CREATE,
                async ({ sessionOwner, sessionVersion, tenantId: activeTenantId, actor: activeActor }) => {
                    const res = await createStudent(payload, activeTenantId, activeActor);
                    if (
                        shouldCommitScopedOwnerResponse(
                            activeSessionOwnerRef.current,
                            sessionOwner,
                            sessionVersionRef.current,
                            sessionVersion,
                            false
                        )
                    ) {
                        reloadAll();
                    }
                    return (
                        res.message ??
                        `Student record created in Pending Activation and activation email queued for ${res.student.email}.`
                    );
                }
            ),
        [permissions.canCreateStudents, reloadAll, runMutation]
    );

    const saveStudentProfile = useCallback(
        (studentId: string, payload: UpdateStudentProfileRequest) =>
            runMutation(
                permissions.canUpdateStudents,
                PERMISSIONS.STUDENTS.UPDATE,
                async ({ sessionOwner, sessionVersion, tenantId: activeTenantId, actor: activeActor }) => {
                    const capturedDetailOwner = activeDetailOwnerRef.current;
                    const res = await updateStudentProfile(
                        studentId,
                        payload,
                        activeTenantId,
                        activeActor
                    );
                    if (
                        shouldCommitScopedOwnerResponse(
                            activeSessionOwnerRef.current,
                            sessionOwner,
                            sessionVersionRef.current,
                            sessionVersion,
                            false
                        )
                    ) {
                        if (
                            capturedDetailOwner &&
                            activeDetailOwnerRef.current === capturedDetailOwner
                        ) {
                            setDetailState({
                                ownerKey: capturedDetailOwner,
                                selectedSummary: res.student,
                                detailRecord: res.student,
                                hasVerifiedProfile: true,
                                isLoadingDetail: false,
                                detailError: null,
                            });
                        }
                        reloadAll();
                    }
                    return (
                        res.message ??
                        `Updated profile details for ${res.student.firstName} ${res.student.lastName}.`
                    );
                }
            ),
        [permissions.canUpdateStudents, reloadAll, runMutation]
    );

    const decideStudentRegistration = useCallback(
        (
            student: StudentDirectoryItem,
            decision: 'APPROVE' | 'REJECT',
            rawReason?: string
        ): Promise<StudentSubmitOutcome> => {
            const capturedSessionOwner = sessionOwnerKey;
            const eligibility = evaluateRegistrationDecisionEligibility(
                student,
                permissions.canApproveStudents
            );
            if (!eligibility.allowed) {
                const msg = eligibility.reason || 'Registration decision is not permitted.';
                if (capturedSessionOwner && activeSessionOwnerRef.current === capturedSessionOwner) {
                    setActionState((prev) => ({
                        ownerKey: capturedSessionOwner,
                        isMutating: prev.ownerKey === capturedSessionOwner ? prev.isMutating : false,
                        pageNotice: null,
                        pageError: { message: msg, isBackendUnavailable: false },
                    }));
                }
                return Promise.resolve({
                    ok: false,
                    errorMessage: msg,
                    isBackendUnavailable: false,
                    error: null,
                });
            }

            const reasonCheck = validateStudentActionReason(rawReason);
            if (!reasonCheck.valid) {
                if (capturedSessionOwner && activeSessionOwnerRef.current === capturedSessionOwner) {
                    setActionState((prev) => ({
                        ownerKey: capturedSessionOwner,
                        isMutating: prev.ownerKey === capturedSessionOwner ? prev.isMutating : false,
                        pageNotice: null,
                        pageError: { message: reasonCheck.error, isBackendUnavailable: false },
                    }));
                }
                return Promise.resolve({
                    ok: false,
                    errorMessage: reasonCheck.error,
                    isBackendUnavailable: false,
                    error: null,
                });
            }

            return runMutation(
                permissions.canApproveStudents,
                PERMISSIONS.STUDENTS.APPROVE,
                async ({ sessionOwner, sessionVersion, tenantId: activeTenantId, actor: activeActor }) => {
                    const capturedDetailOwner = activeDetailOwnerRef.current;
                    const res = await submitStudentRegistrationDecision(
                        student.id,
                        {
                            decision,
                            ...(reasonCheck.reason ? { reason: reasonCheck.reason } : {}),
                        },
                        activeTenantId,
                        activeActor
                    );
                    if (
                        shouldCommitScopedOwnerResponse(
                            activeSessionOwnerRef.current,
                            sessionOwner,
                            sessionVersionRef.current,
                            sessionVersion,
                            false
                        )
                    ) {
                        if (
                            capturedDetailOwner &&
                            activeDetailOwnerRef.current === capturedDetailOwner &&
                            effectiveSelectedSummary?.id === student.id
                        ) {
                            if (permissions.canReadStudents) {
                                setDetailState((prev) =>
                                    prev.ownerKey === capturedDetailOwner
                                        ? {
                                              ...prev,
                                              detailRecord: res.student,
                                              selectedSummary: res.student,
                                          }
                                        : prev
                                );
                            } else {
                                // Approver without `students.read` cannot inspect post-approval non-pending record.
                                closeStudentDetails();
                            }
                        }
                        reloadAll();
                    }
                    return (
                        res.message ??
                        `Registration ${decision === 'APPROVE' ? 'approved' : 'rejected'} for ${res.student.firstName} ${res.student.lastName}.`
                    );
                }
            );
        },
        [
            closeStudentDetails,
            effectiveSelectedSummary?.id,
            permissions.canApproveStudents,
            permissions.canReadStudents,
            reloadAll,
            runMutation,
            sessionOwnerKey,
        ]
    );

    const toggleStudentAccountStatus = useCallback(
        (
            student: StudentDirectoryItem,
            rawReason?: string
        ): Promise<StudentSubmitOutcome> => {
            const capturedSessionOwner = sessionOwnerKey;
            const eligibility = evaluateStudentStatusToggleEligibility(
                student,
                identity?.userId,
                permissions.canDisableStudents
            );
            if (!eligibility.allowed || !eligibility.nextStatus) {
                const msg = eligibility.reason || 'Account status change is not permitted.';
                if (capturedSessionOwner && activeSessionOwnerRef.current === capturedSessionOwner) {
                    setActionState((prev) => ({
                        ownerKey: capturedSessionOwner,
                        isMutating: prev.ownerKey === capturedSessionOwner ? prev.isMutating : false,
                        pageNotice: null,
                        pageError: { message: msg, isBackendUnavailable: false },
                    }));
                }
                return Promise.resolve({
                    ok: false,
                    errorMessage: msg,
                    isBackendUnavailable: false,
                    error: null,
                });
            }
            const nextStatus = eligibility.nextStatus;

            const reasonCheck = validateStudentActionReason(rawReason);
            if (!reasonCheck.valid) {
                if (capturedSessionOwner && activeSessionOwnerRef.current === capturedSessionOwner) {
                    setActionState((prev) => ({
                        ownerKey: capturedSessionOwner,
                        isMutating: prev.ownerKey === capturedSessionOwner ? prev.isMutating : false,
                        pageNotice: null,
                        pageError: { message: reasonCheck.error, isBackendUnavailable: false },
                    }));
                }
                return Promise.resolve({
                    ok: false,
                    errorMessage: reasonCheck.error,
                    isBackendUnavailable: false,
                    error: null,
                });
            }

            return runMutation(
                permissions.canDisableStudents,
                PERMISSIONS.STUDENTS.DISABLE,
                async ({ sessionOwner, sessionVersion, tenantId: activeTenantId, actor: activeActor }) => {
                    const capturedDetailOwner = activeDetailOwnerRef.current;
                    const res = await updateStudentAccountStatus(
                        student.id,
                        {
                            status: nextStatus,
                            ...(reasonCheck.reason ? { reason: reasonCheck.reason } : {}),
                        },
                        activeTenantId,
                        activeActor
                    );
                    if (
                        shouldCommitScopedOwnerResponse(
                            activeSessionOwnerRef.current,
                            sessionOwner,
                            sessionVersionRef.current,
                            sessionVersion,
                            false
                        )
                    ) {
                        if (
                            capturedDetailOwner &&
                            activeDetailOwnerRef.current === capturedDetailOwner &&
                            effectiveSelectedSummary?.id === student.id
                        ) {
                            setDetailState((prev) =>
                                prev.ownerKey === capturedDetailOwner
                                    ? {
                                          ...prev,
                                          detailRecord: res.student,
                                          selectedSummary: res.student,
                                      }
                                    : prev
                            );
                        }
                        reloadAll();
                    }
                    return (
                        res.message ??
                        `Account ${nextStatus === 'ACTIVE' ? 'reactivated' : 'suspended'} for ${res.student.firstName} ${res.student.lastName}.`
                    );
                }
            );
        },
        [
            effectiveSelectedSummary?.id,
            identity?.userId,
            permissions.canDisableStudents,
            reloadAll,
            runMutation,
            sessionOwnerKey,
        ]
    );

    const savedProfileValues: StudentProfileFormValues | null = useMemo(() => {
        if (!effectiveSelectedSummary) return null;
        return toStudentProfileFormValues(
            effectiveDetailRecord ?? effectiveSelectedSummary,
            effectiveDetailRecord?.profile ?? null
        );
    }, [effectiveDetailRecord, effectiveSelectedSummary]);

    return {
        directoryQuery,
        setDirectoryQuery,
        students: effectiveStudents,
        directoryPagination: effectiveDirectoryPagination,
        isLoadingDirectory,
        directoryError: effectiveDirectoryError,

        approvalsQuery,
        setApprovalsQuery,
        pendingStudents: effectivePendingStudents,
        approvalsPagination: effectiveApprovalsPagination,
        isLoadingApprovals,
        approvalsError: effectiveApprovalsError,

        selectedSummary: effectiveSelectedSummary,
        detailRecord: effectiveDetailRecord,
        hasVerifiedProfile: effectiveHasVerifiedProfile,
        savedProfileValues,
        isLoadingDetail: effectiveIsLoadingDetail,
        detailError: effectiveDetailError,
        openStudentDetails,
        retrySelectedStudentDetails,
        closeStudentDetails,

        isMutating: isActionOwned ? actionState.isMutating : false,
        pageNotice: isActionOwned ? actionState.pageNotice : null,
        pageError: isActionOwned ? actionState.pageError : null,
        clearPageFeedback,
        createStudentAccount,
        saveStudentProfile,
        decideStudentRegistration,
        toggleStudentAccountStatus,
        reloadAll,
    };
}

