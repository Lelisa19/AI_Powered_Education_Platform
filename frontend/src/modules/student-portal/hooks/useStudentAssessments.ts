import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useAuth } from '../../../hooks/useAuth';
import type { PaginationMeta } from '../../../types/api.types';
import type { TeacherAssessmentKind } from '../../teachers/types/teacher-portal.types';
import {
    STUDENT_ASSESSMENT_KINDS,
    STUDENT_ASSESSMENT_VISIBLE_STATUSES,
    classifyStudentPortalError,
    deriveStudentPortalIdentityKey,
    toStudentPortalUiError,
    validateStudentAssessmentQueryFilters,
    validateStudentAssessmentSearchFilter,
    type StudentPortalUiError,
} from '../schemas/student-portal-schema';
import {
    getMyAssessmentById,
    isStudentPortalBackendUnavailableError,
    isStudentPortalSecurityOrContractError,
    listMyAssessments,
    listMyStudentCourses,
} from '../services/student-portal-service';
import type {
    StudentAssessmentStatus,
    StudentAssessmentSummary,
    StudentEnrolledCourseOffering,
} from '../types/student-portal.types';

export type StudentAssessmentStatusFilter = 'ALL' | StudentAssessmentStatus;
export type StudentAssessmentKindFilter = 'ALL' | TeacherAssessmentKind;
export type StudentAssessmentPublicationFilter =
    | 'ALL'
    | 'PUBLISHED_RESULTS'
    | 'AWAITING_RESULTS';

interface AssessmentFilterState {
    ownerKey: string | null;
    selectedOfferingId: string;
    statusFilter: StudentAssessmentStatusFilter;
    kindFilter: StudentAssessmentKindFilter;
    publicationFilter: StudentAssessmentPublicationFilter;
    searchInput: string;
    debouncedSearch: string;
    page: number;
}

export interface AssessmentListState {
    ownerKey: string | null;
    requestKey: string | null;
    items: StudentAssessmentSummary[];
    pagination?: PaginationMeta;
    error: StudentPortalUiError | null;
}

export interface AssessmentOfferingsFilterState {
    ownerKey: string | null;
    offerings: StudentEnrolledCourseOffering[];
}

