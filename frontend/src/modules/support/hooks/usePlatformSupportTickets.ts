import { useCallback, useMemo } from 'react';
import { PLATFORM_PERMISSIONS } from '../../../constants/permissions';
import type { PaginationMeta } from '../../../types/api.types';
import {
    useScopedPlatformQuery,
    type PlatformOwnerScopeOptions,
} from '../../platform-admin/utils/platform-owner-scope';
import {
    isPlatformSupportBackendUnavailableError,
    listSupportTickets,
} from '../services/platform-support-service';
import type {
    PlatformSupportTicket,
    ProposedSupportTicketCategory,
    ProposedSupportTicketPriority,
    ProposedSupportTicketStatus,
    SupportSortField,
    SupportSortOrder,
} from '../types/platform-support.types';

export const SUPPORT_TICKETS_DEFAULT_PAGE_SIZE = 15;

export interface SupportTicketQueryState {
    page: number;
    search: string;
    status: ProposedSupportTicketStatus | '';
    priority: ProposedSupportTicketPriority | '';
    category: ProposedSupportTicketCategory | '';
    tenantId: string;
    sortBy: SupportSortField;
    sortOrder: SupportSortOrder;
}

export interface SupportTicketFetchError {
    message: string;
    isBackendUnavailable: boolean;
}

interface SupportTicketListData {
    items: PlatformSupportTicket[];
    pagination: PaginationMeta | null;
}

const EMPTY_TICKET_DATA: SupportTicketListData = {
    items: [],
    pagination: null,
};

const SUPPORT_TICKETS_OWNER_SCOPE: PlatformOwnerScopeOptions = {
    streamName: 'support-tickets',
    requiredPermissions: [PLATFORM_PERMISSIONS.SUPPORT_MANAGE],
};

function mapSupportTicketError(err: unknown): SupportTicketFetchError {
    return {
        isBackendUnavailable: isPlatformSupportBackendUnavailableError(err),
        message:
            err instanceof Error && err.message
                ? err.message
                : 'Failed to load support tickets.',
    };
}

export function usePlatformSupportTickets(
    enabled: boolean,
    query: SupportTicketQueryState
) {
    const queryKey = useMemo(() => JSON.stringify(query), [query]);

    const fetcher = useCallback(
        (signal: AbortSignal) =>
            listSupportTickets(
                {
                    page: query.page,
                    limit: SUPPORT_TICKETS_DEFAULT_PAGE_SIZE,
                    search: query.search || undefined,
                    status: query.status || undefined,
                    priority: query.priority || undefined,
                    category: query.category || undefined,
                    tenantId: query.tenantId || undefined,
                    sortBy: query.sortBy,
                    sortOrder: query.sortOrder,
                },
                signal
            ).then((response) => ({
                items: response.items,
                pagination: response.pagination,
            })),
        [query]
    );

    const { ownerKey, data, error, isLoading, reload, updateDataIfOwned } =
        useScopedPlatformQuery<SupportTicketListData, SupportTicketFetchError>({
            scope: SUPPORT_TICKETS_OWNER_SCOPE,
            enabled,
            queryKey,
            initialData: EMPTY_TICKET_DATA,
            fetcher,
            mapError: mapSupportTicketError,
        });

    const replaceTicketInList = useCallback(
        (updatedTicket: PlatformSupportTicket) => {
            if (!ownerKey) return;
            updateDataIfOwned(
                (prev) => ({
                    ...prev,
                    items: prev.items.map((item) =>
                        item.id === updatedTicket.id ? { ...item, ...updatedTicket } : item
                    ),
                }),
                ownerKey
            );
        },
        [ownerKey, updateDataIfOwned]
    );

    return {
        tickets: data.items,
        pagination: data.pagination,
        isLoading,
        fetchError: error,
        reloadTickets: reload,
        replaceTicketInList,
    };
}
