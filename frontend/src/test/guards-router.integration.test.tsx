import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../app/providers/AppProviders';
import { AuthContext, type AuthContextType } from '../app/providers/AuthProvider';
import { TenantProvider, useTenantContext } from '../app/providers/TenantProvider';
import { AppRouter } from '../app/router';
import { PermissionGuard, RoleGuard } from '../app/router/RouteGuards';
import { PERMISSIONS, PLATFORM_PERMISSIONS, SCHOOL_ADMIN_ROUTE_PERMISSIONS } from '../constants/permissions';
import * as tenantService from '../services/api/tenant-service';
import { API_ENDPOINTS } from '../services/api/api-endpoints';
import type { AuthenticatedUser } from '../types/auth';
import {
  TEST_TENANT_ALPHA,
  buildTestPlatformAdminUser,
  buildTestSchoolUser,
  configureTestUrl,
  installApiTestBoundary,
  resetTestUrl,
} from './http-test-boundary';

function TenantReadyGate({ children }: { children: React.ReactNode }) {
  const { isResolving, classification } = useTenantContext();
  if (isResolving || classification === 'PENDING_RESOLUTION') {
    return <div data-testid="tenant-resolving">Resolving...</div>;
  }
  return <>{children}</>;
}

function renderGuardScenario(
  user: AuthenticatedUser | null,
  ui: React.ReactElement,
  initialEntries: string[]
) {
  const authValue: AuthContextType = {
    user,
    isAuthenticated: user !== null,
    isLoading: false,
    authError: null,
    suppressReturnRedirect: false,
    login: async () => {
      throw new Error('Unexpected login call in guard test');
    },
    register: async () => {
      throw new Error('Unexpected register call in guard test');
    },
    logout: async () => {},
  };

  return render(
    <TenantProvider>
      <TenantReadyGate>
        <AuthContext.Provider value={authValue}>
          <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
        </AuthContext.Provider>
      </TenantReadyGate>
    </TenantProvider>
  );
}

