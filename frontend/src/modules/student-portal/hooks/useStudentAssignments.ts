import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useAuth } from '../../../hooks/useAuth';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import {
    classifyStudentPortalError,
    deriveStudentPortalIdentityKey,
    evaluateStudentAssignmentSubmissionState,
    generateSubmissionIdempotencyKey,
    toStudentPortalUiError,
    validatePlainTextSubmissionInput,
    validateStudentAssignmentSearchFilter,
    validateSubmissionIdempotencyKey,
    type StudentPortalUiError,
} from '../schemas/student-portal-schema';
import {
    getMyAssignmentById,
    getMyAssignmentSubmission,
    isStudentPortalBackendUnavailableError,
    isStudentPortalSecurityOrContractError,
    listMyAssignments,
    listMyStudentCourses,
    submitPlainTextAssignment,
} from '../services/student-portal-service';
import type {
    StudentAssignmentStatus,
    StudentAssignmentSummary,
    StudentEnrolledCourseOffering,
    StudentPlainTextSubmission,
} from '../types/student-portal.types';

export type StudentAssignmentStatusFilter = 'ALL' | StudentAssignmentStatus;

export type StudentSubmissionSubmitOutcome =
    | 'IDLE'
    | 'CONFIRMED_SUCCESS'
    | 'RECONCILED_SUCCESS'
    | 'CONFIRMED_REJECTED'
    | 'AMBIGUOUS_TIMEOUT';

interface AssignmentFilterState {
    ownerKey: string | null;
    selectedOfferingId: string;
    statusFilter: StudentAssignmentStatusFilter;
    searchInput: string;
    debouncedSearch: string;
    page: number;
}

interface AssignmentListState {
    ownerKey: string | null;
    requestKey: string | null;
    items: StudentAssignmentSummary[];
    pagination?: PaginationMeta;
    error: StudentPortalUiError | null;
}

interface OfferingsFilterState {
    ownerKey: string | null;
    offerings: StudentEnrolledCourseOffering[];
}

interface AssignmentDetailState {
    ownerKey: string | null;
    selectedSummary: StudentAssignmentSummary | null;
    detail: StudentAssignmentSummary | null;
    submission: StudentPlainTextSubmission | null;
    isLoading: boolean;
    error: StudentPortalUiError | null;
}

export interface SubmissionEditorState {
    ownerKey: string | null;
    assignmentId: string | null;
    draftText: string;
    idempotencyKey: string;
    isSubmitting: boolean;
    isReconciling: boolean;
    validationError: string | null;
    submitOutcome: StudentSubmissionSubmitOutcome;
    submitError: StudentPortalUiError | null;
}

export function createStudentSubmissionEditorState(
    ownerKey: string | null,
    assignmentId: string | null,
    draftText = ''
): SubmissionEditorState {
    return {
        ownerKey,
        assignmentId,
        draftText,
        idempotencyKey: generateSubmissionIdempotencyKey(),
        isSubmitting: false,
        isReconciling: false,
        validationError: null,
        submitOutcome: 'IDLE',
        submitError: null,
    };
}

export function transitionDraftTextEditorState(
    prev: SubmissionEditorState,
    ownerKey: string | null,
    assignmentId: string | null,
    nextText: string
): SubmissionEditorState {
    if (
        prev.ownerKey === ownerKey &&
        prev.assignmentId === assignmentId &&
        prev.draftText === nextText
    ) {
        return prev;
    }
    return {
        ownerKey,
        assignmentId,
        draftText: nextText,
        idempotencyKey: generateSubmissionIdempotencyKey(),
        isSubmitting: false,
        isReconciling: false,
        validationError: null,
        submitOutcome: 'IDLE',
        submitError: null,
    };
}

export function transitionConfirmedSubmissionSuccess(
    prev: SubmissionEditorState
): SubmissionEditorState {
    return {
        ...prev,
        isSubmitting: false,
        isReconciling: false,
        validationError: null,
        submitOutcome: 'CONFIRMED_SUCCESS',
        submitError: null,
        idempotencyKey: generateSubmissionIdempotencyKey(),
    };
}

