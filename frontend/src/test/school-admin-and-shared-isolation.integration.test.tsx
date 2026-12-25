import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../app/providers/AppProviders';
import { AuthContext, type AuthContextType } from '../app/providers/AuthProvider';
import * as tenantProviderModule from '../app/providers/TenantProvider';
import { ThemeProvider, useTheme } from '../app/providers/ThemeProvider';
import { Sidebar } from '../components/layouts/sidebar';
import { PERMISSIONS } from '../constants/permissions';
import { useAcademicStructure, type AcademicStructurePermissions } from '../modules/academic/hooks/useAcademicStructure';
import {
    useProgramsAndCourses,
    type ProgramsCoursesPermissions,
} from '../modules/programs-courses/hooks/useProgramsAndCourses';
import { useSchoolProfileAndBranding } from '../modules/school-admin/hooks/useSchoolProfileAndBranding';
import { useSchoolSettings } from '../modules/school-admin/hooks/useSchoolSettings';
import { useSchoolStaffDirectory } from '../modules/school-admin/hooks/useSchoolStaffDirectory';
import type { SchoolStaffAccount } from '../modules/school-admin/types/school-staff.types';
import { useStudentManagement, type StudentManagementPermissions } from '../modules/students/hooks/useStudentManagement';
import { useTeacherManagement } from '../modules/teachers/hooks/useTeacherManagement';
import { useSchoolWebsiteCms } from '../modules/website-builder/hooks/useSchoolWebsiteCms';
import { API_ENDPOINTS } from '../services/api/api-endpoints';
import * as tenantService from '../services/api/tenant-service';
import type { AuthenticatedUser, SchoolAuthenticatedUser } from '../types/auth';
import { getAuthorizedRedirectPath, getDefaultDashboard } from '../utils/authorization';
import { deriveVerifiedSchoolOwnerIdentity } from '../utils/school-owner-scope';
import {
    TEST_TENANT_ALPHA,
    TEST_TENANT_BETA,
    buildTestPlatformAdminUser,
    buildTestSchoolUser,
    configureTestUrl,
    installApiTestBoundary,
    resetTestUrl,
} from './http-test-boundary';

type TenantContextValue = ReturnType<typeof tenantProviderModule.useTenantContext>;

interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: unknown) => void;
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

function buildTenantState(overrides: Partial<TenantContextValue> = {}): TenantContextValue {
    const resolvedTenantId =
        'tenantId' in overrides ? (overrides.tenantId ?? null) : TEST_TENANT_ALPHA;
    const resolvedClassification =
        'classification' in overrides ? (overrides.classification ?? 'SCHOOL') : 'SCHOOL';

    return {
        hostname: resolvedClassification === 'SCHOOL' ? 'alpha.school.test' : 'localhost',
        classification: resolvedClassification,
        tenantId: resolvedTenantId,
        schoolName: 'Alpha Academy',
        schoolLogoUrl: null,
        schoolFaviconUrl: null,
        schoolBranding: null,
        isResolving: false,
        allowsPublicRegistration: false,
        allowPendingStudentPortalAccess: false,
        ...overrides,
    };
}

