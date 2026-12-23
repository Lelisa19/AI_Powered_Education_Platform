import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../app/providers/AppProviders';
import { useTenantContext } from '../app/providers/TenantProvider';
import { AppRouter } from '../app/router';
import { classifyConfiguredDomain, normalizeDomainHostname } from '../config/app-config';
import RegisterPage from '../modules/auth/pages/RegisterPage';
import * as tenantService from '../services/api/tenant-service';
import { API_ENDPOINTS } from '../services/api/api-endpoints';
import {
  TEST_TENANT_ALPHA,
  configureTestUrl,
  installApiTestBoundary,
  resetTestUrl,
} from './http-test-boundary';

function TenantContextProbe() {
  const ctx = useTenantContext();
  return (
    <div>
      <span data-testid="tenant-hostname">{ctx.hostname}</span>
      <span data-testid="tenant-classification">{ctx.classification}</span>
      <span data-testid="tenant-id">{ctx.tenantId ?? 'NULL'}</span>
      <span data-testid="tenant-resolving">{String(ctx.isResolving)}</span>
      <span data-testid="tenant-public-reg">{String(ctx.allowsPublicRegistration)}</span>
      <span data-testid="tenant-pending-student">{String(ctx.allowPendingStudentPortalAccess)}</span>
      <span data-testid="tenant-school-name">{ctx.schoolName ?? 'NONE'}</span>
    </div>
  );
}

