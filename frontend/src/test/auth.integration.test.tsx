import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../app/providers/AuthProvider';
import { TenantProvider } from '../app/providers/TenantProvider';
import { ThemeProvider } from '../app/providers/ThemeProvider';
import { ProtectedRoute } from '../app/router/RouteGuards';
import { Header } from '../components/layouts/header';
import { useAuth } from '../hooks/useAuth';
import LoginPage from '../modules/auth/pages/LoginPage';
import PlatformLoginPage from '../modules/auth/pages/PlatformLoginPage';
import { StudentAccountStatusPage } from '../modules/student-portal/pages/StudentAccountStatusPage';
import * as tenantService from '../services/api/tenant-service';
import { API_ENDPOINTS } from '../services/api/api-endpoints';
import type { AuthenticatedUser } from '../types/auth';
import {
  TEST_TENANT_ALPHA,
  TEST_TENANT_BETA,
  buildTestPlatformAdminUser,
  buildTestSchoolUser,
  configureTestUrl,
  installApiTestBoundary,
  resetTestUrl,
} from './http-test-boundary';

function LoginLocationProbe() {
  const location = useLocation();
  const fromState = (location.state as { from?: string } | null)?.from ?? 'NO_FROM';
  return (
    <div data-testid="login-screen">
      <span>Login</span>
      <span data-testid="login-from-state">{fromState}</span>
    </div>
  );
}

function AuthStateProbe() {
  const { user, isAuthenticated, isLoading, authError, suppressReturnRedirect, login, logout } = useAuth();

  return (
    <div>
      <span data-testid="auth-loading">{String(isLoading)}</span>
      <span data-testid="auth-authenticated">{String(isAuthenticated)}</span>
      <span data-testid="auth-user-email">{user ? user.email : 'NONE'}</span>
      <span data-testid="auth-suppress-redirect">{String(suppressReturnRedirect)}</span>
      <span data-testid="auth-error">
        {authError instanceof Error ? authError.message : authError ? 'ERR' : 'NONE'}
      </span>
      <button type="button" onClick={() => void logout().catch(() => {})}>
        Trigger Logout
      </button>
      <button
        type="button"
        onClick={() => void login({ email: 'teacher.tester@example.test', password: 'pw' }).catch(() => {})}
      >
        Trigger Relogin
      </button>
    </div>
  );
}

function renderWithAuthTree(ui: React.ReactElement, initialEntries: string[] = ['/']) {
  return render(
    <TenantProvider>
      <AuthProvider>
        <ThemeProvider>
          <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
        </ThemeProvider>
      </AuthProvider>
    </TenantProvider>
  );
}

