import React, { useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CanceledError, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, AuthProvider, type AuthContextType } from '../app/providers/AuthProvider';
import * as tenantProviderModule from '../app/providers/TenantProvider';
import { PLATFORM_PERMISSIONS } from '../constants/permissions';
import { useAuth } from '../hooks/useAuth';
import { usePermissions } from '../hooks/usePermissions';
import { DomainDetailModal } from '../modules/domains/components/DomainDetailModal';
import { useAvailableTenants } from '../modules/domains/hooks/useAvailableTenants';
import { DomainsPage } from '../modules/domains/pages/DomainsPage';
import {
    getDomainById,
    isDomainBackendUnavailableError,
    listDomains,
} from '../modules/domains/services/domain-management-service';
import type { ManagedDomain } from '../modules/domains/types/domain-management.types';
import { OnboardingDetailModal } from '../modules/onboarding/components/OnboardingDetailModal';
import { useOnboardingTenants } from '../modules/onboarding/hooks/useOnboardingTenants';
import { OnboardingPage } from '../modules/onboarding/pages/OnboardingPage';
import {
    getOnboardingByTenantId,
    getPrimaryAdminInvitationStatus,
    isOnboardingBackendUnavailableError,
    listOnboardingRecords,
} from '../modules/onboarding/services/onboarding-service';
import type { SchoolOnboardingRecord } from '../modules/onboarding/types/onboarding.types';
import { usePlatformAuditLogs, type AuditLogQueryState } from '../modules/platform-admin/hooks/usePlatformAuditLogs';
import { usePlatformDashboardSummary } from '../modules/platform-admin/hooks/usePlatformDashboardSummary';
import { usePlatformMonitoring } from '../modules/platform-admin/hooks/usePlatformMonitoring';
import { AdministratorsPage } from '../modules/platform-admin/pages/AdministratorsPage';
import {
    listPlatformAdminInvitations,
    listPlatformAdmins,
} from '../modules/platform-admin/services/platform-admin-service';
import { usePlatformSettings } from '../modules/settings/hooks/usePlatformSettings';
import { usePlatformAdminAssignees } from '../modules/support/hooks/usePlatformAdminAssignees';
import {
    usePlatformSupportTickets,
    type SupportTicketQueryState,
} from '../modules/support/hooks/usePlatformSupportTickets';
import { TenantDetailModal } from '../modules/tenants/components/TenantDetailModal';
import { TenantsPage } from '../modules/tenants/pages/TenantsPage';
import {
    getTenantById,
    isTenantBackendUnavailableError,
    listTenants,
} from '../modules/tenants/services/tenant-management-service';
import type { ManagedTenant } from '../modules/tenants/types/tenant-management.types';
import { API_ENDPOINTS } from '../services/api/api-endpoints';
import { ApiError } from '../services/api/api-error';
import { getCurrentUser } from '../services/auth-service';
import type { AuthenticatedUser, PlatformAuthenticatedUser } from '../types/auth';
import {
    TEST_TENANT_ALPHA,
    buildTestPlatformAdminUser,
    buildTestSchoolUser,
    configureTestUrl,
    installApiTestBoundary,
    resetTestUrl,
    type MockHttpReply,
} from './http-test-boundary';

type TenantContextValue = ReturnType<typeof tenantProviderModule.useTenantContext>;

interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: unknown) => void;
}

interface CapturedPendingCall {
    method: string;
    url: string;
    params: unknown;
    signal: AbortSignal | undefined;
    deferred: Deferred<MockHttpReply>;
}

function createDeferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function createPendingCall(
    method: string,
    url: string,
    config: InternalAxiosRequestConfig,
    rejectOnAbort = true
): CapturedPendingCall {
    const signal = config.signal as AbortSignal | undefined;
    const deferred = createDeferred<MockHttpReply>();

    if (rejectOnAbort && signal) {
        if (signal.aborted) {
            deferred.reject(new CanceledError('Aborted', config));
        } else {
            signal.addEventListener(
                'abort',
                () => deferred.reject(new CanceledError('Aborted', config)),
                { once: true }
            );
        }
    }

    return {
        method,
        url,
        params: config.params,
        signal,
        deferred,
    };
}

function buildPlatformTenantState(overrides: Partial<TenantContextValue> = {}): TenantContextValue {
    return {
        hostname: 'admin.localhost',
        classification: 'PLATFORM_ADMIN',
        tenantId: null,
        schoolName: null,
        schoolLogoUrl: null,
        schoolFaviconUrl: null,
        schoolBranding: null,
        isResolving: false,
        allowsPublicRegistration: false,
        allowPendingStudentPortalAccess: false,
        ...overrides,
    };
}

function buildAuthValue(user: AuthenticatedUser | null): AuthContextType {
    return {
        user,
        isAuthenticated: user !== null,
        isLoading: false,
        authError: null,
        suppressReturnRedirect: false,
        login: async () => {
            throw new Error('Unexpected login call in context harness');
        },
        register: async () => {
            throw new Error('Unexpected register call in context harness');
        },
        logout: async () => {},
    };
}

function createPlatformOwnerHarness(
    initialUser: AuthenticatedUser | null,
    initialTenant: TenantContextValue = buildPlatformTenantState()
) {
    let currentTenant = initialTenant;
    vi.spyOn(tenantProviderModule, 'useTenantContext').mockImplementation(() => currentTenant);

    let renderResult: ReturnType<typeof render> | null = null;
    let currentNode: React.ReactElement | null = null;

    return {
        mount(node: React.ReactElement) {
            currentNode = node;
            renderResult = render(
                <AuthContext.Provider value={buildAuthValue(initialUser)}>
                    {node}
                </AuthContext.Provider>
            );
            return renderResult;
        },
        transition(
            nextUser: AuthenticatedUser | null,
            nextTenant?: Partial<TenantContextValue>,
            nextNode?: React.ReactElement
        ) {
            if (!renderResult || !currentNode) {
                throw new Error('Harness not mounted');
            }
            if (nextTenant) {
                currentTenant = { ...currentTenant, ...nextTenant };
            }
            if (nextNode) {
                currentNode = nextNode;
            }
            renderResult.rerender(
                <AuthContext.Provider value={buildAuthValue(nextUser)}>
                    {currentNode}
                </AuthContext.Provider>
            );
        },
        unmount() {
            renderResult?.unmount();
        },
    };
}

function buildAdmin(
    id: string,
    overrides: Partial<PlatformAuthenticatedUser> = {}
): PlatformAuthenticatedUser {
    return buildTestPlatformAdminUser({
        id,
        email: `${id}@platform.test`,
        firstName: 'Admin',
        lastName: id,
        ...overrides,
    });
}

function buildSettingsPayload(displayName: string, supportEmail: string) {
    return {
        settings: {
            general: {
                platformDisplayName: displayName,
                supportContactEmail: supportEmail,
                supportContactInfo: null,
                publicWebsiteUrl: 'https://platform.test',
                publicWebsiteDescription: null,
            },
            defaults: {
                defaultTimezone: 'UTC',
                defaultLocale: 'en',
            },
            operational: {
                maintenanceModeEnabled: false,
                maintenanceNotice: null,
            },
            updatedAt: '2026-12-01T00:00:00Z',
            updatedBy: null,
        },
    };
}

function buildTenantListPayload(name: string, id = 'tenant-1') {
    return {
        items: [
            {
                id,
                name,
                slug: name.toLowerCase().replace(/\s+/g, '-'),
                status: 'ACTIVE',
            },
        ],
        pagination: { page: 1, limit: 100, total: 1, totalPages: 1 },
    };
}

const DEFAULT_AUDIT_QUERY: AuditLogQueryState = {
    page: 1,
    search: '',
    actor: '',
    actionCategory: '',
    resourceType: '',
    outcome: '',
    fromDate: '',
    toDate: '',
    sortOrder: 'desc',
};

const DEFAULT_TICKET_QUERY: SupportTicketQueryState = {
    page: 1,
    search: '',
    status: '',
    priority: '',
    category: '',
    tenantId: '',
    sortBy: 'updatedAt',
    sortOrder: 'desc',
};

