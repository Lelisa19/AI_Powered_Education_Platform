import { useCallback, useMemo } from 'react';
import { PLATFORM_PERMISSIONS } from '../../../constants/permissions';
import type { PaginationMeta } from '../../../types/api.types';
import {
    isPlatformAuditLogBackendUnavailableError,
    listPlatformAuditLogs,
} from '../services/platform-audit-log-service';
import type {
    AuditSortOrder,
    PlatformAuditLogRecord,
    ProposedAuditActionCategory,
    ProposedAuditOutcome,
    ProposedAuditResourceType,
} from '../types/platform-audit-log.types';
import {
    useScopedPlatformQuery,
    type PlatformOwnerScopeOptions,
} from '../utils/platform-owner-scope';

export const AUDIT_LOGS_DEFAULT_PAGE_SIZE = 20;

export interface AuditLogQueryState {
    page: number;
    search: string;
    actor: string;
    actionCategory: ProposedAuditActionCategory | '';
    resourceType: ProposedAuditResourceType | '';
    outcome: ProposedAuditOutcome | '';
    fromDate: string;
    toDate: string;
    sortOrder: AuditSortOrder;
}

export interface AuditLogFetchError {
    message: string;
    isBackendUnavailable: boolean;
}

interface AuditLogListData {
    items: PlatformAuditLogRecord[];
    pagination: PaginationMeta | null;
}

const EMPTY_AUDIT_DATA: AuditLogListData = {
    items: [],
    pagination: null,
};

const AUDIT_LOGS_OWNER_SCOPE: PlatformOwnerScopeOptions = {
    streamName: 'audit-logs',
    requiredPermissions: [PLATFORM_PERMISSIONS.AUDIT_LOGS_VIEW],
};

function mapAuditLogError(err: unknown): AuditLogFetchError {
    return {
        isBackendUnavailable: isPlatformAuditLogBackendUnavailableError(err),
        message:
            err instanceof Error && err.message
                ? err.message
                : 'Failed to load platform audit logs.',
    };
}

export function usePlatformAuditLogs(enabled: boolean, query: AuditLogQueryState) {
    const queryKey = useMemo(() => JSON.stringify(query), [query]);

    const fetcher = useCallback(
        (signal: AbortSignal) =>
            listPlatformAuditLogs(
                {
                    page: query.page,
                    limit: AUDIT_LOGS_DEFAULT_PAGE_SIZE,
                    search: query.search || undefined,
                    actor: query.actor || undefined,
                    actionCategory: query.actionCategory || undefined,
                    resourceType: query.resourceType || undefined,
                    outcome: query.outcome || undefined,
                    fromDate: query.fromDate || undefined,
                    toDate: query.toDate || undefined,
                    sortOrder: query.sortOrder,
                },
                signal
            ).then((response) => ({
                items: response.items,
                pagination: response.pagination,
            })),
        [query]
    );

    const { data, error, isLoading, reload } = useScopedPlatformQuery<
        AuditLogListData,
        AuditLogFetchError
    >({
        scope: AUDIT_LOGS_OWNER_SCOPE,
        enabled,
        queryKey,
        initialData: EMPTY_AUDIT_DATA,
        fetcher,
        mapError: mapAuditLogError,
    });

    return {
        records: data.items,
        pagination: data.pagination,
        isLoading,
        fetchError: error,
        reload,
    };
}
