import { useCallback } from 'react';
import { PLATFORM_PERMISSIONS } from '../../../constants/permissions';
import {
    isPlatformAdminBackendUnavailableError,
    listPlatformAdmins,
} from '../../platform-admin/services/platform-admin-service';
import type { PlatformAdminAccount } from '../../platform-admin/types/platform-admin.types';
import {
    useScopedPlatformQuery,
    type PlatformOwnerScopeOptions,
} from '../../platform-admin/utils/platform-owner-scope';

const EMPTY_ADMINS: PlatformAdminAccount[] = [];

const ADMIN_ASSIGNEES_OWNER_SCOPE: PlatformOwnerScopeOptions = {
    streamName: 'admin-assignees',
    requiredPermissions: [
        PLATFORM_PERMISSIONS.ADMINS_MANAGE,
        PLATFORM_PERMISSIONS.SUPPORT_MANAGE,
    ],
    requirement: 'all',
};

function mapAdminAssigneesError(err: unknown): string {
    if (isPlatformAdminBackendUnavailableError(err)) {
        return 'Administrator directory endpoint is unavailable; enter an admin ID directly if supported.';
    }
    return err instanceof Error && err.message
        ? err.message
        : 'Unable to load platform administrator directory.';
}

export function usePlatformAdminAssignees(enabled: boolean) {
    const fetcher = useCallback(
        (signal: AbortSignal) =>
            listPlatformAdmins(signal).then((items) => items.filter((admin) => admin.isActive)),
        []
    );

    const { data, error, isLoading } = useScopedPlatformQuery<PlatformAdminAccount[], string>({
        scope: ADMIN_ASSIGNEES_OWNER_SCOPE,
        enabled,
        initialData: EMPTY_ADMINS,
        fetcher,
        mapError: mapAdminAssigneesError,
    });

    return {
        admins: data,
        isLoadingAdmins: isLoading,
        adminsLoadNote: error,
    };
}
