import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useAuth } from '../../../hooks/useAuth';
import type { PaginationMeta } from '../../../types/api.types';
import {
    classifyStudentPortalError,
    deriveStudentPortalIdentityKey,
    toStudentPortalUiError,
    validateStudentAnnouncementSearchFilter,
    type StudentPortalUiError,
} from '../schemas/student-portal-schema';
import {
    getMyCourseAnnouncementById,
    isStudentPortalBackendUnavailableError,
    isStudentPortalSecurityOrContractError,
    listMyCourseAnnouncements,
    listMyStudentCourses,
} from '../services/student-portal-service';
import type {
    StudentEnrolledCourseOffering,
    StudentPublishedAnnouncementDetail,
    StudentPublishedAnnouncementSummary,
} from '../types/student-portal.types';

interface AnnouncementsFilterState {
    ownerKey: string | null;
    selectedOfferingId: string;
    searchInput: string;
    debouncedSearch: string;
    page: number;
}

interface AnnouncementsListState {
    ownerKey: string | null;
    requestKey: string | null;
    items: StudentPublishedAnnouncementSummary[];
    pagination?: PaginationMeta;
    error: StudentPortalUiError | null;
}

interface AnnouncementDetailState {
    ownerKey: string | null;
    selectedSummary: StudentPublishedAnnouncementSummary | null;
    detail: StudentPublishedAnnouncementDetail | null;
    isLoading: boolean;
    error: StudentPortalUiError | null;
}

