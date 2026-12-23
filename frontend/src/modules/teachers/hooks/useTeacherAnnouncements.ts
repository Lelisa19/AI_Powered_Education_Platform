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
    archiveMyAnnouncement,
    createMyAnnouncement,
    deleteDraftAnnouncement,
    formatTeacherPortalOperationError,
    getMyAnnouncementById,
    isTeacherPortalBackendUnavailableError,
    isTeacherPortalSecurityOrContractError,
    listMyAnnouncementOfferings,
    listMyAnnouncements,
    publishMyAnnouncement,
    updateMyAnnouncement,
} from '../services/teacher-portal-service';
import type {
    CreateTeacherAnnouncementRequest,
    TeacherAnnouncementFieldErrors,
    TeacherAnnouncementOfferingSummary,
    TeacherAnnouncementStatus,
    TeacherAnnouncementSummary,
    UpdateTeacherAnnouncementRequest,
} from '../types/teacher-portal.types';
import type { TeacherPortalErrorKind } from './useTeacherDashboard';

export type TeacherAnnouncementStatusFilter = 'ALL' | TeacherAnnouncementStatus;

export interface TeacherAnnouncementFilterState {
    page: number;
    limit: number;
    search: string;
    status: TeacherAnnouncementStatusFilter;
    offeringId: string;
}

export type TeacherAnnouncementDetailErrorKind =
    | 'NONE'
    | 'BACKEND_UNAVAILABLE'
    | 'INVALID_OR_UNAUTHORIZED'
    | 'PERMISSION_DENIED'
    | 'AUTH_ERROR'
    | 'SECURITY_OR_CONTRACT'
    | 'REQUEST_FAILED';

export interface AnnouncementSubmitResult {
    ok: boolean;
    announcement?: TeacherAnnouncementSummary;
    errorMessage?: string;
    isBackendUnavailable?: boolean;
    fieldErrors?: TeacherAnnouncementFieldErrors;
}

export interface AnnouncementActionResult {
    ok: boolean;
    deletedId?: string;
    announcement?: TeacherAnnouncementSummary;
    errorMessage?: string;
    isBackendUnavailable?: boolean;
}

export interface AnnouncementEditVerificationResult {
    ok: boolean;
    announcement?: TeacherAnnouncementSummary;
    errorMessage?: string;
    errorKind?: TeacherAnnouncementDetailErrorKind;
}

export const DEFAULT_TEACHER_ANNOUNCEMENT_FILTERS: TeacherAnnouncementFilterState = {
    page: 1,
    limit: 12,
    search: '',
    status: 'ALL',
    offeringId: '',
};

const SEARCH_DEBOUNCE_MS = 250;

const EMPTY_ANNOUNCEMENTS: TeacherAnnouncementSummary[] = [];
const EMPTY_OFFERINGS: TeacherAnnouncementOfferingSummary[] = [];

interface ScopedDetailState {
    ownerKey: string | null;
    announcementId: string | null;
    detail: TeacherAnnouncementSummary | null;
    isOwnershipVerified: boolean;
    error: string | null;
    errorKind: TeacherAnnouncementDetailErrorKind;
}

interface ScopedListState {
    ownerKey: string | null;
    items: TeacherAnnouncementSummary[];
    pagination: PaginationMeta | null;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
    settledCycleKey: string;
}

interface ScopedOfferingsState {
    ownerKey: string | null;
    items: TeacherAnnouncementOfferingSummary[];
    error: string | null;
    isBackendUnavailable: boolean;
    settledCycleKey: string;
}

interface ScopedFiltersState {
    ownerKey: string | null;
    filters: TeacherAnnouncementFilterState;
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
    items: EMPTY_ANNOUNCEMENTS,
    pagination: null,
    error: null,
    errorKind: 'NONE',
    settledCycleKey: '',
};

const INITIAL_OFFERINGS_STATE: ScopedOfferingsState = {
    ownerKey: null,
    items: EMPTY_OFFERINGS,
    error: null,
    isBackendUnavailable: false,
    settledCycleKey: '',
};

const INITIAL_DETAIL_STATE: ScopedDetailState = {
    ownerKey: null,
    announcementId: null,
    detail: null,
    isOwnershipVerified: false,
    error: null,
    errorKind: 'NONE',
};