export function transitionReconciledSubmissionSuccess(
    prev: SubmissionEditorState,
    refreshedTextResponse: string
): SubmissionEditorState {
    const isMatched = refreshedTextResponse.trim() === prev.draftText.trim();
    return {
        ...prev,
        isSubmitting: false,
        isReconciling: false,
        submitOutcome: isMatched ? 'RECONCILED_SUCCESS' : 'IDLE',
        submitError: null,
        idempotencyKey: isMatched
            ? generateSubmissionIdempotencyKey()
            : prev.idempotencyKey,
    };
}

export function transitionAmbiguousSubmissionTimeout(
    prev: SubmissionEditorState
): SubmissionEditorState {
    return {
        ...prev,
        isSubmitting: false,
        isReconciling: false,
        submitOutcome: 'AMBIGUOUS_TIMEOUT',
        submitError: {
            kind: 'REQUEST_FAILED',
            title: 'Submission Confirmation Pending',
            message:
                'The submission request timed out or lost connectivity before server confirmation arrived. Your text draft has been preserved. Refresh status or retry safely with the same idempotency token without duplicating your submission.',
            isRetryable: true,
        },
    };
}

function isAbortError(error: unknown): boolean {
    if (error instanceof DOMException && error.name === 'AbortError') return true;
    if (
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        (error as { name?: unknown }).name === 'CanceledError'
    ) {
        return true;
    }
    return false;
}

function isAmbiguousSubmissionOutcomeError(error: unknown): boolean {
    if (!(error instanceof ApiError)) return false;
    if (error.isNetworkError) return true;
    if (error.statusCode !== undefined && [408, 500, 503, 504].includes(error.statusCode)) {
        return true;
    }
    return false;
}