interface OfferingsFilterState {
    ownerKey: string | null;
    offerings: StudentEnrolledCourseOffering[];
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

function sortAnnouncementsNewestFirst(
    items: readonly StudentPublishedAnnouncementSummary[]
): StudentPublishedAnnouncementSummary[] {
    return [...items].sort((a, b) => {
        const diff = Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
        if (Number.isFinite(diff) && diff !== 0) {
            return diff;
        }
        return b.id.localeCompare(a.id);
    });
}

export function useStudentAnnouncements(defaultPageSize = 10) {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();

    const identityKey = useMemo(
        () => deriveStudentPortalIdentityKey(user, tenantId, classification),
        [classification, tenantId, user]
    );

    const [filterState, setFilterState] = useState<AnnouncementsFilterState>({
        ownerKey: null,
        selectedOfferingId: 'ALL',
        searchInput: '',
        debouncedSearch: '',
        page: 1,
    });
    const [reloadNonce, setReloadNonce] = useState<number>(0);

    const [listState, setListState] = useState<AnnouncementsListState>({
        ownerKey: null,
        requestKey: null,
        items: [],
        error: null,
    });
    const [offeringsState, setOfferingsState] = useState<OfferingsFilterState>({
        ownerKey: null,
        offerings: [],
    });
    const [detailState, setDetailState] = useState<AnnouncementDetailState>({
        ownerKey: null,
        selectedSummary: null,
        detail: null,
        isLoading: false,
        error: null,
    });

    const offeringsVersionRef = useRef<number>(0);
    const listVersionRef = useRef<number>(0);
    const detailVersionRef = useRef<number>(0);
    const detailAbortRef = useRef<AbortController | null>(null);

    const selectedOfferingId =
        filterState.ownerKey === identityKey ? filterState.selectedOfferingId : 'ALL';
    const searchInput = filterState.ownerKey === identityKey ? filterState.searchInput : '';
    const debouncedSearch =
        filterState.ownerKey === identityKey && filterState.searchInput.trim() !== ''
            ? filterState.debouncedSearch
            : '';
    const page = filterState.ownerKey === identityKey ? filterState.page : 1;

    const searchError = useMemo(
        () => validateStudentAnnouncementSearchFilter(searchInput),
        [searchInput]
    );

    const listRequestKey = useMemo(() => {
        if (!identityKey || !user || searchError) return null;
        return `${identityKey}|${selectedOfferingId}|${debouncedSearch}|${page}|${defaultPageSize}|${reloadNonce}`;
    }, [
        identityKey,
        user,
        searchError,
        selectedOfferingId,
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

    // Abort any in-flight modal verification when actor/tenant identity changes or unmounts.
    useEffect(() => {
        return () => {
            detailAbortRef.current?.abort();
            detailVersionRef.current += 1;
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

        listMyCourseAnnouncements(
            {
                ...(selectedOfferingId !== 'ALL' ? { offeringId: selectedOfferingId } : {}),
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
                    items: sortAnnouncementsNewestFirst(response.items),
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
                            'Course announcement API endpoints are not implemented on the backend yet.',
                            'Unable to load published course announcements.',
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
        debouncedSearch,
        page,
        defaultPageSize,
    ]);

    const openAnnouncementDetail = useCallback(
        (announcement: StudentPublishedAnnouncementSummary) => {
            if (!identityKey || !user) return;
            detailAbortRef.current?.abort();
            const controller = new AbortController();
            detailAbortRef.current = controller;
            const version = ++detailVersionRef.current;

            setDetailState({
                ownerKey: identityKey,
                selectedSummary: announcement,
                detail: null,
                isLoading: true,
                error: null,
            });

            getMyCourseAnnouncementById(
                announcement.id,
                tenantId,
                user,
                controller.signal,
                { offeringId: announcement.offeringId }
            )
                .then((freshDetail) => {
                    if (detailVersionRef.current !== version || controller.signal.aborted) return;
                    setDetailState({
                        ownerKey: identityKey,
                        selectedSummary: announcement,
                        detail: freshDetail,
                        isLoading: false,
                        error: null,
                    });
                })
                .catch((err: unknown) => {
                    if (
                        detailVersionRef.current !== version ||
                        controller.signal.aborted ||
                        isAbortError(err)
                    ) {
                        return;
                    }
                    setDetailState({
                        ownerKey: identityKey,
                        selectedSummary: announcement,
                        detail: null,
                        isLoading: false,
                        error: toStudentPortalUiError(
                            classifyStudentPortalError(
                                err,
                                'Course announcement detail endpoint is not implemented on the backend yet.',
                                'Unable to load announcement details.',
                                isStudentPortalBackendUnavailableError,
                                isStudentPortalSecurityOrContractError
                            )
                        ),
                    });
                });
        },
        [identityKey, tenantId, user]
    );

    const closeAnnouncementDetail = useCallback(() => {
        detailAbortRef.current?.abort();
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
            openAnnouncementDetail(detailState.selectedSummary);
        }
    }, [detailState.ownerKey, detailState.selectedSummary, identityKey, openAnnouncementDetail]);

    const handleOfferingChange = useCallback(
        (offeringId: string) => {
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: offeringId || 'ALL',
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
            searchInput: '',
            debouncedSearch: '',
            page: 1,
        });
    }, [identityKey]);

    const retry = useCallback(() => {
        setReloadNonce((n) => n + 1);
    }, []);

    const hasActiveFilters = selectedOfferingId !== 'ALL' || debouncedSearch.length > 0;
    const isScopedMatch = listState.ownerKey === identityKey;
    const isDetailMatch = detailState.ownerKey === identityKey;
    const isLoading = Boolean(listRequestKey && listState.requestKey !== listRequestKey);

    return {
        items: isScopedMatch ? listState.items : [],
        pagination: isScopedMatch ? listState.pagination : undefined,
        offerings: offeringsState.ownerKey === identityKey ? offeringsState.offerings : [],
        isLoading,
        error: isScopedMatch ? listState.error : null,
        selectedOfferingId,
        setSelectedOfferingId: handleOfferingChange,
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
        isDetailLoading: isDetailMatch ? detailState.isLoading : false,
        detailError: isDetailMatch ? detailState.error : null,
        openAnnouncementDetail,
        closeAnnouncementDetail,
        retryDetail,
    };
}