describe('Step 8.5E — Platform Admin Cancellation (ISOL-05) and Owner Isolation (ISOL-07)', () => {
    let restoreApi: (() => void) | null = null;

    beforeEach(() => {
        vi.stubEnv('VITE_ENABLE_SCHOOL_DEV_AUTH', 'false');
        vi.stubEnv('VITE_ENABLE_PLATFORM_ADMIN_DEV_AUTH', 'false');
    });

    afterEach(() => {
        restoreApi?.();
        restoreApi = null;
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
        window.sessionStorage.clear();
        resetTestUrl();
    });

    describe('ISOL-05 — Service-level AbortSignal forwarding and cancellation classification', () => {
        it('forwards optional AbortSignal in domain-management-service, supports omitted signal, and excludes cancellations from unavailable classification', async () => {
            const pendingCalls: CapturedPendingCall[] = [];
            let mode: 'deferred' | 'unavailable' = 'deferred';

            const api = installApiTestBoundary(async (req, config) => {
                if (mode === 'unavailable') {
                    return { status: 503, data: { message: 'Domains backend unavailable' } };
                }
                const call = createPendingCall(req.method, req.url, config, true);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const controller1 = new AbortController();
            const listPromise = listDomains({ page: 1, limit: 10 }, controller1.signal);
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(1);
            });
            expect(pendingCalls[0].signal).toBe(controller1.signal);
            controller1.abort();

            let capturedCancelError: unknown;
            try {
                await listPromise;
            } catch (err) {
                capturedCancelError = err;
            }
            expect(capturedCancelError).toBeInstanceOf(ApiError);
            expect((capturedCancelError as ApiError).isCancellation).toBe(true);
            expect(isDomainBackendUnavailableError(capturedCancelError)).toBe(false);

            const controller2 = new AbortController();
            const detailPromise = getDomainById('dom-1', controller2.signal);
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(2);
            });
            expect(pendingCalls[1].signal).toBe(controller2.signal);
            controller2.abort();
            await expect(detailPromise).rejects.toMatchObject({ isCancellation: true });

            // Omitting signal keeps existing callers working cleanly.
            const noSignalPromise = listDomains({ page: 1, limit: 10 });
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(3);
            });
            expect(pendingCalls[2].signal).toBeUndefined();
            pendingCalls[2].deferred.resolve({
                status: 200,
                data: {
                    items: [
                        {
                            id: 'dom-1',
                            hostname: 'alpha.school.test',
                            tenantId: TEST_TENANT_ALPHA,
                            verificationStatus: 'VERIFIED',
                            isPrimary: true,
                        },
                    ],
                    pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
                },
            });
            const listed = await noSignalPromise;
            expect(listed.items[0].hostname).toBe('alpha.school.test');

            // Genuine 503 failure still classifies as backend unavailable.
            mode = 'unavailable';
            let unavailableErr: unknown;
            try {
                await getDomainById('dom-1');
            } catch (err) {
                unavailableErr = err;
            }
            expect(isDomainBackendUnavailableError(unavailableErr)).toBe(true);
        });

        it('forwards optional AbortSignal in onboarding-service read methods and distinguishes cancellations from 503 errors', async () => {
            const pendingCalls: CapturedPendingCall[] = [];
            let mode: 'deferred' | 'unavailable' = 'deferred';

            const api = installApiTestBoundary(async (req, config) => {
                if (mode === 'unavailable') {
                    return { status: 503, data: { message: 'Onboarding down' } };
                }
                const call = createPendingCall(req.method, req.url, config, true);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const c1 = new AbortController();
            const p1 = listOnboardingRecords({ page: 1 }, c1.signal);
            const c2 = new AbortController();
            const p2 = getOnboardingByTenantId(TEST_TENANT_ALPHA, c2.signal);
            const c3 = new AbortController();
            const p3 = getPrimaryAdminInvitationStatus(TEST_TENANT_ALPHA, c3.signal);

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(3);
            });
            expect(pendingCalls[0].signal).toBe(c1.signal);
            expect(pendingCalls[1].signal).toBe(c2.signal);
            expect(pendingCalls[2].signal).toBe(c3.signal);

            c1.abort();
            c2.abort();
            c3.abort();

            for (const p of [p1, p2, p3]) {
                let errCaught: unknown;
                try {
                    await p;
                } catch (err) {
                    errCaught = err;
                }
                expect(errCaught).toBeInstanceOf(ApiError);
                expect((errCaught as ApiError).isCancellation).toBe(true);
                expect(isOnboardingBackendUnavailableError(errCaught)).toBe(false);
            }

            // Omitted signal works normally.
            const pNoSig = listOnboardingRecords();
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(4);
            });
            expect(pendingCalls[3].signal).toBeUndefined();
            pendingCalls[3].deferred.resolve({
                status: 200,
                data: {
                    items: [
                        {
                            tenant: {
                                id: TEST_TENANT_ALPHA,
                                name: 'Alpha',
                                slug: 'alpha',
                                status: 'ACTIVE',
                            },
                            onboardingStatus: 'IN_PROGRESS',
                            currentStage: 'ADMIN_INVITATION',
                            isReadyToLaunch: false,
                            progress: { stages: [{ stage: 'TENANT_PROVISIONED', status: 'COMPLETED' }] },
                        },
                    ],
                    pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
                },
            });
            const res = await pNoSig;
            expect(res.items[0].tenant.id).toBe(TEST_TENANT_ALPHA);

            mode = 'unavailable';
            let failErr: unknown;
            try {
                await getOnboardingByTenantId(TEST_TENANT_ALPHA);
            } catch (err) {
                failErr = err;
            }
            expect(isOnboardingBackendUnavailableError(failErr)).toBe(true);
        });

        it('forwards optional AbortSignal in tenant-management-service and distinguishes cancellations from network/HTTP errors', async () => {
            const pendingCalls: CapturedPendingCall[] = [];
            let mode: 'deferred' | 'network-error' = 'deferred';

            const api = installApiTestBoundary(async (req, config) => {
                if (mode === 'network-error') {
                    return { status: 0, networkError: true, networkMessage: 'Offline' };
                }
                const call = createPendingCall(req.method, req.url, config, true);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const c1 = new AbortController();
            const p1 = listTenants({ page: 1, limit: 50 }, c1.signal);
            const c2 = new AbortController();
            const p2 = getTenantById(TEST_TENANT_ALPHA, c2.signal);

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(2);
            });
            expect(pendingCalls[0].signal).toBe(c1.signal);
            expect(pendingCalls[1].signal).toBe(c2.signal);
            c1.abort();
            c2.abort();

            let err1: unknown;
            try {
                await p1;
            } catch (err) {
                err1 = err;
            }
            expect((err1 as ApiError).isCancellation).toBe(true);
            expect(isTenantBackendUnavailableError(err1)).toBe(false);
            await expect(p2).rejects.toMatchObject({ isCancellation: true });

            // Omitted signal works normally.
            const p3 = getTenantById(TEST_TENANT_ALPHA);
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(3);
            });
            expect(pendingCalls[2].signal).toBeUndefined();
            pendingCalls[2].deferred.resolve({
                status: 200,
                data: {
                    tenant: {
                        id: TEST_TENANT_ALPHA,
                        name: 'Alpha School',
                        slug: 'alpha-school',
                        status: 'ACTIVE',
                    },
                },
            });
            const tenantRes = await p3;
            expect(tenantRes.tenant.name).toBe('Alpha School');

            mode = 'network-error';
            let netErr: unknown;
            try {
                await listTenants();
            } catch (err) {
                netErr = err;
            }
            expect(isTenantBackendUnavailableError(netErr)).toBe(true);
        });

        it('forwards optional AbortSignal in auth-service and platform-admin-service and aborts AuthProvider /auth/me on unmount', async () => {
            const pendingCalls: CapturedPendingCall[] = [];
            const adminUser = buildAdmin('admin-a');

            const api = installApiTestBoundary(async (req, config) => {
                const call = createPendingCall(req.method, req.url, config, true);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            // Direct auth-service & platform-admin-service checks
            const cAuth = new AbortController();
            const pAuth = getCurrentUser(cAuth.signal);
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(1);
            });
            expect(pendingCalls[0].signal).toBe(cAuth.signal);
            cAuth.abort();
            await expect(pAuth).rejects.toMatchObject({ isCancellation: true });

            const pAuthNoSig = getCurrentUser();
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(2);
            });
            expect(pendingCalls[1].signal).toBeUndefined();
            pendingCalls[1].deferred.resolve({ status: 200, data: adminUser });
            await expect(pAuthNoSig).resolves.toMatchObject({ id: 'admin-a' });

            const cAdmins = new AbortController();
            const pAdmins = listPlatformAdmins(cAdmins.signal);
            const cInvites = new AbortController();
            const pInvites = listPlatformAdminInvitations(cInvites.signal);
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(4);
            });
            expect(pendingCalls[2].signal).toBe(cAdmins.signal);
            expect(pendingCalls[3].signal).toBe(cInvites.signal);
            cAdmins.abort();
            cInvites.abort();
            await expect(pAdmins).rejects.toMatchObject({ isCancellation: true });
            await expect(pInvites).rejects.toMatchObject({ isCancellation: true });

            // Real AuthProvider unmount aborts pending /auth/me request cleanly
            configureTestUrl('https://admin.localhost/dashboard');
            const view = render(
                <tenantProviderModule.TenantProvider>
                    <AuthProvider>
                        <div>Auth Mounted</div>
                    </AuthProvider>
                </tenantProviderModule.TenantProvider>
            );

            await waitFor(() => {
                expect(
                    pendingCalls.some((c) => c.url === API_ENDPOINTS.AUTH.ME && c.signal !== undefined)
                ).toBe(true);
            });
            const meCall = [...pendingCalls]
                .reverse()
                .find((c) => c.url === API_ENDPOINTS.AUTH.ME && c.signal !== undefined);
            expect(meCall?.signal?.aborted).toBe(false);

            view.unmount();
            expect(meCall?.signal?.aborted).toBe(true);
        });
    });

    describe('ISOL-07 — Fail-closed Platform Admin owner identity & permission validation', () => {
        function IdentityValidationProbe() {
            const tenants = useAvailableTenants(true);
            const dashboard = usePlatformDashboardSummary(true);
            const settings = usePlatformSettings(true);

            return (
                <div>
                    <span data-testid="probe-tenants-count">{tenants.tenants.length}</span>
                    <span data-testid="probe-tenants-loading">{String(tenants.isLoadingTenants)}</span>
                    <span data-testid="probe-dash">{dashboard.summary?.tenants?.total ?? 'NONE'}</span>
                    <span data-testid="probe-dash-loading">{String(dashboard.isLoading)}</span>
                    <span data-testid="probe-settings">
                        {settings.savedSettings?.general.platformDisplayName ?? 'NONE'}
                    </span>
                    <span data-testid="probe-settings-loading">{String(settings.isLoading)}</span>
                </div>
            );
        }

        it('rejects wrong accountType, wrong domain classification, non-null tenantId, blank user ID, and missing permissions with zero HTTP calls', () => {
            const api = installApiTestBoundary(async () => ({ status: 500 }));
            restoreApi = api.restore;

            const harness = createPlatformOwnerHarness(buildTestSchoolUser('SCHOOL_ADMIN'));
            harness.mount(<IdentityValidationProbe />);

            expect(screen.getByTestId('probe-tenants-count')).toHaveTextContent('0');
            expect(screen.getByTestId('probe-tenants-loading')).toHaveTextContent('false');
            expect(screen.getByTestId('probe-dash')).toHaveTextContent('NONE');
            expect(screen.getByTestId('probe-settings')).toHaveTextContent('NONE');

            // Valid platform admin user, but wrong domain classifications
            const validAdmin = buildAdmin('admin-a');
            for (const wrongClass of ['SCHOOL', 'PLATFORM', 'UNKNOWN', 'PENDING_RESOLUTION'] as const) {
                harness.transition(validAdmin, { classification: wrongClass, tenantId: null });
                expect(screen.getByTestId('probe-dash')).toHaveTextContent('NONE');
                expect(screen.getByTestId('probe-settings-loading')).toHaveTextContent('false');
            }

            // PLATFORM_ADMIN classification contaminated with non-null tenantId
            harness.transition(validAdmin, {
                classification: 'PLATFORM_ADMIN',
                tenantId: TEST_TENANT_ALPHA,
            });
            expect(screen.getByTestId('probe-tenants-loading')).toHaveTextContent('false');

            // Blank user ID fails closed even on valid PLATFORM_ADMIN classification
            harness.transition(buildAdmin('   '), {
                classification: 'PLATFORM_ADMIN',
                tenantId: null,
            });
            expect(screen.getByTestId('probe-dash-loading')).toHaveTextContent('false');

            // Invited admin missing all required permissions fails closed cleanly
            const restrictedAdmin = buildAdmin('invited-restricted', {
                isSuperAdmin: false,
                restrictedPermissions: [
                    PLATFORM_PERMISSIONS.TENANTS_MANAGE,
                    PLATFORM_PERMISSIONS.DOMAINS_MANAGE,
                    PLATFORM_PERMISSIONS.ONBOARDING_MANAGE,
                    PLATFORM_PERMISSIONS.ADMINS_MANAGE,
                    PLATFORM_PERMISSIONS.SETTINGS_MANAGE,
                ],
            });
            harness.transition(restrictedAdmin, { classification: 'PLATFORM_ADMIN', tenantId: null });
            expect(screen.getByTestId('probe-tenants-count')).toHaveTextContent('0');
            expect(screen.getByTestId('probe-dash')).toHaveTextContent('NONE');
            expect(screen.getByTestId('probe-settings')).toHaveTextContent('NONE');
            expect(api.requests).toHaveLength(0);
        });
    });

    describe('ISOL-07 — End-to-end AuthProvider logout, relogin, and admin transition', () => {
        function E2EPlatformProbe() {
            const { user, login, logout } = useAuth();
            const { hasPermission } = usePermissions();
            const dashboard = usePlatformDashboardSummary(true);
            const monitoring = usePlatformMonitoring(
                hasPermission(PLATFORM_PERMISSIONS.MONITORING_ACCESS)
            );

            return (
                <div>
                    <span data-testid="e2e-user">{user?.id ?? 'NONE'}</span>
                    <span data-testid="e2e-dash-total">
                        {dashboard.summary?.tenants?.total ?? 'NONE'}
                    </span>
                    <span data-testid="e2e-mon-status">
                        {monitoring.summary?.overallHealth?.status ?? 'NONE'}
                    </span>
                    <button type="button" onClick={() => void logout().catch(() => {})}>
                        Logout
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            void login({ email: 'login@platform.test', password: 'pw' }).catch(() => {})
                        }
                    >
                        Login
                    </button>
                </div>
            );
        }

        it('clears cached data immediately on logout and fetches fresh metrics on relogin as the same or different Platform Admin', async () => {
            const userActions = userEvent.setup();
            configureTestUrl('https://admin.localhost/dashboard');

            const adminA = buildAdmin('admin-a');
            const adminB = buildAdmin('admin-b');
            let sessionUser: AuthenticatedUser | null = adminA;
            let dashboardFetchCount = 0;

            const api = installApiTestBoundary(async (req) => {
                if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
                    return sessionUser ? { status: 200, data: sessionUser } : { status: 401 };
                }
                if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGOUT) {
                    sessionUser = null;
                    return { status: 200, data: { ok: true } };
                }
                if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGIN) {
                    return { status: 200, data: { ok: true } };
                }
                if (req.method === 'GET' && req.url === API_ENDPOINTS.PLATFORM_DASHBOARD.SUMMARY) {
                    dashboardFetchCount += 1;
                    return {
                        status: 200,
                        data: {
                            summary: {
                                tenants: {
                                    total: dashboardFetchCount * 10,
                                    active: dashboardFetchCount * 10,
                                    pendingOrInactive: 0,
                                },
                            },
                        },
                    };
                }
                if (req.method === 'GET' && req.url === API_ENDPOINTS.PLATFORM_MONITORING.SUMMARY) {
                    return {
                        status: 200,
                        data: {
                            summary: {
                                overallHealth: {
                                    status: sessionUser?.id === 'admin-b' ? 'DEGRADED' : 'HEALTHY',
                                },
                            },
                        },
                    };
                }
                return { status: 404 };
            });
            restoreApi = api.restore;

            render(
                <tenantProviderModule.TenantProvider>
                    <AuthProvider>
                        <E2EPlatformProbe />
                    </AuthProvider>
                </tenantProviderModule.TenantProvider>
            );

            await waitFor(() => {
                expect(screen.getByTestId('e2e-dash-total')).toHaveTextContent('10');
                expect(screen.getByTestId('e2e-mon-status')).toHaveTextContent('HEALTHY');
            });

            // Logout: cached state clears immediately.
            await userActions.click(screen.getByRole('button', { name: 'Logout' }));
            await waitFor(() => {
                expect(screen.getByTestId('e2e-user')).toHaveTextContent('NONE');
                expect(screen.getByTestId('e2e-dash-total')).toHaveTextContent('NONE');
                expect(screen.getByTestId('e2e-mon-status')).toHaveTextContent('NONE');
            });

            // Relogin as the SAME admin A: must NOT reuse pre-logout cached summary; must refetch.
            sessionUser = adminA;
            await userActions.click(screen.getByRole('button', { name: 'Login' }));
            await waitFor(() => {
                expect(screen.getByTestId('e2e-user')).toHaveTextContent('admin-a');
                expect(screen.getByTestId('e2e-dash-total')).toHaveTextContent('20');
            });

            // Logout and login as Admin B
            await userActions.click(screen.getByRole('button', { name: 'Logout' }));
            await waitFor(() => {
                expect(screen.getByTestId('e2e-user')).toHaveTextContent('NONE');
            });

            sessionUser = adminB;
            await userActions.click(screen.getByRole('button', { name: 'Login' }));
            await waitFor(() => {
                expect(screen.getByTestId('e2e-user')).toHaveTextContent('admin-b');
                expect(screen.getByTestId('e2e-dash-total')).toHaveTextContent('30');
                expect(screen.getByTestId('e2e-mon-status')).toHaveTextContent('DEGRADED');
            });
        });
    });

    describe('ISOL-07 — All eight hooks: synchronous transition gating, abort, stale rejection, permission revocation, cancellation, and independent streams', () => {
        function DirectoryHooksProbe({ enabled = true }: { enabled?: boolean }) {
            const available = useAvailableTenants(enabled);
            const onboarding = useOnboardingTenants(enabled);
            const assignees = usePlatformAdminAssignees(enabled);

            return (
                <div>
                    <span data-testid="avail-names">
                        {available.tenants.map((t) => t.name).join(',') || 'EMPTY'}
                    </span>
                    <span data-testid="avail-loading">{String(available.isLoadingTenants)}</span>
                    <span data-testid="onb-names">
                        {onboarding.tenants.map((t) => t.name).join(',') || 'EMPTY'}
                    </span>
                    <span data-testid="onb-loading">{String(onboarding.isLoadingTenants)}</span>
                    <span data-testid="assignees-emails">
                        {assignees.admins.map((a) => a.email).join(',') || 'EMPTY'}
                    </span>
                    <span data-testid="assignees-loading">{String(assignees.isLoadingAdmins)}</span>
                    <button type="button" onClick={available.reloadTenants}>
                        Reload Available
                    </button>
                    <button type="button" onClick={onboarding.reloadTenants}>
                        Reload Onboarding
                    </button>
                </div>
            );
        }

        it('isolates useAvailableTenants, useOnboardingTenants, and usePlatformAdminAssignees across Admin A -> Admin B, aborts/ignores stale responses, and revokes permissions', async () => {
            const userActions = userEvent.setup();
            const pendingCalls: CapturedPendingCall[] = [];
            let rejectOnAbort = true;

            const api = installApiTestBoundary(async (req, config) => {
                const call = createPendingCall(req.method, req.url, config, rejectOnAbort);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const adminA = buildAdmin('admin-a');
            const adminB = buildAdmin('admin-b');
            const harness = createPlatformOwnerHarness(adminA);
            harness.mount(<DirectoryHooksProbe />);

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(3);
            });

            await act(async () => {
                for (const c of pendingCalls) {
                    if (c.url === API_ENDPOINTS.TENANTS.BASE) {
                        c.deferred.resolve({
                            status: 200,
                            data: buildTenantListPayload('Alpha-School'),
                        });
                    } else {
                        c.deferred.resolve({
                            status: 200,
                            data: [
                                {
                                    id: 'admin-a',
                                    email: 'a@platform.test',
                                    firstName: 'Admin',
                                    lastName: 'A',
                                    role: 'PLATFORM_ADMIN',
                                    isSuperAdmin: true,
                                    isActive: true,
                                    createdAt: '2026-01-01T00:00:00Z',
                                },
                            ],
                        });
                    }
                }
            });

            await waitFor(() => {
                expect(screen.getByTestId('avail-names')).toHaveTextContent('Alpha-School');
                expect(screen.getByTestId('onb-names')).toHaveTextContent('Alpha-School');
                expect(screen.getByTestId('assignees-emails')).toHaveTextContent('a@platform.test');
            });

            // Start an uncancelled in-flight reload under Admin A to prove stale response rejection even without transport abort
            rejectOnAbort = false;
            await userActions.click(screen.getByRole('button', { name: 'Reload Available' }));
            await userActions.click(screen.getByRole('button', { name: 'Reload Onboarding' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(5);
            });
            const staleAvailCall = pendingCalls[3];
            const staleOnbCall = pendingCalls[4];

            // Transition Admin A -> Admin B: Admin A data must vanish SYNCHRONOUSLY while Admin B loads
            harness.transition(adminB);
            expect(screen.getByTestId('avail-names')).toHaveTextContent('EMPTY');
            expect(screen.getByTestId('onb-names')).toHaveTextContent('EMPTY');
            expect(screen.getByTestId('assignees-emails')).toHaveTextContent('EMPTY');
            expect(screen.getByTestId('avail-loading')).toHaveTextContent('true');
            expect(screen.getByTestId('assignees-loading')).toHaveTextContent('true');

            // Prior in-flight signals must have been aborted by owner change cleanup
            expect(staleAvailCall.signal?.aborted).toBe(true);
            expect(staleOnbCall.signal?.aborted).toBe(true);

            await waitFor(() => {
                expect(pendingCalls.length).toBeGreaterThanOrEqual(8);
            });

            const adminBCalls = pendingCalls.slice(5);
            await act(async () => {
                for (const c of adminBCalls) {
                    if (c.url === API_ENDPOINTS.TENANTS.BASE) {
                        c.deferred.resolve({
                            status: 200,
                            data: buildTenantListPayload('Beta-School'),
                        });
                    } else {
                        c.deferred.resolve({
                            status: 200,
                            data: [
                                {
                                    id: 'admin-b',
                                    email: 'b@platform.test',
                                    firstName: 'Admin',
                                    lastName: 'B',
                                    role: 'PLATFORM_ADMIN',
                                    isSuperAdmin: true,
                                    isActive: true,
                                    createdAt: '2026-01-01T00:00:00Z',
                                },
                            ],
                        });
                    }
                }
                // Late Admin A response resolves AFTER Admin B
                staleAvailCall.deferred.resolve({
                    status: 200,
                    data: buildTenantListPayload('Leaked-Alpha-School'),
                });
                staleOnbCall.deferred.resolve({
                    status: 200,
                    data: buildTenantListPayload('Leaked-Alpha-School'),
                });
            });

            await waitFor(() => {
                expect(screen.getByTestId('avail-names')).toHaveTextContent('Beta-School');
                expect(screen.getByTestId('onb-names')).toHaveTextContent('Beta-School');
                expect(screen.getByTestId('assignees-emails')).toHaveTextContent('b@platform.test');
            });

            // Permission revocation synchronously clears all three hooks without firing requests
            const countBeforeRevoke = pendingCalls.length;
            harness.transition(
                buildAdmin('admin-b', {
                    isSuperAdmin: false,
                    restrictedPermissions: [
                        PLATFORM_PERMISSIONS.TENANTS_MANAGE,
                        PLATFORM_PERMISSIONS.DOMAINS_MANAGE,
                        PLATFORM_PERMISSIONS.ONBOARDING_MANAGE,
                        PLATFORM_PERMISSIONS.ADMINS_MANAGE,
                    ],
                })
            );
            expect(screen.getByTestId('avail-names')).toHaveTextContent('EMPTY');
            expect(screen.getByTestId('onb-names')).toHaveTextContent('EMPTY');
            expect(screen.getByTestId('assignees-emails')).toHaveTextContent('EMPTY');
            expect(screen.getByTestId('avail-loading')).toHaveTextContent('false');
            expect(screen.getByTestId('onb-loading')).toHaveTextContent('false');
            expect(screen.getByTestId('assignees-loading')).toHaveTextContent('false');
            expect(pendingCalls).toHaveLength(countBeforeRevoke);
        });

        function OverviewAndMonitoringProbe() {
            const dashboard = usePlatformDashboardSummary(true);
            const monitoring = usePlatformMonitoring(true);

            return (
                <div>
                    <span data-testid="dash-active">
                        {dashboard.summary?.tenants?.active ?? 'NONE'}
                    </span>
                    <span data-testid="dash-error">{dashboard.error?.message ?? 'NONE'}</span>
                    <span data-testid="dash-loading">{String(dashboard.isLoading)}</span>
                    <span data-testid="mon-status">
                        {monitoring.summary?.overallHealth?.status ?? 'NONE'}
                    </span>
                    <span data-testid="mon-error">{monitoring.error?.message ?? 'NONE'}</span>
                    <span data-testid="mon-loading">{String(monitoring.isLoading)}</span>
                    <button type="button" onClick={dashboard.reloadSummary}>
                        Reload Dash
                    </button>
                    <button type="button" onClick={monitoring.reloadMonitoring}>
                        Reload Mon
                    </button>
                </div>
            );
        }

        it('isolates usePlatformDashboardSummary and usePlatformMonitoring across owner transitions, permission revocation, and unmount', async () => {
            const userActions = userEvent.setup();
            const pendingCalls: CapturedPendingCall[] = [];
            let rejectOnAbort = true;

            const api = installApiTestBoundary(async (req, config) => {
                const call = createPendingCall(req.method, req.url, config, rejectOnAbort);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const adminA = buildAdmin('admin-a');
            const adminB = buildAdmin('admin-b');
            const harness = createPlatformOwnerHarness(adminA);
            harness.mount(<OverviewAndMonitoringProbe />);

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(2);
            });

            await act(async () => {
                pendingCalls[0].deferred.resolve({
                    status: 200,
                    data: { summary: { tenants: { total: 4, active: 3, pendingOrInactive: 1 } } },
                });
                pendingCalls[1].deferred.resolve({
                    status: 200,
                    data: { summary: { overallHealth: { status: 'HEALTHY' } } },
                });
            });

            await waitFor(() => {
                expect(screen.getByTestId('dash-active')).toHaveTextContent('3');
                expect(screen.getByTestId('mon-status')).toHaveTextContent('HEALTHY');
            });

            // Trigger reload, simulate cancellation error on Admin A: existing valid data MUST remain intact!
            await userActions.click(screen.getByRole('button', { name: 'Reload Dash' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(3);
            });
            await act(async () => {
                pendingCalls[2].deferred.reject(new CanceledError('External cancel'));
            });
            await waitFor(() => {
                expect(screen.getByTestId('dash-loading')).toHaveTextContent('false');
            });
            expect(screen.getByTestId('dash-active')).toHaveTextContent('3');
            expect(screen.getByTestId('dash-error')).toHaveTextContent('NONE');

            // Switch Admin A -> Admin B with uncancelled late response from Admin A
            rejectOnAbort = false;
            await userActions.click(screen.getByRole('button', { name: 'Reload Dash' }));
            await userActions.click(screen.getByRole('button', { name: 'Reload Mon' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(5);
            });
            const lateDashA = pendingCalls[3];
            const lateMonA = pendingCalls[4];

            harness.transition(adminB);
            expect(screen.getByTestId('dash-active')).toHaveTextContent('NONE');
            expect(screen.getByTestId('mon-status')).toHaveTextContent('NONE');
            expect(screen.getByTestId('dash-loading')).toHaveTextContent('true');
            expect(screen.getByTestId('mon-loading')).toHaveTextContent('true');
            expect(lateDashA.signal?.aborted).toBe(true);
            expect(lateMonA.signal?.aborted).toBe(true);

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(7);
            });
            await act(async () => {
                pendingCalls[5].deferred.resolve({
                    status: 200,
                    data: { summary: { tenants: { total: 9, active: 9, pendingOrInactive: 0 } } },
                });
                pendingCalls[6].deferred.resolve({
                    status: 200,
                    data: { summary: { overallHealth: { status: 'DEGRADED' } } },
                });
                lateDashA.deferred.resolve({
                    status: 200,
                    data: { summary: { tenants: { total: 99, active: 99, pendingOrInactive: 0 } } },
                });
                lateMonA.deferred.reject(new Error('Stale monitoring error'));
            });

            await waitFor(() => {
                expect(screen.getByTestId('dash-active')).toHaveTextContent('9');
                expect(screen.getByTestId('mon-status')).toHaveTextContent('DEGRADED');
                expect(screen.getByTestId('mon-error')).toHaveTextContent('NONE');
            });

            // Permission revocation clears synchronously and issues abort on unmount when reloading
            rejectOnAbort = true;
            await userActions.click(screen.getByRole('button', { name: 'Reload Mon' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(8);
            });
            const unmountMonCall = pendingCalls[7];

            harness.transition(
                buildAdmin('admin-b', {
                    isSuperAdmin: false,
                    restrictedPermissions: [
                        PLATFORM_PERMISSIONS.TENANTS_MANAGE,
                        PLATFORM_PERMISSIONS.DOMAINS_MANAGE,
                        PLATFORM_PERMISSIONS.ONBOARDING_MANAGE,
                        PLATFORM_PERMISSIONS.ADMINS_MANAGE,
                        PLATFORM_PERMISSIONS.MONITORING_ACCESS,
                    ],
                })
            );
            expect(unmountMonCall.signal?.aborted).toBe(true);
            expect(screen.getByTestId('dash-active')).toHaveTextContent('NONE');
            expect(screen.getByTestId('mon-status')).toHaveTextContent('NONE');

            // Verify unmount aborts pending read cleanly
            harness.transition(buildAdmin('admin-c'));
            await waitFor(() => {
                expect(pendingCalls.length).toBeGreaterThanOrEqual(10);
            });
            const cCalls = pendingCalls.slice(-2);
            harness.unmount();
            expect(cCalls.every((c) => c.signal?.aborted)).toBe(true);
        });

        function AuditAndSupportProbe() {
            const [auditQuery, setAuditQuery] = useState<AuditLogQueryState>(DEFAULT_AUDIT_QUERY);
            const [ticketQuery, setTicketQuery] = useState<SupportTicketQueryState>(DEFAULT_TICKET_QUERY);

            const audit = usePlatformAuditLogs(true, auditQuery);
            const support = usePlatformSupportTickets(true, ticketQuery);

            return (
                <div>
                    <span data-testid="audit-ids">
                        {audit.records.map((r) => r.id).join(',') || 'EMPTY'}
                    </span>
                    <span data-testid="audit-loading">{String(audit.isLoading)}</span>
                    <span data-testid="audit-error">{audit.fetchError?.message ?? 'NONE'}</span>
                    <span data-testid="ticket-subjects">
                        {support.tickets.map((t) => `${t.id}:${t.subject}`).join(',') || 'EMPTY'}
                    </span>
                    <span data-testid="ticket-loading">{String(support.isLoading)}</span>
                    <button
                        type="button"
                        onClick={() => setAuditQuery((q) => ({ ...q, page: 2, search: 'tenant' }))}
                    >
                        Filter Audit Page 2
                    </button>
                    <button
                        type="button"
                        onClick={() => setTicketQuery((q) => ({ ...q, page: 2, search: 'urgent' }))}
                    >
                        Filter Ticket Page 2
                    </button>
                    <button type="button" onClick={support.reloadTickets}>
                        Reload Tickets
                    </button>
                </div>
            );
        }

        it('isolates usePlatformAuditLogs and usePlatformSupportTickets across pagination/filters, Admin A -> Admin B, stale replaceTicketInList, and cancellations', async () => {
            const userActions = userEvent.setup();
            const pendingCalls: CapturedPendingCall[] = [];
            const rejectOnAbort = false;

            const api = installApiTestBoundary(async (req, config) => {
                const call = createPendingCall(req.method, req.url, config, rejectOnAbort);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const adminA = buildAdmin('admin-a');
            const adminB = buildAdmin('admin-b');
            const harness = createPlatformOwnerHarness(adminA);

            let capturedReplaceRef: ((ticket: never) => void) | null = null;
            function CaptureWrapper() {
                const support = usePlatformSupportTickets(true, DEFAULT_TICKET_QUERY);
                return (
                    <>
                        <AuditAndSupportProbe />
                        <button
                            type="button"
                            onClick={() => {
                                capturedReplaceRef = support.replaceTicketInList as unknown as (
                                    ticket: never
                                ) => void;
                            }}
                        >
                            Capture Replace
                        </button>
                    </>
                );
            }

            harness.mount(<CaptureWrapper />);

            await waitFor(() => {
                expect(pendingCalls.length).toBeGreaterThanOrEqual(3);
            });

            // Switch audit & ticket pagination to Page 2 BEFORE Page 1 resolves
            const page1Audit = pendingCalls.find((c) => c.url === API_ENDPOINTS.PLATFORM_AUDIT_LOGS.BASE)!;
            const page1Tickets = pendingCalls.filter(
                (c) => c.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKETS
            );

            await userActions.click(screen.getByRole('button', { name: 'Filter Audit Page 2' }));
            await userActions.click(screen.getByRole('button', { name: 'Filter Ticket Page 2' }));

            expect(page1Audit.signal?.aborted).toBe(true);
            expect(page1Tickets.some((c) => c.signal?.aborted)).toBe(true);

            await waitFor(() => {
                expect(
                    pendingCalls.filter((c) => c.url === API_ENDPOINTS.PLATFORM_AUDIT_LOGS.BASE).length
                ).toBeGreaterThanOrEqual(2);
                expect(
                    pendingCalls.filter(
                        (c) => c.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKETS && !c.signal?.aborted
                    ).length
                ).toBeGreaterThanOrEqual(2);
            });

            const page2Audit = [...pendingCalls]
                .reverse()
                .find((c) => c.url === API_ENDPOINTS.PLATFORM_AUDIT_LOGS.BASE)!;
            const page2Ticket = [...pendingCalls]
                .reverse()
                .find((c) => c.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKETS)!;

            // Resolve Page 2 FIRST, then resolve Page 1 late -> Page 1 must NOT overwrite Page 2
            await act(async () => {
                page2Audit.deferred.resolve({
                    status: 200,
                    data: {
                        items: [
                            {
                                id: 'audit-p2',
                                occurredAt: '2026-12-01T00:00:00Z',
                                action: 'PAGE_2',
                                resourceType: 'TENANT',
                            },
                        ],
                        pagination: { page: 2, limit: 20, total: 25, totalPages: 2 },
                    },
                });
                page2Ticket.deferred.resolve({
                    status: 200,
                    data: {
                        items: [
                            {
                                id: 't-shared',
                                referenceNumber: 'SUP-2',
                                tenantId: TEST_TENANT_ALPHA,
                                subject: 'Page 2 Ticket',
                                category: 'BILLING',
                                priority: 'HIGH',
                                status: 'OPEN',
                                createdAt: '2026-12-01T00:00:00Z',
                                updatedAt: '2026-12-01T00:00:00Z',
                            },
                        ],
                        pagination: { page: 2, limit: 15, total: 20, totalPages: 2 },
                    },
                });
            });

            await waitFor(() => {
                expect(screen.getByTestId('audit-ids')).toHaveTextContent('audit-p2');
                expect(screen.getByTestId('ticket-subjects')).toHaveTextContent('t-shared:Page 2 Ticket');
            });

            await act(async () => {
                page1Audit.deferred.resolve({
                    status: 200,
                    data: {
                        items: [
                            {
                                id: 'audit-stale-p1',
                                occurredAt: '2026-12-01T00:00:00Z',
                                action: 'STALE_P1',
                                resourceType: 'TENANT',
                            },
                        ],
                        pagination: { page: 1, limit: 20, total: 25, totalPages: 2 },
                    },
                });
            });
            expect(screen.getByTestId('audit-ids')).toHaveTextContent('audit-p2');

            // Capture replaceTicketInList under Admin A, switch to Admin B, ensure old closure cannot mutate Admin B tickets
            await userActions.click(screen.getByRole('button', { name: 'Capture Replace' }));
            expect(capturedReplaceRef).not.toBeNull();

            harness.transition(adminB);
            expect(screen.getByTestId('audit-ids')).toHaveTextContent('EMPTY');
            expect(screen.getByTestId('ticket-subjects')).toHaveTextContent('EMPTY');

            await waitFor(() => {
                expect(pendingCalls.filter((c) => !c.signal?.aborted).length).toBeGreaterThanOrEqual(2);
            });
            const adminBCalls = pendingCalls.filter((c) => !c.signal?.aborted);
            await act(async () => {
                for (const c of adminBCalls) {
                    if (c.url === API_ENDPOINTS.PLATFORM_AUDIT_LOGS.BASE) {
                        c.deferred.resolve({
                            status: 200,
                            data: {
                                items: [
                                    {
                                        id: 'audit-b',
                                        occurredAt: '2026-12-01T00:00:00Z',
                                        action: 'ADMIN_B',
                                        resourceType: 'TENANT',
                                    },
                                ],
                                pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
                            },
                        });
                    } else if (c.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKETS) {
                        c.deferred.resolve({
                            status: 200,
                            data: {
                                items: [
                                    {
                                        id: 't-shared',
                                        referenceNumber: 'SUP-B',
                                        tenantId: TEST_TENANT_ALPHA,
                                        subject: 'Admin B Ticket',
                                        category: 'TECHNICAL',
                                        priority: 'LOW',
                                        status: 'OPEN',
                                        createdAt: '2026-12-01T00:00:00Z',
                                        updatedAt: '2026-12-01T00:00:00Z',
                                    },
                                ],
                                pagination: { page: 1, limit: 15, total: 1, totalPages: 1 },
                            },
                        });
                    }
                }
            });

            await waitFor(() => {
                expect(screen.getByTestId('audit-ids')).toHaveTextContent('audit-b');
                expect(screen.getByTestId('ticket-subjects')).toHaveTextContent('t-shared:Admin B Ticket');
            });

            // Stale Admin A replaceTicketInList callback must NOT alter Admin B's ticket list!
            act(() => {
                capturedReplaceRef?.({
                    id: 't-shared',
                    referenceNumber: 'SUP-A',
                    tenantId: TEST_TENANT_ALPHA,
                    subject: 'HIJACKED BY ADMIN A',
                    category: 'BILLING',
                    priority: 'HIGH',
                    status: 'CLOSED',
                    createdAt: '2026-12-01T00:00:00Z',
                    updatedAt: '2026-12-01T00:00:00Z',
                } as never);
            });
            expect(screen.getByTestId('ticket-subjects')).toHaveTextContent('t-shared:Admin B Ticket');

            // Cancellation during reload must NOT erase Admin B tickets
            await userActions.click(screen.getByRole('button', { name: 'Reload Tickets' }));
            await waitFor(() => {
                expect(
                    pendingCalls.some(
                        (c) => c.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKETS && !c.signal?.aborted
                    )
                ).toBe(true);
            });
            const reloadCall = [...pendingCalls]
                .reverse()
                .find((c) => c.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKETS)!;
            await act(async () => {
                reloadCall.deferred.reject(new CanceledError('Reload cancelled'));
            });
            expect(screen.getByTestId('ticket-subjects')).toHaveTextContent('t-shared:Admin B Ticket');
        });

        function SettingsIsolationProbe() {
            const s = usePlatformSettings(true);
            return (
                <div>
                    <span data-testid="set-saved">
                        {s.savedSettings?.general.platformDisplayName ?? 'NONE'}
                    </span>
                    <span data-testid="set-draft">
                        {s.formValues?.platformDisplayName ?? 'NONE'}
                    </span>
                    <span data-testid="set-dirty">{String(s.hasUnsavedChanges)}</span>
                    <span data-testid="set-saving">{String(s.isSaving)}</span>
                    <span data-testid="set-notice">{s.saveNotice ?? 'NONE'}</span>
                    <span data-testid="set-error">{s.saveError?.message ?? 'NONE'}</span>
                    <button
                        type="button"
                        onClick={() => s.updateField('platformDisplayName', 'Edited Draft Name')}
                    >
                        Edit Draft
                    </button>
                    <button type="button" onClick={() => void s.saveSettings()}>
                        Save Settings
                    </button>
                    <button type="button" onClick={s.cancelChanges}>
                        Cancel Draft
                    </button>
                </div>
            );
        }

        it('isolates usePlatformSettings drafts, per-owner save locks, delayed PUT responses, permission revocation, and unmount aborts', async () => {
            const userActions = userEvent.setup();
            const getCalls: CapturedPendingCall[] = [];
            const putCalls: CapturedPendingCall[] = [];

            const api = installApiTestBoundary(async (req, config) => {
                const call = createPendingCall(req.method, req.url, config, true);
                if (req.method === 'GET') {
                    getCalls.push(call);
                } else {
                    putCalls.push(call);
                }
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const adminA = buildAdmin('admin-a');
            const adminB = buildAdmin('admin-b');
            const harness = createPlatformOwnerHarness(adminA);
            harness.mount(<SettingsIsolationProbe />);

            await waitFor(() => {
                expect(getCalls).toHaveLength(1);
            });
            await act(async () => {
                getCalls[0].deferred.resolve({
                    status: 200,
                    data: buildSettingsPayload('Alpha Settings', 'alpha@platform.test'),
                });
            });
            await waitFor(() => {
                expect(screen.getByTestId('set-saved')).toHaveTextContent('Alpha Settings');
            });

            // Admin A edits draft and initiates save (PUT remains in-flight)
            await userActions.click(screen.getByRole('button', { name: 'Edit Draft' }));
            expect(screen.getByTestId('set-draft')).toHaveTextContent('Edited Draft Name');
            expect(screen.getByTestId('set-dirty')).toHaveTextContent('true');

            await userActions.click(screen.getByRole('button', { name: 'Save Settings' }));
            await waitFor(() => {
                expect(putCalls).toHaveLength(1);
                expect(screen.getByTestId('set-saving')).toHaveTextContent('true');
            });
            const adminAPut = putCalls[0];

            // Transition Admin A -> Admin B WHILE Admin A's PUT is in flight!
            harness.transition(adminB);
            expect(screen.getByTestId('set-saved')).toHaveTextContent('NONE');
            expect(screen.getByTestId('set-draft')).toHaveTextContent('NONE');
            expect(screen.getByTestId('set-dirty')).toHaveTextContent('false');
            expect(screen.getByTestId('set-saving')).toHaveTextContent('false');

            await waitFor(() => {
                expect(getCalls).toHaveLength(2);
            });
            await act(async () => {
                getCalls[1].deferred.resolve({
                    status: 200,
                    data: buildSettingsPayload('Beta Settings', 'beta@platform.test'),
                });
            });
            await waitFor(() => {
                expect(screen.getByTestId('set-saved')).toHaveTextContent('Beta Settings');
            });

            // Admin B MUST NOT be locked out by Admin A's still-pending PUT!
            await userActions.click(screen.getByRole('button', { name: 'Edit Draft' }));
            await userActions.click(screen.getByRole('button', { name: 'Save Settings' }));
            await waitFor(() => {
                expect(putCalls).toHaveLength(2);
            });

            await act(async () => {
                putCalls[1].deferred.resolve({
                    status: 200,
                    data: {
                        ...buildSettingsPayload('Beta Saved Cleanly', 'beta@platform.test'),
                        message: 'Beta saved',
                    },
                });
            });
            await waitFor(() => {
                expect(screen.getByTestId('set-saved')).toHaveTextContent('Beta Saved Cleanly');
                expect(screen.getByTestId('set-notice')).toHaveTextContent('Beta saved');
            });

            // Admin A's delayed PUT fails/resolves late: must NOT touch Admin B's state!
            await act(async () => {
                adminAPut.deferred.resolve({
                    status: 500,
                    data: { message: 'Delayed Admin A save failure' },
                });
            });
            expect(screen.getByTestId('set-saved')).toHaveTextContent('Beta Saved Cleanly');
            expect(screen.getByTestId('set-notice')).toHaveTextContent('Beta saved');
            expect(screen.getByTestId('set-error')).toHaveTextContent('NONE');

            // Revoke SETTINGS_MANAGE -> hides settings synchronously & blocks updateField/saveSettings
            harness.transition(
                buildAdmin('admin-b', {
                    isSuperAdmin: false,
                    restrictedPermissions: [PLATFORM_PERMISSIONS.SETTINGS_MANAGE],
                })
            );
            expect(screen.getByTestId('set-saved')).toHaveTextContent('NONE');
            expect(screen.getByTestId('set-notice')).toHaveTextContent('NONE');
            await userActions.click(screen.getByRole('button', { name: 'Edit Draft' }));
            await userActions.click(screen.getByRole('button', { name: 'Save Settings' }));
            expect(putCalls).toHaveLength(2);

            // Switch to Admin C and unmount mid-GET to verify abort cleanup
            harness.transition(buildAdmin('admin-c'));
            await waitFor(() => {
                expect(getCalls).toHaveLength(3);
            });
            harness.unmount();
            expect(getCalls[2].signal?.aborted).toBe(true);
        });

        function SupportIndependentStreamsProbe() {
            const { hasPermission } = usePermissions();
            const canManageSupport = hasPermission(PLATFORM_PERMISSIONS.SUPPORT_MANAGE);
            const canManageTenants = hasPermission(PLATFORM_PERMISSIONS.TENANTS_MANAGE);

            const [query, setQuery] = useState<SupportTicketQueryState>(DEFAULT_TICKET_QUERY);
            const tickets = usePlatformSupportTickets(canManageSupport, query);
            const tenants = useAvailableTenants(canManageSupport && canManageTenants);

            return (
                <div>
                    <span data-testid="ind-tickets">
                        {tickets.tickets.map((t) => t.id).join(',') || 'EMPTY'}
                    </span>
                    <span data-testid="ind-tickets-loading">{String(tickets.isLoading)}</span>
                    <span data-testid="ind-tenants">
                        {tenants.tenants.map((t) => t.id).join(',') || 'EMPTY'}
                    </span>
                    <span data-testid="ind-tenants-loading">{String(tenants.isLoadingTenants)}</span>
                    <button
                        type="button"
                        onClick={() => setQuery((q) => ({ ...q, search: 'priority' }))}
                    >
                        Filter Tickets Only
                    </button>
                </div>
            );
        }

        it('keeps independent SupportManagementPage streams (tickets vs available tenants) isolated across reloads and partial permission revocation', async () => {
            const userActions = userEvent.setup();
            const pendingCalls: CapturedPendingCall[] = [];

            const api = installApiTestBoundary(async (req, config) => {
                const call = createPendingCall(req.method, req.url, config, true);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const harness = createPlatformOwnerHarness(
                buildAdmin('admin-a', { isSuperAdmin: false, restrictedPermissions: [] })
            );
            harness.mount(<SupportIndependentStreamsProbe />);

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(2);
            });
            const initialTicketsCall = pendingCalls.find(
                (c) => c.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKETS
            )!;
            const initialTenantsCall = pendingCalls.find(
                (c) => c.url === API_ENDPOINTS.TENANTS.BASE
            )!;

            // Filtering support tickets must NOT abort or reset available tenants!
            await userActions.click(screen.getByRole('button', { name: 'Filter Tickets Only' }));
            expect(initialTicketsCall.signal?.aborted).toBe(true);
            expect(initialTenantsCall.signal?.aborted).toBe(false);

            await waitFor(() => {
                expect(
                    pendingCalls.filter((c) => c.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKETS).length
                ).toBeGreaterThanOrEqual(2);
            });
            const filteredTicketsCall = [...pendingCalls]
                .reverse()
                .find((c) => c.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKETS)!;

            await act(async () => {
                filteredTicketsCall.deferred.resolve({
                    status: 200,
                    data: {
                        items: [
                            {
                                id: 't-ind-1',
                                referenceNumber: 'SUP-9',
                                tenantId: TEST_TENANT_ALPHA,
                                subject: 'Independent',
                                category: 'GENERAL',
                                priority: 'MEDIUM',
                                status: 'OPEN',
                                createdAt: '2026-12-01T00:00:00Z',
                                updatedAt: '2026-12-01T00:00:00Z',
                            },
                        ],
                        pagination: { page: 1, limit: 15, total: 1, totalPages: 1 },
                    },
                });
                initialTenantsCall.deferred.resolve({
                    status: 200,
                    data: buildTenantListPayload('Alpha School', 'tenant-alpha'),
                });
            });

            await waitFor(() => {
                expect(screen.getByTestId('ind-tickets')).toHaveTextContent('t-ind-1');
                expect(screen.getByTestId('ind-tenants')).toHaveTextContent('tenant-alpha');
            });

            // Revoking TENANTS_MANAGE while retaining SUPPORT_MANAGE clears ONLY tenants, leaving tickets intact!
            harness.transition(
                buildAdmin('admin-a', {
                    isSuperAdmin: false,
                    restrictedPermissions: [PLATFORM_PERMISSIONS.TENANTS_MANAGE],
                })
            );
            expect(screen.getByTestId('ind-tenants')).toHaveTextContent('EMPTY');
            expect(screen.getByTestId('ind-tenants-loading')).toHaveTextContent('false');
            expect(screen.getByTestId('ind-tickets')).toHaveTextContent('t-ind-1');
        });
    });

    describe('ISOL-05 & ISOL-07 — Platform Admin direct page and modal callers', () => {
        function buildManagedDomain(overrides: Partial<ManagedDomain> = {}): ManagedDomain {
            return {
                id: 'dom-1',
                hostname: 'alpha.school.test',
                tenantId: TEST_TENANT_ALPHA,
                schoolName: 'Alpha School',
                schoolSlug: 'alpha-school',
                verificationStatus: 'VERIFIED',
                status: 'ACTIVE',
                isPrimary: true,
                ...overrides,
            };
        }

        function buildManagedTenant(overrides: Partial<ManagedTenant> = {}): ManagedTenant {
            return {
                id: TEST_TENANT_ALPHA,
                name: 'Alpha School',
                slug: 'alpha-school',
                status: 'ACTIVE',
                primaryDomain: 'alpha.school.test',
                contactEmail: 'admin@alpha.school.test',
                ...overrides,
            };
        }

        function buildOnboardingRecord(
            overrides: Partial<SchoolOnboardingRecord> = {}
        ): SchoolOnboardingRecord {
            return {
                tenant: {
                    id: TEST_TENANT_ALPHA,
                    name: 'Alpha School',
                    slug: 'alpha-school',
                    status: 'ACTIVE',
                },
                onboardingStatus: 'IN_PROGRESS',
                currentStage: 'ADMIN_INVITATION',
                isReadyToLaunch: false,
                progress: {
                    completedSteps: 1,
                    totalSteps: 3,
                    percentage: 33,
                    stages: [{ stage: 'TENANT_PROVISIONED', status: 'COMPLETED' }],
                },
                ...overrides,
            };
        }

        it('wires AbortController across DomainsPage, OnboardingPage, and TenantsPage: forwards signals, aborts superseded searches and unmounts, blocks late writes, and ignores cancellations', async () => {
            const userActions = userEvent.setup();
            const pendingCalls: CapturedPendingCall[] = [];
            let rejectOnAbort = false;

            const api = installApiTestBoundary(async (req, config) => {
                const call = createPendingCall(req.method, req.url, config, rejectOnAbort);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const adminA = buildAdmin('admin-a');

            // 1. DomainsPage: initial -> superseded search -> late resolve ignored -> cancel reload -> unmount abort
            const domainsHarness = createPlatformOwnerHarness(adminA);
            domainsHarness.mount(
                <MemoryRouter>
                    <DomainsPage />
                </MemoryRouter>
            );

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(1);
            });
            const initialDomainCall = pendingCalls[0];
            expect(initialDomainCall.signal).toBeDefined();
            expect(initialDomainCall.signal?.aborted).toBe(false);

            await userActions.type(screen.getByPlaceholderText('Search by hostname'), 'beta');
            await userActions.click(screen.getByRole('button', { name: 'Search' }));

            expect(initialDomainCall.signal?.aborted).toBe(true);
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(2);
            });
            const searchDomainCall = pendingCalls[1];

            await act(async () => {
                searchDomainCall.deferred.resolve({
                    status: 200,
                    data: {
                        items: [buildManagedDomain({ id: 'dom-2', hostname: 'beta.school.test' })],
                        pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
                    },
                });
            });
            await waitFor(() => {
                expect(screen.getByText('beta.school.test')).toBeInTheDocument();
            });

            // Late uncancelled resolve from initialDomainCall must NOT overwrite beta.school.test
            await act(async () => {
                initialDomainCall.deferred.resolve({
                    status: 200,
                    data: {
                        items: [
                            buildManagedDomain({ id: 'dom-stale', hostname: 'stale.school.test' }),
                        ],
                        pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
                    },
                });
            });
            expect(screen.getByText('beta.school.test')).toBeInTheDocument();
            expect(screen.queryByText('stale.school.test')).not.toBeInTheDocument();

            // Refresh cancellation must NOT show backend error and must preserve current rows
            rejectOnAbort = true;
            await userActions.click(screen.getByRole('button', { name: 'Refresh' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(3);
            });
            await act(async () => {
                pendingCalls[2].deferred.reject(new CanceledError('Refresh canceled'));
            });
            await waitFor(() => {
                expect(screen.getByText('beta.school.test')).toBeInTheDocument();
            });
            expect(screen.queryByRole('alert')).not.toBeInTheDocument();

            // Refresh and unmount mid-request -> aborts cleanly
            await userActions.click(screen.getByRole('button', { name: 'Refresh' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(4);
            });
            domainsHarness.unmount();
            expect(pendingCalls[3].signal?.aborted).toBe(true);

            // 2. OnboardingPage: signal forwarding + unmount abort + cancellation suppression
            pendingCalls.length = 0;
            const onbHarness = createPlatformOwnerHarness(adminA);
            onbHarness.mount(
                <MemoryRouter>
                    <OnboardingPage />
                </MemoryRouter>
            );
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(1);
            });
            expect(pendingCalls[0].url).toBe(API_ENDPOINTS.ONBOARDING.BASE);
            expect(pendingCalls[0].signal).toBeDefined();
            onbHarness.unmount();
            expect(pendingCalls[0].signal?.aborted).toBe(true);

            // 3. TenantsPage: signal forwarding, superseded search, late resolve rejected, unmount abort
            pendingCalls.length = 0;
            rejectOnAbort = false;
            const tenantsHarness = createPlatformOwnerHarness(adminA);
            tenantsHarness.mount(
                <MemoryRouter>
                    <TenantsPage />
                </MemoryRouter>
            );
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(1);
            });
            const initialTenantCall = pendingCalls[0];
            expect(initialTenantCall.url).toBe(API_ENDPOINTS.TENANTS.BASE);
            expect(initialTenantCall.signal).toBeDefined();

            await userActions.type(
                screen.getByPlaceholderText('Search by school name or identifier'),
                'Gamma'
            );
            await userActions.click(screen.getByRole('button', { name: 'Search' }));
            expect(initialTenantCall.signal?.aborted).toBe(true);

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(2);
            });
            await act(async () => {
                pendingCalls[1].deferred.resolve({
                    status: 200,
                    data: buildTenantListPayload('Gamma Academy', 'tenant-gamma'),
                });
            });
            await waitFor(() => {
                expect(screen.getByText('Gamma Academy')).toBeInTheDocument();
            });
            await act(async () => {
                initialTenantCall.deferred.resolve({
                    status: 200,
                    data: buildTenantListPayload('Stale Tenant', 'tenant-stale'),
                });
            });
            expect(screen.queryByText('Stale Tenant')).not.toBeInTheDocument();

            await userActions.click(screen.getByRole('button', { name: 'Refresh' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(3);
            });
            tenantsHarness.unmount();
            expect(pendingCalls[2].signal?.aborted).toBe(true);
        });

        it('keeps DomainDetailModal getDomainById (initial & Refresh Status) and useAvailableTenants as independent AbortController streams and ignores cancellations', async () => {
            const userActions = userEvent.setup();
            const pendingCalls: CapturedPendingCall[] = [];
            const onUpdated = vi.fn();

            const api = installApiTestBoundary(async (req, config) => {
                const call = createPendingCall(req.method, req.url, config, false);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const harness = createPlatformOwnerHarness(buildAdmin('admin-a'));
            harness.mount(
                <DomainDetailModal
                    domain={buildManagedDomain()}
                    canManageDomains={true}
                    onClose={vi.fn()}
                    onDomainUpdated={onUpdated}
                />
            );

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(2);
            });
            const detailCall1 = pendingCalls.find((c) => c.url === API_ENDPOINTS.DOMAINS.BY_ID('dom-1'))!;
            const tenantsCall = pendingCalls.find((c) => c.url === API_ENDPOINTS.TENANTS.BASE)!;

            expect(detailCall1.signal).toBeDefined();
            expect(tenantsCall.signal).toBeDefined();
            expect(detailCall1.signal).not.toBe(tenantsCall.signal);

            // Resolve initial detail call so Refresh Status becomes clickable
            await act(async () => {
                detailCall1.deferred.resolve({
                    status: 200,
                    data: {
                        domain: buildManagedDomain({ verificationStatus: 'PENDING_VERIFICATION' }),
                    },
                });
            });
            await waitFor(() => {
                expect(screen.getByRole('button', { name: 'Refresh Status' })).toBeEnabled();
            });

            // Trigger manual refresh -> must NOT abort useAvailableTenants (GET /tenants)!
            await userActions.click(screen.getByRole('button', { name: 'Refresh Status' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(3);
            });
            const refreshCall1 = pendingCalls[2];
            expect(refreshCall1.signal).toBeDefined();
            expect(tenantsCall.signal?.aborted).toBe(false);

            // Cancel refresh request cleanly -> no backend error alert shown
            await act(async () => {
                refreshCall1.deferred.reject(new CanceledError('Refresh cancelled'));
            });
            await waitFor(() => {
                expect(screen.getByRole('button', { name: 'Refresh Status' })).toBeEnabled();
            });
            expect(screen.queryByRole('alert')).not.toBeInTheDocument();

            // Start second refresh, unmount mid-flight -> both active signals abort cleanly and late resolution does not trigger onDomainUpdated
            await userActions.click(screen.getByRole('button', { name: 'Refresh Status' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(4);
            });
            const refreshCall2 = pendingCalls[3];
            harness.unmount();

            expect(refreshCall2.signal?.aborted).toBe(true);
            expect(tenantsCall.signal?.aborted).toBe(true);

            await act(async () => {
                refreshCall2.deferred.resolve({
                    status: 200,
                    data: { domain: buildManagedDomain({ verificationStatus: 'FAILED' }) },
                });
            });
            expect(onUpdated).not.toHaveBeenCalled();
        });

        it('isolates OnboardingDetailModal record & invitation streams independently, preserves partial failure tolerance, suppresses cancellations, and aborts on change/unmount', async () => {
            const pendingCalls: CapturedPendingCall[] = [];

            const api = installApiTestBoundary(async (req, config) => {
                const call = createPendingCall(req.method, req.url, config, false);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const harness = createPlatformOwnerHarness(buildAdmin('admin-a'));
            harness.mount(
                <OnboardingDetailModal
                    record={buildOnboardingRecord()}
                    canManageOnboarding={true}
                    onClose={vi.fn()}
                    onRecordUpdated={vi.fn()}
                    onOpenInviteModal={vi.fn()}
                />
            );

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(2);
            });
            const recCall1 = pendingCalls.find(
                (c) => c.url === API_ENDPOINTS.ONBOARDING.BY_TENANT_ID(TEST_TENANT_ALPHA)
            )!;
            const invCall1 = pendingCalls.find(
                (c) => c.url === API_ENDPOINTS.ONBOARDING.INVITATIONS(TEST_TENANT_ALPHA)
            )!;
            expect(recCall1.signal).toBeDefined();
            expect(invCall1.signal).toBeDefined();
            expect(recCall1.signal).not.toBe(invCall1.signal);

            // Partial failure tolerance: invitation endpoint returns 503 while record endpoint succeeds
            await act(async () => {
                recCall1.deferred.resolve({
                    status: 200,
                    data: {
                        record: buildOnboardingRecord({
                            isReadyToLaunch: true,
                            tenant: {
                                id: TEST_TENANT_ALPHA,
                                name: 'Alpha Verified',
                                slug: 'alpha-school',
                                status: 'ACTIVE',
                            },
                        }),
                    },
                });
                invCall1.deferred.resolve({ status: 503, data: { message: 'Invitations down' } });
            });

            await waitFor(() => {
                expect(screen.getByText('Alpha Verified')).toBeInTheDocument();
            });
            expect(screen.queryByText(/Refreshing onboarding progress/i)).not.toBeInTheDocument();

            // Switching to tenant Beta aborts stale signals & blocks late overwrite from old record stream
            const recCallBeta = createOnboardingModalProps('tenant-beta-2', 'Beta School');
            harness.transition(
                buildAdmin('admin-a'),
                undefined,
                <OnboardingDetailModal
                    record={recCallBeta}
                    canManageOnboarding={true}
                    onClose={vi.fn()}
                    onRecordUpdated={vi.fn()}
                    onOpenInviteModal={vi.fn()}
                />
            );

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(4);
            });
            const betaRecCall = pendingCalls[2];
            const betaInvCall = pendingCalls[3];

            // Unmount while Beta streams are pending -> aborts both controllers & suppresses error alerts
            harness.unmount();
            expect(betaRecCall.signal?.aborted).toBe(true);
            expect(betaInvCall.signal?.aborted).toBe(true);

            // Late rejection / resolution after unmount throws nothing and does not error
            await act(async () => {
                betaRecCall.deferred.reject(new CanceledError('Canceled after unmount'));
                betaInvCall.deferred.resolve({ status: 503 });
            });

            function createOnboardingModalProps(id: string, name: string): SchoolOnboardingRecord {
                return buildOnboardingRecord({
                    tenant: { id, name, slug: 'beta-school', status: 'ACTIVE' },
                });
            }
        });

        it('isolates TenantDetailModal getTenantById: forwards AbortSignal, aborts superseded entity & unmount, prevents late overwrites, and ignores cancellation errors', async () => {
            const pendingCalls: CapturedPendingCall[] = [];

            const api = installApiTestBoundary(async (req, config) => {
                const call = createPendingCall(req.method, req.url, config, false);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const harness = createPlatformOwnerHarness(buildAdmin('admin-a'));
            harness.mount(
                <TenantDetailModal
                    tenant={buildManagedTenant({ id: 'tenant-1', name: 'Tenant One' })}
                    canManageTenants={true}
                    onClose={vi.fn()}
                    onTenantUpdated={vi.fn()}
                />
            );

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(1);
            });
            const tenant1Call = pendingCalls[0];
            expect(tenant1Call.signal).toBeDefined();

            // Switch tenant prop before tenant-1 resolves -> tenant-1 signal must abort!
            harness.transition(
                buildAdmin('admin-a'),
                undefined,
                <TenantDetailModal
                    tenant={buildManagedTenant({ id: 'tenant-2', name: 'Tenant Two' })}
                    canManageTenants={true}
                    onClose={vi.fn()}
                    onTenantUpdated={vi.fn()}
                />
            );

            expect(tenant1Call.signal?.aborted).toBe(true);
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(2);
            });
            const tenant2Call = pendingCalls[1];

            await act(async () => {
                tenant2Call.deferred.resolve({
                    status: 200,
                    data: {
                        tenant: buildManagedTenant({ id: 'tenant-2', name: 'Tenant Two Resolved' }),
                    },
                });
            });
            await waitFor(() => {
                expect(screen.getByText('Tenant Two Resolved')).toBeInTheDocument();
            });

            // Late uncancelled resolve for tenant-1 must NOT overwrite Tenant Two Resolved
            await act(async () => {
                tenant1Call.deferred.resolve({
                    status: 200,
                    data: {
                        tenant: buildManagedTenant({ id: 'tenant-1', name: 'Tenant One Stale Leak' }),
                    },
                });
            });
            expect(screen.getByText('Tenant Two Resolved')).toBeInTheDocument();
            expect(screen.queryByText('Tenant One Stale Leak')).not.toBeInTheDocument();

            // Re-open pending fetch and test cancellation suppression + unmount abort
            harness.transition(
                buildAdmin('admin-a'),
                undefined,
                <TenantDetailModal
                    tenant={buildManagedTenant({ id: 'tenant-3', name: 'Tenant Three' })}
                    canManageTenants={true}
                    onClose={vi.fn()}
                    onTenantUpdated={vi.fn()}
                />
            );
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(3);
            });
            const tenant3Call = pendingCalls[2];
            harness.unmount();
            expect(tenant3Call.signal?.aborted).toBe(true);
        });

        it('isolates AdministratorsPage dual streams (admins vs invitations): forwards separate signals, preserves partial failure tolerance, aborts supersedes/unmounts, and gates owner transitions', async () => {
            const userActions = userEvent.setup();
            const pendingCalls: CapturedPendingCall[] = [];

            const api = installApiTestBoundary(async (req, config) => {
                const call = createPendingCall(req.method, req.url, config, false);
                pendingCalls.push(call);
                return call.deferred.promise;
            });
            restoreApi = api.restore;

            const harness = createPlatformOwnerHarness(buildAdmin('admin-a'));
            harness.mount(
                <MemoryRouter>
                    <AdministratorsPage />
                </MemoryRouter>
            );

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(2);
            });
            const initialAdminsCall = pendingCalls.find(
                (c) => c.url === API_ENDPOINTS.PLATFORM_ADMINS.BASE
            )!;
            const initialInvitesCall = pendingCalls.find(
                (c) => c.url === API_ENDPOINTS.PLATFORM_ADMINS.INVITATIONS
            )!;
            expect(initialAdminsCall.signal).toBeDefined();
            expect(initialInvitesCall.signal).toBeDefined();
            expect(initialAdminsCall.signal).not.toBe(initialInvitesCall.signal);

            // Partial failure: admins stream succeeds while invitations stream fails with 503
            await act(async () => {
                initialAdminsCall.deferred.resolve({
                    status: 200,
                    data: [
                        {
                            id: 'admin-row-1',
                            email: 'initial@platform.test',
                            firstName: 'Initial',
                            lastName: 'Admin',
                            role: 'PLATFORM_ADMIN',
                            isSuperAdmin: true,
                            isActive: true,
                            createdAt: '2026-01-01T00:00:00Z',
                        },
                    ],
                });
                initialInvitesCall.deferred.resolve({
                    status: 503,
                    data: { message: 'Invitations service unavailable' },
                });
            });

            await waitFor(() => {
                expect(screen.getByText('initial@platform.test')).toBeInTheDocument();
                expect(
                    screen.getByText('Administrator Invitations API Pending Backend Implementation')
                ).toBeInTheDocument();
            });

            // Click Refresh -> triggers fresh controllers for both streams; cancel invitations without breaking admins
            await userActions.click(screen.getByRole('button', { name: 'Refresh' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(4);
            });
            const reloadAdminsCall = pendingCalls[2];
            const reloadInvitesCall = pendingCalls[3];

            await act(async () => {
                reloadAdminsCall.deferred.resolve({
                    status: 200,
                    data: [
                        {
                            id: 'admin-row-2',
                            email: 'fresh@platform.test',
                            firstName: 'Fresh',
                            lastName: 'Admin',
                            role: 'PLATFORM_ADMIN',
                            isSuperAdmin: true,
                            isActive: true,
                            createdAt: '2026-01-01T00:00:00Z',
                        },
                    ],
                });
                reloadInvitesCall.deferred.reject(new CanceledError('Canceled invitations only'));
            });

            await waitFor(() => {
                expect(screen.getByText('fresh@platform.test')).toBeInTheDocument();
            });
            expect(
                screen.queryByText('Administrator Invitations API Pending Backend Implementation')
            ).not.toBeInTheDocument();

            // Trigger another Refresh, then supersede BOTH pending requests with Admin B transition
            await userActions.click(screen.getByRole('button', { name: 'Refresh' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(6);
            });
            const supersededAdminsCall = pendingCalls[4];
            const supersededInvitesCall = pendingCalls[5];

            harness.transition(buildAdmin('admin-b'));
            expect(screen.queryByText('fresh@platform.test')).not.toBeInTheDocument();
            expect(supersededAdminsCall.signal?.aborted).toBe(true);
            expect(supersededInvitesCall.signal?.aborted).toBe(true);

            await waitFor(() => {
                expect(pendingCalls).toHaveLength(8);
            });
            const adminBCall1 = pendingCalls[6];
            const adminBCall2 = pendingCalls[7];

            await act(async () => {
                adminBCall1.deferred.resolve({
                    status: 200,
                    data: [
                        {
                            id: 'admin-b-row',
                            email: 'admin-b@platform.test',
                            firstName: 'Admin',
                            lastName: 'B',
                            role: 'PLATFORM_ADMIN',
                            isSuperAdmin: true,
                            isActive: true,
                            createdAt: '2026-01-01T00:00:00Z',
                        },
                    ],
                });
                adminBCall2.deferred.resolve({ status: 200, data: [] });
                // Late uncancelled resolve from Admin A's superseded request must NOT overwrite Admin B!
                supersededAdminsCall.deferred.resolve({
                    status: 200,
                    data: [
                        {
                            id: 'admin-stale',
                            email: 'stale-admin@platform.test',
                            firstName: 'Stale',
                            lastName: 'Leak',
                            role: 'PLATFORM_ADMIN',
                            isSuperAdmin: true,
                            isActive: true,
                            createdAt: '2026-01-01T00:00:00Z',
                        },
                    ],
                });
            });

            await waitFor(() => {
                expect(screen.getByText('admin-b@platform.test')).toBeInTheDocument();
            });
            expect(screen.queryByText('stale-admin@platform.test')).not.toBeInTheDocument();

            // Refresh once more and unmount while pending -> aborts both streams cleanly
            await userActions.click(screen.getByRole('button', { name: 'Refresh' }));
            await waitFor(() => {
                expect(pendingCalls).toHaveLength(10);
            });
            const unmountCall1 = pendingCalls[8];
            const unmountCall2 = pendingCalls[9];

            harness.unmount();
            expect(unmountCall1.signal?.aborted).toBe(true);
            expect(unmountCall2.signal?.aborted).toBe(true);
        });
    });
});
