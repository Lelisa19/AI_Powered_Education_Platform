import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ALL_PLATFORM_PERMISSIONS,
    type PlatformPermissionKey,
} from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { ApiError } from '../../../services/api/api-error';
import type { AuthenticatedUser } from '../../../types/auth';
import { getPlatformEffectivePermissions, isPlatformAdmin } from '../../../utils/authorization';

export interface VerifiedPlatformOwnerIdentity {
    userId: string;
    isSuperAdmin: boolean;
    effectivePermissions: PlatformPermissionKey[];
    identityKey: string;
}

export interface PlatformOwnerScopeOptions {
    streamName: string;
    requiredPermissions: readonly PlatformPermissionKey[];
    requirement?: 'all' | 'any';
    scopePermissions?: readonly PlatformPermissionKey[];
}

export interface UseScopedPlatformQueryOptions<TData, TError> {
    scope: PlatformOwnerScopeOptions;
    enabled: boolean;
    queryKey?: string;
    initialData: TData;
    fetcher: (signal: AbortSignal) => Promise<TData>;
    mapError: (error: unknown) => TError;
}

interface ScopedPlatformQueryState<TData, TError> {
    ownerKey: string | null;
    requestKey: string | null;
    commitVersion: number;
    data: TData;
    error: TError | null;
}

/**
 * Checks whether a rejected request represents cancellation/abort rather than a failure.
 */
export function isPlatformRequestCancellation(error: unknown, signal?: AbortSignal): boolean {
    return (
        Boolean(signal?.aborted) ||
        (error instanceof ApiError && error.isCancellation) ||
        (error as { name?: string } | null)?.name === 'AbortError'
    );
}

/**
 * Derives a verified Platform Admin identity from active auth and tenant contexts.
 * Fails closed unless classification is `PLATFORM_ADMIN`, domain `tenantId` is `null`,
 * the user satisfies `isPlatformAdmin`, and `user.id` is nonblank.
 */
export function deriveVerifiedPlatformOwnerIdentity(
    user: AuthenticatedUser | null | undefined,
    tenantId: string | null | undefined,
    classification?: string | null
): VerifiedPlatformOwnerIdentity | null {
    if (classification !== 'PLATFORM_ADMIN' || tenantId !== null) {
        return null;
    }

    if (!user || !isPlatformAdmin(user)) {
        return null;
    }

    const cleanUserId = typeof user.id === 'string' ? user.id.trim() : '';
    if (!cleanUserId) {
        return null;
    }

    const effectivePermissions = getPlatformEffectivePermissions(user);
    const tierTag = user.isSuperAdmin ? 'super' : 'invited';

    return {
        userId: cleanUserId,
        isSuperAdmin: user.isSuperAdmin,
        effectivePermissions,
        identityKey: `PLATFORM_ADMIN::${encodeURIComponent(cleanUserId)}::${tierTag}`,
    };
}

/**
 * Combines a verified Platform Admin identity with stream authorization and permission scope
 * to produce an owner key for synchronous and async state gating.
 */