function classifyListFetchError(
    err: unknown,
    unavailableMessage: string
): { kind: TeacherPortalErrorKind; message: string } {
    if (isTeacherPortalSecurityOrContractError(err)) {
        return {
            kind: 'SECURITY_OR_CONTRACT',
            message: formatTeacherPortalOperationError(
                err,
                'Backend announcement payload failed tenant or ownership validation.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 401) {
        return {
            kind: 'AUTH_ERROR',
            message: formatTeacherPortalOperationError(
                err,
                'Your authentication session is no longer valid.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 403) {
        return {
            kind: 'PERMISSION_DENIED',
            message: formatTeacherPortalOperationError(
                err,
                'You do not have permission to access Course Announcements.'
            ),
        };
    }

    if (isTeacherPortalBackendUnavailableError(err)) {
        return { kind: 'BACKEND_UNAVAILABLE', message: unavailableMessage };
    }

    return {
        kind: 'REQUEST_FAILED',
        message: formatTeacherPortalOperationError(err, 'Unable to load announcements.'),
    };
}

function classifyDetailFetchError(err: unknown): {
    kind: TeacherAnnouncementDetailErrorKind;
    message: string;
} {
    if (isTeacherPortalSecurityOrContractError(err)) {
        return {
            kind: 'SECURITY_OR_CONTRACT',
            message: formatTeacherPortalOperationError(
                err,
                'Announcement response failed tenant or ownership validation.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 401) {
        return {
            kind: 'AUTH_ERROR',
            message: formatTeacherPortalOperationError(
                err,
                'Session authentication failed while loading announcement details.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 403) {
        return {
            kind: 'PERMISSION_DENIED',
            message: formatTeacherPortalOperationError(
                err,
                'You are not authorized to view this announcement.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 404) {
        const isExplicitMissing =
            !/cannot (get|post|put|patch|delete)/i.test(err.message) &&
            !/(route|endpoint|not implemented|unavailable)/i.test(err.message) &&
            /(not found|does not exist|unassigned|not assigned|unknown announcement)/i.test(
                err.message
            );
        if (isExplicitMissing) {
            return {
                kind: 'INVALID_OR_UNAUTHORIZED',
                message: 'This announcement was not found or does not belong to your offerings.',
            };
        }
        return {
            kind: 'BACKEND_UNAVAILABLE',
            message:
                'Announcement detail endpoint (GET /lms/announcements/:id) is awaiting backend implementation, or the requested announcement is unavailable.',
        };
    }

    if (isTeacherPortalBackendUnavailableError(err)) {
        return {
            kind: 'BACKEND_UNAVAILABLE',
            message:
                'Announcement detail endpoint (GET /lms/announcements/:id) is awaiting backend implementation.',
        };
    }

    return {
        kind: 'REQUEST_FAILED',
        message: formatTeacherPortalOperationError(err, 'Unable to verify announcement details.'),
    };
}

export interface UseTeacherAnnouncementsOptions {
    selectedAnnouncementId?: string | null;
}

export interface UseTeacherAnnouncementsResult {
    authOrTenantError: string | null;
    isSchoolSessionValid: boolean;
    tenantId: string | null;
    schoolName: string | null;

    canReadAnnouncements: boolean;
    canCreateAnnouncements: boolean;
    canUpdateAnnouncements: boolean;
    canDeleteAnnouncements: boolean;
    canPublishAnnouncements: boolean;
    canCreateAndPublish: boolean;

    // Authorized canonical offerings (under announcements.read only)
    offerings: TeacherAnnouncementOfferingSummary[];
    isOfferingsLoading: boolean;
    offeringsError: string | null;
    isOfferingsBackendUnavailable: boolean;
    reloadOfferings: () => void;

    // Directory list & filters
    announcements: TeacherAnnouncementSummary[];
    pagination: PaginationMeta | null;
    isLoading: boolean;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
    filters: TeacherAnnouncementFilterState;
    searchInput: string;
    setSearchInput: (value: string) => void;
    setStatusFilter: (status: TeacherAnnouncementStatusFilter) => void;
    setOfferingFilter: (offeringId: string) => void;
    setPage: (page: number) => void;
    resetFilters: () => void;
    reloadList: () => void;

    // Selected detail & fail-closed ownership verification
    selectedAnnouncementId: string | null;
    selectedAnnouncementDetail: TeacherAnnouncementSummary | null;
    isDetailLoading: boolean;
    isDetailOwnershipVerified: boolean;
    detailError: string | null;
    detailErrorKind: TeacherAnnouncementDetailErrorKind;
    retryAnnouncementDetail: () => void;

    // Mutations
    isSubmitting: boolean;
    isVerifyingEdit: boolean;
    submitCreateAnnouncement: (
        payload: CreateTeacherAnnouncementRequest
    ) => Promise<AnnouncementSubmitResult>;
    verifyAnnouncementForEdit: (
        announcementId: string
    ) => Promise<AnnouncementEditVerificationResult>;
    submitUpdateAnnouncement: (
        announcementId: string,
        payload: UpdateTeacherAnnouncementRequest
    ) => Promise<AnnouncementSubmitResult>;
    submitPublishAnnouncement: (announcementId: string) => Promise<AnnouncementActionResult>;
    submitArchiveAnnouncement: (announcementId: string) => Promise<AnnouncementActionResult>;
    submitDeleteDraftAnnouncement: (announcementId: string) => Promise<AnnouncementActionResult>;
}

export function useTeacherAnnouncements(
    options: UseTeacherAnnouncementsOptions = {}
): UseTeacherAnnouncementsResult {
    const { user, isAuthenticated } = useAuth();
    const { tenantId, schoolName, classification } = useTenantContext();
    const { hasAllPermissions, hasPermission, hasRole } = usePermissions();

    const cleanSelectedAnnouncementId = options.selectedAnnouncementId?.trim() || null;

    const isTeacher = hasRole('TEACHER');
    const canReadAnnouncements = hasAllPermissions([
        ...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ANNOUNCEMENTS,
    ]);
    const canCreateAnnouncements = hasPermission(PERMISSIONS.ANNOUNCEMENTS.CREATE);
    const canUpdateAnnouncements = hasPermission(PERMISSIONS.ANNOUNCEMENTS.UPDATE);
    const canDeleteAnnouncements = hasPermission(PERMISSIONS.ANNOUNCEMENTS.DELETE);
    const canPublishAnnouncements = hasPermission(PERMISSIONS.ANNOUNCEMENTS.PUBLISH);
    const canCreateAndPublish = canCreateAnnouncements && canPublishAnnouncements;

    const session = deriveTeacherPortalSession(
        user,
        tenantId,
        classification,
        isTeacher,
        isAuthenticated,
        {
            unauthenticated: 'Sign in with a Teacher account to continue.',
            invalidAccountOrRole:
                'Teacher portal access requires a SCHOOL account with the canonical TEACHER role.',
            missingTenant:
                'Course Announcements are only accessible within an active school tenant.',
            mismatchedTenant:
                'Authenticated session tenant does not match active school context.',
            missingUserId: 'Authenticated teacher identity is missing or invalid.',
        }
    );

    const verifiedTenantId = session.identity?.tenantId ?? null;
    const verifiedTeacherId = session.identity?.teacherId ?? null;
    const activeIdentityKey = session.identity?.identityKey ?? null;

    const isSchoolSessionValid = session.isSchoolSessionValid && canReadAnnouncements;
    const authOrTenantError =
        session.authOrTenantError ??
        (!canReadAnnouncements
            ? 'You do not have permission (announcements.read) to view Announcements.'
            : null);

    const readOwnerKey = deriveTeacherOwnerKey(
        session.identity,
        canReadAnnouncements,
        SCHOOL_TEACHER_ROUTE_PERMISSIONS.ANNOUNCEMENTS.join('+')
    );
    const createOwnerKey = deriveTeacherOwnerKey(
        session.identity,
        canReadAnnouncements && canCreateAnnouncements,
        `${SCHOOL_TEACHER_ROUTE_PERMISSIONS.ANNOUNCEMENTS.join('+')}+${PERMISSIONS.ANNOUNCEMENTS.CREATE}`
    );
    const createPublishOwnerKey = deriveTeacherOwnerKey(
        session.identity,
        canReadAnnouncements && canCreateAndPublish,
        `${SCHOOL_TEACHER_ROUTE_PERMISSIONS.ANNOUNCEMENTS.join('+')}+${PERMISSIONS.ANNOUNCEMENTS.CREATE}+${PERMISSIONS.ANNOUNCEMENTS.PUBLISH}`
    );
    const updateOwnerKey = deriveTeacherOwnerKey(
        session.identity,
        canReadAnnouncements && canUpdateAnnouncements,
        `${SCHOOL_TEACHER_ROUTE_PERMISSIONS.ANNOUNCEMENTS.join('+')}+${PERMISSIONS.ANNOUNCEMENTS.UPDATE}`
    );
    const publishOwnerKey = deriveTeacherOwnerKey(
        session.identity,
        canReadAnnouncements && canPublishAnnouncements,
        `${SCHOOL_TEACHER_ROUTE_PERMISSIONS.ANNOUNCEMENTS.join('+')}+${PERMISSIONS.ANNOUNCEMENTS.PUBLISH}`
    );
    const deleteOwnerKey = deriveTeacherOwnerKey(
        session.identity,
        canReadAnnouncements && canDeleteAnnouncements,
        `${SCHOOL_TEACHER_ROUTE_PERMISSIONS.ANNOUNCEMENTS.join('+')}+${PERMISSIONS.ANNOUNCEMENTS.DELETE}`
    );

    const [filtersState, setFiltersState] = useState<ScopedFiltersState>({
        ownerKey: null,
        filters: DEFAULT_TEACHER_ANNOUNCEMENT_FILTERS,
    });
    const [searchInputState, setSearchInputState] = useState<ScopedSearchInputState>({
        ownerKey: null,
        value: '',
    });
    const [reloadToken, setReloadToken] = useState(0);
    const [offeringsReloadToken, setOfferingsReloadToken] = useState(0);
    const [detailReloadToken, setDetailReloadToken] = useState(0);

    // Announcements directory state
    const [listState, setListState] = useState<ScopedListState>(INITIAL_LIST_STATE);

    // Canonical offerings state
    const [offeringsState, setOfferingsState] =
        useState<ScopedOfferingsState>(INITIAL_OFFERINGS_STATE);

    // Selected detail state
    const [scopedDetail, setScopedDetail] = useState<ScopedDetailState>(INITIAL_DETAIL_STATE);
    const [settledDetailCycleKey, setSettledDetailCycleKey] = useState('');

    // Mutations state
    const [submitUiState, setSubmitUiState] = useState<ScopedActionActiveState>({
        ownerKey: null,
        active: false,
    });
    const [verifyEditUiState, setVerifyEditUiState] = useState<ScopedActionActiveState>({
        ownerKey: null,
        active: false,
    });

    const listVersionRef = useRef(0);
    const offeringsVersionRef = useRef(0);
    const detailVersionRef = useRef(0);
    const activeIdentityRef = useRef<string | null>(activeIdentityKey);
    const activeReadOwnerRef = useRef<string | null>(readOwnerKey);
    const activeCreateOwnerRef = useRef<string | null>(createOwnerKey);
    const activeCreatePublishOwnerRef = useRef<string | null>(createPublishOwnerKey);
    const activeUpdateOwnerRef = useRef<string | null>(updateOwnerKey);
    const activePublishOwnerRef = useRef<string | null>(publishOwnerKey);
    const activeDeleteOwnerRef = useRef<string | null>(deleteOwnerKey);
    const inFlightSubmitIdentityRef = useRef<string | null>(null);
    const searchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const verifyEditAbortControllerRef = useRef<AbortController | null>(null);

    const filters =
        readOwnerKey && filtersState.ownerKey === readOwnerKey
            ? filtersState.filters
            : DEFAULT_TEACHER_ANNOUNCEMENT_FILTERS;

    const searchInput =
        readOwnerKey && searchInputState.ownerKey === readOwnerKey ? searchInputState.value : '';

    const isOfferingsOwned = Boolean(readOwnerKey && offeringsState.ownerKey === readOwnerKey);
    const offerings = isOfferingsOwned ? offeringsState.items : EMPTY_OFFERINGS;
    const offeringsError = isOfferingsOwned ? offeringsState.error : null;
    const isOfferingsBackendUnavailable = isOfferingsOwned
        ? offeringsState.isBackendUnavailable
        : false;
    const settledOfferingsCycleKey = isOfferingsOwned ? offeringsState.settledCycleKey : '';

    const isListOwned = Boolean(readOwnerKey && listState.ownerKey === readOwnerKey);
    const announcements = isListOwned ? listState.items : EMPTY_ANNOUNCEMENTS;
    const pagination = isListOwned ? listState.pagination : null;
    const listError = isListOwned ? listState.error : null;
    const listErrorKind = isListOwned ? listState.errorKind : 'NONE';
    const settledListCycleKey = isListOwned ? listState.settledCycleKey : '';

    const activeListCycleKey = readOwnerKey
        ? `${readOwnerKey}::${filters.page}::${filters.limit}::${filters.search}::${filters.status}::${filters.offeringId}::${reloadToken}`
        : '';

    const activeOfferingsCycleKey = readOwnerKey
        ? `${readOwnerKey}::${offeringsReloadToken}`
        : '';

    const activeDetailCycleKey =
        readOwnerKey && cleanSelectedAnnouncementId
            ? `${readOwnerKey}::${cleanSelectedAnnouncementId}::${detailReloadToken}`
            : '';

    const isDetailOwned = Boolean(
        readOwnerKey &&
            cleanSelectedAnnouncementId &&
            scopedDetail.ownerKey === readOwnerKey &&
            scopedDetail.announcementId === cleanSelectedAnnouncementId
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
                        prev.ownerKey === activeIdentityKey
                            ? { ownerKey: null, active: false }
                            : prev
                    );
                });
            }
        };
    }, [activeIdentityKey]);

    useEffect(() => {
        activeReadOwnerRef.current = readOwnerKey;
        return () => {
            if (activeReadOwnerRef.current === readOwnerKey) {
                activeReadOwnerRef.current = null;
            }
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
                searchDebounceTimerRef.current = null;
            }
            listVersionRef.current += 1;
            offeringsVersionRef.current += 1;
            detailVersionRef.current += 1;
            if (readOwnerKey) {
                queueMicrotask(() => {
                    setListState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_LIST_STATE : prev
                    );
                    setOfferingsState((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_OFFERINGS_STATE : prev
                    );
                    setScopedDetail((prev) =>
                        prev.ownerKey === readOwnerKey ? INITIAL_DETAIL_STATE : prev
                    );
                    setFiltersState((prev) =>
                        prev.ownerKey === readOwnerKey
                            ? { ownerKey: null, filters: DEFAULT_TEACHER_ANNOUNCEMENT_FILTERS }
                            : prev
                    );
                    setSearchInputState((prev) =>
                        prev.ownerKey === readOwnerKey ? { ownerKey: null, value: '' } : prev
                    );
                });
            }
        };
    }, [readOwnerKey]);

    useEffect(() => {
        activeCreateOwnerRef.current = createOwnerKey;
        return () => {
            if (activeCreateOwnerRef.current === createOwnerKey) {
                activeCreateOwnerRef.current = null;
            }
        };
    }, [createOwnerKey]);

    useEffect(() => {
        activeCreatePublishOwnerRef.current = createPublishOwnerKey;
        return () => {
            if (activeCreatePublishOwnerRef.current === createPublishOwnerKey) {
                activeCreatePublishOwnerRef.current = null;
            }
        };
    }, [createPublishOwnerKey]);

    useEffect(() => {
        activeUpdateOwnerRef.current = updateOwnerKey;
        return () => {
            if (activeUpdateOwnerRef.current === updateOwnerKey) {
                activeUpdateOwnerRef.current = null;
            }
            verifyEditAbortControllerRef.current?.abort();
            verifyEditAbortControllerRef.current = null;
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
        activePublishOwnerRef.current = publishOwnerKey;
        return () => {
            if (activePublishOwnerRef.current === publishOwnerKey) {
                activePublishOwnerRef.current = null;
            }
        };
    }, [publishOwnerKey]);

    useEffect(() => {
        activeDeleteOwnerRef.current = deleteOwnerKey;
        return () => {
            if (activeDeleteOwnerRef.current === deleteOwnerKey) {
                activeDeleteOwnerRef.current = null;
            }
        };
    }, [deleteOwnerKey]);

    useEffect(() => {
        return () => {
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
            }
            verifyEditAbortControllerRef.current?.abort();
        };
    }, []);

    // Fetch canonical offerings under announcements.read only
    useEffect(() => {
        if (!activeOfferingsCycleKey || !readOwnerKey || !verifiedTenantId || !verifiedTeacherId) {
            return;
        }

        const capturedOwnerKey = readOwnerKey;
        const capturedCycleKey = activeOfferingsCycleKey;
        const version = ++offeringsVersionRef.current;
        const controller = new AbortController();

        void (async () => {
            try {
                const response = await listMyAnnouncementOfferings(
                    verifiedTenantId,
                    user,
                    controller.signal
                );
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        offeringsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setOfferingsState({
                    ownerKey: capturedOwnerKey,
                    items: response.items,
                    error: null,
                    isBackendUnavailable: false,
                    settledCycleKey: capturedCycleKey,
                });
            } catch (err: unknown) {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        offeringsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                const classified = classifyListFetchError(
                    err,
                    'Announcement offerings endpoint (GET /lms/announcements/offerings) is awaiting backend implementation.'
                );
                setOfferingsState({
                    ownerKey: capturedOwnerKey,
                    items: EMPTY_OFFERINGS,
                    error: classified.message,
                    isBackendUnavailable: classified.kind === 'BACKEND_UNAVAILABLE',
                    settledCycleKey: capturedCycleKey,
                });
            }
        })();

        return () => {
            controller.abort();
        };
    }, [activeOfferingsCycleKey, readOwnerKey, user, verifiedTeacherId, verifiedTenantId]);

    // Fetch announcements directory
    useEffect(() => {
        if (!activeListCycleKey || !readOwnerKey || !verifiedTenantId || !verifiedTeacherId) {
            return;
        }

        const capturedOwnerKey = readOwnerKey;
        const capturedCycleKey = activeListCycleKey;
        const version = ++listVersionRef.current;
        const controller = new AbortController();

        void (async () => {
            try {
                const response = await listMyAnnouncements(
                    {
                        page: filters.page,
                        limit: filters.limit,
                        ...(filters.search ? { search: filters.search } : {}),
                        ...(filters.status !== 'ALL' ? { status: filters.status } : {}),
                        ...(filters.offeringId ? { offeringId: filters.offeringId } : {}),
                    },
                    verifiedTenantId,
                    user,
                    controller.signal
                );

                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        listVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setListState({
                    ownerKey: capturedOwnerKey,
                    items: response.items,
                    pagination: response.pagination ?? {
                        page: filters.page,
                        limit: filters.limit,
                        total: response.items.length,
                        totalPages: Math.max(1, Math.ceil(response.items.length / filters.limit)),
                    },
                    error: null,
                    errorKind: 'NONE',
                    settledCycleKey: capturedCycleKey,
                });
            } catch (err: unknown) {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        listVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                const classified = classifyListFetchError(
                    err,
                    'Announcements endpoint (GET /lms/announcements) is awaiting backend implementation.'
                );
                setListState({
                    ownerKey: capturedOwnerKey,
                    items: EMPTY_ANNOUNCEMENTS,
                    pagination: null,
                    error: classified.message,
                    errorKind: classified.kind,
                    settledCycleKey: capturedCycleKey,
                });
            }
        })();

        return () => {
            controller.abort();
        };
    }, [
        activeListCycleKey,
        filters.limit,
        filters.offeringId,
        filters.page,
        filters.search,
        filters.status,
        readOwnerKey,
        user,
        verifiedTeacherId,
        verifiedTenantId,
    ]);

    // Fetch selected announcement detail for fail-closed ownership verification
    useEffect(() => {
        if (
            !activeDetailCycleKey ||
            !cleanSelectedAnnouncementId ||
            !readOwnerKey ||
            !verifiedTenantId ||
            !verifiedTeacherId
        ) {
            return;
        }

        const capturedOwnerKey = readOwnerKey;
        const capturedAnnouncementId = cleanSelectedAnnouncementId;
        const capturedCycleKey = activeDetailCycleKey;
        const version = ++detailVersionRef.current;
        const controller = new AbortController();

        void (async () => {
            try {
                const detail = await getMyAnnouncementById(
                    capturedAnnouncementId,
                    verifiedTenantId,
                    user,
                    controller.signal
                );

                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        detailVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setScopedDetail({
                    ownerKey: capturedOwnerKey,
                    announcementId: capturedAnnouncementId,
                    detail,
                    isOwnershipVerified: true,
                    error: null,
                    errorKind: 'NONE',
                });
                setSettledDetailCycleKey(capturedCycleKey);
            } catch (err: unknown) {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeReadOwnerRef.current,
                        capturedOwnerKey,
                        detailVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                const classified = classifyDetailFetchError(err);
                setScopedDetail({
                    ownerKey: capturedOwnerKey,
                    announcementId: capturedAnnouncementId,
                    detail: null,
                    isOwnershipVerified: false,
                    error: classified.message,
                    errorKind: classified.kind,
                });
                setSettledDetailCycleKey(capturedCycleKey);
            }
        })();

        return () => {
            controller.abort();
        };
    }, [
        activeDetailCycleKey,
        cleanSelectedAnnouncementId,
        readOwnerKey,
        user,
        verifiedTeacherId,
        verifiedTenantId,
    ]);

    const applyAnnouncementUpdateForOwner = useCallback(
        (targetOwnerKey: string | null, updated: TeacherAnnouncementSummary) => {
            if (!targetOwnerKey || activeReadOwnerRef.current !== targetOwnerKey) {
                return;
            }
            setListState((prev) => {
                if (prev.ownerKey !== targetOwnerKey) return prev;
                return {
                    ...prev,
                    items: prev.items.map((item) => (item.id === updated.id ? updated : item)),
                };
            });
            setScopedDetail((prev) => {
                if (prev.ownerKey !== targetOwnerKey || prev.announcementId !== updated.id) {
                    return prev;
                }
                return {
                    ownerKey: targetOwnerKey,
                    announcementId: updated.id,
                    detail: updated,
                    isOwnershipVerified: true,
                    error: null,
                    errorKind: 'NONE',
                };
            });
        },
        []
    );

    const setSearchInput = useCallback(
        (value: string) => {
            if (searchDebounceTimerRef.current !== null) {
                clearTimeout(searchDebounceTimerRef.current);
                searchDebounceTimerRef.current = null;
            }
            if (!readOwnerKey) return;

            const capturedOwnerKey = readOwnerKey;
            setSearchInputState({ ownerKey: capturedOwnerKey, value });
            const trimmed = value.trim();
            searchDebounceTimerRef.current = setTimeout(() => {
                searchDebounceTimerRef.current = null;
                if (activeReadOwnerRef.current !== capturedOwnerKey) return;
                setFiltersState((prev) => {
                    const base =
                        prev.ownerKey === capturedOwnerKey
                            ? prev.filters
                            : DEFAULT_TEACHER_ANNOUNCEMENT_FILTERS;
                    if (prev.ownerKey === capturedOwnerKey && base.search === trimmed) {
                        return prev;
                    }
                    return {
                        ownerKey: capturedOwnerKey,
                        filters: { ...base, page: 1, search: trimmed },
                    };
                });
            }, SEARCH_DEBOUNCE_MS);
        },
        [readOwnerKey]
    );

    const setStatusFilter = useCallback(
        (status: TeacherAnnouncementStatusFilter) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;
            setFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey
                        ? prev.filters
                        : DEFAULT_TEACHER_ANNOUNCEMENT_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: { ...base, page: 1, status },
                };
            });
        },
        [readOwnerKey]
    );

    const setOfferingFilter = useCallback(
        (offeringId: string) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;
            setFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey
                        ? prev.filters
                        : DEFAULT_TEACHER_ANNOUNCEMENT_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: { ...base, page: 1, offeringId },
                };
            });
        },
        [readOwnerKey]
    );

    const setPage = useCallback(
        (page: number) => {
            if (!readOwnerKey) return;
            const capturedOwnerKey = readOwnerKey;
            setFiltersState((prev) => {
                const base =
                    prev.ownerKey === capturedOwnerKey
                        ? prev.filters
                        : DEFAULT_TEACHER_ANNOUNCEMENT_FILTERS;
                return {
                    ownerKey: capturedOwnerKey,
                    filters: { ...base, page: Math.max(1, page) },
                };
            });
        },
        [readOwnerKey]
    );

    const resetFilters = useCallback(() => {
        if (searchDebounceTimerRef.current !== null) {
            clearTimeout(searchDebounceTimerRef.current);
            searchDebounceTimerRef.current = null;
        }
        if (!readOwnerKey) return;
        setSearchInputState({ ownerKey: readOwnerKey, value: '' });
        setFiltersState({
            ownerKey: readOwnerKey,
            filters: DEFAULT_TEACHER_ANNOUNCEMENT_FILTERS,
        });
    }, [readOwnerKey]);

    const reloadList = useCallback(() => {
        if (!readOwnerKey) return;
        setReloadToken((n) => n + 1);
    }, [readOwnerKey]);

    const reloadOfferings = useCallback(() => {
        if (!readOwnerKey) return;
        setOfferingsReloadToken((n) => n + 1);
    }, [readOwnerKey]);

    const retryAnnouncementDetail = useCallback(() => {
        if (!readOwnerKey || !cleanSelectedAnnouncementId) return;
        setDetailReloadToken((n) => n + 1);
    }, [cleanSelectedAnnouncementId, readOwnerKey]);

    const submitCreateAnnouncement = useCallback(
        async (
            payload: CreateTeacherAnnouncementRequest
        ): Promise<AnnouncementSubmitResult> => {
            const wantsImmediatePublish = payload.status === 'PUBLISHED';
            if (
                !createOwnerKey ||
                !readOwnerKey ||
                !activeIdentityKey ||
                !verifiedTenantId ||
                (wantsImmediatePublish && !createPublishOwnerKey)
            ) {
                return {
                    ok: false,
                    errorMessage: wantsImmediatePublish
                        ? 'Creating and immediately publishing requires both announcements.create and announcements.publish.'
                        : 'You do not have permission to create course announcements.',
                };
            }
            if (inFlightSubmitIdentityRef.current === activeIdentityKey) {
                return { ok: false, errorMessage: 'Another request is already in progress.' };
            }

            const capturedIdentityKey = activeIdentityKey;
            const capturedCreateOwnerKey = createOwnerKey;
            const capturedCreatePublishOwnerKey = createPublishOwnerKey;
            const capturedReadOwnerKey = readOwnerKey;

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitUiState({ ownerKey: capturedIdentityKey, active: true });
            try {
                const created = await createMyAnnouncement(payload, verifiedTenantId, user);
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeCreateOwnerRef.current !== capturedCreateOwnerKey ||
                    activeReadOwnerRef.current !== capturedReadOwnerKey ||
                    (wantsImmediatePublish &&
                        activeCreatePublishOwnerRef.current !== capturedCreatePublishOwnerKey)
                ) {
                    return {
                        ok: false,
                        errorMessage:
                            'Session or permission changed while creating announcement.',
                    };
                }
                setReloadToken((n) => n + 1);
                return { ok: true, announcement: created };
            } catch (err: unknown) {
                if (err instanceof ApiError && err.validationErrors) {
                    const mapped = mapBackendTeacherPortalFieldErrors(err.validationErrors, [
                        'offeringId',
                        'title',
                        'body',
                    ]);
                    return {
                        ok: false,
                        errorMessage: formatTeacherPortalOperationError(
                            err,
                            'Resolve the highlighted validation errors.'
                        ),
                        fieldErrors: Object.keys(mapped).length > 0 ? mapped : undefined,
                    };
                }
                return {
                    ok: false,
                    isBackendUnavailable: isTeacherPortalBackendUnavailableError(err),
                    errorMessage: formatTeacherPortalOperationError(
                        err,
                        'Unable to create announcement.'
                    ),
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
            createOwnerKey,
            createPublishOwnerKey,
            readOwnerKey,
            user,
            verifiedTenantId,
        ]
    );

    const verifyAnnouncementForEdit = useCallback(
        async (announcementId: string): Promise<AnnouncementEditVerificationResult> => {
            const cleanId = announcementId.trim();
            if (!cleanId) {
                return {
                    ok: false,
                    errorKind: 'INVALID_OR_UNAUTHORIZED',
                    errorMessage: 'Announcement identifier is required.',
                };
            }
            if (!updateOwnerKey || !readOwnerKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorKind: 'PERMISSION_DENIED',
                    errorMessage: 'You do not have permission to edit announcements.',
                };
            }

            const capturedUpdateOwnerKey = updateOwnerKey;
            const capturedReadOwnerKey = readOwnerKey;
            verifyEditAbortControllerRef.current?.abort();
            const controller = new AbortController();
            verifyEditAbortControllerRef.current = controller;
            setVerifyEditUiState({ ownerKey: capturedUpdateOwnerKey, active: true });

            try {
                const verified = await getMyAnnouncementById(
                    cleanId,
                    verifiedTenantId,
                    user,
                    controller.signal
                );
                if (
                    controller.signal.aborted ||
                    activeUpdateOwnerRef.current !== capturedUpdateOwnerKey ||
                    activeReadOwnerRef.current !== capturedReadOwnerKey
                ) {
                    return {
                        ok: false,
                        errorKind: 'REQUEST_FAILED',
                        errorMessage: 'Announcement verification cancelled.',
                    };
                }
                setScopedDetail({
                    ownerKey: capturedReadOwnerKey,
                    announcementId: cleanId,
                    detail: verified,
                    isOwnershipVerified: true,
                    error: null,
                    errorKind: 'NONE',
                });
                return { ok: true, announcement: verified };
            } catch (err: unknown) {
                if (err instanceof ApiError && err.isCancellation) {
                    return {
                        ok: false,
                        errorKind: 'REQUEST_FAILED',
                        errorMessage: 'Announcement verification cancelled.',
                    };
                }
                const classified = classifyDetailFetchError(err);
                return {
                    ok: false,
                    errorKind: classified.kind,
                    errorMessage: classified.message,
                };
            } finally {
                if (verifyEditAbortControllerRef.current === controller) {
                    verifyEditAbortControllerRef.current = null;
                    setVerifyEditUiState((prev) =>
                        prev.ownerKey === capturedUpdateOwnerKey
                            ? { ownerKey: capturedUpdateOwnerKey, active: false }
                            : prev
                    );
                }
            }
        },
        [readOwnerKey, updateOwnerKey, user, verifiedTenantId]
    );

    const submitUpdateAnnouncement = useCallback(
        async (
            announcementId: string,
            payload: UpdateTeacherAnnouncementRequest
        ): Promise<AnnouncementSubmitResult> => {
            if (!updateOwnerKey || !readOwnerKey || !activeIdentityKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorMessage: 'You do not have permission to update announcements.',
                };
            }
            if (inFlightSubmitIdentityRef.current === activeIdentityKey) {
                return { ok: false, errorMessage: 'Another request is already in progress.' };
            }

            const capturedIdentityKey = activeIdentityKey;
            const capturedUpdateOwnerKey = updateOwnerKey;
            const capturedReadOwnerKey = readOwnerKey;

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitUiState({ ownerKey: capturedIdentityKey, active: true });
            try {
                const updated = await updateMyAnnouncement(
                    announcementId,
                    payload,
                    verifiedTenantId,
                    user
                );
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeUpdateOwnerRef.current !== capturedUpdateOwnerKey ||
                    activeReadOwnerRef.current !== capturedReadOwnerKey
                ) {
                    return {
                        ok: false,
                        errorMessage:
                            'Session or permission changed while updating announcement.',
                    };
                }
                applyAnnouncementUpdateForOwner(capturedReadOwnerKey, updated);
                setReloadToken((n) => n + 1);
                return { ok: true, announcement: updated };
            } catch (err: unknown) {
                if (err instanceof ApiError && err.validationErrors) {
                    const mapped = mapBackendTeacherPortalFieldErrors(err.validationErrors, [
                        'title',
                        'body',
                    ]);
                    return {
                        ok: false,
                        errorMessage: formatTeacherPortalOperationError(
                            err,
                            'Resolve the highlighted validation errors.'
                        ),
                        fieldErrors: Object.keys(mapped).length > 0 ? mapped : undefined,
                    };
                }
                return {
                    ok: false,
                    isBackendUnavailable: isTeacherPortalBackendUnavailableError(err),
                    errorMessage: formatTeacherPortalOperationError(
                        err,
                        'Unable to update announcement.'
                    ),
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
            applyAnnouncementUpdateForOwner,
            readOwnerKey,
            updateOwnerKey,
            user,
            verifiedTenantId,
        ]
    );

    const submitPublishAnnouncement = useCallback(
        async (announcementId: string): Promise<AnnouncementActionResult> => {
            if (!publishOwnerKey || !readOwnerKey || !activeIdentityKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorMessage: 'You do not have permission to publish announcements.',
                };
            }
            if (inFlightSubmitIdentityRef.current === activeIdentityKey) {
                return { ok: false, errorMessage: 'Another request is already in progress.' };
            }

            const capturedIdentityKey = activeIdentityKey;
            const capturedPublishOwnerKey = publishOwnerKey;
            const capturedReadOwnerKey = readOwnerKey;

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitUiState({ ownerKey: capturedIdentityKey, active: true });
            try {
                const updated = await publishMyAnnouncement(announcementId, verifiedTenantId, user);
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activePublishOwnerRef.current !== capturedPublishOwnerKey ||
                    activeReadOwnerRef.current !== capturedReadOwnerKey
                ) {
                    return {
                        ok: false,
                        errorMessage:
                            'Session or permission changed while publishing announcement.',
                    };
                }
                applyAnnouncementUpdateForOwner(capturedReadOwnerKey, updated);
                setReloadToken((n) => n + 1);
                return { ok: true, announcement: updated };
            } catch (err: unknown) {
                return {
                    ok: false,
                    isBackendUnavailable: isTeacherPortalBackendUnavailableError(err),
                    errorMessage: formatTeacherPortalOperationError(
                        err,
                        'Unable to publish announcement.'
                    ),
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
            applyAnnouncementUpdateForOwner,
            publishOwnerKey,
            readOwnerKey,
            user,
            verifiedTenantId,
        ]
    );

    const submitArchiveAnnouncement = useCallback(
        async (announcementId: string): Promise<AnnouncementActionResult> => {
            if (!updateOwnerKey || !readOwnerKey || !activeIdentityKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorMessage: 'You do not have permission to archive announcements.',
                };
            }
            if (inFlightSubmitIdentityRef.current === activeIdentityKey) {
                return { ok: false, errorMessage: 'Another request is already in progress.' };
            }

            const capturedIdentityKey = activeIdentityKey;
            const capturedUpdateOwnerKey = updateOwnerKey;
            const capturedReadOwnerKey = readOwnerKey;

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitUiState({ ownerKey: capturedIdentityKey, active: true });
            try {
                const updated = await archiveMyAnnouncement(announcementId, verifiedTenantId, user);
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeUpdateOwnerRef.current !== capturedUpdateOwnerKey ||
                    activeReadOwnerRef.current !== capturedReadOwnerKey
                ) {
                    return {
                        ok: false,
                        errorMessage:
                            'Session or permission changed while archiving announcement.',
                    };
                }
                applyAnnouncementUpdateForOwner(capturedReadOwnerKey, updated);
                setReloadToken((n) => n + 1);
                return { ok: true, announcement: updated };
            } catch (err: unknown) {
                return {
                    ok: false,
                    isBackendUnavailable: isTeacherPortalBackendUnavailableError(err),
                    errorMessage: formatTeacherPortalOperationError(
                        err,
                        'Unable to archive announcement.'
                    ),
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
            applyAnnouncementUpdateForOwner,
            readOwnerKey,
            updateOwnerKey,
            user,
            verifiedTenantId,
        ]
    );

    const submitDeleteDraftAnnouncement = useCallback(
        async (announcementId: string): Promise<AnnouncementActionResult> => {
            if (!deleteOwnerKey || !readOwnerKey || !activeIdentityKey || !verifiedTenantId) {
                return {
                    ok: false,
                    errorMessage: 'You do not have permission to delete announcements.',
                };
            }
            if (inFlightSubmitIdentityRef.current === activeIdentityKey) {
                return { ok: false, errorMessage: 'Another request is already in progress.' };
            }

            const capturedIdentityKey = activeIdentityKey;
            const capturedDeleteOwnerKey = deleteOwnerKey;
            const capturedReadOwnerKey = readOwnerKey;

            inFlightSubmitIdentityRef.current = capturedIdentityKey;
            setSubmitUiState({ ownerKey: capturedIdentityKey, active: true });
            try {
                const result = await deleteDraftAnnouncement(
                    announcementId,
                    verifiedTenantId,
                    user
                );
                if (
                    activeIdentityRef.current !== capturedIdentityKey ||
                    activeDeleteOwnerRef.current !== capturedDeleteOwnerKey ||
                    activeReadOwnerRef.current !== capturedReadOwnerKey
                ) {
                    return {
                        ok: false,
                        errorMessage:
                            'Session or permission changed while deleting draft announcement.',
                    };
                }
                setListState((prev) => {
                    if (prev.ownerKey !== capturedReadOwnerKey) return prev;
                    return {
                        ...prev,
                        items: prev.items.filter((item) => item.id !== result.deletedId),
                    };
                });
                setScopedDetail((prev) =>
                    prev.ownerKey === capturedReadOwnerKey &&
                    prev.announcementId === result.deletedId
                        ? INITIAL_DETAIL_STATE
                        : prev
                );
                setReloadToken((n) => n + 1);
                return { ok: true, deletedId: result.deletedId };
            } catch (err: unknown) {
                return {
                    ok: false,
                    isBackendUnavailable: isTeacherPortalBackendUnavailableError(err),
                    errorMessage: formatTeacherPortalOperationError(
                        err,
                        'Unable to delete draft announcement.'
                    ),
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
        [activeIdentityKey, deleteOwnerKey, readOwnerKey, user, verifiedTenantId]
    );

    return {
        authOrTenantError,
        isSchoolSessionValid,
        tenantId: verifiedTenantId,
        schoolName: session.isSchoolSessionValid ? (schoolName ?? null) : null,

        canReadAnnouncements,
        canCreateAnnouncements,
        canUpdateAnnouncements,
        canDeleteAnnouncements,
        canPublishAnnouncements,
        canCreateAndPublish,

        offerings,
        isOfferingsLoading: Boolean(
            activeOfferingsCycleKey &&
                (!isOfferingsOwned || settledOfferingsCycleKey !== activeOfferingsCycleKey)
        ),
        offeringsError,
        isOfferingsBackendUnavailable,
        reloadOfferings,

        announcements,
        pagination,
        isLoading: Boolean(
            activeListCycleKey && (!isListOwned || settledListCycleKey !== activeListCycleKey)
        ),
        error: readOwnerKey ? listError : authOrTenantError,
        errorKind: listErrorKind,
        filters,
        searchInput,
        setSearchInput,
        setStatusFilter,
        setOfferingFilter,
        setPage,
        resetFilters,
        reloadList,

        selectedAnnouncementId: readOwnerKey ? cleanSelectedAnnouncementId : null,
        selectedAnnouncementDetail: isDetailOwned ? scopedDetail.detail : null,
        isDetailLoading: Boolean(
            activeDetailCycleKey && (!isDetailOwned || settledDetailCycleKey !== activeDetailCycleKey)
        ),
        isDetailOwnershipVerified: isDetailOwned ? scopedDetail.isOwnershipVerified : false,
        detailError: isDetailOwned ? scopedDetail.error : null,
        detailErrorKind: isDetailOwned ? scopedDetail.errorKind : 'NONE',
        retryAnnouncementDetail,

        isSubmitting,
        isVerifyingEdit,
        submitCreateAnnouncement,
        verifyAnnouncementForEdit,
        submitUpdateAnnouncement,
        submitPublishAnnouncement,
        submitArchiveAnnouncement,
        submitDeleteDraftAnnouncement,
    };
}
