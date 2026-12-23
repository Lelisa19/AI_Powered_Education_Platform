import { useCallback } from 'react';
import { PLATFORM_PERMISSIONS } from '../../../constants/permissions';
import {
    getPlatformMonitoringSummary,
    isPlatformMonitoringBackendUnavailableError,
} from '../services/platform-monitoring-service';
import type { PlatformMonitoringSummary } from '../types/platform-monitoring.types';
import {
    useScopedPlatformQuery,
    type PlatformOwnerScopeOptions,
} from '../utils/platform-owner-scope';

export interface PlatformMonitoringFetchError {
    message: string;
    isBackendUnavailable: boolean;
}

const MONITORING_OWNER_SCOPE: PlatformOwnerScopeOptions = {
    streamName: 'monitoring',
    requiredPermissions: [PLATFORM_PERMISSIONS.MONITORING_ACCESS],
};

function mapMonitoringError(err: unknown): PlatformMonitoringFetchError {
    return {
        isBackendUnavailable: isPlatformMonitoringBackendUnavailableError(err),
        message:
            err instanceof Error && err.message
                ? err.message
                : 'Unable to load system monitoring summary.',
    };
}

export function usePlatformMonitoring(enabled: boolean) {
    const fetcher = useCallback(
        (signal: AbortSignal) => getPlatformMonitoringSummary(signal).then((r) => r.summary),
        []
    );

    const { data, error, isLoading, reload } = useScopedPlatformQuery<
        PlatformMonitoringSummary | null,
        PlatformMonitoringFetchError
    >({
        scope: MONITORING_OWNER_SCOPE,
        enabled,
        initialData: null,
        fetcher,
        mapError: mapMonitoringError,
    });

    return {
        summary: data,
        isLoading,
        error,
        reloadMonitoring: reload,
    };
}
