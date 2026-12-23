import type { AuthenticatedUser } from '../../../types/auth';

export interface VerifiedSchoolFinanceIdentity {
    tenantId: string;
    userId: string;
    identityKey: string;
}

/**
 * Derives a verified school-tenant identity key from the active auth and tenant contexts.
 * Fails closed when classification is not SCHOOL, the user is missing or non-SCHOOL,
 * user ID is blank, or trimmed tenant IDs are missing or mismatched.
 */
export function deriveSchoolFinanceIdentity(
    user: AuthenticatedUser | null | undefined,
    tenantId: string | null | undefined,
    classification?: string | null
): VerifiedSchoolFinanceIdentity | null {
    if (classification !== 'SCHOOL') {
        return null;
    }

    if (!user || user.accountType !== 'SCHOOL') {
        return null;
    }

    const cleanTenantId = typeof tenantId === 'string' ? tenantId.trim() : '';
    const cleanUserTenantId = typeof user.tenantId === 'string' ? user.tenantId.trim() : '';
    const cleanUserId = typeof user.id === 'string' ? user.id.trim() : '';

    if (
        !cleanTenantId ||
        !cleanUserTenantId ||
        !cleanUserId ||
        cleanUserTenantId !== cleanTenantId
    ) {
        return null;
    }

    return {
        tenantId: cleanTenantId,
        userId: cleanUserId,
        identityKey: `${encodeURIComponent(cleanTenantId)}::${encodeURIComponent(cleanUserId)}`,
    };
}

/**
 * Combines a verified school finance identity with a stream-specific authorization flag
 * and scope identifier to produce an owner key for synchronous and async state gating.
 */
export function deriveFinanceOwnerKey(
    identity: VerifiedSchoolFinanceIdentity | null,
    isAuthorized: boolean,
    permissionScope: string
): string | null {
    if (!identity || !isAuthorized) {
        return null;
    }

    const cleanScope = permissionScope.trim();
    if (!cleanScope) {
        return null;
    }

    return `${identity.identityKey}::${encodeURIComponent(cleanScope)}`;
}

/**
 * Guards async state commits so only uncancelled responses for the latest version
 * and active owner key can update hook state.
 */
export function shouldCommitScopedFinanceResponse(
    activeOwnerKey: string | null,
    capturedOwnerKey: string,
    latestVersion: number,
    capturedVersion: number,
    aborted: boolean
): boolean {
    return (
        Boolean(activeOwnerKey) &&
        activeOwnerKey === capturedOwnerKey &&
        latestVersion === capturedVersion &&
        !aborted
    );
}