export function derivePlatformOwnerKey(
    identity: VerifiedPlatformOwnerIdentity | null,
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
 * Validates required platform permissions against a verified Platform Admin identity
 * and builds an owner key encoding user identity and granted permissions within scope.
 */
export function resolvePlatformHookOwnerKey(
    identity: VerifiedPlatformOwnerIdentity | null,
    options: PlatformOwnerScopeOptions
): string | null {
    if (!identity || options.requiredPermissions.length === 0) {
        return null;
    }

    const grantedSet = new Set<PlatformPermissionKey>(identity.effectivePermissions);
    const isAuthorized =
        options.requirement === 'any'
            ? options.requiredPermissions.some((perm) => grantedSet.has(perm))
            : options.requiredPermissions.every((perm) => grantedSet.has(perm));

    if (!isAuthorized) {
        return null;
    }

    const relevant = options.scopePermissions ?? options.requiredPermissions;
    const grantedRelevant = ALL_PLATFORM_PERMISSIONS.filter(
        (perm) => relevant.includes(perm) && grantedSet.has(perm)
    );

    if (grantedRelevant.length === 0) {
        return null;
    }

    return derivePlatformOwnerKey(identity, true, `${options.streamName}:${grantedRelevant.join(',')}`);
}

/**
 * Guards async state commits so only uncancelled responses matching the latest version
 * and active owner key can update hook state.
 */
export function shouldCommitScopedPlatformResponse(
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

/**
 * Derives the current owner key from `AuthProvider` and `TenantProvider` contexts.
 */
export function usePlatformOwnerKey(options: PlatformOwnerScopeOptions): string | null {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();

    return useMemo(() => {
        const identity = deriveVerifiedPlatformOwnerIdentity(user, tenantId, classification);
        return resolvePlatformHookOwnerKey(identity, options);
    }, [user, tenantId, classification, options]);
}

/**
 * Shared owner-scoped query lifecycle for Platform Admin read hooks:
 * - derives verified Platform Admin owner identity & permission scope key
 * - hides stale data/errors synchronously when owner, domain, or permission changes
 * - aborts in-flight reads on cleanup/transitions and ignores stale responses
 * - preserves valid current-owner data if an incoming request is cancelled
 */
export function useScopedPlatformQuery<TData, TError>(
    options: UseScopedPlatformQueryOptions<TData, TError>
) {
    const { scope, enabled, queryKey = '', initialData, fetcher, mapError } = options;

    const derivedOwnerKey = usePlatformOwnerKey(scope);
    const effectiveOwnerKey = enabled ? derivedOwnerKey : null;

    const emptyState = useMemo<ScopedPlatformQueryState<TData, TError>>(
        () => ({
            ownerKey: null,
            requestKey: null,
            commitVersion: 0,
            data: initialData,
            error: null,
        }),
        [initialData]
    );

    const [reloadCounter, setReloadCounter] = useState(0);
    const [state, setState] = useState<ScopedPlatformQueryState<TData, TError>>(emptyState);

    const activeOwnerRef = useRef<string | null>(effectiveOwnerKey);
    const requestVersionRef = useRef(0);
    const isMountedRef = useRef(true);

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    const requestKey = effectiveOwnerKey
        ? `${effectiveOwnerKey}::${queryKey}::${reloadCounter}`
        : null;

    useEffect(() => {
        activeOwnerRef.current = effectiveOwnerKey;
        const leavingOwnerKey = effectiveOwnerKey;

        return () => {
            const leavingVersion = requestVersionRef.current;
            if (activeOwnerRef.current === leavingOwnerKey) {
                activeOwnerRef.current = null;
            }
            requestVersionRef.current += 1;

            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    if (!isMountedRef.current) return;
                    setState((prev) =>
                        prev.ownerKey === leavingOwnerKey && prev.commitVersion <= leavingVersion
                            ? emptyState
                            : prev
                    );
                });
            }
        };
    }, [effectiveOwnerKey, emptyState]);

    useEffect(() => {
        if (!requestKey || !effectiveOwnerKey) return;

        const controller = new AbortController();
        const capturedOwnerKey = effectiveOwnerKey;
        const capturedRequestKey = requestKey;
        const capturedVersion = ++requestVersionRef.current;

        fetcher(controller.signal)
            .then((result) => {
                if (
                    !shouldCommitScopedPlatformResponse(
                        activeOwnerRef.current,
                        capturedOwnerKey,
                        requestVersionRef.current,
                        capturedVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setState({
                    ownerKey: capturedOwnerKey,
                    requestKey: capturedRequestKey,
                    commitVersion: capturedVersion,
                    data: result,
                    error: null,
                });
            })
            .catch((err: unknown) => {
                if (isPlatformRequestCancellation(err, controller.signal)) {
                    // External cancellations not caused by our own abort cleanup must never
                    // erase valid current-owner data or surface a spurious error, while still
                    // clearing the pending loading indicator for the active cycle.
                    if (
                        !controller.signal.aborted &&
                        shouldCommitScopedPlatformResponse(
                            activeOwnerRef.current,
                            capturedOwnerKey,
                            requestVersionRef.current,
                            capturedVersion,
                            false
                        )
                    ) {
                        setState((prev) =>
                            prev.ownerKey === capturedOwnerKey
                                ? { ...prev, requestKey: capturedRequestKey }
                                : {
                                      ownerKey: capturedOwnerKey,
                                      requestKey: capturedRequestKey,
                                      commitVersion: capturedVersion,
                                      data: initialData,
                                      error: null,
                                  }
                        );
                    }
                    return;
                }

                if (
                    !shouldCommitScopedPlatformResponse(
                        activeOwnerRef.current,
                        capturedOwnerKey,
                        requestVersionRef.current,
                        capturedVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setState({
                    ownerKey: capturedOwnerKey,
                    requestKey: capturedRequestKey,
                    commitVersion: capturedVersion,
                    data: initialData,
                    error: mapError(err),
                });
            });

        return () => {
            controller.abort();
        };
    }, [requestKey, effectiveOwnerKey, fetcher, mapError, initialData]);

    const isOwnerMatch = Boolean(effectiveOwnerKey && state.ownerKey === effectiveOwnerKey);
    const isLoading = Boolean(requestKey) && !(isOwnerMatch && state.requestKey === requestKey);

    const reload = useCallback(() => {
        const currentOwner = activeOwnerRef.current;
        if (!currentOwner) return;

        setState((prev) => (prev.ownerKey === currentOwner ? { ...prev, error: null } : prev));
        setReloadCounter((count) => count + 1);
    }, []);

    const updateDataIfOwned = useCallback(
        (updater: (currentData: TData) => TData, expectedOwnerKey?: string | null) => {
            const currentOwner = activeOwnerRef.current;
            if (!currentOwner) return;
            if (expectedOwnerKey !== undefined && currentOwner !== expectedOwnerKey) return;

            setState((prev) =>
                prev.ownerKey === currentOwner ? { ...prev, data: updater(prev.data) } : prev
            );
        },
        []
    );

    return {
        ownerKey: effectiveOwnerKey,
        data: isOwnerMatch ? state.data : initialData,
        error: isOwnerMatch ? state.error : null,
        isLoading,
        reload,
        updateDataIfOwned,
    };
}