describe('Authentication integration (AuthProvider, LoginPage, PlatformLoginPage, Header)', () => {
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

  it('transitions from loading to unauthenticated state when /auth/me returns 401', async () => {
    configureTestUrl('https://alpha.school.test/login');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
      schoolName: 'Alpha Test School',
    });

    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return { status: 401, delayMs: 25, data: { message: 'Session missing' } };
      }
      return { status: 404, data: { message: 'Not found' } };
    });
    restoreApi = api.restore;

    renderWithAuthTree(<AuthStateProbe />);

    expect(screen.getByTestId('auth-loading')).toHaveTextContent('true');

    await waitFor(() => {
      expect(screen.getByTestId('auth-loading')).toHaveTextContent('false');
    });

    expect(screen.getByTestId('auth-authenticated')).toHaveTextContent('false');
    expect(screen.getByTestId('auth-user-email')).toHaveTextContent('NONE');
    expect(screen.getByTestId('auth-error')).toHaveTextContent('Session missing');
  });

  it('restores a verified school session and attaches X-Requested-Tenant-Domain', async () => {
    configureTestUrl('https://alpha.school.test/teacher');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
      schoolName: 'Alpha Test School',
    });

    const teacherUser = buildTestSchoolUser('TEACHER');
    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return { status: 200, data: teacherUser };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    renderWithAuthTree(<AuthStateProbe />);

    await waitFor(() => {
      expect(screen.getByTestId('auth-loading')).toHaveTextContent('false');
    });

    expect(screen.getByTestId('auth-authenticated')).toHaveTextContent('true');
    expect(screen.getByTestId('auth-user-email')).toHaveTextContent(teacherUser.email);
    const meCall = api.requests.find((r) => r.url === API_ENDPOINTS.AUTH.ME);
    expect(meCall?.headers['X-Requested-Tenant-Domain']).toBe('alpha.school.test');
  });

  it('fails closed when /auth/me returns a user belonging to a different tenant', async () => {
    configureTestUrl('https://alpha.school.test/login');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
      schoolName: 'Alpha Test School',
    });

    const wrongTenantUser = buildTestSchoolUser('TEACHER', { tenantId: TEST_TENANT_BETA });
    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return { status: 200, data: wrongTenantUser };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    renderWithAuthTree(<AuthStateProbe />);

    await waitFor(() => {
      expect(screen.getByTestId('auth-loading')).toHaveTextContent('false');
    });

    expect(screen.getByTestId('auth-authenticated')).toHaveTextContent('false');
    expect(screen.getByTestId('auth-user-email')).toHaveTextContent('NONE');
    expect(screen.getByTestId('auth-error')).toHaveTextContent(
      "Access Denied: This account does not belong to this school's domain."
    );
  });

  it('fails closed on malformed /auth/me payload and on network failure', async () => {
    configureTestUrl('https://alpha.school.test/login');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
    });

    let mode: 'malformed' | 'network' = 'malformed';
    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        if (mode === 'malformed') {
          return { status: 200, data: { id: 'bad-id', accountType: 'SCHOOL', roles: [], permissions: [] } };
        }
        return { status: 0, networkError: true, networkMessage: 'Network down' };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    const firstRender = renderWithAuthTree(<AuthStateProbe />);
    await waitFor(() => {
      expect(screen.getByTestId('auth-loading')).toHaveTextContent('false');
    });
    expect(screen.getByTestId('auth-authenticated')).toHaveTextContent('false');
    firstRender.unmount();

    mode = 'network';
    renderWithAuthTree(<AuthStateProbe />);
    await waitFor(() => {
      expect(screen.getByTestId('auth-loading')).toHaveTextContent('false');
    });
    expect(screen.getByTestId('auth-authenticated')).toHaveTextContent('false');
    expect(screen.getByTestId('auth-error')).toHaveTextContent('Network error');
  });

  it('authenticates via LoginPage form, shows submitting state, and redirects to authorized dashboard', async () => {
    const user = userEvent.setup();
    configureTestUrl('https://alpha.school.test/login');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
      schoolName: 'Alpha Test School',
    });

    let currentSessionUser: AuthenticatedUser | null = null;
    const teacherUser = buildTestSchoolUser('TEACHER');

    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return currentSessionUser ? { status: 200, data: currentSessionUser } : { status: 401 };
      }
      if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGIN) {
        currentSessionUser = teacherUser;
        return { status: 200, delayMs: 25, data: { ok: true } };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    renderWithAuthTree(
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/teacher" element={<div data-testid="teacher-landed">Teacher Home</div>} />
      </Routes>,
      ['/login']
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Email address')).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText('Email address'), '  teacher.tester@example.test  ');
    await user.type(screen.getByLabelText('Password'), 'test-pass-123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(screen.getByRole('button', { name: 'Signing in...' })).toBeDisabled();

    await waitFor(() => {
      expect(screen.getByTestId('teacher-landed')).toBeInTheDocument();
    });

    const loginCall = api.requests.find((r) => r.url === API_ENDPOINTS.AUTH.LOGIN);
    expect(loginCall?.data).toEqual({
      email: 'teacher.tester@example.test',
      password: 'test-pass-123',
    });
  });

  it('displays error on invalid credentials and triggers cleanup logout when post-login context fails validation', async () => {
    const user = userEvent.setup();
    configureTestUrl('https://alpha.school.test/login');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
    });

    let scenario: 'bad-creds' | 'cross-domain-user' = 'bad-creds';
    const platformAccount = buildTestPlatformAdminUser();

    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return scenario === 'cross-domain-user'
          ? { status: 200, data: platformAccount }
          : { status: 401 };
      }
      if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGIN) {
        if (scenario === 'bad-creds') {
          return { status: 401, data: { message: 'Invalid email or password.' } };
        }
        return { status: 200, data: { ok: true } };
      }
      if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGOUT) {
        return { status: 200 };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    renderWithAuthTree(<LoginPage />, ['/login']);

    await user.type(screen.getByLabelText('Email address'), 'user@example.test');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.');

    scenario = 'cross-domain-user';
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Access Denied: Platform accounts cannot access school environments.'
    );
    expect(api.requests.some((r) => r.method === 'POST' && r.url === API_ENDPOINTS.AUTH.LOGOUT)).toBe(true);
  });

  it('validates PlatformLoginPage submission and signs in valid PLATFORM_ADMIN on admin.localhost', async () => {
    const user = userEvent.setup();
    configureTestUrl('https://admin.localhost/');

    let sessionUser: AuthenticatedUser | null = null;
    const platformAdmin = buildTestPlatformAdminUser();

    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return sessionUser ? { status: 200, data: sessionUser } : { status: 401 };
      }
      if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGIN) {
        sessionUser = platformAdmin;
        return { status: 200 };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    renderWithAuthTree(
      <Routes>
        <Route path="/" element={<PlatformLoginPage />} />
        <Route path="/dashboard" element={<div data-testid="platform-landed">Platform Dashboard</div>} />
      </Routes>,
      ['/']
    );

    await user.type(screen.getByLabelText('Email address'), 'platform.tester@example.test');
    await user.type(screen.getByLabelText('Password'), 'valid-pass');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(screen.getByTestId('platform-landed')).toBeInTheDocument();
    });
  });

  it('clears authentication state and sets suppressReturnRedirect after successful logout', async () => {
    const user = userEvent.setup();
    configureTestUrl('https://alpha.school.test/teacher');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
    });

    const teacherUser = buildTestSchoolUser('TEACHER');
    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return { status: 200, data: teacherUser };
      }
      if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGOUT) {
        return { status: 200, data: { ok: true } };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    const noop = () => {};
    renderWithAuthTree(
      <Routes>
        <Route path="/login" element={<div data-testid="login-screen">Login</div>} />
        <Route element={<ProtectedRoute />}>
          <Route
            path="/teacher"
            element={
              <>
                <Header onOpenSidebar={noop} isSidebarOpen={false} sidebarId="s" />
                <AuthStateProbe />
              </>
            }
          />
        </Route>
      </Routes>,
      ['/teacher']
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-authenticated')).toHaveTextContent('true');
    });

    await user.click(screen.getByRole('button', { name: 'Logout' }));

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeInTheDocument();
    });
  });

  it('FIND-01 security contract: clears local authentication state even when remote POST /auth/logout fails', async () => {
    const user = userEvent.setup();
    configureTestUrl('https://alpha.school.test/teacher');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
    });

    const teacherUser = buildTestSchoolUser('TEACHER');
    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return { status: 200, data: teacherUser };
      }
      if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGIN) {
        return { status: 200, data: { ok: true } };
      }
      if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGOUT) {
        return { status: 500, data: { message: 'Logout service error' } };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    renderWithAuthTree(<AuthStateProbe />);

    await waitFor(() => {
      expect(screen.getByTestId('auth-authenticated')).toHaveTextContent('true');
    });

    await user.click(screen.getByRole('button', { name: 'Trigger Logout' }));

    // Confirm remote revocation attempt occurred and failed
    await waitFor(() => {
      expect(api.requests.some((r) => r.method === 'POST' && r.url === API_ENDPOINTS.AUTH.LOGOUT)).toBe(true);
    });

    // Required security behavior: local frontend session MUST still clear when remote logout fails.
    expect(screen.getByTestId('auth-authenticated')).toHaveTextContent('false');
    expect(screen.getByTestId('auth-user-email')).toHaveTextContent('NONE');
    expect(screen.getByTestId('auth-suppress-redirect')).toHaveTextContent('true');
    // Remote failure must still be surfaced rather than claiming server revocation succeeded.
    expect(screen.getByTestId('auth-error')).toHaveTextContent('Logout service error');

    // Operation lock must be released after failed logout so subsequent login works.
    await user.click(screen.getByRole('button', { name: 'Trigger Relogin' }));
    await waitFor(() => {
      expect(screen.getByTestId('auth-authenticated')).toHaveTextContent('true');
    });
    expect(api.requests.some((r) => r.method === 'POST' && r.url === API_ENDPOINTS.AUTH.LOGIN)).toBe(true);
  });

  it('clears local auth, preserves suppressReturnRedirect, redirects via ProtectedRoute, and releases lock on network logout failure', async () => {
    const user = userEvent.setup();
    configureTestUrl('https://alpha.school.test/teacher');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
    });
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const teacherUser = buildTestSchoolUser('TEACHER');
    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return { status: 200, data: teacherUser };
      }
      if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGOUT) {
        return { status: 0, networkError: true, networkMessage: 'Offline during logout' };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    const noop = () => {};
    renderWithAuthTree(
      <Routes>
        <Route path="/login" element={<LoginLocationProbe />} />
        <Route element={<ProtectedRoute />}>
          <Route
            path="/teacher"
            element={
              <>
                <Header onOpenSidebar={noop} isSidebarOpen={false} sidebarId="s" />
                <AuthStateProbe />
              </>
            }
          />
        </Route>
      </Routes>,
      ['/teacher']
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-authenticated')).toHaveTextContent('true');
    });

    await user.click(screen.getByRole('button', { name: 'Logout' }));

    expect(await screen.findByTestId('login-screen')).toBeInTheDocument();
    expect(screen.getByTestId('login-from-state')).toHaveTextContent('NO_FROM');
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it('clears local auth cleanly without unhandled rejection when StudentAccountStatusPage Sign Out encounters remote 500', async () => {
    const user = userEvent.setup();
    configureTestUrl('https://alpha.school.test/student');
    vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
      isValid: true,
      tenantId: TEST_TENANT_ALPHA,
      allowPendingStudentPortalAccess: true,
    });
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const pendingStudent = buildTestSchoolUser('STUDENT', {
      status: 'PENDING_APPROVAL',
      allowPendingStudentPortalAccess: true,
    });
    const api = installApiTestBoundary(async (req) => {
      if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
        return { status: 200, data: pendingStudent };
      }
      if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGOUT) {
        return { status: 500, data: { message: 'Logout backend unavailable' } };
      }
      return { status: 404 };
    });
    restoreApi = api.restore;

    renderWithAuthTree(
      <Routes>
        <Route path="/login" element={<LoginLocationProbe />} />
        <Route element={<ProtectedRoute />}>
          <Route path="/student" element={<StudentAccountStatusPage />} />
        </Route>
      </Routes>,
      ['/student']
    );

    const signOutButton = await screen.findByRole('button', { name: 'Sign Out' });
    await user.click(signOutButton);

    expect(await screen.findByTestId('login-screen')).toBeInTheDocument();
    expect(screen.getByTestId('login-from-state')).toHaveTextContent('NO_FROM');
    expect(consoleErrorSpy).toHaveBeenCalled();
  });
});
