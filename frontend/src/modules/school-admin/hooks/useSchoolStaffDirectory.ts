import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useAuth } from '../../../hooks/useAuth';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import {
    deriveSchoolOwnerKey,
    deriveVerifiedSchoolOwnerIdentity,
    shouldCommitScopedOwnerResponse,
} from '../../../utils/school-owner-scope';
import {
    isSchoolStaffBackendUnavailableError,
    listSchoolStaffAccounts,
    listSchoolStaffInvitations,
} from '../services/school-staff-service';
import type {
    SchoolStaffAccount,
    SchoolStaffAccountStatus,
    SchoolStaffInvitation,
    SchoolStaffInvitationStatus,
    SchoolStaffRole,
    StaffDirectoryStatusFilter,
} from '../types/school-staff.types';

export interface StaffDirectoryFetchError {
    message: string;
    isBackendUnavailable: boolean;
}

export interface StaffDirectoryQueryState {
    accountsPage: number;
    invitationsPage: number;
    limit: number;
    search: string;
    role: '' | SchoolStaffRole;
    statusFilter: StaffDirectoryStatusFilter;
}

function isAccountStatusFilter(
    filter: StaffDirectoryStatusFilter
): filter is SchoolStaffAccountStatus {
    return filter === 'ACTIVE' || filter === 'INACTIVE';
}

function isInvitationStatusFilter(
    filter: StaffDirectoryStatusFilter
): filter is SchoolStaffInvitationStatus {
    return (
        filter === 'PENDING' ||
        filter === 'REVOKED' ||
        filter === 'EXPIRED' ||
        filter === 'ACCEPTED'
    );
}

/**
 * Owner-scoped stream state. `ownerKey` records which verified tenant/user (and
 * permission scope) the stored payload belongs to, so a stale payload can never be
 * surfaced once the active owner changes.
 */
interface ScopedStaffStreamState<TItem> {
    ownerKey: string | null;
    requestKey: string | null;
    items: TItem[];
    pagination: PaginationMeta | null;
    error: StaffDirectoryFetchError | null;
}

const EMPTY_ACCOUNTS_STATE: ScopedStaffStreamState<SchoolStaffAccount> = {
    ownerKey: null,
    requestKey: null,
    items: [],
    pagination: null,
    error: null,
};

const EMPTY_INVITATIONS_STATE: ScopedStaffStreamState<SchoolStaffInvitation> = {
    ownerKey: null,
    requestKey: null,
    items: [],
    pagination: null,
    error: null,
};