export interface AssessmentDetailState {
    ownerKey: string | null;
    selectedSummary: StudentAssessmentSummary | null;
    detail: StudentAssessmentSummary | null;
    isLoading: boolean;
    error: StudentPortalUiError | null;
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

export const deriveStudentAssessmentIdentityKey = deriveStudentPortalIdentityKey;

export function selectScopedAssessmentView(
    identityKey: string | null,
    listRequestKey: string | null,
    listState: AssessmentListState,
    detailState: AssessmentDetailState,
    offeringsState: AssessmentOfferingsFilterState
) {
    const isListMatch = Boolean(identityKey) && listState.ownerKey === identityKey;
    const isDetailMatch = Boolean(identityKey) && detailState.ownerKey === identityKey;
    const isOfferingsMatch = Boolean(identityKey) && offeringsState.ownerKey === identityKey;

    return {
        items: isListMatch ? listState.items : [],
        pagination: isListMatch ? listState.pagination : undefined,
        offerings: isOfferingsMatch ? offeringsState.offerings : [],
        error: isListMatch ? listState.error : null,
        isLoading: Boolean(listRequestKey && listState.requestKey !== listRequestKey),
        selectedSummary: isDetailMatch ? detailState.selectedSummary : null,
        detail: isDetailMatch ? detailState.detail : null,
        isDetailLoading: isDetailMatch ? detailState.isLoading : false,
        detailError: isDetailMatch ? detailState.error : null,
    };
}

export function shouldCommitScopedResponse(
    activeIdentityKey: string | null,
    capturedIdentityKey: string,
    currentVersion: number,
    capturedVersion: number,
    aborted: boolean
): boolean {
    return (
        Boolean(activeIdentityKey) &&
        activeIdentityKey === capturedIdentityKey &&
        currentVersion === capturedVersion &&
        !aborted
    );
}

const VALID_VISIBLE_STATUS_SET = new Set<string>(STUDENT_ASSESSMENT_VISIBLE_STATUSES);
const VALID_KIND_SET = new Set<string>(STUDENT_ASSESSMENT_KINDS);

export function useStudentAssessments(defaultPageSize = 10) {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();

    const identityKey = useMemo(
        () => deriveStudentAssessmentIdentityKey(user, tenantId, classification),
        [classification, tenantId, user]
    );

    const [filterState, setFilterState] = useState<AssessmentFilterState>({
        ownerKey: null,
        selectedOfferingId: 'ALL',
        statusFilter: 'ALL',
        kindFilter: 'ALL',
        publicationFilter: 'ALL',
        searchInput: '',
        debouncedSearch: '',
        page: 1,
    });
    const [reloadNonce, setReloadNonce] = useState<number>(0);

    const [listState, setListState] = useState<AssessmentListState>({
        ownerKey: null,
        requestKey: null,
        items: [],
        error: null,
    });
    const [offeringsState, setOfferingsState] = useState<AssessmentOfferingsFilterState>({
        ownerKey: null,
        offerings: [],
    });
    const [detailState, setDetailState] = useState<AssessmentDetailState>({
        ownerKey: null,
        selectedSummary: null,
        detail: null,
        isLoading: false,
        error: null,
    });

    const activeIdentityRef = useRef<string | null>(identityKey);

    const offeringsVersionRef = useRef<number>(0);
    const listVersionRef = useRef<number>(0);
    const detailVersionRef = useRef<number>(0);
    const detailAbortRef = useRef<AbortController | null>(null);
    const inFlightDetailRef = useRef<{ ownerKey: string; assessmentId: string } | null>(null);

    const selectedOfferingId =
        filterState.ownerKey === identityKey ? filterState.selectedOfferingId : 'ALL';
    const statusFilter = filterState.ownerKey === identityKey ? filterState.statusFilter : 'ALL';
    const kindFilter = filterState.ownerKey === identityKey ? filterState.kindFilter : 'ALL';
    const publicationFilter =
        filterState.ownerKey === identityKey ? filterState.publicationFilter : 'ALL';
    const searchInput = filterState.ownerKey === identityKey ? filterState.searchInput : '';
    const debouncedSearch =
        filterState.ownerKey === identityKey && filterState.searchInput.trim() !== ''
            ? filterState.debouncedSearch
            : '';
    const page = filterState.ownerKey === identityKey ? filterState.page : 1;

    const searchError = useMemo(
        () => validateStudentAssessmentSearchFilter(searchInput),
        [searchInput]
    );

    const filterValidationError = useMemo(() => {
        if (searchError) return searchError;
        return validateStudentAssessmentQueryFilters({
            ...(selectedOfferingId !== 'ALL' ? { offeringId: selectedOfferingId } : {}),
            ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}),
            ...(kindFilter !== 'ALL' ? { kind: kindFilter } : {}),
            ...(publicationFilter === 'PUBLISHED_RESULTS'
                ? { resultsPublished: true }
                : publicationFilter === 'AWAITING_RESULTS'
                  ? { resultsPublished: false }
                  : {}),
            ...(debouncedSearch ? { search: debouncedSearch } : {}),
        });
    }, [
        debouncedSearch,
        kindFilter,
        publicationFilter,
        searchError,
        selectedOfferingId,
        statusFilter,
    ]);

    const listRequestKey = useMemo(() => {
        if (!identityKey || !user || filterValidationError) return null;
        return `${identityKey}|${selectedOfferingId}|${statusFilter}|${kindFilter}|${publicationFilter}|${debouncedSearch}|${page}|${defaultPageSize}|${reloadNonce}`;
    }, [
        identityKey,
        user,
        filterValidationError,
        selectedOfferingId,
        statusFilter,
        kindFilter,
        publicationFilter,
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
                        kindFilter: 'ALL',
                        publicationFilter: 'ALL',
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

    // Synchronize active identity ref, abort in-flight work, and bump versions on identity changes or unmount.
    useEffect(() => {
        activeIdentityRef.current = identityKey;
        return () => {
            detailAbortRef.current?.abort();
            inFlightDetailRef.current = null;
            offeringsVersionRef.current += 1;
            listVersionRef.current += 1;
            detailVersionRef.current += 1;
        };
    }, [identityKey]);

    useEffect(() => {
        const version = ++offeringsVersionRef.current;
        if (!identityKey || !user) return;

        const capturedIdentity = identityKey;
        const controller = new AbortController();
        listMyStudentCourses({}, tenantId, user, controller.signal)
            .then((response) => {
                if (
                    !shouldCommitScopedResponse(
                        activeIdentityRef.current,
                        capturedIdentity,
                        offeringsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setOfferingsState({
                    ownerKey: capturedIdentity,
                    offerings: response.items,
                });
            })
            .catch(() => {
                if (
                    !shouldCommitScopedResponse(
                        activeIdentityRef.current,
                        capturedIdentity,
                        offeringsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setOfferingsState({
                    ownerKey: capturedIdentity,
                    offerings: [],
                });
            });

        return () => controller.abort();
    }, [identityKey, tenantId, user, reloadNonce]);

    useEffect(() => {
        const version = ++listVersionRef.current;
        if (!identityKey || !user || !listRequestKey) return;

        const capturedIdentity = identityKey;
        const controller = new AbortController();

        listMyAssessments(
            {
                ...(selectedOfferingId !== 'ALL' ? { offeringId: selectedOfferingId } : {}),
                ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}),
                ...(kindFilter !== 'ALL' ? { kind: kindFilter } : {}),
                ...(publicationFilter === 'PUBLISHED_RESULTS'
                    ? { resultsPublished: true }
                    : publicationFilter === 'AWAITING_RESULTS'
                      ? { resultsPublished: false }
                      : {}),
                ...(debouncedSearch ? { search: debouncedSearch } : {}),
                page,
                limit: defaultPageSize,
            },
            tenantId,
            user,
            controller.signal
        )
            .then((response) => {
                if (
                    !shouldCommitScopedResponse(
                        activeIdentityRef.current,
                        capturedIdentity,
                        listVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setListState({
                    ownerKey: capturedIdentity,
                    requestKey: listRequestKey,
                    items: response.items,
                    pagination: response.pagination,
                    error: null,
                });
            })
            .catch((err: unknown) => {
                if (controller.signal.aborted || isAbortError(err)) {
                    return;
                }
                if (
                    !shouldCommitScopedResponse(
                        activeIdentityRef.current,
                        capturedIdentity,
                        listVersionRef.current,
                        version,
                        false
                    )
                ) {
                    return;
                }
                setListState((prev) => ({
                    ownerKey: capturedIdentity,
                    requestKey: listRequestKey,
                    items: prev.ownerKey === capturedIdentity ? prev.items : [],
                    pagination:
                        prev.ownerKey === capturedIdentity ? prev.pagination : undefined,
                    error: toStudentPortalUiError(
                        classifyStudentPortalError(
                            err,
                            'Student assessment endpoints are awaiting backend implementation.',
                            'Unable to load your assessments right now.',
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
        kindFilter,
        publicationFilter,
        debouncedSearch,
        page,
        defaultPageSize,
    ]);

    const openAssessmentDetail = useCallback(
        (assessment: StudentAssessmentSummary, forceRetry = false) => {
            if (!identityKey || !user) return;
            const inFlight = inFlightDetailRef.current;
            if (
                !forceRetry &&
                inFlight &&
                inFlight.ownerKey === identityKey &&
                inFlight.assessmentId === assessment.id
            ) {
                return;
            }

            detailAbortRef.current?.abort();
            const controller = new AbortController();
            detailAbortRef.current = controller;
            const capturedIdentity = identityKey;
            const version = ++detailVersionRef.current;
            inFlightDetailRef.current = {
                ownerKey: capturedIdentity,
                assessmentId: assessment.id,
            };

            setDetailState({
                ownerKey: capturedIdentity,
                selectedSummary: assessment,
                detail: null,
                isLoading: true,
                error: null,
            });

            getMyAssessmentById(
                assessment.id,
                tenantId,
                user,
                controller.signal,
                { offeringId: assessment.offeringId }
            )
                .then((verifiedDetail) => {
                    if (
                        !shouldCommitScopedResponse(
                            activeIdentityRef.current,
                            capturedIdentity,
                            detailVersionRef.current,
                            version,
                            controller.signal.aborted
                        )
                    ) {
                        return;
                    }
                    inFlightDetailRef.current = null;
                    setDetailState({
                        ownerKey: capturedIdentity,
                        selectedSummary: assessment,
                        detail: verifiedDetail,
                        isLoading: false,
                        error: null,
                    });
                })
                .catch((err: unknown) => {
                    if (controller.signal.aborted || isAbortError(err)) {
                        return;
                    }
                    if (
                        !shouldCommitScopedResponse(
                            activeIdentityRef.current,
                            capturedIdentity,
                            detailVersionRef.current,
                            version,
                            false
                        )
                    ) {
                        return;
                    }
                    inFlightDetailRef.current = null;
                    setDetailState({
                        ownerKey: capturedIdentity,
                        selectedSummary: assessment,
                        detail: null,
                        isLoading: false,
                        error: toStudentPortalUiError(
                            classifyStudentPortalError(
                                err,
                                'Student assessment detail endpoint is awaiting backend implementation.',
                                'Unable to verify and load assessment details.',
                                isStudentPortalBackendUnavailableError,
                                isStudentPortalSecurityOrContractError
                            )
                        ),
                    });
                });
        },
        [identityKey, tenantId, user]
    );

    const closeAssessmentDetail = useCallback(() => {
        detailAbortRef.current?.abort();
        inFlightDetailRef.current = null;
        detailVersionRef.current += 1;
        setDetailState({
            ownerKey: identityKey,
            selectedSummary: null,
            detail: null,
            isLoading: false,
            error: null,
        });
    }, [identityKey]);

    const retryDetail = useCallback(() => {
        if (detailState.ownerKey === identityKey && detailState.selectedSummary) {
            openAssessmentDetail(detailState.selectedSummary, true);
        }
    }, [detailState.ownerKey, detailState.selectedSummary, identityKey, openAssessmentDetail]);

    const handleOfferingChange = useCallback(
        (nextOfferingId: string) => {
            const clean = nextOfferingId.trim() || 'ALL';
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: clean,
                statusFilter: prev.ownerKey === identityKey ? prev.statusFilter : 'ALL',
                kindFilter: prev.ownerKey === identityKey ? prev.kindFilter : 'ALL',
                publicationFilter: prev.ownerKey === identityKey ? prev.publicationFilter : 'ALL',
                searchInput: prev.ownerKey === identityKey ? prev.searchInput : '',
                debouncedSearch: prev.ownerKey === identityKey ? prev.debouncedSearch : '',
                page: 1,
            }));
        },
        [identityKey]
    );

    const handleStatusChange = useCallback(
        (nextStatus: string) => {
            const normalized: StudentAssessmentStatusFilter = VALID_VISIBLE_STATUS_SET.has(
                nextStatus
            )
                ? (nextStatus as StudentAssessmentStatus)
                : 'ALL';
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: prev.ownerKey === identityKey ? prev.selectedOfferingId : 'ALL',
                statusFilter: normalized,
                kindFilter: prev.ownerKey === identityKey ? prev.kindFilter : 'ALL',
                publicationFilter: prev.ownerKey === identityKey ? prev.publicationFilter : 'ALL',
                searchInput: prev.ownerKey === identityKey ? prev.searchInput : '',
                debouncedSearch: prev.ownerKey === identityKey ? prev.debouncedSearch : '',
                page: 1,
            }));
        },
        [identityKey]
    );

    const handleKindChange = useCallback(
        (nextKind: string) => {
            const normalized: StudentAssessmentKindFilter = VALID_KIND_SET.has(nextKind)
                ? (nextKind as TeacherAssessmentKind)
                : 'ALL';
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: prev.ownerKey === identityKey ? prev.selectedOfferingId : 'ALL',
                statusFilter: prev.ownerKey === identityKey ? prev.statusFilter : 'ALL',
                kindFilter: normalized,
                publicationFilter: prev.ownerKey === identityKey ? prev.publicationFilter : 'ALL',
                searchInput: prev.ownerKey === identityKey ? prev.searchInput : '',
                debouncedSearch: prev.ownerKey === identityKey ? prev.debouncedSearch : '',
                page: 1,
            }));
        },
        [identityKey]
    );

    const handlePublicationChange = useCallback(
        (nextPub: string) => {
            const normalized: StudentAssessmentPublicationFilter =
                nextPub === 'PUBLISHED_RESULTS' || nextPub === 'AWAITING_RESULTS'
                    ? nextPub
                    : 'ALL';
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: prev.ownerKey === identityKey ? prev.selectedOfferingId : 'ALL',
                statusFilter: prev.ownerKey === identityKey ? prev.statusFilter : 'ALL',
                kindFilter: prev.ownerKey === identityKey ? prev.kindFilter : 'ALL',
                publicationFilter: normalized,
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
                kindFilter: prev.ownerKey === identityKey ? prev.kindFilter : 'ALL',
                publicationFilter: prev.ownerKey === identityKey ? prev.publicationFilter : 'ALL',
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
                kindFilter: prev.ownerKey === identityKey ? prev.kindFilter : 'ALL',
                publicationFilter: prev.ownerKey === identityKey ? prev.publicationFilter : 'ALL',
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
            kindFilter: 'ALL',
            publicationFilter: 'ALL',
            searchInput: '',
            debouncedSearch: '',
            page: 1,
        });
    }, [identityKey]);

    const retry = useCallback(() => {
        setReloadNonce((n) => n + 1);
    }, []);

    const hasActiveFilters =
        selectedOfferingId !== 'ALL' ||
        statusFilter !== 'ALL' ||
        kindFilter !== 'ALL' ||
        publicationFilter !== 'ALL' ||
        debouncedSearch.length > 0;

    const scopedView = selectScopedAssessmentView(
        identityKey,
        listRequestKey,
        listState,
        detailState,
        offeringsState
    );

    return {
        ...scopedView,
        selectedOfferingId,
        setSelectedOfferingId: handleOfferingChange,
        statusFilter,
        setStatusFilter: handleStatusChange,
        kindFilter,
        setKindFilter: handleKindChange,
        publicationFilter,
        setPublicationFilter: handlePublicationChange,
        searchInput,
        setSearchInput: handleSearchInputChange,
        searchError,
        filterValidationError,
        hasActiveFilters,
        page,
        setPage,
        resetFilters,
        retry,
        openAssessmentDetail,
        closeAssessmentDetail,
        retryDetail,
    };
}
