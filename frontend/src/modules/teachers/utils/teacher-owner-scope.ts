import type { AuthenticatedUser } from '../../../types/auth';

export interface VerifiedTeacherIdentity {
    tenantId: string;
    teacherId: string;
    identityKey: string;
}

export interface TeacherPortalSessionResult {
    identity: VerifiedTeacherIdentity | null;
    isSchoolSessionValid: boolean;
    authOrTenantError: string | null;
}

export interface DeriveTeacherSessionMessages {
    unauthenticated?: string;
    invalidAccountOrRole?: string;
    missingTenant?: string;
    mismatchedTenant?: string;
    missingUserId?: string;
}

/**
 * Validates and normalizes the authenticated Teacher session and active school tenant.
 * Fails closed unless classification is SCHOOL, accountType is SCHOOL, TEACHER role
 * is present, user.id is non-blank, and trimmed tenant IDs are non-blank and equal.
 */
export function deriveTeacherPortalSession(
    user: AuthenticatedUser | null | undefined,
    tenantId: string | null | undefined,
    classification: string | null | undefined,
    isTeacherRole: boolean,
    isAuthenticated = true,
    messages: DeriveTeacherSessionMessages = {}
): TeacherPortalSessionResult {
    if (!isAuthenticated || !user) {
        return {
            identity: null,
            isSchoolSessionValid: false,
            authOrTenantError:
                messages.unauthenticated ??
                'An authenticated school teacher session is required.',
        };
    }

    if (user.accountType !== 'SCHOOL' || !isTeacherRole) {
        return {
            identity: null,
            isSchoolSessionValid: false,
            authOrTenantError:
                messages.invalidAccountOrRole ??
                'Access Denied: Only SCHOOL TEACHER accounts can access this portal.',
        };
    }

    const cleanTenantId = typeof tenantId === 'string' ? tenantId.trim() : '';
    if (classification !== 'SCHOOL' || !cleanTenantId) {
        return {
            identity: null,
            isSchoolSessionValid: false,
            authOrTenantError:
                messages.missingTenant ??
                'Verified school tenant context is required.',
        };
    }

    const cleanUserTenantId = typeof user.tenantId === 'string' ? user.tenantId.trim() : '';
    if (!cleanUserTenantId || cleanUserTenantId !== cleanTenantId) {
        return {
            identity: null,
            isSchoolSessionValid: false,
            authOrTenantError:
                messages.mismatchedTenant ??
                'Tenant validation failed: Session tenant does not match the active school.',
        };
    }

    const cleanTeacherId = typeof user.id === 'string' ? user.id.trim() : '';
    if (!cleanTeacherId) {
        return {
            identity: null,
            isSchoolSessionValid: false,
            authOrTenantError:
                messages.missingUserId ??
                'Authenticated teacher identity is missing or invalid.',
        };
    }

    return {
        identity: {
            tenantId: cleanTenantId,
            teacherId: cleanTeacherId,
            identityKey: `${encodeURIComponent(cleanTenantId)}::${encodeURIComponent(cleanTeacherId)}`,
        },
        isSchoolSessionValid: true,
        authOrTenantError: null,
    };
}

/**
 * Combines a verified Teacher identity with a permission capability gate and
 * scope descriptor to produce a deterministic owner key for state isolation.
 */
export function deriveTeacherOwnerKey(
    identity: VerifiedTeacherIdentity | null,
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
 * Guards async state commits so only uncancelled responses belonging to the active
 * owner key and latest request version can mutate hook state.
 */
export function shouldCommitScopedTeacherResponse(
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
