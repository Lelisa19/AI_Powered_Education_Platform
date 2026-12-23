import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureTestUrl, resetTestUrl } from './http-test-boundary';

describe('Dev authentication gating and production safeguards', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.resetModules();
    window.sessionStorage.clear();
    resetTestUrl();
  });

  it('enables LoginPage dev quick-fill and AuthProvider dev school auth on DEV_SCHOOL_DOMAIN when DEV flags are active', async () => {
    vi.resetModules();
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_ENABLE_SCHOOL_DEV_AUTH', 'true');
    vi.stubEnv('VITE_DEV_SCHOOL_DOMAIN', 'school.localhost');
    configureTestUrl('https://school.localhost/login');

    const { installApiTestBoundary } = await import('./http-test-boundary');
    const { TenantProvider } = await import('../app/providers/TenantProvider');
    const { AuthProvider } = await import('../app/providers/AuthProvider');
    const { default: LoginPage } = await import('../modules/auth/pages/LoginPage');

    const api = installApiTestBoundary(async () => ({ status: 404 }));

    render(
      <TenantProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={['/login']}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/teacher" element={<div data-testid="dev-teacher-portal">Teacher Dev</div>} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </TenantProvider>
    );

    expect(await screen.findByText('Development Test Accounts')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Teacher' })).toBeInTheDocument();
    // Dev session check should not send real HTTP /auth/me when school dev-auth mode is active
    expect(api.requests).toHaveLength(0);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Teacher' }));
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByTestId('dev-teacher-portal')).toBeInTheDocument();
    expect(api.requests).toHaveLength(0);

    api.restore();
  });

  it('FIND-06 contract: blocks School Dev Auth initialization, UI controls, and manual fallback on non-DEV_SCHOOL_DOMAIN school domains', async () => {
    vi.resetModules();
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_ENABLE_SCHOOL_DEV_AUTH', 'true');
    vi.stubEnv('VITE_DEV_SCHOOL_DOMAIN', 'school.localhost');
    configureTestUrl('https://other-school.localhost/login');

    // Seed stored dev session identifier to prove ineligible hostname ignores stored dev sessions too.
    window.sessionStorage.setItem('eduplatform.dev.school_admin_account_id', 'dev-school-full-admin');

    const tenantService = await import('../services/api/tenant-service');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: tenantService.DEV_SCHOOL_TENANT_ID,
      schoolName: 'Other Verified School',
    });

    const { installApiTestBoundary } = await import('./http-test-boundary');
    const { TenantProvider } = await import('../app/providers/TenantProvider');
    const { AuthProvider } = await import('../app/providers/AuthProvider');
    const { default: LoginPage } = await import('../modules/auth/pages/LoginPage');

    const api = installApiTestBoundary(async (req) => {
      if (req.url === '/auth/me') {
        return { status: 401, data: { message: 'Unauthenticated' } };
      }
      if (req.method === 'POST' && req.url === '/auth/login') {
        return { status: 401, data: { message: 'Invalid real credentials' } };
      }
      return { status: 404 };
    });

    render(
      <TenantProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={['/login']}>
            <LoginPage />
          </MemoryRouter>
        </AuthProvider>
      </TenantProvider>
    );

    await waitFor(() => {
      expect(api.requests.some((r) => r.method === 'GET' && r.url === '/auth/me')).toBe(true);
    });
    expect(screen.queryByText('Development Test Accounts')).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Email address'), 'real-user@example.test');
    await user.type(screen.getByLabelText('Password'), 'real-password-attempt');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid real credentials');
    expect(api.requests.some((r) => r.method === 'POST' && r.url === '/auth/login')).toBe(true);

    api.restore();
  });

  it('rejects School Dev Auth when feature flag is disabled, domain is non-SCHOOL, or DEV_SCHOOL_DOMAIN is wildcard', async () => {
    vi.resetModules();
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_ENABLE_SCHOOL_DEV_AUTH', 'false');
    vi.stubEnv('VITE_DEV_SCHOOL_DOMAIN', 'school.localhost');
    configureTestUrl('https://school.localhost/login');

    const { isSchoolDevAuthEligible } = await import('../config/app-config');
    expect(isSchoolDevAuthEligible('SCHOOL', 'school.localhost', true, false, 'school.localhost')).toBe(false);
    expect(isSchoolDevAuthEligible('PLATFORM', 'school.localhost', true, true, 'school.localhost')).toBe(false);
    expect(isSchoolDevAuthEligible('PLATFORM_ADMIN', 'school.localhost', true, true, 'school.localhost')).toBe(false);
    expect(isSchoolDevAuthEligible('SCHOOL', 'school.localhost', true, true, '*.localhost')).toBe(false);
    expect(isSchoolDevAuthEligible('SCHOOL', 'School.Localhost.', true, true, '  school.localhost  ')).toBe(true);

    const tenantService = await import('../services/api/tenant-service');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: 'school-flag-off-tenant',
    });

    const { installApiTestBoundary } = await import('./http-test-boundary');
    const { TenantProvider } = await import('../app/providers/TenantProvider');
    const { AuthProvider } = await import('../app/providers/AuthProvider');
    const { default: LoginPage } = await import('../modules/auth/pages/LoginPage');

    const api = installApiTestBoundary(async (req) => {
      if (req.url === '/auth/me') return { status: 401 };
      return { status: 404 };
    });

    render(
      <TenantProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={['/login']}>
            <LoginPage />
          </MemoryRouter>
        </AuthProvider>
      </TenantProvider>
    );

    await waitFor(() => {
      expect(api.requests.some((r) => r.method === 'GET' && r.url === '/auth/me')).toBe(true);
    });
    expect(screen.queryByText('Development Test Accounts')).not.toBeInTheDocument();

    api.restore();
  });

  it('activates Platform Admin dev-auth mode only on PLATFORM_ADMIN classification when explicitly enabled', async () => {
    vi.resetModules();
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_ENABLE_PLATFORM_ADMIN_DEV_AUTH', 'true');
    configureTestUrl('https://admin.localhost/');

    window.sessionStorage.setItem(
      'eduplatform.dev.platform_admin_account_id',
      'dev-platform-super-admin'
    );

    const { installApiTestBoundary } = await import('./http-test-boundary');
    const { TenantProvider } = await import('../app/providers/TenantProvider');
    const { AuthProvider } = await import('../app/providers/AuthProvider');
    const { useAuth } = await import('../hooks/useAuth');

    const api = installApiTestBoundary(async () => ({ status: 404 }));

    function PlatformAuthProbe() {
      const { user, isAuthenticated, isLoading } = useAuth();
      return (
        <div>
          <span data-testid="p-loading">{String(isLoading)}</span>
          <span data-testid="p-auth">{String(isAuthenticated)}</span>
          <span data-testid="p-role">{user?.roles.join(',') ?? 'NONE'}</span>
        </div>
      );
    }

    render(
      <TenantProvider>
        <AuthProvider>
          <PlatformAuthProbe />
        </AuthProvider>
      </TenantProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('p-loading')).toHaveTextContent('false');
    });

    expect(screen.getByTestId('p-auth')).toHaveTextContent('true');
    expect(screen.getByTestId('p-role')).toHaveTextContent('PLATFORM_ADMIN');
    expect(api.requests).toHaveLength(0);

    api.restore();
  });

  it('disables dev authentication flags and rejects dev fixture login/session restoration when DEV is false (production build safeguard)', async () => {
    vi.resetModules();
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_ENABLE_SCHOOL_DEV_AUTH', 'true');
    vi.stubEnv('VITE_ENABLE_PLATFORM_ADMIN_DEV_AUTH', 'true');
    vi.stubEnv('VITE_DEV_SCHOOL_DOMAIN', 'school.localhost');

    const { env } = await import('../config/env');
    expect(env.ENABLE_SCHOOL_DEV_AUTH).toBe(false);
    expect(env.ENABLE_PLATFORM_ADMIN_DEV_AUTH).toBe(false);

    const platformDev = await import('../modules/platform-admin/dev/platform-admin-dev-auth');
    const schoolDev = await import('../modules/school-admin/dev/school-admin-dev-auth');

    window.sessionStorage.setItem(
      'eduplatform.dev.platform_admin_account_id',
      'dev-platform-super-admin'
    );
    window.sessionStorage.setItem(
      schoolDev.DEV_SCHOOL_SESSION_STORAGE_KEY,
      'dev-school-full-admin'
    );

    expect(platformDev.getStoredDevPlatformAdminSession()).toBeNull();
    expect(schoolDev.getStoredDevSchoolAdminSession(schoolDev.DEV_SCHOOL_TENANT_ID)).toBeNull();

    expect(() =>
      platformDev.authenticateDevPlatformAdmin({ email: 'any@example.test', password: 'any' })
    ).toThrow('Development authentication is only available in development mode.');

    expect(() =>
      schoolDev.authenticateDevSchoolAdmin(
        { email: 'any@example.test', password: 'any' },
        schoolDev.DEV_SCHOOL_TENANT_ID
      )
    ).toThrow('Development authentication is only available in development mode.');

    // Also verify AuthProvider + LoginPage ignore dev flags and use real /auth/me when DEV is false
    configureTestUrl('https://school.localhost/login');
    const tenantService = await import('../services/api/tenant-service');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: 'prod-verified-tenant',
    });

    const { installApiTestBoundary } = await import('./http-test-boundary');
    const { TenantProvider } = await import('../app/providers/TenantProvider');
    const { AuthProvider } = await import('../app/providers/AuthProvider');
    const { default: LoginPage } = await import('../modules/auth/pages/LoginPage');

    const api = installApiTestBoundary(async () => ({ status: 401 }));

    render(
      <TenantProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={['/login']}>
            <LoginPage />
          </MemoryRouter>
        </AuthProvider>
      </TenantProvider>
    );

    await waitFor(() => {
      expect(api.requests.some((r) => r.url === '/auth/me')).toBe(true);
    });
    expect(screen.queryByText('Development Test Accounts')).not.toBeInTheDocument();

    api.restore();
  });
});