describe('RoleGuard, PermissionGuard, and full AppRouter integration', () => {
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

  describe('RoleGuard edge and cross-role isolation', () => {
    it('allows permitted role and redirects wrong school role to own default dashboard', async () => {
      configureTestUrl('https://alpha.school.test/admin');
      vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
        isValid: true,
        tenantId: TEST_TENANT_ALPHA,
      });

      const teacherUser = buildTestSchoolUser('TEACHER');
      const { unmount } = renderGuardScenario(
        teacherUser,
        <Routes>
          <Route element={<RoleGuard roles={['SCHOOL_ADMIN']} />}>
            <Route path="/admin" element={<div data-testid="admin-content">Admin Panel</div>} />
          </Route>
          <Route path="/teacher" element={<div data-testid="teacher-default">Teacher Default</div>} />
        </Routes>,
        ['/admin']
      );

      expect(await screen.findByTestId('teacher-default')).toBeInTheDocument();
      expect(screen.queryByTestId('admin-content')).not.toBeInTheDocument();
      unmount();

      renderGuardScenario(
        teacherUser,
        <Routes>
          <Route element={<RoleGuard roles={['TEACHER']} />}>
            <Route path="/teacher" element={<div data-testid="teacher-allowed">Allowed Teacher</div>} />
          </Route>
        </Routes>,
        ['/teacher']
      );

      expect(await screen.findByTestId('teacher-allowed')).toBeInTheDocument();
    });

    it('fails closed on empty or unrecognized roles and prevents redirect loop via /unauthorized', async () => {
      configureTestUrl('https://alpha.school.test/teacher');
      vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
        isValid: true,
        tenantId: TEST_TENANT_ALPHA,
      });

      const malformedRoleUser = {
        ...buildTestSchoolUser('TEACHER'),
        roles: [] as unknown as AuthenticatedUser['roles'],
      } as AuthenticatedUser;

      renderGuardScenario(
        malformedRoleUser,
        <Routes>
          <Route element={<RoleGuard roles={['TEACHER']} />}>
            <Route path="/teacher" element={<div data-testid="teacher-content">Teacher</div>} />
          </Route>
          <Route path="/unauthorized" element={<div data-testid="unauthorized-page">403</div>} />
        </Routes>,
        ['/teacher']
      );

      expect(await screen.findByTestId('unauthorized-page')).toBeInTheDocument();
      expect(screen.queryByTestId('teacher-content')).not.toBeInTheDocument();
    });

    it('blocks PLATFORM_ADMIN role checks on SCHOOL user and blocks SCHOOL role checks on PLATFORM_ADMIN user', async () => {
      configureTestUrl('https://admin.localhost/dashboard');
      const schoolTeacher = buildTestSchoolUser('TEACHER');

      const { unmount } = renderGuardScenario(
        schoolTeacher,
        <Routes>
          <Route element={<RoleGuard roles={['PLATFORM_ADMIN']} />}>
            <Route path="/dashboard" element={<div data-testid="platform-secret">Platform</div>} />
          </Route>
          <Route path="/unauthorized" element={<div data-testid="unauthorized-fallback">Denied</div>} />
        </Routes>,
        ['/dashboard']
      );

      expect(await screen.findByTestId('unauthorized-fallback')).toBeInTheDocument();
      expect(screen.queryByTestId('platform-secret')).not.toBeInTheDocument();
      unmount();

      configureTestUrl('https://alpha.school.test/admin');
      vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
        isValid: true,
        tenantId: TEST_TENANT_ALPHA,
      });

      const platformUser = buildTestPlatformAdminUser();
      renderGuardScenario(
        platformUser,
        <Routes>
          <Route element={<RoleGuard roles={['SCHOOL_ADMIN', 'TEACHER', 'SCHOOL_ACCOUNTANT', 'STUDENT']} />}>
            <Route path="/admin" element={<div data-testid="school-secret">School</div>} />
          </Route>
          <Route path="/unauthorized" element={<div data-testid="unauthorized-fallback">Denied</div>} />
        </Routes>,
        ['/admin']
      );

      expect(await screen.findByTestId('unauthorized-fallback')).toBeInTheDocument();
      expect(screen.queryByTestId('school-secret')).not.toBeInTheDocument();
    });
  });

  describe('PermissionGuard contract enforcement', () => {
    it('allows single permitted permission and denies missing single permission', async () => {
      configureTestUrl('https://alpha.school.test/admin/teachers');
      vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
        isValid: true,
        tenantId: TEST_TENANT_ALPHA,
      });

      const allowedAdmin = buildTestSchoolUser('SCHOOL_ADMIN', {
        permissions: [PERMISSIONS.TEACHERS.READ],
      });

      const { unmount } = renderGuardScenario(
        allowedAdmin,
        <Routes>
          <Route element={<PermissionGuard permission={PERMISSIONS.TEACHERS.READ} />}>
            <Route path="/admin/teachers" element={<div data-testid="teachers-ok">Teachers Directory</div>} />
          </Route>
          <Route path="/admin" element={<div data-testid="admin-fallback">Admin Home</div>} />
        </Routes>,
        ['/admin/teachers']
      );

      expect(await screen.findByTestId('teachers-ok')).toBeInTheDocument();
      unmount();

      const deniedAdmin = buildTestSchoolUser('SCHOOL_ADMIN', {
        permissions: [PERMISSIONS.STUDENTS.READ],
      });

      renderGuardScenario(
        deniedAdmin,
        <Routes>
          <Route element={<PermissionGuard permission={PERMISSIONS.TEACHERS.READ} />}>
            <Route path="/admin/teachers" element={<div data-testid="teachers-ok">Teachers Directory</div>} />
          </Route>
          <Route path="/admin" element={<div data-testid="admin-fallback">Admin Home</div>} />
        </Routes>,
        ['/admin/teachers']
      );

      expect(await screen.findByTestId('admin-fallback')).toBeInTheDocument();
      expect(screen.queryByTestId('teachers-ok')).not.toBeInTheDocument();
    });

    it('enforces requireAll and any-of permission lists and fails closed when permissions prop is empty', async () => {
      configureTestUrl('https://alpha.school.test/admin/finance');
      vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
        isValid: true,
        tenantId: TEST_TENANT_ALPHA,
      });

      const partialFinanceAdmin = buildTestSchoolUser('SCHOOL_ADMIN', {
        permissions: [PERMISSIONS.REPORTS.READ],
      });

      const first = renderGuardScenario(
        partialFinanceAdmin,
        <Routes>
          <Route
            element={
              <PermissionGuard permissions={[...SCHOOL_ADMIN_ROUTE_PERMISSIONS.FINANCE]} requireAll />
            }
          >
            <Route path="/admin/finance" element={<div data-testid="finance-ok">Finance</div>} />
          </Route>
          <Route path="/admin" element={<div data-testid="admin-fallback">Admin Fallback</div>} />
        </Routes>,
        ['/admin/finance']
      );

      expect(await screen.findByTestId('admin-fallback')).toBeInTheDocument();
      expect(screen.queryByTestId('finance-ok')).not.toBeInTheDocument();
      first.unmount();

      // Any-of mode succeeds when one listed permission is granted
      const second = renderGuardScenario(
        partialFinanceAdmin,
        <Routes>
          <Route
            element={
              <PermissionGuard permissions={[PERMISSIONS.REPORTS.READ, PERMISSIONS.PAYMENTS.READ]} />
            }
          >
            <Route path="/admin/finance" element={<div data-testid="finance-any-ok">Finance Any</div>} />
          </Route>
          <Route path="/admin" element={<div data-testid="admin-fallback">Admin Fallback</div>} />
        </Routes>,
        ['/admin/finance']
      );

      expect(await screen.findByTestId('finance-any-ok')).toBeInTheDocument();
      second.unmount();

      // Empty guard configuration fails closed
      renderGuardScenario(
        partialFinanceAdmin,
        <Routes>
          <Route element={<PermissionGuard permissions={[]} />}>
            <Route path="/admin/finance" element={<div data-testid="empty-guard-open">Should Not Open</div>} />
          </Route>
          <Route path="/admin" element={<div data-testid="admin-fallback">Admin Fallback</div>} />
        </Routes>,
        ['/admin/finance']
      );

      expect(await screen.findByTestId('admin-fallback')).toBeInTheDocument();
      expect(screen.queryByTestId('empty-guard-open')).not.toBeInTheDocument();
    });

    it('fails closed for malformed platform permission data and enforces restricted platform permissions', async () => {
      configureTestUrl('https://admin.localhost/dashboard/administrators');

      const restrictedAdmin = buildTestPlatformAdminUser({
        isSuperAdmin: false,
        restrictedPermissions: [PLATFORM_PERMISSIONS.ADMINS_MANAGE],
      });

      const first = renderGuardScenario(
        restrictedAdmin,
        <Routes>
          <Route element={<PermissionGuard permission={PLATFORM_PERMISSIONS.ADMINS_MANAGE} />}>
            <Route
              path="/dashboard/administrators"
              element={<div data-testid="platform-admins-page">Admins</div>}
            />
          </Route>
          <Route path="/dashboard" element={<div data-testid="platform-dashboard-fallback">Platform Home</div>} />
        </Routes>,
        ['/dashboard/administrators']
      );

      expect(await screen.findByTestId('platform-dashboard-fallback')).toBeInTheDocument();
      expect(screen.queryByTestId('platform-admins-page')).not.toBeInTheDocument();
      first.unmount();

      const malformedPlatformAdmin = {
        ...buildTestPlatformAdminUser({ isSuperAdmin: false }),
        permissions: ['invalid.unknown.perm' as unknown as (typeof PLATFORM_PERMISSIONS)['ADMINS_MANAGE']],
      };

      renderGuardScenario(
        malformedPlatformAdmin,
        <Routes>
          <Route element={<PermissionGuard permission={PLATFORM_PERMISSIONS.TENANTS_MANAGE} />}>
            <Route
              path="/dashboard/administrators"
              element={<div data-testid="malformed-allowed">Should Never Render</div>}
            />
          </Route>
          <Route path="/unauthorized" element={<div data-testid="malformed-denied">Unauthorized</div>} />
        </Routes>,
        ['/dashboard/administrators']
      );

      expect(await screen.findByTestId('malformed-denied')).toBeInTheDocument();
      expect(screen.queryByTestId('malformed-allowed')).not.toBeInTheDocument();
    });
  });

  describe('Full AppRouter integration across all five canonical roles', () => {
    it('shows loading state before domain/auth completes and redirects unauthenticated users with return location', async () => {
      configureTestUrl('https://alpha.school.test/teacher/classes?tab=active');
      let resolveVerify!: (res: tenantService.VerifyDomainResponse) => void;
      vi.spyOn(tenantService, 'verifyDomain').mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveVerify = resolve;
          })
      );

      const api = installApiTestBoundary(async (req) => {
        if (req.url === API_ENDPOINTS.AUTH.ME) return { status: 401 };
        return { status: 404 };
      });
      restoreApi = api.restore;

      render(
        <AppProviders>
          <AppRouter />
        </AppProviders>
      );

      expect(screen.getByText('Resolving Environment...')).toBeInTheDocument();
      expect(screen.queryByText('Teacher Portal')).not.toBeInTheDocument();

      resolveVerify({ isValid: true, tenantId: TEST_TENANT_ALPHA });

      expect(await screen.findByRole('heading', { name: 'Sign in to your school' })).toBeInTheDocument();
    });

    it('routes PLATFORM_ADMIN on admin.localhost to /dashboard and blocks school /admin routes', async () => {
      configureTestUrl('https://admin.localhost/dashboard');
      const platformAdmin = buildTestPlatformAdminUser();
      const api = installApiTestBoundary(async (req) => {
        if (req.url === API_ENDPOINTS.AUTH.ME) return { status: 200, data: platformAdmin };
        return { status: 404, data: { message: 'Pending backend' } };
      });
      restoreApi = api.restore;

      const { unmount } = render(
        <AppProviders>
          <AppRouter />
        </AppProviders>
      );

      expect(await screen.findByText('Platform Administration')).toBeInTheDocument();
      unmount();

      configureTestUrl('https://admin.localhost/admin');
      render(
        <AppProviders>
          <AppRouter />
        </AppProviders>
      );

      expect(await screen.findByText('Page Not Found')).toBeInTheDocument();
    });

    it('routes SCHOOL_ADMIN, SCHOOL_ACCOUNTANT, TEACHER, and ACTIVE STUDENT exclusively to their own portals', async () => {
      const cases = [
        { role: 'SCHOOL_ADMIN' as const, path: '/admin', expectedText: 'School Administration' },
        { role: 'SCHOOL_ACCOUNTANT' as const, path: '/accountant', expectedText: 'Financial Dashboard' },
        { role: 'TEACHER' as const, path: '/teacher', expectedText: 'Teacher Portal' },
        { role: 'STUDENT' as const, path: '/student', expectedText: 'Student Learning Center' },
      ];

      for (const testCase of cases) {
        configureTestUrl(`https://alpha.school.test${testCase.path}`);
        vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
          isValid: true,
          tenantId: TEST_TENANT_ALPHA,
          schoolName: 'Alpha Academy',
        });

        const actor = buildTestSchoolUser(testCase.role);
        const api = installApiTestBoundary(async (req) => {
          if (req.url === API_ENDPOINTS.AUTH.ME) return { status: 200, data: actor };
          return { status: 404, data: { message: 'Pending backend' } };
        });
        restoreApi = api.restore;

        const { unmount } = render(
          <AppProviders>
            <AppRouter />
          </AppProviders>
        );

        expect(await screen.findByRole('heading', { name: testCase.expectedText })).toBeInTheDocument();

        unmount();
        api.restore();
        restoreApi = null;
        vi.restoreAllMocks();
      }
    });

    it('enforces cross-role route denial in AppRouter (TEACHER hitting /accountant, STUDENT hitting /dashboard)', async () => {
      configureTestUrl('https://alpha.school.test/accountant');
      vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
        isValid: true,
        tenantId: TEST_TENANT_ALPHA,
      });

      const teacher = buildTestSchoolUser('TEACHER');
      const api = installApiTestBoundary(async (req) => {
        if (req.url === API_ENDPOINTS.AUTH.ME) return { status: 200, data: teacher };
        return { status: 404, data: { message: 'Pending backend' } };
      });
      restoreApi = api.restore;

      const { unmount } = render(
        <AppProviders>
          <AppRouter />
        </AppProviders>
      );

      // RoleGuard redirects TEACHER from /accountant to /teacher
      expect(await screen.findByRole('heading', { name: 'Teacher Portal' })).toBeInTheDocument();
      unmount();

      // School user navigating to /dashboard on a school domain hits SchoolRouter NotFound
      configureTestUrl('https://alpha.school.test/dashboard');
      render(
        <AppProviders>
          <AppRouter />
        </AppProviders>
      );

      expect(await screen.findByText('Page Not Found')).toBeInTheDocument();
    });

    it('isolates non-ACTIVE Student statuses on /student and blocks protected /student/courses routes', async () => {
      // 1. PENDING_APPROVAL with allowPendingStudentPortalAccess: true -> restricted status on /student; /student/courses redirects to /student
      configureTestUrl('https://alpha.school.test/student/courses');
      vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
        isValid: true,
        tenantId: TEST_TENANT_ALPHA,
        allowPendingStudentPortalAccess: true,
      });

      const pendingStudent = buildTestSchoolUser('STUDENT', {
        status: 'PENDING_APPROVAL',
        allowPendingStudentPortalAccess: true,
      });
      let currentActor = pendingStudent;

      const api = installApiTestBoundary(async (req) => {
        if (req.url === API_ENDPOINTS.AUTH.ME) return { status: 200, data: currentActor };
        return { status: 404 };
      });
      restoreApi = api.restore;

      const first = render(
        <AppProviders>
          <AppRouter />
        </AppProviders>
      );

      expect(
        await screen.findByRole('heading', { name: 'Registration Approval Pending' })
      ).toBeInTheDocument();
      await waitFor(() => {
        expect(window.location.pathname).toBe('/student');
      });
      first.unmount();

      // 2. SUSPENDED, REJECTED, and missing status fail closed even at /student
      for (const blockedCase of [
        { overrides: { status: 'SUSPENDED' as const }, heading: 'Student Account Suspended' },
        { overrides: { status: 'REJECTED' as const }, heading: 'Registration Not Approved' },
        { overrides: { status: undefined }, heading: 'Account Status Verification Required' },
      ]) {
        currentActor = buildTestSchoolUser('STUDENT', blockedCase.overrides);
        configureTestUrl('https://alpha.school.test/student/courses');

        const blockedRender = render(
          <AppProviders>
            <AppRouter />
          </AppProviders>
        );

        expect(
          await screen.findByRole('heading', { name: blockedCase.heading })
        ).toBeInTheDocument();
        blockedRender.unmount();
      }

      // 3. PENDING_APPROVAL with allowPendingStudentPortalAccess: false also fails closed
      vi.restoreAllMocks();
      vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
        isValid: true,
        tenantId: TEST_TENANT_ALPHA,
        allowPendingStudentPortalAccess: false,
      });
      currentActor = buildTestSchoolUser('STUDENT', {
        status: 'PENDING_APPROVAL',
        allowPendingStudentPortalAccess: false,
      });
      configureTestUrl('https://alpha.school.test/student/courses');

      render(
        <AppProviders>
          <AppRouter />
        </AppProviders>
      );

      expect(
        await screen.findByRole('heading', { name: 'Registration Pending Approval' })
      ).toBeInTheDocument();
    });
  });
});
