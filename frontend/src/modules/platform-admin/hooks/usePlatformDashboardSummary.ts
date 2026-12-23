import { useCallback } from 'react';
import {
    ALL_PLATFORM_PERMISSIONS,
    PLATFORM_PERMISSIONS,
} from '../../../constants/permissions';
import {
    getPlatformDashboardSummary,
    isPlatformDashboardBackendUnavailableError,
} from '../services/platform-dashboard-service';
import type { PlatformDashboardSummary } from '../types/platform-dashboard.types';
import {
    useScopedPlatformQuery,
    type PlatformOwnerScopeOptions,
} from '../utils/platform-owner-scope';

export interface PlatformDashboardFetchError {
    message: string;
    isBackendUnavailable: boolean;
}

const DASHBOARD_OWNER_SCOPE: PlatformOwnerScopeOptions = {
    streamName: 'dashboard-summary',
    requiredPermissions: [
        PLATFORM_PERMISSIONS.TENANTS_MANAGE,
        PLATFORM_PERMISSIONS.DOMAINS_MANAGE,
        PLATFORM_PERMISSIONS.ONBOARDING_MANAGE,
        PLATFORM_PERMISSIONS.ADMINS_MANAGE,
    ],
    requirement: 'any',
    scopePermissions: ALL_PLATFORM_PERMISSIONS,
};

function mapDashboardError(err: unknown): PlatformDashboardFetchError {
    return {
        isBackendUnavailable: isPlatformDashboardBackendUnavailableError(err),
        message:
            err instanceof Error && err.message
                ? err.message
                : 'Unable to load platform dashboard summary.',
    };
}

export function usePlatformDashboardSummary(enabled: boolean) {
    const fetcher = useCallback(
        (signal: AbortSignal) => getPlatformDashboardSummary(signal).then((r) => r.summary),
        []
    );

    const { data, error, isLoading, reload } = useScopedPlatformQuery<
        PlatformDashboardSummary | null,
        PlatformDashboardFetchError
    >({
        scope: DASHBOARD_OWNER_SCOPE,
        enabled,
        initialData: null,
        fetcher,
        mapError: mapDashboardError,
    });

    return {
        summary: data,
        isLoading,
        error,
        reloadSummary: reload,
    };
}