function buildSchoolAdminUser(
    id: string,
    tenantId: string = TEST_TENANT_ALPHA,
    permissions: string[] = [
        PERMISSIONS.STUDENTS.READ,
        PERMISSIONS.STUDENTS.CREATE,
        PERMISSIONS.STUDENTS.UPDATE,
        PERMISSIONS.STUDENTS.APPROVE,
        PERMISSIONS.STUDENTS.DISABLE,
        PERMISSIONS.SCHOOL_PROFILE.READ,
        PERMISSIONS.SCHOOL_PROFILE.UPDATE,
        PERMISSIONS.SCHOOL_PROFILE.UPDATE_BRANDING,
        PERMISSIONS.WEBSITE.UPDATE,
        PERMISSIONS.WEBSITE.PUBLISH,
        PERMISSIONS.SETTINGS.READ,
        PERMISSIONS.SETTINGS.UPDATE,
        PERMISSIONS.ACADEMIC_YEARS.READ,
        PERMISSIONS.ACADEMIC_YEARS.CREATE,
        PERMISSIONS.ACADEMIC_YEARS.UPDATE,
        PERMISSIONS.ACADEMIC_YEARS.ACTIVATE,
        PERMISSIONS.ACADEMIC_YEARS.DELETE,
        PERMISSIONS.TERMS.READ,
        PERMISSIONS.TERMS.CREATE,
        PERMISSIONS.TERMS.UPDATE,
        PERMISSIONS.TERMS.ACTIVATE,
        PERMISSIONS.TERMS.DELETE,
        PERMISSIONS.CLASSES.READ,
        PERMISSIONS.CLASSES.CREATE,
        PERMISSIONS.CLASSES.UPDATE,
        PERMISSIONS.CLASSES.DELETE,
        PERMISSIONS.SECTIONS.READ,
        PERMISSIONS.SECTIONS.CREATE,
        PERMISSIONS.SECTIONS.UPDATE,
        PERMISSIONS.SECTIONS.DELETE,
        PERMISSIONS.PROGRAMS.READ,
        PERMISSIONS.PROGRAMS.CREATE,
        PERMISSIONS.PROGRAMS.UPDATE,
        PERMISSIONS.PROGRAMS.DELETE,
        PERMISSIONS.PROGRAMS.ASSIGN_COURSES,
        PERMISSIONS.PROGRAMS.ASSIGN_TEACHERS,
        PERMISSIONS.COURSES.READ,
        PERMISSIONS.COURSES.CREATE,
        PERMISSIONS.COURSES.UPDATE,
        PERMISSIONS.COURSES.DELETE,
        PERMISSIONS.COURSES.ASSIGN_TEACHERS,
        PERMISSIONS.TEACHERS.READ,
        PERMISSIONS.TEACHERS.UPDATE,
        PERMISSIONS.TEACHERS.MANAGE_PERMISSIONS,
        PERMISSIONS.SCHOOL_ADMINS.READ,
    ]
): SchoolAuthenticatedUser {
    return buildTestSchoolUser('SCHOOL_ADMIN', {
        id,
        email: `${id}@school.test`,
        firstName: 'Admin',
        lastName: id,
        tenantId,
        permissions,
    });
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

function createSchoolOwnerHarness(
    initialUser: AuthenticatedUser | null,
    initialTenant: TenantContextValue = buildTenantState()
) {
    let currentTenant = initialTenant;
    vi.spyOn(tenantProviderModule, 'useTenantContext').mockImplementation(() => currentTenant);

    let renderResult: ReturnType<typeof render> | null = null;
    let currentNode: React.ReactElement | null = null;

    return {
        mount(node: React.ReactElement) {
            currentNode = node;
            configureTestUrl(`https://${currentTenant.hostname}/`);
            renderResult = render(
                <AuthContext.Provider value={buildAuthValue(initialUser)}>
                    <ThemeProvider>{node}</ThemeProvider>
                </AuthContext.Provider>
            );
            return renderResult;
        },
        transition(
            nextUser: AuthenticatedUser | null,
            nextTenant?: Partial<TenantContextValue>,
            nextNode?: React.ReactElement
        ) {
            if (nextTenant) {
                currentTenant = buildTenantState({
                    ...currentTenant,
                    ...nextTenant,
                });
                configureTestUrl(`https://${currentTenant.hostname}/`);
            }
            if (nextNode) {
                currentNode = nextNode;
            }
            if (!renderResult || !currentNode) {
                throw new Error('Harness must be mounted before transitioning');
            }
            renderResult.rerender(
                <AuthContext.Provider value={buildAuthValue(nextUser)}>
                    <ThemeProvider>{currentNode}</ThemeProvider>
                </AuthContext.Provider>
            );
        },
        unmount() {
            renderResult?.unmount();
        },
    };
}

function buildStudentPayload(
    id: string,
    tenantId: string,
    status: 'ACTIVE' | 'PENDING_APPROVAL' = 'ACTIVE'
) {
    return {
        id,
        tenantId,
        email: `${id}@student.test`,
        firstName: 'Hana',
        lastName: id,
        roles: ['STUDENT' as const],
        status,
        registrationSource: (status === 'PENDING_APPROVAL'
            ? 'PUBLIC_SELF_REGISTRATION'
            : 'ADMIN_CREATED') as 'PUBLIC_SELF_REGISTRATION' | 'ADMIN_CREATED',
        studentCode: `STU-${id}`,
        phone: null,
        createdAt: '2026-01-10T00:00:00.000Z',
        activatedAt: status === 'ACTIVE' ? '2026-01-11T00:00:00.000Z' : null,
        lastLoginAt: null,
    };
}

function buildSchoolProfilePayload(tenantId: string, name: string) {
    return {
        tenantId,
        identity: { name },
        schoolType: 'general_academic' as const,
        description: `${name} rigorous education profile`,
        contact: {
            email: `contact@${tenantId}.test`,
            phone: '+251911000001',
            website: `https://${tenantId}.test`,
            address: '100 Main St',
            city: 'Addis Ababa',
            country: 'Ethiopia',
        },
    };
}

function buildSchoolBrandingPayload(
    tenantId: string,
    primaryColor: string,
    secondaryColor = '#3B82F6'
) {
    return {
        tenantId,
        logoUrl: `https://cdn.school.test/${tenantId}-logo.png`,
        faviconUrl: `https://cdn.school.test/${tenantId}-fav.png`,
        branding: {
            primaryColor,
            secondaryColor,
        },
    };
}

function buildWebsiteCmsPayload(tenantId: string, headline: string) {
    return {
        tenantId,
        publicationStatus: 'UNPUBLISHED' as const,
        hasUnpublishedChanges: true,
        draft: {
            hero: {
                headline,
                subtitle: 'Learning excellence',
                ctaText: 'Apply',
                ctaUrl: '#apply',
            },
            about: {
                heading: 'About',
                description: 'Providing quality modern education for all students.',
                mission: 'Empower students.',
            },
            featuredPrograms: [],
        },
        published: null,
    };
}

function buildSchoolSettingsPayload(tenantId: string, defaultAcademicYearId: string) {
    return {
        tenantId,
        general: {
            defaultLanguage: 'en',
            timezone: 'Africa/Addis_Ababa',
            dateFormat: 'YYYY-MM-DD',
            timeFormat: '24H',
            weekStartDay: 'MONDAY',
        },
        registrationPolicy: {
            allowPublicStudentRegistration: true,
            requireAdminApprovalForRegistration: true,
            allowStudentSelfEnrollment: false,
            allowPreEnrollmentProgramBrowse: true,
            allowPendingStudentPortalAccess: false,
        },
        notifications: {
            schoolAnnouncementsEnabled: true,
            emailNotificationsEnabled: true,
            inAppNotificationsEnabled: true,
            notifyStudentsOfAcademicAnnouncements: true,
        },
        security: {
            sessionTimeoutMinutes: 60,
            requireStrongerStaffAuth: false,
        },
        academicDefaults: {
            defaultAcademicYearId,
            defaultAcademicYearName: 'AY 2026',
            defaultTermId: null,
            defaultTermName: null,
            showAcademicCalendarToStudents: true,
        },
    };
}

function buildStaffAccountPayload(
    id: string,
    tenantId: string,
    role: 'SCHOOL_ADMIN' | 'TEACHER' | 'SCHOOL_ACCOUNTANT' = 'TEACHER',
    permissions: string[] = [PERMISSIONS.COURSES.READ]
): SchoolStaffAccount {
    return {
        id,
        tenantId,
        email: `${id}@school.test`,
        firstName: 'Staff',
        lastName: id,
        roles: [role],
        primaryRole: role,
        status: 'ACTIVE',
        isActive: true,
        permissions: permissions as SchoolStaffAccount['permissions'],
        phone: '+251911223344',
        department: 'Mathematics',
        createdAt: '2026-01-01T00:00:00.000Z',
        activatedAt: '2026-01-02T00:00:00.000Z',
        lastLoginAt: null,
    };
}

function buildInvitationPayload(id: string, tenantId: string, role: 'TEACHER' = 'TEACHER') {
    return {
        id,
        tenantId,
        email: `invite-${id}@school.test`,
        firstName: 'Invited',
        lastName: id,
        phone: null,
        role,
        status: 'PENDING',
        createdAt: '2026-01-01T00:00:00.000Z',
        expiresAt: '2027-01-01T00:00:00.000Z',
    };
}

function buildAcademicYearPayload(id: string, tenantId: string, name: string) {
    return {
        id,
        tenantId,
        name,
        startDate: '2026-09-01',
        endDate: '2027-06-30',
        status: 'ACTIVE' as const,
        description: null,
    };
}

function buildTermPayload(id: string, tenantId: string, academicYearId: string, name: string) {
    return {
        id,
        tenantId,
        academicYearId,
        name,
        startDate: '2026-09-01',
        endDate: '2027-01-31',
        status: 'ACTIVE' as const,
        description: null,
    };
}

function buildClassPayload(id: string, tenantId: string, name: string) {
    return {
        id,
        tenantId,
        name,
        code: `CLS-${id}`,
        displayOrder: 1,
        status: 'ACTIVE' as const,
    };
}

function buildSectionPayload(id: string, tenantId: string, classId: string, name: string) {
    return {
        id,
        tenantId,
        classId,
        name,
        code: `SEC-${id}`,
        capacity: 30,
        status: 'ACTIVE' as const,
    };
}

function buildProgramPayload(id: string, tenantId: string, name: string, classId = 'cls-1') {
    return {
        id,
        tenantId,
        name,
        code: `PRG-${id}`,
        programType: 'GRADE_BASED' as const,
        academicClassId: classId,
        academicClassName: 'Grade 1',
        academicClassCode: 'G1',
        status: 'ACTIVE' as const,
        courseCount: 1,
        enrollmentCount: 0,
    };
}

function buildCoursePayload(
    id: string,
    tenantId: string,
    title: string,
    allowStandalone = true
) {
    return {
        id,
        tenantId,
        title,
        code: `CRS-${id}`,
        allowStandalone,
        status: 'ACTIVE' as const,
    };
}

function buildProgramCoursePayload(
    id: string,
    programId: string,
    courseId: string,
    courseTitle: string,
    tenantId: string
) {
    return {
        id,
        tenantId,
        programId,
        courseId,
        courseTitle,
        courseCode: `CRS-${courseId}`,
        courseStatus: 'ACTIVE' as const,
        allowStandalone: true,
        isRequired: true,
        displayOrder: 1,
    };
}

let restoreApi: (() => void) | null = null;

afterEach(() => {
    restoreApi?.();
    restoreApi = null;
    vi.restoreAllMocks();
    resetTestUrl();
});

// ==================== ISOL-06: Shared Normalization, ThemeProvider, AuthProvider, Sidebar, Authorization ====================

describe('ISOL-06 — Shared tenant normalization, ThemeProvider, AuthProvider, Sidebar, and authorization', () => {
    it('normalizes whitespace-padded tenantId in authorization helpers and rejects blank/mismatched ids', () => {
        const paddedAdmin = buildSchoolAdminUser('admin-1', `  ${TEST_TENANT_ALPHA}  `);
        expect(
            getAuthorizedRedirectPath('/admin/students', paddedAdmin, 'SCHOOL', TEST_TENANT_ALPHA)
        ).toBe('/admin/students');

        expect(
            getAuthorizedRedirectPath('/admin/students', paddedAdmin, 'SCHOOL', '   ')
        ).toBeNull();

        expect(
            getDefaultDashboard(paddedAdmin, 'SCHOOL', ` ${TEST_TENANT_ALPHA} `)
        ).toBe('/admin');
        expect(getDefaultDashboard(paddedAdmin, 'SCHOOL', '   ')).toBe('/unauthorized');

        const blankIdAdmin = buildSchoolAdminUser('   ', TEST_TENANT_ALPHA);
        expect(deriveVerifiedSchoolOwnerIdentity(blankIdAdmin, TEST_TENANT_ALPHA, 'SCHOOL')).toBeNull();
    });

    it('AuthProvider rejects blank user.id or blank tenantId on /auth/me restoration and accepts whitespace-trimmed tenantId match', async () => {
        configureTestUrl('https://alpha.school.test/dashboard');
        vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
            isValid: true,
            tenantId: ` ${TEST_TENANT_ALPHA} `,
            schoolName: 'Alpha School',
        });

        let meActor: AuthenticatedUser = buildSchoolAdminUser('   ', TEST_TENANT_ALPHA);
        const api = installApiTestBoundary(async (req) => {
            if (req.url === API_ENDPOINTS.AUTH.ME) {
                return { status: 200, data: meActor };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        function AuthProbe() {
            const ctx = React.useContext(AuthContext);
            return (
                <div>
                    <span data-testid="auth-loading">{String(ctx?.isLoading)}</span>
                    <span data-testid="auth-authed">{String(ctx?.isAuthenticated)}</span>
                    <span data-testid="auth-user">{ctx?.user?.id ?? 'NONE'}</span>
                </div>
            );
        }

        const view1 = render(
            <MemoryRouter>
                <AppProviders>
                    <AuthProbe />
                </AppProviders>
            </MemoryRouter>
        );
        await waitFor(() => expect(screen.getByTestId('auth-loading').textContent).toBe('false'));
        expect(screen.getByTestId('auth-authed').textContent).toBe('false');
        expect(screen.getByTestId('auth-user').textContent).toBe('NONE');
        view1.unmount();

        meActor = buildSchoolAdminUser('admin-trimmed', `  ${TEST_TENANT_ALPHA}  `);
        render(
            <MemoryRouter>
                <AppProviders>
                    <AuthProbe />
                </AppProviders>
            </MemoryRouter>
        );
        await waitFor(() => expect(screen.getByTestId('auth-user').textContent).toBe('admin-trimmed'));
        expect(screen.getByTestId('auth-authed').textContent).toBe('true');
    });

    it('ThemeProvider clears override across tenant transitions, suppresses cross-domain users, and preserves same-tenant overrides', () => {
        function ThemeProbe() {
            const { isSchoolThemeActive, schoolTheme, applyVerifiedSchoolTheme } = useTheme();
            return (
                <div>
                    <span data-testid="theme-active">{String(isSchoolThemeActive)}</span>
                    <span data-testid="theme-name">{schoolTheme.schoolName ?? 'NONE'}</span>
                    <span data-testid="theme-primary">{schoolTheme.primaryColor}</span>
                    <button
                        type="button"
                        onClick={() =>
                            applyVerifiedSchoolTheme(`  ${TEST_TENANT_ALPHA}  `, {
                                identity: { name: 'Alpha Custom Name' },
                                branding: { primaryColor: '#123456', secondaryColor: '#654321' },
                            })
                        }
                    >
                        Apply Alpha Theme
                    </button>
                </div>
            );
        }

        const adminA = buildSchoolAdminUser('admin-a', TEST_TENANT_ALPHA);
        const adminAOther = buildSchoolAdminUser('admin-a-2', TEST_TENANT_ALPHA);
        const adminB = buildSchoolAdminUser('admin-b', TEST_TENANT_BETA);
        const platformUser = buildTestPlatformAdminUser();

        const harness = createSchoolOwnerHarness(
            adminA,
            buildTenantState({
                tenantId: TEST_TENANT_ALPHA,
                schoolName: 'Alpha Base',
                schoolBranding: { primaryColor: '#1E40AF', secondaryColor: '#3B82F6' },
            })
        );
        harness.mount(<ThemeProbe />);

        expect(screen.getByTestId('theme-active').textContent).toBe('true');
        expect(screen.getByTestId('theme-name').textContent).toBe('Alpha Base');

        act(() => {
            screen.getByRole('button', { name: 'Apply Alpha Theme' }).click();
        });
        expect(screen.getByTestId('theme-name').textContent).toBe('Alpha Custom Name');
        expect(screen.getByTestId('theme-primary').textContent).toBe('#123456');

        // Same-tenant verified user preserves verified same-tenant override.
        harness.transition(adminAOther);
        expect(screen.getByTestId('theme-name').textContent).toBe('Alpha Custom Name');
        expect(screen.getByTestId('theme-primary').textContent).toBe('#123456');

        // Cross-domain conflict (PLATFORM user on SCHOOL host) suppresses school theme.
        harness.transition(platformUser);
        expect(screen.getByTestId('theme-active').textContent).toBe('false');
        expect(screen.getByTestId('theme-name').textContent).toBe('NONE');

        // Moving to Tenant B wipes Tenant A's prior override completely.
        harness.transition(adminB, {
            tenantId: TEST_TENANT_BETA,
            hostname: 'beta.school.test',
            schoolName: 'Beta Base',
            schoolBranding: { primaryColor: '#0F766E', secondaryColor: '#14B8A6' },
        });
        expect(screen.getByTestId('theme-active').textContent).toBe('true');
        expect(screen.getByTestId('theme-name').textContent).toBe('Beta Base');
        expect(screen.getByTestId('theme-primary').textContent).toBe('#0F766E');

        // Returning to Tenant A after leaving it starts from Tenant A base branding, not stale old override.
        harness.transition(adminA, {
            tenantId: TEST_TENANT_ALPHA,
            hostname: 'alpha.school.test',
            schoolName: 'Alpha Base',
            schoolBranding: { primaryColor: '#1E40AF', secondaryColor: '#3B82F6' },
        });
        expect(screen.getByTestId('theme-name').textContent).toBe('Alpha Base');
        expect(screen.getByTestId('theme-primary').textContent).toBe('#1E40AF');

        harness.unmount();
    });

    it('Sidebar hides school branding and navigation when tenantId is blank or user fails verified SCHOOL checks', () => {
        const adminA = buildSchoolAdminUser('admin-a', TEST_TENANT_ALPHA);
        const platformUser = buildTestPlatformAdminUser();

        const harness = createSchoolOwnerHarness(
            adminA,
            buildTenantState({
                tenantId: TEST_TENANT_ALPHA,
                schoolName: 'Alpha Accredited Academy',
                schoolLogoUrl: 'https://cdn.school.test/alpha-logo.png',
            })
        );

        const sidebarNode = (
            <MemoryRouter initialEntries={['/dashboard']}>
                <Sidebar id="test-sidebar" isOpen={true} isDesktop={true} onClose={vi.fn()} />
            </MemoryRouter>
        );

        harness.mount(sidebarNode);
        expect(screen.getByText('Alpha Accredited Academy')).toBeInTheDocument();

        // Cross-domain conflict must hide school branding and nav items.
        harness.transition(platformUser);
        expect(screen.queryByText('Alpha Accredited Academy')).not.toBeInTheDocument();

        // Whitespace-only tenantId fails closed even without a signed-in user.
        harness.transition(null, { tenantId: '   ' });
        expect(screen.queryByText('Alpha Accredited Academy')).not.toBeInTheDocument();

        harness.unmount();
    });
});

// ==================== ISOL-04 Hook 1: useStudentManagement ====================

describe('ISOL-04 — useStudentManagement isolation', () => {
    it('gates directory/approvals/details synchronously, prevents delayed cross-tenant writes, and cancels on owner switch', async () => {
        const delayedTenADir = createDeferred<{ status: number; data: unknown }>();
        const delayedDetailA = createDeferred<{ status: number; data: unknown }>();
        const delayedApprovalDecision = createDeferred<{ status: number; data: unknown }>();
        let detailADispatched = false;
        const abortedSignals: boolean[] = [];

        const api = installApiTestBoundary(async (req, config) => {
            if (req.url === API_ENDPOINTS.SCHOOL_STUDENTS.BASE) {
                const status = (config.params as Record<string, string> | undefined)?.status;
                if (req.headers['X-Requested-Tenant-Domain'] === 'alpha.school.test') {
                    if (status === 'PENDING_APPROVAL') {
                        return {
                            status: 200,
                            data: {
                                items: [buildStudentPayload('stu-pend-a', TEST_TENANT_ALPHA, 'PENDING_APPROVAL')],
                            },
                        };
                    }
                    const reply = await delayedTenADir.promise;
                    return reply;
                }
                return {
                    status: 200,
                    data: {
                        items:
                            status === 'PENDING_APPROVAL'
                                ? []
                                : [buildStudentPayload('stu-b', TEST_TENANT_BETA, 'ACTIVE')],
                    },
                };
            }
            if (req.url === API_ENDPOINTS.SCHOOL_STUDENTS.BY_ID('stu-a')) {
                detailADispatched = true;
                (config.signal as AbortSignal | undefined)?.addEventListener?.('abort', () =>
                    abortedSignals.push(true)
                );
                return delayedDetailA.promise;
            }
            if (req.url === API_ENDPOINTS.SCHOOL_STUDENTS.REGISTRATION_DECISION('stu-pend-a')) {
                return delayedApprovalDecision.promise;
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        const fullPerms: StudentManagementPermissions = {
            canReadStudents: true,
            canCreateStudents: true,
            canUpdateStudents: true,
            canApproveStudents: true,
            canDisableStudents: true,
        };
        const approveOnlyPerms: StudentManagementPermissions = {
            canReadStudents: false,
            canCreateStudents: false,
            canUpdateStudents: false,
            canApproveStudents: true,
            canDisableStudents: false,
        };

        let decisionOutcome: boolean | null = null;
        function Probe({
            actor,
            tenantId,
            permissions,
        }: {
            actor: AuthenticatedUser | null;
            tenantId: string | null;
            permissions: StudentManagementPermissions;
        }) {
            const state = useStudentManagement({ actor, tenantId, enabled: true, permissions });
            return (
                <div>
                    <span data-testid="stu-list">
                        {state.students.map((s) => `${s.id}:${s.tenantId}`).join(',') || 'NONE'}
                    </span>
                    <span data-testid="stu-pending">
                        {state.pendingStudents.map((s) => s.id).join(',') || 'NONE'}
                    </span>
                    <span data-testid="stu-selected">{state.selectedSummary?.id ?? 'NONE'}</span>
                    <span data-testid="stu-notice">{state.pageNotice ?? 'NONE'}</span>
                    <button
                        type="button"
                        onClick={() =>
                            state.openStudentDetails(
                                buildStudentPayload('stu-a', TEST_TENANT_ALPHA, 'ACTIVE')
                            )
                        }
                    >
                        Open A
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            void state
                                .decideStudentRegistration(
                                    buildStudentPayload(
                                        'stu-pend-a',
                                        TEST_TENANT_ALPHA,
                                        'PENDING_APPROVAL'
                                    ),
                                    'APPROVE'
                                )
                                .then((res) => {
                                    decisionOutcome = res.ok;
                                })
                        }
                    >
                        Approve Pending A
                    </button>
                </div>
            );
        }

        const adminA = buildSchoolAdminUser('admin-a', TEST_TENANT_ALPHA);
        const adminB = buildSchoolAdminUser('admin-b', TEST_TENANT_BETA);
        const harness = createSchoolOwnerHarness(adminA);
        harness.mount(<Probe actor={adminA} tenantId={TEST_TENANT_ALPHA} permissions={fullPerms} />);

        await waitFor(() => expect(screen.getByTestId('stu-pending').textContent).toBe('stu-pend-a'));

        delayedTenADir.resolve({
            status: 200,
            data: { items: [buildStudentPayload('stu-a', TEST_TENANT_ALPHA, 'ACTIVE')] },
        });
        await waitFor(() =>
            expect(screen.getByTestId('stu-list').textContent).toBe(`stu-a:${TEST_TENANT_ALPHA}`)
        );

        act(() => {
            screen.getByRole('button', { name: 'Open A' }).click();
        });
        expect(screen.getByTestId('stu-selected').textContent).toBe('stu-a');
        await waitFor(() => expect(detailADispatched).toBe(true));

        // Partial permission revocation (`students.read` removed, `students.approve` kept)
        // must immediately hide directory AND active detail record, abort in-flight detail fetch,
        // while keeping approvals queue.
        harness.transition(
            adminA,
            undefined,
            <Probe actor={adminA} tenantId={TEST_TENANT_ALPHA} permissions={approveOnlyPerms} />
        );
        expect(screen.getByTestId('stu-list').textContent).toBe('NONE');
        expect(screen.getByTestId('stu-selected').textContent).toBe('NONE');
        expect(screen.getByTestId('stu-pending').textContent).toBe('stu-pend-a');
        await waitFor(() => expect(abortedSignals.length).toBeGreaterThan(0));
        delayedDetailA.resolve({
            status: 200,
            data: { student: buildStudentPayload('stu-a', TEST_TENANT_ALPHA, 'ACTIVE') },
        });
        await Promise.resolve();
        expect(screen.getByTestId('stu-selected').textContent).toBe('NONE');

        // Start approval decision then immediately switch tenant to Tenant B mid-flight.
        act(() => {
            screen.getByRole('button', { name: 'Approve Pending A' }).click();
        });
        harness.transition(
            adminB,
            { tenantId: TEST_TENANT_BETA, hostname: 'beta.school.test' },
            <Probe actor={adminB} tenantId={TEST_TENANT_BETA} permissions={fullPerms} />
        );

        // Tenant B synchronously sees NONE (not Tenant A's stu-a or stu-pend-a) while loading.
        expect(screen.getByTestId('stu-pending').textContent).toBe('NONE');
        expect(screen.getByTestId('stu-notice').textContent).toBe('NONE');

        await waitFor(() =>
            expect(screen.getByTestId('stu-list').textContent).toBe(`stu-b:${TEST_TENANT_BETA}`)
        );

        delayedApprovalDecision.resolve({
            status: 200,
            data: { student: buildStudentPayload('stu-pend-a', TEST_TENANT_ALPHA, 'ACTIVE') },
        });
        await waitFor(() => expect(decisionOutcome).toBe(false));
        expect(screen.getByTestId('stu-notice').textContent).toBe('NONE');
        expect(screen.getByTestId('stu-list').textContent).toBe(`stu-b:${TEST_TENANT_BETA}`);

        harness.unmount();
    });
});

// ==================== ISOL-04 Hook 2: useSchoolProfileAndBranding ====================

describe('ISOL-04 — useSchoolProfileAndBranding dual-stream isolation', () => {
    it('keeps profile and branding streams independent, ignores cancellations, and prevents stale theme apply', async () => {
        const delayedProfileSave = createDeferred<{ status: number; data: unknown }>();
        const api = installApiTestBoundary(async (req) => {
            const host = req.headers['X-Requested-Tenant-Domain'];
            const isBeta = host === 'beta.school.test';
            const tid = isBeta ? TEST_TENANT_BETA : TEST_TENANT_ALPHA;

            if (req.method === 'GET' && req.url === API_ENDPOINTS.SCHOOL_PROFILE.BASE) {
                return {
                    status: 200,
                    data: { profile: buildSchoolProfilePayload(tid, isBeta ? 'Beta School' : 'Alpha School') },
                };
            }
            if (req.method === 'PUT' && req.url === API_ENDPOINTS.SCHOOL_PROFILE.BASE) {
                return delayedProfileSave.promise;
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.SCHOOL_PROFILE.BRANDING) {
                return {
                    status: 200,
                    data: { brandingRecord: buildSchoolBrandingPayload(tid, isBeta ? '#0D9488' : '#1E40AF') },
                };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        let saveCompleted = false;
        function Probe({
            tenantId,
            canUpdateProfile,
            canUpdateBranding,
        }: {
            tenantId: string | null;
            canUpdateProfile: boolean;
            canUpdateBranding: boolean;
        }) {
            const state = useSchoolProfileAndBranding(
                tenantId,
                Boolean(tenantId),
                canUpdateProfile,
                canUpdateBranding
            );
            const { schoolTheme } = useTheme();
            return (
                <div>
                    <span data-testid="prof-name">{state.profileForm?.schoolName ?? 'NONE'}</span>
                    <span data-testid="prof-err">{state.profileLoadError?.message ?? 'NONE'}</span>
                    <span data-testid="prof-notice">{state.profileSaveNotice ?? 'NONE'}</span>
                    <span data-testid="brand-primary">{state.brandingForm?.primaryColor ?? 'NONE'}</span>
                    <span data-testid="brand-err">{state.brandingLoadError?.message ?? 'NONE'}</span>
                    <span data-testid="prof-saving">{String(state.isSavingProfile)}</span>
                    <span data-testid="theme-school-name">{schoolTheme.schoolName ?? 'NONE'}</span>
                    <button
                        type="button"
                        onClick={() => state.updateProfileField('schoolName', 'Alpha Edited Name')}
                    >
                        Edit Name
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            void state.saveProfile().then(() => {
                                saveCompleted = true;
                            })
                        }
                    >
                        Save Profile
                    </button>
                </div>
            );
        }

        const adminA = buildSchoolAdminUser('admin-a', TEST_TENANT_ALPHA);
        const adminB = buildSchoolAdminUser('admin-b', TEST_TENANT_BETA);
        const harness = createSchoolOwnerHarness(adminA);
        harness.mount(
            <Probe tenantId={TEST_TENANT_ALPHA} canUpdateProfile={true} canUpdateBranding={true} />
        );

        await waitFor(() => expect(screen.getByTestId('prof-name').textContent).toBe('Alpha School'));
        expect(screen.getByTestId('brand-primary').textContent).toBe('#1E40AF');

        act(() => {
            screen.getByRole('button', { name: 'Edit Name' }).click();
        });
        expect(screen.getByTestId('prof-name').textContent).toBe('Alpha Edited Name');

        act(() => {
            screen.getByRole('button', { name: 'Save Profile' }).click();
        });
        expect(screen.getByTestId('prof-saving').textContent).toBe('true');

        // Transition to Tenant B while Tenant A save is in flight.
        harness.transition(
            adminB,
            { tenantId: TEST_TENANT_BETA, hostname: 'beta.school.test', schoolName: 'Beta School' },
            <Probe tenantId={TEST_TENANT_BETA} canUpdateProfile={true} canUpdateBranding={true} />
        );
        expect(screen.getByTestId('prof-name').textContent).toBe('NONE');
        expect(screen.getByTestId('prof-saving').textContent).toBe('false');

        await waitFor(() => expect(screen.getByTestId('prof-name').textContent).toBe('Beta School'));
        expect(screen.getByTestId('brand-primary').textContent).toBe('#0D9488');

        // Late save response from Tenant A resolves -> must NOT overwrite Beta notice, theme, or profile.
        delayedProfileSave.resolve({
            status: 200,
            data: { profile: buildSchoolProfilePayload(TEST_TENANT_ALPHA, 'Alpha Late Name') },
        });
        await waitFor(() => expect(saveCompleted).toBe(true));
        expect(screen.getByTestId('prof-name').textContent).toBe('Beta School');
        expect(screen.getByTestId('prof-notice').textContent).toBe('NONE');
        expect(screen.getByTestId('theme-school-name').textContent).toBe('Beta School');
        expect(screen.getByTestId('prof-err').textContent).toBe('NONE');
        expect(screen.getByTestId('brand-err').textContent).toBe('NONE');

        harness.unmount();
    });
});

// ==================== ISOL-04 Hook 3: useSchoolWebsiteCms ====================

describe('ISOL-04 — useSchoolWebsiteCms isolation & abort preservation', () => {
    it('gates unsaved CMS draft edits synchronously across tenant switches and rejects stale save commits without false abort errors', async () => {
        const delayedDraftSave = createDeferred<{ status: number; data: unknown }>();
        const cmsAbortSignals: boolean[] = [];
        let holdNextCmsGet = false;
        let heldCmsGetDispatched = false;
        let resumedCmsGetDispatched = false;
        const delayedHeldCmsGet = createDeferred<{ status: number; data: unknown }>();

        const api = installApiTestBoundary(async (req, config) => {
            const isBeta = req.headers['X-Requested-Tenant-Domain'] === 'beta.school.test';
            const tid = isBeta ? TEST_TENANT_BETA : TEST_TENANT_ALPHA;

            if (req.method === 'GET' && req.url === API_ENDPOINTS.SCHOOL_WEBSITE.BASE) {
                if (holdNextCmsGet) {
                    holdNextCmsGet = false;
                    heldCmsGetDispatched = true;
                    (config.signal as AbortSignal | undefined)?.addEventListener?.('abort', () =>
                        cmsAbortSignals.push(true)
                    );
                    return delayedHeldCmsGet.promise;
                }
                if (heldCmsGetDispatched) {
                    resumedCmsGetDispatched = true;
                }
                return {
                    status: 200,
                    data: { website: buildWebsiteCmsPayload(tid, isBeta ? 'Beta Hero' : 'Alpha Hero') },
                };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.SCHOOL_PROFILE.BASE) {
                return {
                    status: 200,
                    data: { profile: buildSchoolProfilePayload(tid, isBeta ? 'Beta Academy' : 'Alpha Academy') },
                };
            }
            if (req.method === 'PUT' && req.url === API_ENDPOINTS.SCHOOL_WEBSITE.DRAFT) {
                return delayedDraftSave.promise;
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        let lastSaveOk = true;
        function Probe({ tenantId }: { tenantId: string | null }) {
            const state = useSchoolWebsiteCms({
                tenantId,
                enabled: Boolean(tenantId),
                canUpdate: true,
                canPublish: true,
                canReadSchoolProfile: true,
            });
            return (
                <div>
                    <span data-testid="cms-headline">{state.draftForm?.heroHeadline ?? 'NONE'}</span>
                    <span data-testid="cms-err">{state.loadError?.message ?? 'NONE'}</span>
                    <span data-testid="cms-action-err">{state.actionError?.message ?? 'NONE'}</span>
                    <span data-testid="cms-notice">{state.actionNotice ?? 'NONE'}</span>
                    <button
                        type="button"
                        onClick={() => state.updateScalarField('heroHeadline', 'Alpha Dirty Headline')}
                    >
                        Edit Headline
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            void state.saveDraft().then((res) => {
                                lastSaveOk = res.ok;
                            })
                        }
                    >
                        Save Draft
                    </button>
                    <button type="button" onClick={() => state.reloadAll()}>
                        Reload CMS
                    </button>
                </div>
            );
        }

        const adminA = buildSchoolAdminUser('admin-a', TEST_TENANT_ALPHA);
        const adminB = buildSchoolAdminUser('admin-b', TEST_TENANT_BETA);
        const harness = createSchoolOwnerHarness(adminA);
        harness.mount(<Probe tenantId={TEST_TENANT_ALPHA} />);

        await waitFor(() => expect(screen.getByTestId('cms-headline').textContent).toBe('Alpha Hero'));

        act(() => {
            screen.getByRole('button', { name: 'Edit Headline' }).click();
        });
        expect(screen.getByTestId('cms-headline').textContent).toBe('Alpha Dirty Headline');

        act(() => {
            screen.getByRole('button', { name: 'Save Draft' }).click();
        });

        // Switch to Tenant B mid-save.
        harness.transition(
            adminB,
            { tenantId: TEST_TENANT_BETA, hostname: 'beta.school.test' },
            <Probe tenantId={TEST_TENANT_BETA} />
        );
        expect(screen.getByTestId('cms-headline').textContent).toBe('NONE');

        await waitFor(() => expect(screen.getByTestId('cms-headline').textContent).toBe('Beta Hero'));

        // Stale save resolves late -> returns ok: false, does not pollute Tenant B notice or headline.
        delayedDraftSave.resolve({
            status: 200,
            data: { website: buildWebsiteCmsPayload(TEST_TENANT_ALPHA, 'Alpha Stale Saved') },
        });
        await waitFor(() => expect(lastSaveOk).toBe(false));
        expect(screen.getByTestId('cms-headline').textContent).toBe('Beta Hero');
        expect(screen.getByTestId('cms-notice').textContent).toBe('NONE');
        expect(screen.getByTestId('cms-err').textContent).toBe('NONE');

        // Returning to Tenant A after leaving does NOT resurrect pre-exit dirty draft.
        harness.transition(
            adminA,
            { tenantId: TEST_TENANT_ALPHA, hostname: 'alpha.school.test' },
            <Probe tenantId={TEST_TENANT_ALPHA} />
        );
        await waitFor(() => expect(screen.getByTestId('cms-headline').textContent).toBe('Alpha Hero'));

        // Same-owner superseded reload aborts cleanly without clearing active data or raising loadError.
        holdNextCmsGet = true;
        act(() => {
            screen.getByRole('button', { name: 'Reload CMS' }).click();
        });
        await waitFor(() => expect(heldCmsGetDispatched).toBe(true));
        act(() => {
            screen.getByRole('button', { name: 'Reload CMS' }).click();
        });
        await waitFor(() => expect(cmsAbortSignals.length).toBeGreaterThan(0));
        delayedHeldCmsGet.reject(new Error('Aborted reload should stay ignored'));
        await waitFor(() => expect(resumedCmsGetDispatched).toBe(true));
        await waitFor(() => expect(screen.getByTestId('cms-headline').textContent).toBe('Alpha Hero'));
        expect(screen.getByTestId('cms-err').textContent).toBe('NONE');

        harness.unmount();
    });
});

// ==================== ISOL-04 Hook 4: useSchoolSettings ====================

describe('ISOL-04 — useSchoolSettings isolation & per-owner save locks', () => {
    it('isolates academic reference streams on permission revocation and frees new owner from prior in-flight save lock', async () => {
        const delayedSaveTenA = createDeferred<{ status: number; data: unknown }>();
        let alphaPutDispatched = false;
        const api = installApiTestBoundary(async (req) => {
            const isBeta = req.headers['X-Requested-Tenant-Domain'] === 'beta.school.test';
            const tid = isBeta ? TEST_TENANT_BETA : TEST_TENANT_ALPHA;

            if (req.method === 'GET' && req.url === API_ENDPOINTS.SCHOOL_SETTINGS.BASE) {
                return {
                    status: 200,
                    data: { settings: buildSchoolSettingsPayload(tid, isBeta ? 'ay-b' : 'ay-a') },
                };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.ACADEMIC_YEARS) {
                return {
                    status: 200,
                    data: { academicYears: [buildAcademicYearPayload(isBeta ? 'ay-b' : 'ay-a', tid, 'AY 2026')] },
                };
            }
            if (req.method === 'PUT' && req.url === API_ENDPOINTS.SCHOOL_SETTINGS.BASE) {
                if (!isBeta) {
                    alphaPutDispatched = true;
                    return delayedSaveTenA.promise;
                }
                return {
                    status: 200,
                    data: { settings: buildSchoolSettingsPayload(TEST_TENANT_BETA, 'ay-b') },
                };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        let alphaOutcome = '';
        let betaOutcome = '';

        function Probe({
            tenantId,
            canReadYears,
        }: {
            tenantId: string | null;
            canReadYears: boolean;
        }) {
            const state = useSchoolSettings({
                tenantId,
                enabled: Boolean(tenantId),
                canUpdate: true,
                canReadAcademicYears: canReadYears,
                canReadTerms: false,
            });
            return (
                <div>
                    <span data-testid="set-tenant">{state.savedSettings?.tenantId ?? 'NONE'}</span>
                    <span data-testid="set-years">{state.academicYears.map((y) => y.id).join(',') || 'NONE'}</span>
                    <span data-testid="set-saving">{String(state.isSaving)}</span>
                    <span data-testid="set-notice">{state.saveNotice ?? 'NONE'}</span>
                    <span data-testid="set-save-err">{state.saveError?.message ?? 'NONE'}</span>
                    <button
                        type="button"
                        onClick={() => state.updateField('sessionTimeoutMinutes', '90')}
                    >
                        Edit Timeout
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            void state.saveSettings({ skipConfirmation: true }).then((res) => {
                                if (tenantId === TEST_TENANT_ALPHA) alphaOutcome = res.status;
                                else betaOutcome = res.status;
                            })
                        }
                    >
                        Save Settings
                    </button>
                </div>
            );
        }

        const adminA = buildSchoolAdminUser('admin-a', TEST_TENANT_ALPHA);
        const adminB = buildSchoolAdminUser('admin-b', TEST_TENANT_BETA);
        const harness = createSchoolOwnerHarness(adminA);
        harness.mount(<Probe tenantId={TEST_TENANT_ALPHA} canReadYears={true} />);

        await waitFor(() => expect(screen.getByTestId('set-years').textContent).toBe('ay-a'));

        // Revoking academic_years.read immediately hides academicYears while preserving settings.
        harness.transition(adminA, undefined, <Probe tenantId={TEST_TENANT_ALPHA} canReadYears={false} />);
        expect(screen.getByTestId('set-years').textContent).toBe('NONE');
        expect(screen.getByTestId('set-tenant').textContent).toBe(TEST_TENANT_ALPHA);

        // Start save under Tenant A, wait for dispatch, then switch to Tenant B before Tenant A resolves.
        act(() => {
            screen.getByRole('button', { name: 'Edit Timeout' }).click();
        });
        act(() => {
            screen.getByRole('button', { name: 'Save Settings' }).click();
        });
        expect(screen.getByTestId('set-saving').textContent).toBe('true');
        await waitFor(() => expect(alphaPutDispatched).toBe(true));

        harness.transition(
            adminB,
            { tenantId: TEST_TENANT_BETA, hostname: 'beta.school.test' },
            <Probe tenantId={TEST_TENANT_BETA} canReadYears={true} />
        );
        expect(screen.getByTestId('set-saving').textContent).toBe('false');
        expect(screen.getByTestId('set-tenant').textContent).toBe('NONE');

        await waitFor(() => expect(screen.getByTestId('set-tenant').textContent).toBe(TEST_TENANT_BETA));

        // Tenant B must NOT be blocked by Tenant A's unsettled save!
        act(() => {
            screen.getByRole('button', { name: 'Edit Timeout' }).click();
        });
        act(() => {
            screen.getByRole('button', { name: 'Save Settings' }).click();
        });
        await waitFor(() => expect(betaOutcome).toBe('saved'));

        // Stale Tenant A save settles -> returns blocked and leaves Beta notice/settings intact.
        delayedSaveTenA.resolve({
            status: 200,
            data: { settings: buildSchoolSettingsPayload(TEST_TENANT_ALPHA, 'ay-a') },
        });
        await waitFor(() => expect(alphaOutcome).toBe('blocked'));
        expect(screen.getByTestId('set-tenant').textContent).toBe(TEST_TENANT_BETA);
        expect(screen.getByTestId('set-save-err').textContent).toBe('NONE');

        harness.unmount();
    });
});

// ==================== ISOL-04 Hook 5: useSchoolStaffDirectory ====================

describe('ISOL-04 — useSchoolStaffDirectory isolation & logout-relogin hygiene', () => {
    it('prevents cross-tenant leak and clears pre-logout directory items on logout -> same-user relogin', async () => {
        const delayedBeta = createDeferred<{ status: number; data: unknown }>();
        const api = installApiTestBoundary(async (req) => {
            const isBeta = req.headers['X-Requested-Tenant-Domain'] === 'beta.school.test';
            const tid = isBeta ? TEST_TENANT_BETA : TEST_TENANT_ALPHA;

            if (req.url === API_ENDPOINTS.SCHOOL_STAFF.BASE) {
                if (isBeta) return delayedBeta.promise;
                return {
                    status: 200,
                    data: {
                        items: [buildStaffAccountPayload('st-a', tid)],
                        pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
                    },
                };
            }
            if (req.url === API_ENDPOINTS.SCHOOL_STAFF.INVITATIONS) {
                return {
                    status: 200,
                    data: {
                        items: [buildInvitationPayload('inv-a', tid)],
                        pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
                    },
                };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        function Probe({ tenantId, enabled }: { tenantId: string | null; enabled: boolean }) {
            const state = useSchoolStaffDirectory(
                { accountsPage: 1, invitationsPage: 1, limit: 10, search: '', role: '', statusFilter: 'ALL' },
                tenantId,
                enabled
            );
            return (
                <div>
                    <span data-testid="dir-accounts">
                        {state.accounts.map((a) => `${a.id}:${a.tenantId}`).join(',') || 'NONE'}
                    </span>
                    <span data-testid="dir-invs">
                        {state.invitations.map((i) => `${i.id}:${i.tenantId}`).join(',') || 'NONE'}
                    </span>
                </div>
            );
        }

        const adminA = buildSchoolAdminUser('admin-a', TEST_TENANT_ALPHA);
        const adminB = buildSchoolAdminUser('admin-b', TEST_TENANT_BETA);
        const harness = createSchoolOwnerHarness(adminA);
        harness.mount(<Probe tenantId={TEST_TENANT_ALPHA} enabled={true} />);

        await waitFor(() =>
            expect(screen.getByTestId('dir-accounts').textContent).toBe(`st-a:${TEST_TENANT_ALPHA}`)
        );
        expect(screen.getByTestId('dir-invs').textContent).toBe(`inv-a:${TEST_TENANT_ALPHA}`);

        // Logout -> immediately NONE.
        harness.transition(null, undefined, <Probe tenantId={TEST_TENANT_ALPHA} enabled={false} />);
        expect(screen.getByTestId('dir-accounts').textContent).toBe('NONE');
        expect(screen.getByTestId('dir-invs').textContent).toBe('NONE');

        // Transition to Tenant B while pending -> NONE, zero Alpha flash.
        harness.transition(
            adminB,
            { tenantId: TEST_TENANT_BETA, hostname: 'beta.school.test' },
            <Probe tenantId={TEST_TENANT_BETA} enabled={true} />
        );
        expect(screen.getByTestId('dir-accounts').textContent).toBe('NONE');

        delayedBeta.resolve({
            status: 200,
            data: {
                items: [buildStaffAccountPayload('st-b', TEST_TENANT_BETA)],
                pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
            },
        });
        await waitFor(() =>
            expect(screen.getByTestId('dir-accounts').textContent).toBe(`st-b:${TEST_TENANT_BETA}`)
        );

        harness.unmount();
    });
});

// ==================== ISOL-04 Hook 6: useAcademicStructure ====================

describe('ISOL-04 — useAcademicStructure stream & mutation feedback isolation', () => {
    it('gates mutation notice/error/isMutating and cancels post-await mutation updates across owner switches', async () => {
        const delayedCreateYear = createDeferred<{ status: number; data: unknown }>();
        const api = installApiTestBoundary(async (req) => {
            const isBeta = req.headers['X-Requested-Tenant-Domain'] === 'beta.school.test';
            const tid = isBeta ? TEST_TENANT_BETA : TEST_TENANT_ALPHA;

            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.ACADEMIC_YEARS) {
                return {
                    status: 200,
                    data: { academicYears: [buildAcademicYearPayload(isBeta ? 'ay-b' : 'ay-a', tid, `Year-${tid}`)] },
                };
            }
            if (req.method === 'POST' && req.url === API_ENDPOINTS.ACADEMIC.ACADEMIC_YEARS) {
                return delayedCreateYear.promise;
            }
            if (req.method === 'GET' && req.url.includes('/terms')) {
                return { status: 200, data: { terms: [buildTermPayload('t-1', tid, isBeta ? 'ay-b' : 'ay-a', 'Term 1')] } };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.CLASSES) {
                return { status: 200, data: { classes: [buildClassPayload('cls-1', tid, 'Grade 1')] } };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.SECTIONS) {
                return { status: 200, data: { sections: [buildSectionPayload('sec-1', tid, 'cls-1', 'A')] } };
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        const allAcademicPerms: AcademicStructurePermissions = {
            canReadYears: true,
            canCreateYears: true,
            canUpdateYears: true,
            canActivateYears: true,
            canDeleteYears: true,
            canReadTerms: true,
            canCreateTerms: true,
            canUpdateTerms: true,
            canActivateTerms: true,
            canDeleteTerms: true,
            canReadClasses: true,
            canCreateClasses: true,
            canUpdateClasses: true,
            canDeleteClasses: true,
            canReadSections: true,
            canCreateSections: true,
            canUpdateSections: true,
            canDeleteSections: true,
        };

        let createOk: boolean | null = null;
        function Probe({ tenantId }: { tenantId: string | null }) {
            const state = useAcademicStructure({
                tenantId,
                enabled: Boolean(tenantId),
                permissions: allAcademicPerms,
            });
            return (
                <div>
                    <span data-testid="acad-years">
                        {state.academicYears.map((y) => `${y.id}:${y.tenantId}`).join(',') || 'NONE'}
                    </span>
                    <span data-testid="acad-mutating">{String(state.isMutating)}</span>
                    <span data-testid="acad-notice">{state.mutationNotice ?? 'NONE'}</span>
                    <button
                        type="button"
                        onClick={() =>
                            void state
                                .saveNewAcademicYear({
                                    name: 'AY 2028',
                                    startDate: '2028-09-01',
                                    endDate: '2029-06-30',
                                    status: 'PLANNED',
                                })
                                .then((r) => {
                                    createOk = r.ok;
                                })
                        }
                    >
                        Create Year
                    </button>
                </div>
            );
        }

        const adminA = buildSchoolAdminUser('admin-a', TEST_TENANT_ALPHA);
        const adminA2 = buildSchoolAdminUser('admin-a2', TEST_TENANT_ALPHA);
        const adminB = buildSchoolAdminUser('admin-b', TEST_TENANT_BETA);
        const harness = createSchoolOwnerHarness(adminA);
        harness.mount(<Probe tenantId={TEST_TENANT_ALPHA} />);

        await waitFor(() =>
            expect(screen.getByTestId('acad-years').textContent).toBe(`ay-a:${TEST_TENANT_ALPHA}`)
        );

        // Same-tenant user switch (Admin A1 -> Admin A2) must still isolate state cleanly.
        harness.transition(adminA2, undefined, <Probe tenantId={TEST_TENANT_ALPHA} />);
        expect(screen.getByTestId('acad-years').textContent).toBe('NONE');
        expect(screen.getByTestId('acad-notice').textContent).toBe('NONE');

        await waitFor(() =>
            expect(screen.getByTestId('acad-years').textContent).toBe(`ay-a:${TEST_TENANT_ALPHA}`)
        );

        act(() => {
            screen.getByRole('button', { name: 'Create Year' }).click();
        });
        expect(screen.getByTestId('acad-mutating').textContent).toBe('true');

        // Transition to Tenant B mid-mutation.
        harness.transition(
            adminB,
            { tenantId: TEST_TENANT_BETA, hostname: 'beta.school.test' },
            <Probe tenantId={TEST_TENANT_BETA} />
        );
        expect(screen.getByTestId('acad-mutating').textContent).toBe('false');
        expect(screen.getByTestId('acad-notice').textContent).toBe('NONE');

        await waitFor(() =>
            expect(screen.getByTestId('acad-years').textContent).toBe(`ay-b:${TEST_TENANT_BETA}`)
        );

        delayedCreateYear.resolve({
            status: 201,
            data: { academicYear: buildAcademicYearPayload('ay-new', TEST_TENANT_ALPHA, 'AY 2028') },
        });
        await waitFor(() => expect(createOk).toBe(false));
        expect(screen.getByTestId('acad-notice').textContent).toBe('NONE');
        expect(screen.getByTestId('acad-years').textContent).toBe(`ay-b:${TEST_TENANT_BETA}`);

        harness.unmount();
    });
});

// ==================== ISOL-04 Hook 7: useProgramsAndCourses ====================

describe('ISOL-04 — useProgramsAndCourses partial-permission & batch mutation isolation', () => {
    it('isolates detail navigation (`returnToProgram`), resets pagination queries, and halts mid-batch teacher assignment across tenant change', async () => {
        const delayedFirstAssign = createDeferred<{ status: number; data: unknown }>();
        const api = installApiTestBoundary(async (req, config) => {
            const isBeta = req.headers['X-Requested-Tenant-Domain'] === 'beta.school.test';
            const tid = isBeta ? TEST_TENANT_BETA : TEST_TENANT_ALPHA;

            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.PROGRAMS) {
                const page = (config.params as Record<string, number> | undefined)?.page ?? 1;
                return {
                    status: 200,
                    data: {
                        items: [buildProgramPayload(isBeta ? `prg-b-${page}` : `prg-a-${page}`, tid, 'Grade 1 Program')],
                    },
                };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.PROGRAM_BY_ID('prg-a-1')) {
                return {
                    status: 200,
                    data: { program: buildProgramPayload('prg-a-1', TEST_TENANT_ALPHA, 'Grade 1 Program') },
                };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.PROGRAM_COURSES('prg-a-1')) {
                return {
                    status: 200,
                    data: {
                        items: [buildProgramCoursePayload('pc-1', 'prg-a-1', 'crs-a', 'Physics', TEST_TENANT_ALPHA)],
                    },
                };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.COURSES) {
                return {
                    status: 200,
                    data: { items: [buildCoursePayload('crs-a', tid, 'Physics', true)] },
                };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.COURSE_BY_ID('crs-a')) {
                return {
                    status: 200,
                    data: { course: buildCoursePayload('crs-a', tid, 'Physics', true) },
                };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.CLASSES) {
                return { status: 200, data: { classes: [buildClassPayload('cls-1', tid, 'Grade 1')] } };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.TEACHER_ASSIGNMENTS) {
                return { status: 200, data: { items: [] } };
            }
            if (req.method === 'GET' && req.url === API_ENDPOINTS.ACADEMIC.ACADEMIC_YEARS) {
                return { status: 200, data: { academicYears: [buildAcademicYearPayload('ay-1', tid, 'AY')] } };
            }
            if (req.method === 'POST' && req.url === API_ENDPOINTS.ACADEMIC.TEACHER_ASSIGNMENTS) {
                return delayedFirstAssign.promise;
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        const fullCatalogPerms: ProgramsCoursesPermissions = {
            canReadPrograms: true,
            canCreatePrograms: true,
            canUpdatePrograms: true,
            canDeletePrograms: true,
            canAssignCourses: true,
            canAssignProgramTeachers: true,
            canReadCourses: true,
            canCreateCourses: true,
            canUpdateCourses: true,
            canDeleteCourses: true,
            canAssignStandaloneTeachers: true,
            canReadClasses: true,
            canReadYears: true,
            canReadTerms: false,
            canReadSections: false,
        };
        const courseOnlyPerms: ProgramsCoursesPermissions = {
            ...fullCatalogPerms,
            canReadPrograms: false,
            canAssignProgramTeachers: false,
        };

        let batchCount = 999;
        let postCalls = 0;

        function Probe({
            actor,
            tenantId,
            permissions,
        }: {
            actor: AuthenticatedUser | null;
            tenantId: string | null;
            permissions: ProgramsCoursesPermissions;
        }) {
            const state = useProgramsAndCourses({
                actor,
                tenantId,
                enabled: Boolean(tenantId),
                permissions,
            });
            return (
                <div>
                    <span data-testid="pc-progs">{state.programs.map((p) => p.id).join(',') || 'NONE'}</span>
                    <span data-testid="pc-page">{String(state.programsQuery.page)}</span>
                    <span data-testid="pc-detail">
                        {state.detailSubject
                            ? `${state.detailSubject.kind}:${state.detailSubject.record.id}`
                            : 'NONE'}
                    </span>
                    <span data-testid="pc-return">{state.returnToProgram?.id ?? 'NONE'}</span>
                    <span data-testid="pc-assigning">{String(state.isAssignmentMutating)}</span>
                    <button
                        type="button"
                        onClick={() => state.setProgramsQuery((prev) => ({ ...prev, page: 2 }))}
                    >
                        Page 2
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            state.openCourseFromProgram(
                                buildProgramCoursePayload(
                                    'pc-1',
                                    'prg-a-1',
                                    'crs-a',
                                    'Physics',
                                    TEST_TENANT_ALPHA
                                ),
                                buildProgramPayload('prg-a-1', TEST_TENANT_ALPHA, 'Grade 1 Program')
                            )
                        }
                    >
                        Open Course From Program
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            postCalls += 1;
                            void state
                                .assignTeachersBatch(
                                    [
                                        {
                                            scope: 'STANDALONE_COURSE',
                                            courseId: 'crs-a',
                                            teacherId: 't-1',
                                        },
                                        {
                                            scope: 'STANDALONE_COURSE',
                                            courseId: 'crs-a',
                                            teacherId: 't-2',
                                        },
                                    ],
                                    { course: { id: 'crs-a', allowStandalone: true } }
                                )
                                .then((res) => {
                                    batchCount = res.createdCount;
                                });
                        }}
                    >
                        Assign Batch
                    </button>
                </div>
            );
        }

        const adminA = buildSchoolAdminUser('admin-a', TEST_TENANT_ALPHA);
        const adminB = buildSchoolAdminUser('admin-b', TEST_TENANT_BETA);
        const harness = createSchoolOwnerHarness(adminA);
        harness.mount(<Probe actor={adminA} tenantId={TEST_TENANT_ALPHA} permissions={fullCatalogPerms} />);

        await waitFor(() => expect(screen.getByTestId('pc-progs').textContent).toBe('prg-a-1'));

        act(() => {
            screen.getByRole('button', { name: 'Page 2' }).click();
        });
        await waitFor(() => expect(screen.getByTestId('pc-progs').textContent).toBe('prg-a-2'));
        expect(screen.getByTestId('pc-page').textContent).toBe('2');

        act(() => {
            screen.getByRole('button', { name: 'Open Course From Program' }).click();
        });
        await waitFor(() => expect(screen.getByTestId('pc-detail').textContent).toBe('course:crs-a'));
        expect(screen.getByTestId('pc-return').textContent).toBe('prg-a-1');

        // Revoke `programs.read` only -> `returnToProgram` and `programs` clear immediately,
        // while authorized `course:crs-a` stays open!
        harness.transition(
            adminA,
            undefined,
            <Probe actor={adminA} tenantId={TEST_TENANT_ALPHA} permissions={courseOnlyPerms} />
        );
        expect(screen.getByTestId('pc-progs').textContent).toBe('NONE');
        expect(screen.getByTestId('pc-return').textContent).toBe('NONE');
        expect(screen.getByTestId('pc-detail').textContent).toBe('course:crs-a');

        // Start batch assignment then switch tenant -> loop aborts before 2nd teacher & returns 0.
        act(() => {
            screen.getByRole('button', { name: 'Assign Batch' }).click();
        });
        expect(screen.getByTestId('pc-assigning').textContent).toBe('true');

        harness.transition(
            adminB,
            { tenantId: TEST_TENANT_BETA, hostname: 'beta.school.test' },
            <Probe actor={adminB} tenantId={TEST_TENANT_BETA} permissions={fullCatalogPerms} />
        );
        expect(screen.getByTestId('pc-page').textContent).toBe('1');
        expect(screen.getByTestId('pc-detail').textContent).toBe('NONE');
        expect(screen.getByTestId('pc-assigning').textContent).toBe('false');

        delayedFirstAssign.resolve({ status: 400, data: { message: 'abandoned' } });
        await waitFor(() => expect(batchCount).toBe(0));
        expect(postCalls).toBe(1);
        expect(
            api.requests.filter((r) => r.method === 'POST' && r.url === API_ENDPOINTS.ACADEMIC.TEACHER_ASSIGNMENTS)
        ).toHaveLength(1);

        harness.unmount();
    });
});

// ==================== ISOL-04 Hook 8: useTeacherManagement ====================

describe('ISOL-04 — useTeacherManagement query, permissions, and unmount safety', () => {
    it('scopes query filter, isolates profile & permission drafts synchronously, and safely drops in-flight fetch on unmount', async () => {
        const delayedProfileFetch = createDeferred<{ status: number; data: unknown }>();
        const api = installApiTestBoundary(async (req, config) => {
            const isBeta = req.headers['X-Requested-Tenant-Domain'] === 'beta.school.test';
            const tid = isBeta ? TEST_TENANT_BETA : TEST_TENANT_ALPHA;

            if (req.url === API_ENDPOINTS.SCHOOL_STAFF.BASE) {
                return {
                    status: 200,
                    data: {
                        items: [
                            buildStaffAccountPayload(
                                isBeta ? 't-b' : 't-a',
                                tid,
                                'TEACHER',
                                [PERMISSIONS.COURSES.READ, PERMISSIONS.ATTENDANCE.READ]
                            ),
                        ],
                        pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
                    },
                };
            }
            if (req.url === API_ENDPOINTS.SCHOOL_STAFF.INVITATIONS) {
                return {
                    status: 200,
                    data: {
                        items: [],
                        pagination: { page: 1, limit: 10, total: 0, totalPages: 0 },
                    },
                };
            }
            if (req.url === API_ENDPOINTS.SCHOOL_TEACHERS.PROFILE('t-a')) {
                if (config.signal?.aborted) {
                    return { status: 499 };
                }
                return delayedProfileFetch.promise;
            }
            return { status: 404 };
        });
        restoreApi = api.restore;

        function Probe({
            actor,
            tenantId,
            canManageTeacherPermissions,
        }: {
            actor: AuthenticatedUser | null;
            tenantId: string | null;
            canManageTeacherPermissions: boolean;
        }) {
            const state = useTeacherManagement({
                actor,
                expectedTenantId: tenantId,
                enabled: Boolean(tenantId),
                canReadTeachers: true,
                canUpdateTeacher: true,
                canManageTeacherPermissions,
            });
            return (
                <div>
                    <span data-testid="tm-search">{state.query.search || 'EMPTY'}</span>
                    <span data-testid="tm-list">
                        {state.teachers.map((t) => `${t.id}:${t.tenantId}`).join(',') || 'NONE'}
                    </span>
                    <span data-testid="tm-selected">{state.selectedAccount?.id ?? 'NONE'}</span>
                    <span data-testid="tm-perms">
                        {state.draftTeacherPermissions.join(',') || 'NONE'}
                    </span>
                    <button
                        type="button"
                        onClick={() =>
                            state.setQuery((prev) => ({ ...prev, search: 'AlphaQuery' }))
                        }
                    >
                        Set Search
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            const target = state.teachers[0];
                            if (target) state.openTeacherDetail(target);
                        }}
                    >
                        Open Teacher
                    </button>
                    <button
                        type="button"
                        onClick={() => state.toggleTeacherPermission(PERMISSIONS.ASSIGNMENTS.READ)}
                    >
                        Toggle Perm
                    </button>
                </div>
            );
        }

        const adminA = buildSchoolAdminUser('admin-a', TEST_TENANT_ALPHA);
        const adminB = buildSchoolAdminUser('admin-b', TEST_TENANT_BETA);
        const harness = createSchoolOwnerHarness(adminA);
        harness.mount(
            <Probe
                actor={adminA}
                tenantId={TEST_TENANT_ALPHA}
                canManageTeacherPermissions={true}
            />
        );

        await waitFor(() =>
            expect(screen.getByTestId('tm-list').textContent).toBe(`t-a:${TEST_TENANT_ALPHA}`)
        );

        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Set Search' }));
        expect(screen.getByTestId('tm-search').textContent).toBe('AlphaQuery');

        await user.click(screen.getByRole('button', { name: 'Open Teacher' }));
        expect(screen.getByTestId('tm-selected').textContent).toBe('t-a');

        await user.click(screen.getByRole('button', { name: 'Toggle Perm' }));
        expect(screen.getByTestId('tm-perms').textContent).toContain(PERMISSIONS.ASSIGNMENTS.READ);

        // Revoking `teachers.manage_permissions` hides permissions immediately while keeping teacher detail.
        harness.transition(
            adminA,
            undefined,
            <Probe
                actor={adminA}
                tenantId={TEST_TENANT_ALPHA}
                canManageTeacherPermissions={false}
            />
        );
        expect(screen.getByTestId('tm-perms').textContent).toBe('NONE');
        expect(screen.getByTestId('tm-selected').textContent).toBe('t-a');

        // Switch to Tenant B -> search resets synchronously to EMPTY and detail closes.
        harness.transition(
            adminB,
            { tenantId: TEST_TENANT_BETA, hostname: 'beta.school.test' },
            <Probe
                actor={adminB}
                tenantId={TEST_TENANT_BETA}
                canManageTeacherPermissions={true}
            />
        );
        expect(screen.getByTestId('tm-search').textContent).toBe('EMPTY');
        expect(screen.getByTestId('tm-selected').textContent).toBe('NONE');

        await waitFor(() =>
            expect(screen.getByTestId('tm-list').textContent).toBe(`t-b:${TEST_TENANT_BETA}`)
        );

        // Unmount before delayed profile fetch resolves -> must settle silently without committing/throwing.
        harness.unmount();
        delayedProfileFetch.resolve({
            status: 200,
            data: {
                teacher: {
                    account: buildStaffAccountPayload('t-a', TEST_TENANT_ALPHA, 'TEACHER'),
                    profile: { specialization: 'Math' },
                },
            },
        });
        await Promise.resolve();
    });
});
