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

interface OnboardingTenantsError {
    message: string;
    isBackendUnavailable: boolean;
}

const EMPTY_TENANTS: ManagedTenant[] = [];

const ONBOARDING_TENANTS_OWNER_SCOPE: PlatformOwnerScopeOptions = {
    streamName: 'onboarding-tenants',
    requiredPermissions: [
        PLATFORM_PERMISSIONS.ONBOARDING_MANAGE,
        PLATFORM_PERMISSIONS.TENANTS_MANAGE,
    ],
    requirement: 'any',
};

function mapOnboardingTenantsError(error: unknown): OnboardingTenantsError {
    return {
        isBackendUnavailable: isTenantBackendUnavailableError(error),
        message:
            error instanceof Error && error.message
                ? error.message
                : 'Unable to load provisioned schools.',
    };
}

export function useOnboardingTenants(enabled: boolean) {
    const fetcher = useCallback(
        (signal: AbortSignal) => listTenants({ page: 1, limit: 100 }, signal).then((r) => r.items),
        []
    );

    const { data, error, isLoading, reload } = useScopedPlatformQuery<
        ManagedTenant[],
        OnboardingTenantsError
    >({
        scope: ONBOARDING_TENANTS_OWNER_SCOPE,
        enabled,
        initialData: EMPTY_TENANTS,
        fetcher,
        mapError: mapOnboardingTenantsError,
    });

    return {
        tenants: data,
        isLoadingTenants: isLoading,
        tenantsError: error ? error.message : null,
        isTenantsBackendUnavailable: error ? error.isBackendUnavailable : false,
        reloadTenants: reload,
    };
}