export function useStudentAssignments(defaultPageSize = 10) {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();

    const identityKey = useMemo(
        () => deriveStudentPortalIdentityKey(user, tenantId, classification),
        [classification, tenantId, user]
    );

    const [filterState, setFilterState] = useState<AssignmentFilterState>({
        ownerKey: null,
        selectedOfferingId: 'ALL',
        statusFilter: 'ALL',
        searchInput: '',
        debouncedSearch: '',
        page: 1,
    });
    const [reloadNonce, setReloadNonce] = useState<number>(0);

    const [listState, setListState] = useState<AssignmentListState>({
        ownerKey: null,
        requestKey: null,
        items: [],
        error: null,
    });
    const [offeringsState, setOfferingsState] = useState<OfferingsFilterState>({
        ownerKey: null,
        offerings: [],
    });
    const [detailState, setDetailState] = useState<AssignmentDetailState>({
        ownerKey: null,
        selectedSummary: null,
        detail: null,
        submission: null,
        isLoading: false,
        error: null,
    });
    const [editorState, setEditorState] = useState<SubmissionEditorState>(() =>
        createStudentSubmissionEditorState(null, null, '')
    );

    const offeringsVersionRef = useRef<number>(0);
    const listVersionRef = useRef<number>(0);
    const detailVersionRef = useRef<number>(0);
    const submitVersionRef = useRef<number>(0);
    const isSubmittingRef = useRef<boolean>(false);
    const detailAbortRef = useRef<AbortController | null>(null);
    const submitAbortRef = useRef<AbortController | null>(null);

    const selectedOfferingId =
        filterState.ownerKey === identityKey ? filterState.selectedOfferingId : 'ALL';
    const statusFilter = filterState.ownerKey === identityKey ? filterState.statusFilter : 'ALL';
    const searchInput = filterState.ownerKey === identityKey ? filterState.searchInput : '';
    const debouncedSearch =
        filterState.ownerKey === identityKey && filterState.searchInput.trim() !== ''
            ? filterState.debouncedSearch
            : '';
    const page = filterState.ownerKey === identityKey ? filterState.page : 1;

    const searchError = useMemo(
        () => validateStudentAssignmentSearchFilter(searchInput),
        [searchInput]
    );

    const listRequestKey = useMemo(() => {
        if (!identityKey || !user || searchError) return null;
        return `${identityKey}|${selectedOfferingId}|${statusFilter}|${debouncedSearch}|${page}|${defaultPageSize}|${reloadNonce}`;
    }, [
        identityKey,
        user,
        searchError,
        selectedOfferingId,
        statusFilter,
        debouncedSearch,
        page,
        defaultPageSize,
        reloadNonce,
    ]);

    useEffect(() => {
        if (!identityKey) return;
        const trimmed = searchInput.trim();
        if (!trimmed) return;
        const timer = window.setTimeout(() => {
            setFilterState((prev) => {
                if (prev.ownerKey !== identityKey) {
                    return {
                        ownerKey: identityKey,
                        selectedOfferingId: 'ALL',
                        statusFilter: 'ALL',
                        searchInput,
                        debouncedSearch: trimmed,
                        page: 1,
                    };
                }
                if (prev.debouncedSearch === trimmed) return prev;
                return { ...prev, debouncedSearch: trimmed };
            });
        }, 250);
        return () => window.clearTimeout(timer);
    }, [identityKey, searchInput]);

    // Abort in-flight detail/submit work immediately when identity/tenant changes or unmounts.
    useEffect(() => {
        return () => {
            detailAbortRef.current?.abort();
            submitAbortRef.current?.abort();
            detailVersionRef.current += 1;
            submitVersionRef.current += 1;
            isSubmittingRef.current = false;
        };
    }, [identityKey]);

    useEffect(() => {
        const version = ++offeringsVersionRef.current;
        if (!identityKey || !user) return;

        const controller = new AbortController();
        listMyStudentCourses({}, tenantId, user, controller.signal)
            .then((response) => {
                if (offeringsVersionRef.current !== version || controller.signal.aborted) return;
                setOfferingsState({
                    ownerKey: identityKey,
                    offerings: response.items,
                });
            })
            .catch(() => {
                if (offeringsVersionRef.current !== version || controller.signal.aborted) return;
                setOfferingsState({
                    ownerKey: identityKey,
                    offerings: [],
                });
            });

        return () => controller.abort();
    }, [identityKey, tenantId, user, reloadNonce]);

    useEffect(() => {
        const version = ++listVersionRef.current;
        if (!identityKey || !user || !listRequestKey) return;

        const controller = new AbortController();

        listMyAssignments(
            {
                ...(selectedOfferingId !== 'ALL' ? { offeringId: selectedOfferingId } : {}),
                ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}),
                ...(debouncedSearch ? { search: debouncedSearch } : {}),
                page,
                limit: defaultPageSize,
            },
            tenantId,
            user,
            controller.signal
        )
            .then((response) => {
                if (listVersionRef.current !== version || controller.signal.aborted) return;
                setListState({
                    ownerKey: identityKey,
                    requestKey: listRequestKey,
                    items: response.items,
                    pagination: response.pagination,
                    error: null,
                });
            })
            .catch((err: unknown) => {
                if (
                    listVersionRef.current !== version ||
                    controller.signal.aborted ||
                    isAbortError(err)
                ) {
                    return;
                }
                setListState((prev) => ({
                    ownerKey: identityKey,
                    requestKey: listRequestKey,
                    items: prev.ownerKey === identityKey ? prev.items : [],
                    pagination: prev.ownerKey === identityKey ? prev.pagination : undefined,
                    error: toStudentPortalUiError(
                        classifyStudentPortalError(
                            err,
                            'Student assignment API endpoints are not implemented on the backend yet.',
                            'Unable to load coursework assignments.',
                            isStudentPortalBackendUnavailableError,
                            isStudentPortalSecurityOrContractError
                        )
                    ),
                }));
            });

        return () => controller.abort();
    }, [
        identityKey,
        tenantId,
        user,
        listRequestKey,
        selectedOfferingId,
        statusFilter,
        debouncedSearch,
        page,
        defaultPageSize,
    ]);

    const openAssignmentDetail = useCallback(
        (assignment: StudentAssignmentSummary) => {
            if (!identityKey || !user) return;
            detailAbortRef.current?.abort();
            submitAbortRef.current?.abort();
            isSubmittingRef.current = false;
            submitVersionRef.current += 1;

            const controller = new AbortController();
            detailAbortRef.current = controller;
            const version = ++detailVersionRef.current;

            setDetailState({
                ownerKey: identityKey,
                selectedSummary: assignment,
                detail: null,
                submission: null,
                isLoading: true,
                error: null,
            });
            setEditorState(
                createStudentSubmissionEditorState(identityKey, assignment.id, '')
            );

            (async () => {
                const verifiedDetail = await getMyAssignmentById(
                    assignment.id,
                    tenantId,
                    user,
                    controller.signal,
                    { offeringId: assignment.offeringId }
                );
                if (detailVersionRef.current !== version || controller.signal.aborted) return;

                const ownSubmission = await getMyAssignmentSubmission(
                    assignment.id,
                    tenantId,
                    user,
                    controller.signal,
                    { offeringId: verifiedDetail.offeringId }
                );
                if (detailVersionRef.current !== version || controller.signal.aborted) return;

                setDetailState({
                    ownerKey: identityKey,
                    selectedSummary: assignment,
                    detail: verifiedDetail,
                    submission: ownSubmission,
                    isLoading: false,
                    error: null,
                });

                const canResubmit =
                    verifiedDetail.canResubmit === true || ownSubmission?.canResubmit === true;
                setEditorState(
                    createStudentSubmissionEditorState(
                        identityKey,
                        verifiedDetail.id,
                        ownSubmission && canResubmit ? ownSubmission.textResponse : ''
                    )
                );
            })().catch((err: unknown) => {
                if (
                    detailVersionRef.current !== version ||
                    controller.signal.aborted ||
                    isAbortError(err)
                ) {
                    return;
                }
                setDetailState({
                    ownerKey: identityKey,
                    selectedSummary: assignment,
                    detail: null,
                    submission: null,
                    isLoading: false,
                    error: toStudentPortalUiError(
                        classifyStudentPortalError(
                            err,
                            'Student assignment detail or submission endpoint is not implemented on the backend yet.',
                            'Unable to verify and load assignment details.',
                            isStudentPortalBackendUnavailableError,
                            isStudentPortalSecurityOrContractError
                        )
                    ),
                });
            });
        },
        [identityKey, tenantId, user]
    );

    const closeAssignmentDetail = useCallback(() => {
        detailAbortRef.current?.abort();
        submitAbortRef.current?.abort();
        detailVersionRef.current += 1;
        submitVersionRef.current += 1;
        isSubmittingRef.current = false;

        setDetailState({
            ownerKey: identityKey,
            selectedSummary: null,
            detail: null,
            submission: null,
            isLoading: false,
            error: null,
        });
        setEditorState(createStudentSubmissionEditorState(identityKey, null, ''));
    }, [identityKey]);

    const retryDetail = useCallback(() => {
        if (detailState.ownerKey === identityKey && detailState.selectedSummary) {
            openAssignmentDetail(detailState.selectedSummary);
        }
    }, [detailState.ownerKey, detailState.selectedSummary, identityKey, openAssignmentDetail]);

    const setDraftText = useCallback(
        (nextText: string) => {
            if (!identityKey) return;
            const currentAssignmentId =
                detailState.ownerKey === identityKey
                    ? detailState.detail?.id ?? detailState.selectedSummary?.id ?? null
                    : null;

            setEditorState((prev) =>
                transitionDraftTextEditorState(prev, identityKey, currentAssignmentId, nextText)
            );
        },
        [detailState.detail?.id, detailState.ownerKey, detailState.selectedSummary?.id, identityKey]
    );

    const reconcileSubmissionStatus = useCallback(async () => {
        if (!identityKey || !user) return;
        const verifiedDetail =
            detailState.ownerKey === identityKey ? detailState.detail : null;
        if (!verifiedDetail) return;

        const controller = new AbortController();
        submitAbortRef.current = controller;
        const version = ++submitVersionRef.current;

        setEditorState((prev) => ({
            ...prev,
            isReconciling: true,
        }));

        try {
            const refreshedSubmission = await getMyAssignmentSubmission(
                verifiedDetail.id,
                tenantId,
                user,
                controller.signal,
                { offeringId: verifiedDetail.offeringId }
            );
            if (submitVersionRef.current !== version || controller.signal.aborted) return;

            if (refreshedSubmission !== null) {
                setDetailState((prev) =>
                    prev.ownerKey === identityKey && prev.detail?.id === verifiedDetail.id
                        ? { ...prev, submission: refreshedSubmission }
                        : prev
                );
                setEditorState((prev) =>
                    transitionReconciledSubmissionSuccess(prev, refreshedSubmission.textResponse)
                );
                setReloadNonce((n) => n + 1);
            } else {
                setEditorState((prev) => ({
                    ...prev,
                    isReconciling: false,
                }));
            }
        } catch (err: unknown) {
            if (
                submitVersionRef.current !== version ||
                controller.signal.aborted ||
                isAbortError(err)
            ) {
                return;
            }
            setEditorState((prev) => ({
                ...prev,
                isReconciling: false,
                submitError: toStudentPortalUiError(
                    classifyStudentPortalError(
                        err,
                        'Unable to reach submission verification endpoint.',
                        'Unable to confirm current submission status.',
                        isStudentPortalBackendUnavailableError,
                        isStudentPortalSecurityOrContractError
                    )
                ),
            }));
        }
    }, [detailState.detail, detailState.ownerKey, identityKey, tenantId, user]);

    const submitAssignmentResponse = useCallback(async () => {
        if (!identityKey || !user || isSubmittingRef.current) return;
        const verifiedDetail =
            detailState.ownerKey === identityKey ? detailState.detail : null;
        const currentSubmission =
            detailState.ownerKey === identityKey ? detailState.submission : null;
        if (!verifiedDetail) return;

        const eligibility = evaluateStudentAssignmentSubmissionState(
            verifiedDetail,
            currentSubmission
        );
        if (!eligibility.canSubmitAction) {
            setEditorState((prev) => ({
                ...prev,
                validationError:
                    eligibility.lockMessage || 'Submission is locked for this assignment.',
            }));
            return;
        }

        if (
            editorState.ownerKey !== identityKey ||
            editorState.assignmentId !== verifiedDetail.id
        ) {
            return;
        }
        const currentDraft = editorState.draftText;
        const activeIdempotencyKey = validateSubmissionIdempotencyKey(
            editorState.idempotencyKey
        );
        if (!activeIdempotencyKey) {
            setEditorState((prev) => ({
                ...prev,
                validationError:
                    'Submission idempotency token could not be verified. Reopen the assignment before submitting.',
            }));
            return;
        }

        const validation = validatePlainTextSubmissionInput(currentDraft);
        if (!validation.valid) {
            setEditorState((prev) => ({
                ...prev,
                ownerKey: identityKey,
                assignmentId: verifiedDetail.id,
                validationError: validation.error,
            }));
            return;
        }

        isSubmittingRef.current = true;
        submitAbortRef.current?.abort();
        const controller = new AbortController();
        submitAbortRef.current = controller;
        const version = ++submitVersionRef.current;

        setEditorState((prev) => ({
            ...prev,
            ownerKey: identityKey,
            assignmentId: verifiedDetail.id,
            idempotencyKey: activeIdempotencyKey,
            isSubmitting: true,
            isReconciling: false,
            validationError: null,
            submitOutcome: 'IDLE',
            submitError: null,
        }));

        try {
            const confirmedSubmission = await submitPlainTextAssignment(
                verifiedDetail.id,
                { textResponse: validation.value },
                tenantId,
                user,
                {
                    idempotencyKey: activeIdempotencyKey,
                    signal: controller.signal,
                    preflightHint: { offeringId: verifiedDetail.offeringId },
                }
            );
            if (submitVersionRef.current !== version || controller.signal.aborted) return;

            isSubmittingRef.current = false;
            setDetailState((prev) =>
                prev.ownerKey === identityKey && prev.detail?.id === verifiedDetail.id
                    ? { ...prev, submission: confirmedSubmission }
                    : prev
            );
            setEditorState(transitionConfirmedSubmissionSuccess);
            setReloadNonce((n) => n + 1);
        } catch (err: unknown) {
            if (
                submitVersionRef.current !== version ||
                controller.signal.aborted ||
                isAbortError(err)
            ) {
                isSubmittingRef.current = false;
                return;
            }

            if (isAmbiguousSubmissionOutcomeError(err)) {
                // Attempt read-only reconciliation before surfacing ambiguous outcome.
                setEditorState((prev) => ({
                    ...prev,
                    isSubmitting: false,
                    isReconciling: true,
                }));

                try {
                    const checked = await getMyAssignmentSubmission(
                        verifiedDetail.id,
                        tenantId,
                        user,
                        controller.signal,
                        { offeringId: verifiedDetail.offeringId }
                    );
                    if (submitVersionRef.current !== version || controller.signal.aborted) {
                        isSubmittingRef.current = false;
                        return;
                    }
                    isSubmittingRef.current = false;

                    if (checked !== null && checked.textResponse.trim() === validation.value) {
                        setDetailState((prev) =>
                            prev.ownerKey === identityKey && prev.detail?.id === verifiedDetail.id
                                ? { ...prev, submission: checked }
                                : prev
                        );
                        setEditorState((prev) =>
                            transitionReconciledSubmissionSuccess(prev, checked.textResponse)
                        );
                        setReloadNonce((n) => n + 1);
                        return;
                    }
                } catch {
                    // Reconciliation failed/timed out as well -> surface ambiguous state safely.
                }

                isSubmittingRef.current = false;
                setEditorState(transitionAmbiguousSubmissionTimeout);
                return;
            }

            isSubmittingRef.current = false;
            setEditorState((prev) => ({
                ...prev,
                isSubmitting: false,
                isReconciling: false,
                // Preserve draftText on confirmed rejection.
                submitOutcome: 'CONFIRMED_REJECTED',
                submitError: toStudentPortalUiError(
                    classifyStudentPortalError(
                        err,
                        'Student assignment submission endpoint is not implemented on the backend yet.',
                        'Unable to submit coursework response.',
                        isStudentPortalBackendUnavailableError,
                        isStudentPortalSecurityOrContractError
                    )
                ),
            }));
        }
    }, [
        detailState.detail,
        detailState.ownerKey,
        detailState.submission,
        editorState.assignmentId,
        editorState.draftText,
        editorState.idempotencyKey,
        editorState.ownerKey,
        identityKey,
        tenantId,
        user,
    ]);

    const handleOfferingChange = useCallback(
        (offeringId: string) => {
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: offeringId || 'ALL',
                statusFilter: prev.ownerKey === identityKey ? prev.statusFilter : 'ALL',
                searchInput: prev.ownerKey === identityKey ? prev.searchInput : '',
                debouncedSearch: prev.ownerKey === identityKey ? prev.debouncedSearch : '',
                page: 1,
            }));
        },
        [identityKey]
    );

    const handleStatusChange = useCallback(
        (nextStatus: string) => {
            const normalized: StudentAssignmentStatusFilter =
                nextStatus === 'PUBLISHED' || nextStatus === 'CLOSED' ? nextStatus : 'ALL';
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: prev.ownerKey === identityKey ? prev.selectedOfferingId : 'ALL',
                statusFilter: normalized,
                searchInput: prev.ownerKey === identityKey ? prev.searchInput : '',
                debouncedSearch: prev.ownerKey === identityKey ? prev.debouncedSearch : '',
                page: 1,
            }));
        },
        [identityKey]
    );

    const handleSearchInputChange = useCallback(
        (value: string) => {
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: prev.ownerKey === identityKey ? prev.selectedOfferingId : 'ALL',
                statusFilter: prev.ownerKey === identityKey ? prev.statusFilter : 'ALL',
                searchInput: value,
                debouncedSearch:
                    value.trim() === ''
                        ? ''
                        : prev.ownerKey === identityKey
                          ? prev.debouncedSearch
                          : '',
                page: 1,
            }));
        },
        [identityKey]
    );

    const setPage = useCallback(
        (nextPage: number) => {
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: prev.ownerKey === identityKey ? prev.selectedOfferingId : 'ALL',
                statusFilter: prev.ownerKey === identityKey ? prev.statusFilter : 'ALL',
                searchInput: prev.ownerKey === identityKey ? prev.searchInput : '',
                debouncedSearch: prev.ownerKey === identityKey ? prev.debouncedSearch : '',
                page: Math.max(1, nextPage),
            }));
        },
        [identityKey]
    );

    const resetFilters = useCallback(() => {
        setFilterState({
            ownerKey: identityKey,
            selectedOfferingId: 'ALL',
            statusFilter: 'ALL',
            searchInput: '',
            debouncedSearch: '',
            page: 1,
        });
    }, [identityKey]);

    const retry = useCallback(() => {
        setReloadNonce((n) => n + 1);
    }, []);

    const hasActiveFilters =
        selectedOfferingId !== 'ALL' || statusFilter !== 'ALL' || debouncedSearch.length > 0;
    const isScopedMatch = listState.ownerKey === identityKey;
    const isDetailMatch = detailState.ownerKey === identityKey;
    const isEditorMatch =
        editorState.ownerKey === identityKey &&
        editorState.assignmentId ===
            (isDetailMatch
                ? detailState.detail?.id ?? detailState.selectedSummary?.id ?? null
                : null);

    const isLoading = Boolean(listRequestKey && listState.requestKey !== listRequestKey);

    return {
        items: isScopedMatch ? listState.items : [],
        pagination: isScopedMatch ? listState.pagination : undefined,
        offerings: offeringsState.ownerKey === identityKey ? offeringsState.offerings : [],
        isLoading,
        error: isScopedMatch ? listState.error : null,
        selectedOfferingId,
        setSelectedOfferingId: handleOfferingChange,
        statusFilter,
        setStatusFilter: handleStatusChange,
        searchInput,
        setSearchInput: handleSearchInputChange,
        searchError,
        hasActiveFilters,
        page,
        setPage,
        resetFilters,
        retry,
        selectedSummary: isDetailMatch ? detailState.selectedSummary : null,
        detail: isDetailMatch ? detailState.detail : null,
        submission: isDetailMatch ? detailState.submission : null,
        isDetailLoading: isDetailMatch ? detailState.isLoading : false,
        detailError: isDetailMatch ? detailState.error : null,
        draftText: isEditorMatch ? editorState.draftText : '',
        setDraftText,
        idempotencyKey: isEditorMatch ? editorState.idempotencyKey : '',
        isSubmitting: isEditorMatch ? editorState.isSubmitting : false,
        isReconciling: isEditorMatch ? editorState.isReconciling : false,
        validationError: isEditorMatch ? editorState.validationError : null,
        submitOutcome: isEditorMatch ? editorState.submitOutcome : 'IDLE',
        submitError: isEditorMatch ? editorState.submitError : null,
        openAssignmentDetail,
        closeAssignmentDetail,
        retryDetail,
        submitAssignmentResponse,
        reconcileSubmissionStatus,
    };
}