export function useSchoolStaffDirectory(
    query: StaffDirectoryQueryState,
    expectedTenantId: string | null,
    enabled: boolean
) {
    const { user } = useAuth();
    const { classification } = useTenantContext();

    const [accountsState, setAccountsState] =
        useState<ScopedStaffStreamState<SchoolStaffAccount>>(EMPTY_ACCOUNTS_STATE);
    const [invitationsState, setInvitationsState] =
        useState<ScopedStaffStreamState<SchoolStaffInvitation>>(EMPTY_INVITATIONS_STATE);

    const [reloadCounter, setReloadCounter] = useState(0);

    const accountsVersionRef = useRef(0);
    const invitationsVersionRef = useRef(0);

    const identity = useMemo(
        () => deriveVerifiedSchoolOwnerIdentity(user, expectedTenantId, classification),
        [user, expectedTenantId, classification]
    );
    const verifiedTenantId = identity?.tenantId ?? null;

    const showAccountsSection =
        query.statusFilter === 'ALL' || isAccountStatusFilter(query.statusFilter);
    const showInvitationsSection =
        query.statusFilter === 'ALL' || isInvitationStatusFilter(query.statusFilter);

    // Permission-scoped owner keys. `enabled` is derived by the caller from the
    // effective read permission, so a revoked permission (or a tenant/user change)
    // deterministically changes or drops the owner key and hides prior data.
    const accountsOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && showAccountsSection,
        'staff-directory.accounts'
    );
    const invitationsOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && showInvitationsSection,
        'staff-directory.invitations'
    );

    const activeAccountsOwnerRef = useRef<string | null>(accountsOwnerKey);
    const activeInvitationsOwnerRef = useRef<string | null>(invitationsOwnerKey);

    const normalizedSearch = query.search.trim();

    const accountsRequestKey = accountsOwnerKey
        ? JSON.stringify({
              owner: accountsOwnerKey,
              scope: 'accounts',
              page: query.accountsPage,
              limit: query.limit,
              search: normalizedSearch,
              role: query.role,
              status: query.statusFilter,
              reloadCounter,
          })
        : null;

    const invitationsRequestKey = invitationsOwnerKey
        ? JSON.stringify({
              owner: invitationsOwnerKey,
              scope: 'invitations',
              page: query.invitationsPage,
              limit: query.limit,
              search: normalizedSearch,
              role: query.role,
              status: query.statusFilter,
              reloadCounter,
          })
        : null;

    // Track the active owner key synchronously on the next commit and invalidate any
    // in-flight request for the previous owner when it changes.
    useEffect(() => {
        activeAccountsOwnerRef.current = accountsOwnerKey;
        const leavingOwnerKey = accountsOwnerKey;
        return () => {
            if (activeAccountsOwnerRef.current === leavingOwnerKey) {
                activeAccountsOwnerRef.current = null;
            }
            accountsVersionRef.current += 1;
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setAccountsState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_ACCOUNTS_STATE : prev
                    );
                });
            }
        };
    }, [accountsOwnerKey]);

    useEffect(() => {
        activeInvitationsOwnerRef.current = invitationsOwnerKey;
        const leavingOwnerKey = invitationsOwnerKey;
        return () => {
            if (activeInvitationsOwnerRef.current === leavingOwnerKey) {
                activeInvitationsOwnerRef.current = null;
            }
            invitationsVersionRef.current += 1;
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setInvitationsState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_INVITATIONS_STATE : prev
                    );
                });
            }
        };
    }, [invitationsOwnerKey]);

    // Accounts stream — independent from the invitations stream (separate version
    // refs and abort controllers) so one request never invalidates the other.
    useEffect(() => {
        if (!accountsRequestKey || !accountsOwnerKey || !verifiedTenantId) {
            return;
        }

        const controller = new AbortController();
        const capturedOwner = accountsOwnerKey;
        const capturedRequest = accountsRequestKey;
        const currentVersion = ++accountsVersionRef.current;
        const searchParam = normalizedSearch || undefined;
        const roleFilter = query.role || undefined;

        listSchoolStaffAccounts(
            {
                page: query.accountsPage,
                limit: query.limit,
                search: searchParam,
                role: roleFilter,
                status: isAccountStatusFilter(query.statusFilter)
                    ? query.statusFilter
                    : undefined,
            },
            verifiedTenantId,
            controller.signal
        )
            .then((response) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeAccountsOwnerRef.current,
                        capturedOwner,
                        accountsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setAccountsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    items: response.items,
                    pagination: response.pagination,
                    error: null,
                });
            })
            .catch((error: unknown) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeAccountsOwnerRef.current,
                        capturedOwner,
                        accountsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                if (error instanceof ApiError && error.isCancellation) return;

                setAccountsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    items: [],
                    pagination: null,
                    error: {
                        isBackendUnavailable: isSchoolStaffBackendUnavailableError(error),
                        message:
                            error instanceof Error && error.message
                                ? error.message
                                : 'Unable to load school staff accounts.',
                    },
                });
            });

        return () => {
            controller.abort();
        };
    }, [
        accountsRequestKey,
        accountsOwnerKey,
        verifiedTenantId,
        normalizedSearch,
        query.accountsPage,
        query.limit,
        query.role,
        query.statusFilter,
    ]);

    // Invitations stream — independent from the accounts stream.
    useEffect(() => {
        if (!invitationsRequestKey || !invitationsOwnerKey || !verifiedTenantId) {
            return;
        }

        const controller = new AbortController();
        const capturedOwner = invitationsOwnerKey;
        const capturedRequest = invitationsRequestKey;
        const currentVersion = ++invitationsVersionRef.current;
        const searchParam = normalizedSearch || undefined;
        const roleFilter = query.role || undefined;

        listSchoolStaffInvitations(
            {
                page: query.invitationsPage,
                limit: query.limit,
                search: searchParam,
                role: roleFilter,
                status: isInvitationStatusFilter(query.statusFilter)
                    ? query.statusFilter
                    : undefined,
            },
            verifiedTenantId,
            controller.signal
        )
            .then((response) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeInvitationsOwnerRef.current,
                        capturedOwner,
                        invitationsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setInvitationsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    items: response.items,
                    pagination: response.pagination,
                    error: null,
                });
            })
            .catch((error: unknown) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeInvitationsOwnerRef.current,
                        capturedOwner,
                        invitationsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                if (error instanceof ApiError && error.isCancellation) return;

                setInvitationsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    items: [],
                    pagination: null,
                    error: {
                        isBackendUnavailable: isSchoolStaffBackendUnavailableError(error),
                        message:
                            error instanceof Error && error.message
                                ? error.message
                                : 'Unable to load staff invitations.',
                    },
                });
            });

        return () => {
            controller.abort();
        };
    }, [
        invitationsRequestKey,
        invitationsOwnerKey,
        verifiedTenantId,
        normalizedSearch,
        query.invitationsPage,
        query.limit,
        query.role,
        query.statusFilter,
    ]);

    const reloadDirectory = useCallback(() => {
        if (!activeAccountsOwnerRef.current && !activeInvitationsOwnerRef.current) return;
        setReloadCounter((count) => count + 1);
    }, []);

    // Externally provided setters (used after successful mutations) only mutate the
    // stream when it still belongs to the currently active owner, so a mutation
    // result can never update another owner's state.
    const setAccounts = useCallback<Dispatch<SetStateAction<SchoolStaffAccount[]>>>((updater) => {
        setAccountsState((prev) => {
            const activeOwner = activeAccountsOwnerRef.current;
            if (!activeOwner || prev.ownerKey !== activeOwner) {
                return prev;
            }
            const nextItems = typeof updater === 'function' ? updater(prev.items) : updater;
            return { ...prev, items: nextItems };
        });
    }, []);

    const setInvitations = useCallback<Dispatch<SetStateAction<SchoolStaffInvitation[]>>>(
        (updater) => {
            setInvitationsState((prev) => {
                const activeOwner = activeInvitationsOwnerRef.current;
                if (!activeOwner || prev.ownerKey !== activeOwner) {
                    return prev;
                }
                const nextItems = typeof updater === 'function' ? updater(prev.items) : updater;
                return { ...prev, items: nextItems };
            });
        },
        []
    );

    // Synchronous return-value gating: only surface a stream that is owned by the
    // active owner key, so no stale render can expose a previous owner's data.
    const isAccountsOwned =
        Boolean(accountsOwnerKey) && accountsState.ownerKey === accountsOwnerKey;
    const isInvitationsOwned =
        Boolean(invitationsOwnerKey) && invitationsState.ownerKey === invitationsOwnerKey;

    const accountsLoading =
        Boolean(accountsRequestKey) &&
        !(isAccountsOwned && accountsState.requestKey === accountsRequestKey);
    const invitationsLoading =
        Boolean(invitationsRequestKey) &&
        !(isInvitationsOwned && invitationsState.requestKey === invitationsRequestKey);

    return {
        accounts: isAccountsOwned ? accountsState.items : [],
        setAccounts,
        accountsPagination: isAccountsOwned ? accountsState.pagination : null,
        accountsLoading,
        accountsError: isAccountsOwned ? accountsState.error : null,
        showAccountsSection,
        invitations: isInvitationsOwned ? invitationsState.items : [],
        setInvitations,
        invitationsPagination: isInvitationsOwned ? invitationsState.pagination : null,
        invitationsLoading,
        invitationsError: isInvitationsOwned ? invitationsState.error : null,
        showInvitationsSection,
        reloadDirectory,
    };
}