describe('Domain and tenant classification integration', () => {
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
    resetTestUrl();
  });

  it('normalizes hostnames and classifies platform vs platform-admin vs school candidates', () => {
    const domains = { platform: ['platform.example.test', 'localhost'], platformAdmin: 'admin.example.test' };

    expect(normalizeDomainHostname('  ADMIN.Example.Test. ')).toBe('admin.example.test');
    expect(classifyConfiguredDomain('ADMIN.example.test.', domains)).toBe('PLATFORM_ADMIN');
    expect(classifyConfiguredDomain('platform.example.test', domains)).toBe('PLATFORM');
    expect(classifyConfiguredDomain('localhost', domains)).toBe('PLATFORM');
    expect(classifyConfiguredDomain('greenwood.example.test', domains)).toBe('PENDING_RESOLUTION');
    expect(classifyConfiguredDomain('', domains)).toBe('PENDING_RESOLUTION');
  });

  it('classifies localhost and platform.localhost as PLATFORM without verifying a tenant or calling /auth/me', async () => {
    for (const host of ['localhost', 'platform.localhost']) {
      configureTestUrl(`https://${host}/`);
      const verifySpy = vi.spyOn(tenantService, 'verifyDomain');
      const api = installApiTestBoundary(async () => ({ status: 404 }));
      restoreApi = api.restore;

      const { unmount } = render(
        <AppProviders>
          <TenantContextProbe />
        </AppProviders>
      );

      expect(screen.getByTestId('tenant-classification')).toHaveTextContent('PLATFORM');
      expect(screen.getByTestId('tenant-id')).toHaveTextContent('NULL');
      expect(screen.getByTestId('tenant-resolving')).toHaveTextContent('false');
      expect(verifySpy).not.toHaveBeenCalled();
      expect(api.requests.some((r) => r.url === API_ENDPOINTS.AUTH.ME)).toBe(false);

      unmount();
      api.restore();
      restoreApi = null;
      verifySpy.mockRestore();
    }
  });

  it('classifies admin.localhost as PLATFORM_ADMIN and renders PlatformLoginPage', async () => {
    configureTestUrl('https://admin.localhost/');
    const verifySpy = vi.spyOn(tenantService, 'verifyDomain');
    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return { status: 401 };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    render(
      <AppProviders>
        <AppRouter />
      </AppProviders>
    );

    expect(await screen.findByRole('heading', { name: 'Platform Administration' })).toBeInTheDocument();
    expect(verifySpy).not.toHaveBeenCalled();
  });

  it('keeps school domain in PENDING_RESOLUTION before verifyDomain settles and blocks /auth/me until verified', async () => {
    configureTestUrl('https://pending.school.test/login');
    let resolveVerification!: (val: tenantService.VerifyDomainResponse) => void;
    vi.spyOn(tenantService, 'verifyDomain').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveVerification = resolve;
        })
    );

    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return { status: 401 };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    render(
      <AppProviders>
        <TenantContextProbe />
      </AppProviders>
    );

    expect(screen.getByTestId('tenant-classification')).toHaveTextContent('PENDING_RESOLUTION');
    expect(screen.getByTestId('tenant-resolving')).toHaveTextContent('true');
    expect(api.requests.some((r) => r.url === API_ENDPOINTS.AUTH.ME)).toBe(false);

    resolveVerification({
      isValid: true,
      tenantId: `  ${TEST_TENANT_ALPHA}  `,
      schoolName: '  Alpha Academy  ',
      allowsPublicRegistration: true,
      allowPendingStudentPortalAccess: true,
    });

    await waitFor(() => {
      expect(screen.getByTestId('tenant-resolving')).toHaveTextContent('false');
    });

    expect(screen.getByTestId('tenant-classification')).toHaveTextContent('SCHOOL');
    expect(screen.getByTestId('tenant-id')).toHaveTextContent(TEST_TENANT_ALPHA);
    expect(screen.getByTestId('tenant-school-name')).toHaveTextContent('Alpha Academy');
    expect(screen.getByTestId('tenant-public-reg')).toHaveTextContent('true');
    expect(screen.getByTestId('tenant-pending-student')).toHaveTextContent('true');
  });

  it('transitions to UNKNOWN and renders DomainUnavailablePage on invalid/missing tenantId or verification failure', async () => {
    for (const scenario of ['invalid', 'missingTenant', 'rejected'] as const) {
      configureTestUrl('https://unknown.school.test/admin');

      if (scenario === 'invalid') {
        vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({ isValid: false });
      } else if (scenario === 'missingTenant') {
        vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({ isValid: true, tenantId: '   ' });
      } else {
        vi.spyOn(tenantService, 'verifyDomain').mockRejectedValue(
          new Error('Backend domain verification endpoint is not implemented yet.')
        );
      }

      const api = installApiTestBoundary(async () => ({ status: 404 }));
      restoreApi = api.restore;

      const { unmount } = render(
        <AppProviders>
          <AppRouter />
        </AppProviders>
      );

      expect(await screen.findByRole('heading', { name: 'Domain Not Recognized' })).toBeInTheDocument();
      expect(api.requests.some((r) => r.url === API_ENDPOINTS.AUTH.ME)).toBe(false);

      unmount();
      api.restore();
      restoreApi = null;
      vi.restoreAllMocks();
    }
  });

  it('enforces public school registration policy fail-closed when allowsPublicRegistration is false', async () => {
    configureTestUrl('https://alpha.school.test/register');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
      allowsPublicRegistration: false,
    });
    const api = installApiTestBoundary(async (req) => {
      if (req.url === API_ENDPOINTS.AUTH.ME) return { status: 401 };
      return { status: 404 };
    });
    restoreApi = api.restore;

    render(
      <AppProviders>
        <MemoryRouter initialEntries={['/register']}>
          <RegisterPage />
        </MemoryRouter>
      </AppProviders>
    );

    expect(await screen.findByText('Registration Unavailable')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /register/i })).not.toBeInTheDocument();
  });

  it('displays public registration form when verified school policy enables allowsPublicRegistration', async () => {
    configureTestUrl('https://alpha.school.test/register');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
      allowsPublicRegistration: true,
    });
    const api = installApiTestBoundary(async (req) => {
      if (req.url === API_ENDPOINTS.AUTH.ME) return { status: 401 };
      return { status: 404 };
    });
    restoreApi = api.restore;

    render(
      <AppProviders>
        <MemoryRouter initialEntries={['/register']}>
          <RegisterPage />
        </MemoryRouter>
      </AppProviders>
    );

    expect(await screen.findByRole('heading', { name: 'Student Registration' })).toBeInTheDocument();
    expect(screen.getByLabelText('First name')).toBeInTheDocument();
    expect(screen.getByLabelText('Last name')).toBeInTheDocument();
  });
});
