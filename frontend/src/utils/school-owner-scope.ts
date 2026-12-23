import type { AuthenticatedUser } from '../types/auth';
import { areTenantIdentitiesEqual, normalizeTenantId } from './tenant-identity';

export interface VerifiedSchoolOwnerIdentity {
    tenantId: string;
    userId: string;
    identityKey: string;
}

/**
 * Derives a verified school-tenant owner identity from the active auth and tenant
 * contexts. Fails closed when:
 * - the domain classification is not `SCHOOL`,
 * - the authenticated user is missing or is not a SCHOOL account,
 * - the active tenant identifier or the user id is blank after normalization, or
 * - the authenticated user's tenant does not match the active tenant.
 *
 * The returned `identityKey` is the deterministic tenant+user key used as the base
 * of every owner-scoped state gate across the school-admin feature area.
 */
export function deriveVerifiedSchoolOwnerIdentity(
    user: AuthenticatedUser | null | undefined,
    tenantId: string | null | undefined,
    classification?: string | null
): VerifiedSchoolOwnerIdentity | null {
    if (classification !== 'SCHOOL') {
        return null;
    }

    if (!user || user.accountType !== 'SCHOOL') {
        return null;
    }

    const cleanTenantId = normalizeTenantId(tenantId);
    const cleanUserId = typeof user.id === 'string' ? user.id.trim() : '';

    if (!cleanTenantId || !cleanUserId) {
        return null;
    }

    if (!areTenantIdentitiesEqual(user.tenantId, cleanTenantId)) {
        return null;
    }

    return {
        tenantId: cleanTenantId,
        userId: cleanUserId,
        identityKey: `${encodeURIComponent(cleanTenantId)}::${encodeURIComponent(cleanUserId)}`,
    };
}

/**
 * Combines a verified owner identity with a stream-specific authorization flag and
 * scope descriptor to produce a deterministic owner key for synchronous and async
 * state gating. Returns `null` (fail closed) when the identity is invalid, the
 * stream is not authorized, or the scope descriptor is blank.
 */
export function deriveSchoolOwnerKey(
    identity: VerifiedSchoolOwnerIdentity | null,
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
 * Guards async state commits so only uncancelled responses for the latest request
 * version and the currently active owner key can update hook state.
 */
export function shouldCommitScopedOwnerResponse(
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
