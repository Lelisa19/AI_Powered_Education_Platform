import { useCallback } from 'react';
import { PLATFORM_PERMISSIONS } from '../../../constants/permissions';
import {
    useScopedPlatformQuery,
    type PlatformOwnerScopeOptions,
} from '../../platform-admin/utils/platform-owner-scope';
import {
    isTenantBackendUnavailableError,
    listTenants,
} from '../../tenants/services/tenant-management-service';
import type { ManagedTenant } from '../../tenants/types/tenant-management.types';

interface AvailableTenantsError {
    message: string;
    isBackendUnavailable: boolean;
}

const EMPTY_TENANTS: ManagedTenant[] = [];

const AVAILABLE_TENANTS_OWNER_SCOPE: PlatformOwnerScopeOptions = {
    streamName: 'available-tenants',
    requiredPermissions: [
        PLATFORM_PERMISSIONS.TENANTS_MANAGE,
        PLATFORM_PERMISSIONS.DOMAINS_MANAGE,
    ],
    requirement: 'any',
    scopePermissions: [
        PLATFORM_PERMISSIONS.TENANTS_MANAGE,
        PLATFORM_PERMISSIONS.DOMAINS_MANAGE,
        PLATFORM_PERMISSIONS.SUPPORT_MANAGE,
    ],
};

function mapAvailableTenantsError(error: unknown): AvailableTenantsError {
    return {
        isBackendUnavailable: isTenantBackendUnavailableError(error),
        message:
            error instanceof Error && error.message
                ? error.message
                : 'Unable to load available schools.',
    };
}

export function useAvailableTenants(enabled: boolean) {
    const fetcher = useCallback(
        (signal: AbortSignal) => listTenants({ page: 1, limit: 100 }, signal).then((r) => r.items),
        []
    );

    const { data, error, isLoading, reload } = useScopedPlatformQuery<
        ManagedTenant[],
        AvailableTenantsError
    >({
        scope: AVAILABLE_TENANTS_OWNER_SCOPE,
        enabled,
        initialData: EMPTY_TENANTS,
        fetcher,
        mapError: mapAvailableTenantsError,
    });

    return {
        tenants: data,
        isLoadingTenants: isLoading,
        tenantsError: error ? error.message : null,
        isTenantsBackendUnavailable: error ? error.isBackendUnavailable : false,
        reloadTenants: reload,
    };
}
