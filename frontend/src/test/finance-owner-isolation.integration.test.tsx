import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, AuthProvider, type AuthContextType } from '../app/providers/AuthProvider';
import * as tenantProviderModule from '../app/providers/TenantProvider';
import { PERMISSIONS } from '../constants/permissions';
import { useAccountantDashboard } from '../modules/accountants/hooks/useAccountantDashboard';
import { useFinancialReports } from '../modules/accountants/hooks/useFinancialReports';
import { usePaymentCreation } from '../modules/accountants/hooks/usePaymentCreation';
import { usePaymentVerificationQueue } from '../modules/accountants/hooks/usePaymentVerificationQueue';
import { useStudentFinancialRecords } from '../modules/accountants/hooks/useStudentFinancialRecords';
import type {
    PaymentRecord,
    StudentBalanceSummary,
} from '../modules/accountants/types/accountant.types';
import { useSchoolAdminFinancialOversight } from '../modules/school-admin/hooks/useSchoolAdminFinancialOversight';
import { useSchoolAdminFinancialSummary } from '../modules/school-admin/hooks/useSchoolAdminFinancialSummary';
import { apiClient } from '../services/api/api-client';
import { API_ENDPOINTS } from '../services/api/api-endpoints';
import * as tenantService from '../services/api/tenant-service';
import type { AuthenticatedUser, SchoolAuthenticatedUser } from '../types/auth';
import {
    TEST_TENANT_ALPHA,
    TEST_TENANT_BETA,
    buildTestSchoolUser,
    configureTestUrl,
    installApiTestBoundary,
    resetTestUrl,
} from './http-test-boundary';

type TestHttpResponse = Awaited<ReturnType<Parameters<typeof installApiTestBoundary>[0]>>;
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
        'tenantId' in overrides ? overrides.tenantId ?? null : TEST_TENANT_ALPHA;
    const resolvedClassification =
        'classification' in overrides ? overrides.classification ?? 'SCHOOL' : 'SCHOOL';

    return {
        hostname: resolvedClassification === 'SCHOOL' ? 'alpha.school.test' : 'localhost',
        classification: resolvedClassification,
        tenantId: resolvedTenantId,
        schoolName: 'Alpha Test School',
        schoolLogoUrl: null,
        schoolFaviconUrl: null,
        schoolBranding: null,
        isResolving: false,
        allowsPublicRegistration: false,
        allowPendingStudentPortalAccess: false,
        ...overrides,
    };
}

function buildSummaryPayload(totalCollectedVerified: number, tenantId = TEST_TENANT_ALPHA) {
    return {
        tenantId,
        currency: 'ETB',
        totalCollectedVerified,
        totalPendingVerification: 500,
        totalOutstandingBalances: 3000,
        pendingPaymentCount: 1,
        verifiedPaymentCount: 2,
        rejectedPaymentCount: 0,
        studentCountWithOutstandingBalance: 1,
        collectionsByMethod: {
            TELEBIRR: totalCollectedVerified,
            CBE_BIRR: 0,
            PAGUME: 0,
            CASH: 0,
            BANK_TRANSFER: 0,
        },
    };
}

function buildPaymentPayload(
    id: string,
    amount: number,
    tenantId = TEST_TENANT_ALPHA,
    status: PaymentRecord['status'] = 'PENDING_VERIFICATION'
) {
    return {
        id,
        tenantId,
        studentId: `student-${id}`,
        student: {
            id: `student-${id}`,
            firstName: 'Hanna',
            lastName: 'Tadesse',
            email: `${id}@alpha.school.test`,
            studentCode: `STU-${id}`,
        },
        amount,
        currency: 'ETB',
        paymentMethod: 'TELEBIRR' as const,
        status,
        paymentDate: '2026-04-01',
        submittedAt: '2026-04-01T08:30:00Z',
        receipt: null,
        verification: null,
    };
}

function buildPaymentListPayload(
    id: string,
    amount: number,
    page = 1,
    tenantId = TEST_TENANT_ALPHA
) {
    return {
        payments: [buildPaymentPayload(id, amount, tenantId, 'VERIFIED')],
        pagination: {
            page,
            limit: 10,
            total: 20,
            totalPages: 2,
        },
    };
}

function buildStudentBalanceItem(
    studentId: string,
    outstandingBalance: number,
    tenantId = TEST_TENANT_ALPHA
): StudentBalanceSummary {
    return {
        tenantId,
        studentId,
        student: {
            id: studentId,
            firstName: 'Dawit',
            lastName: studentId,
            email: `${studentId}@school.test`,
            studentCode: `CODE-${studentId}`,
        },
        currency: 'ETB',
        totalAssignedFees: outstandingBalance + 1000,
        totalVerifiedPayments: 1000,
        totalPendingPayments: 0,
        totalRejectedPayments: 0,
        outstandingBalance,
        nextDueDate: '2026-05-01',
        isOverdue: outstandingBalance > 0,
        feeItemCount: 1,
        verifiedPaymentCount: 1,
        pendingPaymentCount: 0,
    };
}

function buildStudentBalancesListPayload(
    studentId: string,
    outstandingBalance: number,
    tenantId = TEST_TENANT_ALPHA
) {
    return {
        balances: [buildStudentBalanceItem(studentId, outstandingBalance, tenantId)],
        pagination: {
            page: 1,
            limit: 10,
            total: 1,
            totalPages: 1,
        },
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

function createControlledHookHarness(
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
            if (nextTenant) {
                currentTenant = buildTenantState({
                    ...currentTenant,
                    ...nextTenant,
                });
            }
            if (nextNode) {
                currentNode = nextNode;
            }
            if (!renderResult || !currentNode) {
                throw new Error('Harness must be mounted before transitioning');
            }
            renderResult.rerender(
                <AuthContext.Provider value={buildAuthValue(nextUser)}>
                    {currentNode}
                </AuthContext.Provider>
            );
        },
    };
}

// ==================== Probe Components ====================

function AccountantDashboardProbe() {
    const state = useAccountantDashboard();
    return (
        <div>
            <span data-testid="summary-loading">{String(state.isSummaryLoading)}</span>
            <span data-testid="summary-error">{state.summaryError ?? 'NONE'}</span>
            <span data-testid="summary-unavail">{String(state.isSummaryBackendUnavailable)}</span>
            <span data-testid="summary-total">
                {state.summary ? String(state.summary.totalCollectedVerified) : 'NONE'}
            </span>
            <span data-testid="payments-loading">{String(state.isPaymentsLoading)}</span>
            <span data-testid="payments-error">{state.paymentsError ?? 'NONE'}</span>
            <span data-testid="payments-unavail">{String(state.isPaymentsBackendUnavailable)}</span>
            <span data-testid="payments-ids">
                {state.recentPayments.length > 0
                    ? state.recentPayments.map((p) => p.id).join(',')
                    : 'NONE'}
            </span>
            <button type="button" onClick={state.reload}>
                Reload Dashboard
            </button>
        </div>
    );
}

function FinancialReportsProbe() {
    const state = useFinancialReports();
    return (
        <div>
            <span data-testid="report-loading">{String(state.isLoading)}</span>
            <span data-testid="report-error">{state.error ?? 'NONE'}</span>
            <span data-testid="report-unavail">{String(state.isBackendUnavailable)}</span>
            <span data-testid="report-total">
                {state.summary ? String(state.summary.totalCollectedVerified) : 'NONE'}
            </span>
            <span data-testid="report-range">
                {`${state.dateRange.startDate}|${state.dateRange.endDate}`}
            </span>
            <span data-testid="report-validation">{state.validationError ?? 'NONE'}</span>
            <span data-testid="report-has-filter">{String(state.hasActiveDateFilter)}</span>
            <span data-testid="report-period">{state.periodLabel}</span>
            <span data-testid="report-can-read">{String(state.canReadReports)}</span>
            <span data-testid="report-can-export">{String(state.canExportReports)}</span>
            <button type="button" onClick={() => state.setDateRange('2026-01-01', '2026-01-31')}>
                Set Date Range
            </button>
            <button type="button" onClick={() => state.setDateRange('2026-05-01', '2026-01-01')}>
                Invalid Date Range
            </button>
            <button type="button" onClick={state.reload}>
                Reload Report
            </button>
        </div>
    );
}

function PaymentVerificationQueueProbe({
    targetPayment,
    onDecisionError,
}: {
    targetPayment?: PaymentRecord;
    onDecisionError?: (err: unknown) => void;
}) {
    const state = usePaymentVerificationQueue();
    const effectivePayment = targetPayment ?? state.payments[0];
    return (
        <div>
            <span data-testid="queue-loading">{String(state.isLoading)}</span>
            <span data-testid="queue-error">{state.error ?? 'NONE'}</span>
            <span data-testid="queue-unavail">{String(state.isBackendUnavailable)}</span>
            <span data-testid="queue-ids">
                {state.payments.length > 0
                    ? state.payments.map((p) => `${p.id}:${p.status}`).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="queue-pagination">
                {state.pagination ? String(state.pagination.page) : 'NONE'}
            </span>
            <span data-testid="queue-search">{state.filters.search || 'EMPTY'}</span>
            <span data-testid="queue-submitting">{String(state.isSubmittingDecision)}</span>
            <span data-testid="queue-decision-error">{state.decisionError ?? 'NONE'}</span>
            <button type="button" onClick={() => state.setSearch('SecretFilter')}>
                Set Search
            </button>
            <button
                type="button"
                onClick={() => {
                    if (!effectivePayment) return;
                    void state
                        .submitDecision(effectivePayment, 'APPROVE', 'Verified receipt')
                        .catch((err: unknown) => {
                            onDecisionError?.(err);
                        });
                }}
            >
                Approve First
            </button>
            <button type="button" onClick={state.reload}>
                Reload Queue
            </button>
        </div>
    );
}

function StudentFinancialRecordsProbe() {
    const state = useStudentFinancialRecords();
    return (
        <div>
            <span data-testid="records-loading">{String(state.isLoading)}</span>
            <span data-testid="records-error">{state.error ?? 'NONE'}</span>
            <span data-testid="records-ids">
                {state.records.length > 0
                    ? state.records.map((r) => `${r.studentId}:${r.outstandingBalance}`).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="records-pagination">
                {state.pagination ? String(state.pagination.page) : 'NONE'}
            </span>
            <span data-testid="records-search">{state.filters.search || 'EMPTY'}</span>
            <span data-testid="records-overdue">{String(state.filters.overdueOnly)}</span>
            <span data-testid="records-permitted">{String(state.hasRequiredPermissions)}</span>
            <button type="button" onClick={() => state.setSearch('Dawit')}>
                Search Dawit
            </button>
            <button type="button" onClick={() => state.setOverdueOnly(true)}>
                Toggle Overdue
            </button>
            <button type="button" onClick={state.reload}>
                Reload Records
            </button>
        </div>
    );
}

function PaymentCreationProbe({
    initialStudent = null,
    preloadedStudents = [],
}: {
    initialStudent?: StudentBalanceSummary | null;
    preloadedStudents?: readonly StudentBalanceSummary[];
}) {
    const state = usePaymentCreation({
        isOpen: true,
        initialStudent,
        preloadedStudents,
    });
    return (
        <div>
            <span data-testid="pc-session">{String(state.isSchoolSession)}</span>
            <span data-testid="pc-can-create">{String(state.canCreatePayments)}</span>
            <span data-testid="pc-can-read-balances">{String(state.canReadBalances)}</span>
            <span data-testid="pc-can-read-students">{String(state.canReadStudents)}</span>
            <span data-testid="pc-search-query">{state.searchQuery || 'EMPTY'}</span>
            <span data-testid="pc-searching">{String(state.isSearchingStudents)}</span>
            <span data-testid="pc-search-error">{state.studentSearchError ?? 'NONE'}</span>
            <span data-testid="pc-options">
                {state.studentOptions.length > 0
                    ? state.studentOptions.map((o) => o.studentId).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="pc-selected-id">{state.selectedStudentId || 'NONE'}</span>
            <span data-testid="pc-preview">
                {state.selectedStudentSummary
                    ? `${state.selectedStudentSummary.firstName} ${state.selectedStudentSummary.lastName} (${state.selectedStudentSummary.email})`
                    : 'NONE'}
            </span>
            <span data-testid="pc-balance-loading">{String(state.isLoadingBalance)}</span>
            <span data-testid="pc-balance">
                {state.balanceSummary ? String(state.balanceSummary.outstandingBalance) : 'NONE'}
            </span>
            <span data-testid="pc-fees">{String(state.feeAssignments.length)}</span>
            <span data-testid="pc-balance-error">{state.balanceError ?? 'NONE'}</span>
            <span data-testid="pc-submitting">{String(state.isSubmitting)}</span>
            <span data-testid="pc-submit-error">{state.submitError ?? 'NONE'}</span>
            <span data-testid="pc-created-id">
                {state.createdPayment ? state.createdPayment.id : 'NONE'}
            </span>
            <button type="button" onClick={() => state.setSearchQuery('Dawit')}>
                Type Search
            </button>
            <button
                type="button"
                onClick={() => {
                    const first = state.studentOptions[0];
                    if (first) state.selectStudent(first);
                }}
            >
                Select First Student
            </button>
            <button
                type="button"
                onClick={() => {
                    void state.submitPayment(
                        {
                            studentId: state.selectedStudentId || 'stu-1',
                            amount: 500,
                            currency: 'ETB',
                            paymentMethod: 'TELEBIRR',
                            paymentDate: '2026-04-01',
                        },
                        null
                    );
                }}
            >
                Submit Payment
            </button>
        </div>
    );
}

function SchoolAdminOversightProbe() {
    const state = useSchoolAdminFinancialOversight();
    return (
        <div>
            <span data-testid="sa-session">{String(state.isSchoolSession)}</span>
            <span data-testid="sa-summary-loading">{String(state.isSummaryLoading)}</span>
            <span data-testid="sa-summary-error">{state.summaryError ?? 'NONE'}</span>
            <span data-testid="sa-summary-total">
                {state.summary ? String(state.summary.totalCollectedVerified) : 'NONE'}
            </span>
            <span data-testid="sa-payments-loading">{String(state.isPaymentsLoading)}</span>
            <span data-testid="sa-payments-error">{state.paymentsError ?? 'NONE'}</span>
            <span data-testid="sa-payments-ids">
                {state.payments.length > 0
                    ? state.payments.map((p) => p.id).join(',')
                    : 'NONE'}
            </span>
            <span data-testid="sa-query-search">{state.query.search || 'EMPTY'}</span>
            <span data-testid="sa-query-page">{String(state.query.page)}</span>
            <button type="button" onClick={() => state.setSearch('Hanna')}>
                Filter Oversight
            </button>
            <button type="button" onClick={() => state.setPage(2)}>
                Oversight Page 2
            </button>
            <button type="button" onClick={state.reload}>
                Reload Oversight
            </button>
        </div>
    );
}

function SchoolAdminSummaryProbe() {
    const state = useSchoolAdminFinancialSummary();
    return (
        <div>
            <span data-testid="sas-loading">{String(state.isLoading)}</span>
            <span data-testid="sas-error">{state.error ?? 'NONE'}</span>
            <span data-testid="sas-unavail">{String(state.isBackendUnavailable)}</span>
            <span data-testid="sas-total">
                {state.summary ? String(state.summary.totalCollectedVerified) : 'NONE'}
            </span>
            <span data-testid="sas-can-read">{String(state.canReadReports)}</span>
            <span data-testid="sas-can-access">{String(state.canAccessFinance)}</span>
            <button type="button" onClick={state.reload}>
                Reload Summary
            </button>
        </div>
    );
}

describe('Finance hooks owner-key isolation (ISOL-02)', () => {
    let restoreApi: (() => void) | null = null;

    beforeEach(() => {
        vi.stubEnv('VITE_ENABLE_SCHOOL_DEV_AUTH', 'false');
        vi.stubEnv('VITE_ENABLE_PLATFORM_ADMIN_DEV_AUTH', 'false');
        configureTestUrl('https://alpha.school.test/accountant');
    });

    afterEach(() => {
        restoreApi?.();
        restoreApi = null;
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
        window.sessionStorage.clear();
        resetTestUrl();
    });

    // ==================== 1. Real TenantProvider + AuthProvider End-to-End Integration ====================
    describe('End-to-end integration with real TenantProvider and AuthProvider', () => {
        function RealAuthSessionProbe() {
            const auth = React.useContext(AuthContext);
            if (!auth) throw new Error('AuthContext missing');
            return (
                <div>
                    <SchoolAdminOversightProbe />
                    <button
                        type="button"
                        onClick={() =>
                            void auth
                                .login({
                                    email: 'admin-b@alpha.school.test',
                                    password: 'secret-password',
                                })
                                .catch(() => {})
                        }
                    >
                        Login As User B
                    </button>
                    <button
                        type="button"
                        onClick={() => void auth.logout().catch(() => {})}
                    >
                        Real Logout
                    </button>
                </div>
            );
        }

        it('clears User A data immediately across real AuthProvider user switch and logout', async () => {
            const user = userEvent.setup();
            vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
                isValid: true,
                tenantId: TEST_TENANT_ALPHA,
                schoolName: 'Alpha Test School',
            });

            const adminA = buildTestSchoolUser('SCHOOL_ADMIN', { id: 'admin-user-a' });
            const adminB = buildTestSchoolUser('SCHOOL_ADMIN', {
                id: 'admin-user-b',
                email: 'admin-b@alpha.school.test',
            });

            let activeSessionUser: SchoolAuthenticatedUser | null = adminA;
            const summaryQueue: Deferred<TestHttpResponse>[] = [];
            const paymentsQueue: Deferred<TestHttpResponse>[] = [];

            const api = installApiTestBoundary(async (req) => {
                if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
                    return activeSessionUser
                        ? { status: 200, data: activeSessionUser }
                        : { status: 401 };
                }
                if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGIN) {
                    activeSessionUser = adminB;
                    return { status: 200, data: { user: adminB } };
                }
                if (req.method === 'POST' && req.url === API_ENDPOINTS.AUTH.LOGOUT) {
                    activeSessionUser = null;
                    return { status: 200, data: { ok: true } };
                }
                if (req.method === 'GET' && req.url === API_ENDPOINTS.FINANCE.REPORTS_SUMMARY) {
                    const d = createDeferred<TestHttpResponse>();
                    summaryQueue.push(d);
                    return d.promise;
                }
                if (req.method === 'GET' && req.url === API_ENDPOINTS.FINANCE.PAYMENTS) {
                    const d = createDeferred<TestHttpResponse>();
                    paymentsQueue.push(d);
                    return d.promise;
                }
                return { status: 404 };
            });
            restoreApi = api.restore;

            render(
                <tenantProviderModule.TenantProvider>
                    <AuthProvider>
                        <RealAuthSessionProbe />
                    </AuthProvider>
                </tenantProviderModule.TenantProvider>
            );

            await waitFor(() => {
                expect(summaryQueue).toHaveLength(1);
                expect(paymentsQueue).toHaveLength(1);
            });

            // Test F (Step 8.5A preservation): resolve payments BEFORE summary for Admin A
            paymentsQueue[0].resolve({
                status: 200,
                data: buildPaymentListPayload('pay-admin-a', 900),
            });
            await waitFor(() => {
                expect(screen.getByTestId('sa-payments-loading')).toHaveTextContent('false');
            });
            expect(screen.getByTestId('sa-summary-loading')).toHaveTextContent('true');

            summaryQueue[0].resolve({
                status: 200,
                data: buildSummaryPayload(77000),
            });
            await waitFor(() => {
                expect(screen.getByTestId('sa-summary-loading')).toHaveTextContent('false');
            });
            expect(screen.getByTestId('sa-summary-total')).toHaveTextContent('77000');
            expect(screen.getByTestId('sa-payments-ids')).toHaveTextContent('pay-admin-a');

            // Test A (real AuthProvider user switch A -> B while B requests are pending)
            await user.click(screen.getByRole('button', { name: 'Login As User B' }));

            await waitFor(() => {
                expect(summaryQueue).toHaveLength(2);
                expect(paymentsQueue).toHaveLength(2);
            });

            // Synchronously Admin A's data must not be visible while Admin B's requests are pending
            expect(screen.getByTestId('sa-summary-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sa-payments-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sa-summary-loading')).toHaveTextContent('true');
            expect(screen.getByTestId('sa-payments-loading')).toHaveTextContent('true');

            // Resolve Admin B's requests
            summaryQueue[1].resolve({ status: 200, data: buildSummaryPayload(88000) });
            paymentsQueue[1].resolve({
                status: 200,
                data: buildPaymentListPayload('pay-admin-b', 1200),
            });

            await waitFor(() => {
                expect(screen.getByTestId('sa-summary-loading')).toHaveTextContent('false');
                expect(screen.getByTestId('sa-payments-loading')).toHaveTextContent('false');
            });
            expect(screen.getByTestId('sa-summary-total')).toHaveTextContent('88000');
            expect(screen.getByTestId('sa-payments-ids')).toHaveTextContent('pay-admin-b');

            // Test C (real AuthProvider logout clears everything immediately)
            await user.click(screen.getByRole('button', { name: 'Real Logout' }));

            await waitFor(() => {
                expect(screen.getByTestId('sa-session')).toHaveTextContent('false');
            });
            expect(screen.getByTestId('sa-summary-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sa-payments-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sa-summary-loading')).toHaveTextContent('false');
            expect(screen.getByTestId('sa-payments-loading')).toHaveTextContent('false');
        });
    });

    // ==================== 2. Shared Isolation Scenarios Across All Query-Based Finance Hooks ====================
    describe('Shared owner isolation matrix across dashboard, reports, records, verification queue, oversight, and summary hooks', () => {
        function setupFullFinanceBoundary() {
            const summaryQueue: Deferred<TestHttpResponse>[] = [];
            const paymentsQueue: Deferred<TestHttpResponse>[] = [];
            const balancesQueue: Deferred<TestHttpResponse>[] = [];
            const verificationQueue: Deferred<TestHttpResponse>[] = [];
            const getSpy = vi.spyOn(apiClient, 'get');

            const api = installApiTestBoundary(async (req) => {
                if (req.method === 'GET' && req.url === API_ENDPOINTS.FINANCE.REPORTS_SUMMARY) {
                    const d = createDeferred<TestHttpResponse>();
                    summaryQueue.push(d);
                    return d.promise;
                }
                if (req.method === 'GET' && req.url === API_ENDPOINTS.FINANCE.PAYMENTS) {
                    const d = createDeferred<TestHttpResponse>();
                    paymentsQueue.push(d);
                    return d.promise;
                }
                if (req.method === 'GET' && req.url === API_ENDPOINTS.FINANCE.BALANCES) {
                    const d = createDeferred<TestHttpResponse>();
                    balancesQueue.push(d);
                    return d.promise;
                }
                if (req.method === 'POST' && req.url.endsWith('/verification')) {
                    const d = createDeferred<TestHttpResponse>();
                    verificationQueue.push(d);
                    return d.promise;
                }
                return { status: 404 };
            });
            restoreApi = api.restore;

            return { summaryQueue, paymentsQueue, balancesQueue, verificationQueue, api, getSpy };
        }

        it('useAccountantDashboard: enforces User/Tenant transition, Logout, partial & full permission revocation, stale responses, blank IDs, and reload', async () => {
            const user = userEvent.setup();
            const { summaryQueue, paymentsQueue, getSpy } = setupFullFinanceBoundary();

            const accA = buildTestSchoolUser('SCHOOL_ACCOUNTANT', { id: 'acc-a' });
            const accB = buildTestSchoolUser('SCHOOL_ACCOUNTANT', { id: 'acc-b' });
            const accTenantB = buildTestSchoolUser('SCHOOL_ACCOUNTANT', {
                id: 'acc-b-t2',
                tenantId: TEST_TENANT_BETA,
            });

            const harness = createControlledHookHarness(accA);
            const view = harness.mount(<AccountantDashboardProbe />);

            await waitFor(() => {
                expect(summaryQueue).toHaveLength(1);
                expect(paymentsQueue).toHaveLength(1);
            });

            summaryQueue[0].resolve({ status: 200, data: buildSummaryPayload(10000) });
            paymentsQueue[0].resolve({
                status: 200,
                data: buildPaymentListPayload('pay-acc-a', 300),
            });

            await waitFor(() => {
                expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
                expect(screen.getByTestId('payments-loading')).toHaveTextContent('false');
            });
            expect(screen.getByTestId('summary-total')).toHaveTextContent('10000');
            expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-acc-a');

            // Test A: User transition A -> B while B requests are pending
            harness.transition(accB);
            expect(screen.getByTestId('summary-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('payments-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('summary-loading')).toHaveTextContent('true');
            expect(screen.getByTestId('payments-loading')).toHaveTextContent('true');

            await waitFor(() => {
                expect(summaryQueue).toHaveLength(2);
                expect(paymentsQueue).toHaveLength(2);
            });

            // Set error on User B summary, resolve User B payments
            summaryQueue[1].resolve({ status: 500, data: { message: 'User B summary err' } });
            paymentsQueue[1].resolve({
                status: 200,
                data: buildPaymentListPayload('pay-acc-b', 450),
            });
            await waitFor(() => {
                expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
                expect(screen.getByTestId('payments-loading')).toHaveTextContent('false');
            });
            expect(screen.getByTestId('summary-error')).toHaveTextContent('User B summary err');
            expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-acc-b');

            // Same-owner reload updates summary cleanly
            await user.click(screen.getByRole('button', { name: 'Reload Dashboard' }));
            await waitFor(() => {
                expect(summaryQueue).toHaveLength(3);
                expect(paymentsQueue).toHaveLength(3);
            });
            summaryQueue[2].resolve({ status: 200, data: buildSummaryPayload(20000) });
            paymentsQueue[2].resolve({
                status: 200,
                data: buildPaymentListPayload('pay-acc-b-reloaded', 500),
            });
            await waitFor(() => {
                expect(screen.getByTestId('summary-total')).toHaveTextContent('20000');
                expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-acc-b-reloaded');
            });

            // Test B + Test E: Tenant transition A -> B with in-flight A request followed by stale A completion
            await user.click(screen.getByRole('button', { name: 'Reload Dashboard' }));
            await waitFor(() => {
                expect(summaryQueue).toHaveLength(4);
                expect(paymentsQueue).toHaveLength(4);
            });

            harness.transition(accTenantB, { tenantId: TEST_TENANT_BETA });
            expect(screen.getByTestId('summary-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('payments-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('summary-error')).toHaveTextContent('NONE');

            await waitFor(() => {
                expect(summaryQueue).toHaveLength(5);
                expect(paymentsQueue).toHaveLength(5);
            });

            summaryQueue[4].resolve({
                status: 200,
                data: buildSummaryPayload(95000, TEST_TENANT_BETA),
            });
            paymentsQueue[4].resolve({
                status: 200,
                data: buildPaymentListPayload('pay-tenant-b', 800, 1, TEST_TENANT_BETA),
            });
            await waitFor(() => {
                expect(screen.getByTestId('summary-total')).toHaveTextContent('95000');
                expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-tenant-b');
            });

            // Resolve stale Tenant A response late -> must NOT overwrite Tenant B
            summaryQueue[3].resolve({ status: 200, data: buildSummaryPayload(111) });
            paymentsQueue[3].resolve({
                status: 200,
                data: buildPaymentListPayload('pay-stale-a', 1),
            });
            await Promise.resolve();
            await Promise.resolve();
            expect(screen.getByTestId('summary-total')).toHaveTextContent('95000');
            expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-tenant-b');

            // Test D: partial permission revocation (revoke ONLY REPORTS.READ)
            const summaryCountBeforeRevoke = summaryQueue.length;
            harness.transition({
                ...accTenantB,
                permissions: [PERMISSIONS.PAYMENTS.READ],
            });
            expect(screen.getByTestId('summary-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
            expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-tenant-b');
            // Must not issue reports request without reports.read
            expect(summaryQueue).toHaveLength(summaryCountBeforeRevoke);

            // Revoke all permissions (empty permissions)
            harness.transition({
                ...accTenantB,
                permissions: [],
            });
            const countAfterAllRevoked = getSpy.mock.calls.length;
            expect(screen.getByTestId('summary-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('payments-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
            expect(screen.getByTestId('payments-loading')).toHaveTextContent('false');

            // Blank tenantId / blank user ID fail closed with zero requests
            harness.transition(accTenantB, { tenantId: '   ' });
            expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
            expect(screen.getByTestId('payments-loading')).toHaveTextContent('false');
            expect(getSpy.mock.calls.length).toBe(countAfterAllRevoked);

            harness.transition(
                { ...accTenantB, id: '   ' },
                { tenantId: TEST_TENANT_BETA }
            );
            expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
            expect(getSpy.mock.calls.length).toBe(countAfterAllRevoked);

            // Logout clears everything and issues zero requests
            harness.transition(null);
            expect(screen.getByTestId('summary-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('payments-ids')).toHaveTextContent('NONE');
            expect(getSpy.mock.calls.length).toBe(countAfterAllRevoked);

            // Restore and verify unmount during pending request aborts AbortController
            harness.transition(accA, { tenantId: TEST_TENANT_ALPHA });
            await waitFor(() => {
                expect(summaryQueue.length).toBeGreaterThan(summaryCountBeforeRevoke);
            });
            const pendingSignal = getSpy.mock.calls.at(-1)?.[1]?.signal;
            expect(pendingSignal?.aborted).toBe(false);
            view.unmount();
            expect(pendingSignal?.aborted).toBe(true);
        });

        it('useFinancialReports: clears report data, errors, and dateRange filters across owner transitions and permission revocation', async () => {
            const user = userEvent.setup();
            const { summaryQueue, getSpy } = setupFullFinanceBoundary();

            const accA = buildTestSchoolUser('SCHOOL_ACCOUNTANT', { id: 'rep-a' });
            const accB = buildTestSchoolUser('SCHOOL_ACCOUNTANT', { id: 'rep-b' });
            const harness = createControlledHookHarness(accA);
            harness.mount(<FinancialReportsProbe />);

            await waitFor(() => {
                expect(summaryQueue).toHaveLength(1);
            });
            summaryQueue[0].resolve({ status: 200, data: buildSummaryPayload(31000) });
            await waitFor(() => {
                expect(screen.getByTestId('report-total')).toHaveTextContent('31000');
            });

            // Apply date range filter under User A (also triggers a new report request)
            await user.click(screen.getByRole('button', { name: 'Set Date Range' }));
            await waitFor(() => {
                expect(summaryQueue).toHaveLength(2);
            });
            summaryQueue[1].resolve({ status: 200, data: buildSummaryPayload(12000) });
            await waitFor(() => {
                expect(screen.getByTestId('report-total')).toHaveTextContent('12000');
            });
            expect(screen.getByTestId('report-range')).toHaveTextContent('2026-01-01|2026-01-31');
            expect(screen.getByTestId('report-has-filter')).toHaveTextContent('true');

            // Trigger validation error on User A
            await user.click(screen.getByRole('button', { name: 'Invalid Date Range' }));
            expect(screen.getByTestId('report-validation')).toHaveTextContent(
                'Start date must be on or before end date.'
            );

            // Switch User A -> User B while User B's fetch is pending -> summary AND filters/validation clear synchronously!
            harness.transition(accB);
            expect(screen.getByTestId('report-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('report-range')).toHaveTextContent('|');
            expect(screen.getByTestId('report-validation')).toHaveTextContent('NONE');
            expect(screen.getByTestId('report-has-filter')).toHaveTextContent('false');
            expect(screen.getByTestId('report-period')).toHaveTextContent('All-Time Cumulative');
            expect(screen.getByTestId('report-loading')).toHaveTextContent('true');

            await waitFor(() => {
                expect(summaryQueue).toHaveLength(3);
            });
            summaryQueue[2].resolve({ status: 200, data: buildSummaryPayload(44000) });
            await waitFor(() => {
                expect(screen.getByTestId('report-total')).toHaveTextContent('44000');
            });

            // Tenant switch + stale response + Logout
            const accTenantB = buildTestSchoolUser('SCHOOL_ACCOUNTANT', {
                id: 'rep-t2',
                tenantId: TEST_TENANT_BETA,
            });
            harness.transition(accTenantB, { tenantId: TEST_TENANT_BETA });
            await waitFor(() => {
                expect(summaryQueue).toHaveLength(4);
            });
            summaryQueue[3].resolve({
                status: 200,
                data: buildSummaryPayload(88000, TEST_TENANT_BETA),
            });
            await waitFor(() => {
                expect(screen.getByTestId('report-total')).toHaveTextContent('88000');
            });

            // Reload and switch to logout before completion, then resolve stale response
            await user.click(screen.getByRole('button', { name: 'Reload Report' }));
            await waitFor(() => {
                expect(summaryQueue).toHaveLength(5);
            });
            harness.transition(null);
            expect(screen.getByTestId('report-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('report-loading')).toHaveTextContent('false');
            summaryQueue[4].resolve({
                status: 200,
                data: buildSummaryPayload(999, TEST_TENANT_BETA),
            });
            await Promise.resolve();
            expect(screen.getByTestId('report-total')).toHaveTextContent('NONE');

            // Permission revocation (remove REPORTS.READ) clears data and blocks subsequent fetch
            harness.transition(accB, { tenantId: TEST_TENANT_ALPHA });
            await waitFor(() => {
                expect(summaryQueue).toHaveLength(6);
            });
            summaryQueue[5].resolve({ status: 200, data: buildSummaryPayload(44000) });
            await waitFor(() => {
                expect(screen.getByTestId('report-total')).toHaveTextContent('44000');
            });

            const callsBefore = getSpy.mock.calls.length;
            harness.transition({ ...accB, permissions: [PERMISSIONS.REPORTS.EXPORT] });
            expect(screen.getByTestId('report-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('report-can-read')).toHaveTextContent('false');
            expect(screen.getByTestId('report-can-export')).toHaveTextContent('true');
            expect(screen.getByTestId('report-loading')).toHaveTextContent('false');
            expect(getSpy.mock.calls.length).toBe(callsBefore);
        });

        it('useStudentFinancialRecords: enforces composite permissions (payments.read + students.read), owner isolation, filters, and stale responses', async () => {
            const user = userEvent.setup();
            const { balancesQueue, getSpy } = setupFullFinanceBoundary();

            const accA = buildTestSchoolUser('SCHOOL_ACCOUNTANT', { id: 'rec-a' });
            const accB = buildTestSchoolUser('SCHOOL_ACCOUNTANT', { id: 'rec-b' });
            const accTenantB = buildTestSchoolUser('SCHOOL_ACCOUNTANT', {
                id: 'rec-t2',
                tenantId: TEST_TENANT_BETA,
            });

            const harness = createControlledHookHarness(accA);
            harness.mount(<StudentFinancialRecordsProbe />);

            await waitFor(() => {
                expect(balancesQueue).toHaveLength(1);
            });
            balancesQueue[0].resolve({
                status: 200,
                data: buildStudentBalancesListPayload('stu-a', 5500),
            });
            await waitFor(() => {
                expect(screen.getByTestId('records-ids')).toHaveTextContent('stu-a:5500');
            });

            // User A -> User B in same tenant while pending -> clears A records immediately
            harness.transition(accB);
            expect(screen.getByTestId('records-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('records-loading')).toHaveTextContent('true');
            await waitFor(() => {
                expect(balancesQueue).toHaveLength(2);
            });
            balancesQueue[1].resolve({
                status: 200,
                data: buildStudentBalancesListPayload('stu-b', 6200),
            });
            await waitFor(() => {
                expect(screen.getByTestId('records-ids')).toHaveTextContent('stu-b:6200');
            });

            await user.click(screen.getByRole('button', { name: 'Search Dawit' }));
            await waitFor(() => {
                expect(balancesQueue).toHaveLength(3);
            });
            expect(screen.getByTestId('records-search')).toHaveTextContent('Dawit');

            // Tenant switch A -> B while User B's search is STILL pending
            harness.transition(accTenantB, { tenantId: TEST_TENANT_BETA });
            expect(screen.getByTestId('records-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('records-search')).toHaveTextContent('EMPTY');
            expect(screen.getByTestId('records-loading')).toHaveTextContent('true');

            await waitFor(() => {
                expect(balancesQueue).toHaveLength(4);
            });
            balancesQueue[3].resolve({
                status: 200,
                data: buildStudentBalancesListPayload('stu-beta', 9900, TEST_TENANT_BETA),
            });
            await waitFor(() => {
                expect(screen.getByTestId('records-ids')).toHaveTextContent('stu-beta:9900');
            });

            // Stale A/B response resolves late -> ignored
            balancesQueue[2].resolve({
                status: 200,
                data: buildStudentBalancesListPayload('stu-stale', 111),
            });
            await Promise.resolve();
            await Promise.resolve();
            expect(screen.getByTestId('records-ids')).toHaveTextContent('stu-beta:9900');

            // Revoke ONLY students.read (keep payments.read) -> must fail closed and issue no request
            const countBefore = getSpy.mock.calls.length;
            harness.transition({
                ...accTenantB,
                permissions: [PERMISSIONS.PAYMENTS.READ],
            });
            expect(screen.getByTestId('records-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('records-permitted')).toHaveTextContent('false');
            expect(screen.getByTestId('records-loading')).toHaveTextContent('false');
            expect(getSpy.mock.calls.length).toBe(countBefore);

            // Switch to User B in Alpha with empty tenantId or Logout -> fail closed
            harness.transition(accB, { tenantId: null });
            expect(screen.getByTestId('records-ids')).toHaveTextContent('NONE');
            harness.transition(null);
            expect(screen.getByTestId('records-ids')).toHaveTextContent('NONE');
            expect(getSpy.mock.calls.length).toBe(countBefore);
        });

        it('usePaymentVerificationQueue: gates queue, filters, in-flight decision reconciliation, and decisionError across owners & permission revocation', async () => {
            const user = userEvent.setup();
            const { paymentsQueue, verificationQueue } = setupFullFinanceBoundary();

            const accA = buildTestSchoolUser('SCHOOL_ACCOUNTANT', { id: 'ver-a' });
            const accB = buildTestSchoolUser('SCHOOL_ACCOUNTANT', { id: 'ver-b' });

            const paymentA = buildPaymentPayload('pay-q-a', 1200, TEST_TENANT_ALPHA, 'PENDING_VERIFICATION');
            const harness = createControlledHookHarness(accA);
            harness.mount(<PaymentVerificationQueueProbe />);

            await waitFor(() => {
                expect(paymentsQueue).toHaveLength(1);
            });
            paymentsQueue[0].resolve({
                status: 200,
                data: {
                    payments: [paymentA],
                    pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
                },
            });
            await waitFor(() => {
                expect(screen.getByTestId('queue-ids')).toHaveTextContent(
                    'pay-q-a:PENDING_VERIFICATION'
                );
            });

            // Trigger failing APPROVE for User A so decisionError is set
            await user.click(screen.getByRole('button', { name: 'Approve First' }));
            await waitFor(() => {
                expect(verificationQueue).toHaveLength(1);
            });
            verificationQueue[0].resolve({
                status: 400,
                data: { message: 'User A verification failed' },
            });
            await waitFor(() => {
                expect(screen.getByTestId('queue-decision-error')).toHaveTextContent(
                    'User A verification failed'
                );
            });

            // Revoking payments.verify clears APPROVE decisionError immediately
            harness.transition({
                ...accA,
                permissions: [PERMISSIONS.PAYMENTS.READ],
            });
            expect(screen.getByTestId('queue-decision-error')).toHaveTextContent('NONE');

            // Re-grant full permissions under User A and start an in-flight APPROVE, then switch to User B mid-flight
            harness.transition(accA);
            await waitFor(() => {
                expect(paymentsQueue).toHaveLength(2);
            });
            paymentsQueue[1].resolve({
                status: 200,
                data: {
                    payments: [paymentA],
                    pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
                },
            });
            await waitFor(() => {
                expect(screen.getByTestId('queue-loading')).toHaveTextContent('false');
            });

            await user.click(screen.getByRole('button', { name: 'Approve First' }));
            await waitFor(() => {
                expect(verificationQueue).toHaveLength(2);
            });
            expect(screen.getByTestId('queue-submitting')).toHaveTextContent('true');

            // Transition to User B while User A's verification POST is in flight
            harness.transition(accB);
            expect(screen.getByTestId('queue-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('queue-submitting')).toHaveTextContent('false');

            await waitFor(() => {
                expect(paymentsQueue).toHaveLength(3);
            });
            const paymentB = buildPaymentPayload('pay-q-b', 2500, TEST_TENANT_ALPHA, 'PENDING_VERIFICATION');
            paymentsQueue[2].resolve({
                status: 200,
                data: {
                    payments: [paymentB],
                    pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
                },
            });
            await waitFor(() => {
                expect(screen.getByTestId('queue-ids')).toHaveTextContent(
                    'pay-q-b:PENDING_VERIFICATION'
                );
            });

            // Even if User A's stale verification POST resolves or rejects later, User B is unaffected
            verificationQueue[1].resolve({
                status: 200,
                data: {
                    payment: buildPaymentPayload('pay-q-a', 1200, TEST_TENANT_ALPHA, 'VERIFIED'),
                },
            });
            await Promise.resolve();
            await Promise.resolve();
            expect(screen.getByTestId('queue-ids')).toHaveTextContent(
                'pay-q-b:PENDING_VERIFICATION'
            );
            expect(screen.getByTestId('queue-decision-error')).toHaveTextContent('NONE');

            // Set filter under User B, then switch Tenant and revoke PAYMENTS.READ and Logout
            await user.click(screen.getByRole('button', { name: 'Set Search' }));
            expect(screen.getByTestId('queue-search')).toHaveTextContent('SecretFilter');
            await waitFor(() => {
                expect(paymentsQueue).toHaveLength(4);
            });

            const accTenantB = buildTestSchoolUser('SCHOOL_ACCOUNTANT', {
                id: 'ver-t2',
                tenantId: TEST_TENANT_BETA,
            });
            harness.transition(accTenantB, { tenantId: TEST_TENANT_BETA });
            expect(screen.getByTestId('queue-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('queue-search')).toHaveTextContent('EMPTY');
            await waitFor(() => {
                expect(paymentsQueue).toHaveLength(5);
            });
            const paymentBeta = buildPaymentPayload(
                'pay-q-beta',
                3300,
                TEST_TENANT_BETA,
                'PENDING_VERIFICATION'
            );
            paymentsQueue[4].resolve({
                status: 200,
                data: {
                    payments: [paymentBeta],
                    pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
                },
            });
            await waitFor(() => {
                expect(screen.getByTestId('queue-ids')).toHaveTextContent(
                    'pay-q-beta:PENDING_VERIFICATION'
                );
            });

            // Stale User B search resolves after Tenant B settled -> ignored
            paymentsQueue[3].resolve({
                status: 200,
                data: {
                    payments: [paymentA],
                    pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
                },
            });
            await Promise.resolve();
            expect(screen.getByTestId('queue-ids')).toHaveTextContent(
                'pay-q-beta:PENDING_VERIFICATION'
            );

            // Revoke PAYMENTS.READ & Logout -> clears queue
            harness.transition({ ...accTenantB, permissions: [] });
            expect(screen.getByTestId('queue-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('queue-loading')).toHaveTextContent('false');
            harness.transition(null);
            expect(screen.getByTestId('queue-ids')).toHaveTextContent('NONE');
        });

        it('useSchoolAdminFinancialSummary: enforces owner/tenant/logout/permission/blank-ID gating and stale response rejection', async () => {
            const { summaryQueue, getSpy } = setupFullFinanceBoundary();

            const saA = buildTestSchoolUser('SCHOOL_ADMIN', { id: 'sa-sum-a' });
            const saB = buildTestSchoolUser('SCHOOL_ADMIN', { id: 'sa-sum-b' });
            const saTenantB = buildTestSchoolUser('SCHOOL_ADMIN', {
                id: 'sa-sum-t2',
                tenantId: TEST_TENANT_BETA,
            });

            const summaryHarness = createControlledHookHarness(saA);
            const summaryView = summaryHarness.mount(<SchoolAdminSummaryProbe />);

            await waitFor(() => {
                expect(summaryQueue).toHaveLength(1);
            });
            summaryQueue[0].resolve({ status: 200, data: buildSummaryPayload(51000) });
            await waitFor(() => {
                expect(screen.getByTestId('sas-total')).toHaveTextContent('51000');
            });

            // Switch saA -> saB while saB request stays pending -> 51000 immediately cleared
            summaryHarness.transition(saB);
            expect(screen.getByTestId('sas-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sas-loading')).toHaveTextContent('true');

            await waitFor(() => {
                expect(summaryQueue).toHaveLength(2);
            });

            // Switch to Tenant B and resolve Tenant B before stale saB response
            summaryHarness.transition(saTenantB, { tenantId: TEST_TENANT_BETA });
            await waitFor(() => {
                expect(summaryQueue).toHaveLength(3);
            });
            summaryQueue[2].resolve({
                status: 200,
                data: buildSummaryPayload(92000, TEST_TENANT_BETA),
            });
            await waitFor(() => {
                expect(screen.getByTestId('sas-total')).toHaveTextContent('92000');
            });
            summaryQueue[1].resolve({ status: 200, data: buildSummaryPayload(1234) });
            await Promise.resolve();
            expect(screen.getByTestId('sas-total')).toHaveTextContent('92000');

            // Revoke REPORTS.READ -> hidden & no unauthorized request
            const countBeforeRevoke = getSpy.mock.calls.length;
            summaryHarness.transition({ ...saTenantB, permissions: [] });
            expect(screen.getByTestId('sas-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sas-can-read')).toHaveTextContent('false');
            expect(screen.getByTestId('sas-loading')).toHaveTextContent('false');
            expect(getSpy.mock.calls.length).toBe(countBeforeRevoke);

            // Logout clears loading & data cleanly
            summaryHarness.transition(null);
            expect(screen.getByTestId('sas-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sas-loading')).toHaveTextContent('false');
            summaryView.unmount();
        });

        it('useSchoolAdminFinancialOversight: enforces owner/permission/non-SCHOOL gating and preserves Step 8.5A concurrent stream independence', async () => {
            const user = userEvent.setup();
            const { summaryQueue, paymentsQueue, getSpy } = setupFullFinanceBoundary();

            const saA = buildTestSchoolUser('SCHOOL_ADMIN', { id: 'sa-ov-a' });
            const saTenantB = buildTestSchoolUser('SCHOOL_ADMIN', {
                id: 'sa-ov-t2',
                tenantId: TEST_TENANT_BETA,
            });

            const oversightHarness = createControlledHookHarness(saA);
            oversightHarness.mount(<SchoolAdminOversightProbe />);
            await waitFor(() => {
                expect(summaryQueue).toHaveLength(1);
                expect(paymentsQueue).toHaveLength(1);
            });
            summaryQueue[0].resolve({ status: 200, data: buildSummaryPayload(61000) });
            paymentsQueue[0].resolve({
                status: 200,
                data: buildPaymentListPayload('pay-sa-1', 600),
            });
            await waitFor(() => {
                expect(screen.getByTestId('sa-summary-total')).toHaveTextContent('61000');
                expect(screen.getByTestId('sa-payments-ids')).toHaveTextContent('pay-sa-1');
            });

            // Apply filter on Tenant A, then switch to Tenant B while pending -> query resets & old data clears
            await user.click(screen.getByRole('button', { name: 'Filter Oversight' }));
            expect(screen.getByTestId('sa-query-search')).toHaveTextContent('Hanna');
            await waitFor(() => {
                expect(paymentsQueue).toHaveLength(2);
            });

            oversightHarness.transition(saTenantB, { tenantId: TEST_TENANT_BETA });
            expect(screen.getByTestId('sa-summary-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sa-payments-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sa-query-search')).toHaveTextContent('EMPTY');

            await waitFor(() => {
                expect(summaryQueue).toHaveLength(2);
                expect(paymentsQueue).toHaveLength(3);
            });

            // Test F (independent streams under new owner): resolve payments first, then page change, then summary
            paymentsQueue[2].resolve({
                status: 200,
                data: buildPaymentListPayload('pay-sa-beta', 900, 1, TEST_TENANT_BETA),
            });
            await waitFor(() => {
                expect(screen.getByTestId('sa-payments-loading')).toHaveTextContent('false');
            });
            await user.click(screen.getByRole('button', { name: 'Oversight Page 2' }));
            await waitFor(() => {
                expect(paymentsQueue).toHaveLength(4);
            });
            paymentsQueue[3].resolve({
                status: 200,
                data: buildPaymentListPayload('pay-sa-beta-p2', 950, 2, TEST_TENANT_BETA),
            });
            await waitFor(() => {
                expect(screen.getByTestId('sa-payments-ids')).toHaveTextContent('pay-sa-beta-p2');
            });

            summaryQueue[1].resolve({
                status: 200,
                data: buildSummaryPayload(72000, TEST_TENANT_BETA),
            });
            await waitFor(() => {
                expect(screen.getByTestId('sa-summary-loading')).toHaveTextContent('false');
            });
            expect(screen.getByTestId('sa-summary-total')).toHaveTextContent('72000');

            // Revoke ONLY PAYMENTS.READ -> summary stays intact, payments clears, and NO unauthorized /finance/payments call occurs
            const paymentsCountBeforeRevoke = paymentsQueue.length;
            oversightHarness.transition({
                ...saTenantB,
                permissions: [PERMISSIONS.REPORTS.READ],
            });
            expect(screen.getByTestId('sa-summary-total')).toHaveTextContent('72000');
            expect(screen.getByTestId('sa-payments-ids')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sa-payments-loading')).toHaveTextContent('false');
            expect(paymentsQueue).toHaveLength(paymentsCountBeforeRevoke);

            // Revoke remaining REPORTS.READ permission -> summary also clears and zero requests fire
            const totalCallsAfterPartial = getSpy.mock.calls.length;
            oversightHarness.transition({
                ...saTenantB,
                permissions: [],
            });
            expect(screen.getByTestId('sa-summary-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sa-summary-loading')).toHaveTextContent('false');
            expect(getSpy.mock.calls.length).toBe(totalCallsAfterPartial);

            // Switch classification to PLATFORM -> fails closed cleanly with zero requests
            oversightHarness.transition(saTenantB, { classification: 'PLATFORM', tenantId: null });
            expect(screen.getByTestId('sa-session')).toHaveTextContent('false');
            expect(screen.getByTestId('sa-summary-total')).toHaveTextContent('NONE');
            expect(screen.getByTestId('sa-payments-ids')).toHaveTextContent('NONE');
            expect(getSpy.mock.calls.length).toBe(totalCallsAfterPartial);
        });
    });

    // ==================== 3. usePaymentCreation Comprehensive Isolation ====================
    describe('usePaymentCreation owner isolation across search, balances, selection, and submission', () => {
        it('clears search options, loaded student balance, fee assignments, preloaded fallback, and created payment across user/tenant transitions, logout, and permission revocation', async () => {
            const user = userEvent.setup();
            const balancesQueue: Deferred<TestHttpResponse>[] = [];
            const studentPaymentsQueue: Deferred<TestHttpResponse>[] = [];
            const createPaymentQueue: Deferred<TestHttpResponse>[] = [];

            const api = installApiTestBoundary(async (req) => {
                if (req.method === 'GET' && req.url === API_ENDPOINTS.FINANCE.BALANCES) {
                    const d = createDeferred<TestHttpResponse>();
                    balancesQueue.push(d);
                    return d.promise;
                }
                if (req.method === 'GET' && req.url.endsWith('/payments')) {
                    const d = createDeferred<TestHttpResponse>();
                    studentPaymentsQueue.push(d);
                    return d.promise;
                }
                if (req.method === 'POST' && req.url === API_ENDPOINTS.FINANCE.PAYMENTS) {
                    const d = createDeferred<TestHttpResponse>();
                    createPaymentQueue.push(d);
                    return d.promise;
                }
                return { status: 404 };
            });
            restoreApi = api.restore;

            const creatorPerms = [
                PERMISSIONS.PAYMENTS.CREATE,
                PERMISSIONS.PAYMENTS.READ,
                PERMISSIONS.PAYMENTS.VERIFY,
                PERMISSIONS.STUDENTS.READ,
            ];
            const accA = buildTestSchoolUser('SCHOOL_ACCOUNTANT', {
                id: 'pc-user-a',
                permissions: creatorPerms,
            });
            const accB = buildTestSchoolUser('SCHOOL_ACCOUNTANT', {
                id: 'pc-user-b',
                permissions: creatorPerms,
            });
            const accTenantB = buildTestSchoolUser('SCHOOL_ACCOUNTANT', {
                id: 'pc-user-t2',
                tenantId: TEST_TENANT_BETA,
                permissions: creatorPerms,
            });
            const harness = createControlledHookHarness(accA);
            harness.mount(<PaymentCreationProbe />);

            await waitFor(() => {
                expect(balancesQueue).toHaveLength(1);
            });
            balancesQueue[0].resolve({
                status: 200,
                data: buildStudentBalancesListPayload('stu-alpha-1', 4200, TEST_TENANT_ALPHA),
            });
            await waitFor(() => {
                expect(screen.getByTestId('pc-options')).toHaveTextContent('stu-alpha-1');
            });

            // Select student and resolve full balance + fee assignments
            await user.click(screen.getByRole('button', { name: 'Select First Student' }));
            await waitFor(() => {
                expect(studentPaymentsQueue).toHaveLength(1);
            });
            studentPaymentsQueue[0].resolve({
                status: 200,
                data: {
                    studentId: 'stu-alpha-1',
                    balanceSummary: buildStudentBalanceItem('stu-alpha-1', 3800, TEST_TENANT_ALPHA),
                    payments: [],
                    feeAssignments: [
                        {
                            id: 'fee-1',
                            tenantId: TEST_TENANT_ALPHA,
                            studentId: 'stu-alpha-1',
                            title: 'Term 1 Tuition',
                            totalAmount: 4800,
                            currency: 'ETB',
                            status: 'PARTIALLY_PAID',
                        },
                    ],
                },
            });
            await waitFor(() => {
                expect(screen.getByTestId('pc-balance')).toHaveTextContent('3800');
                expect(screen.getByTestId('pc-fees')).toHaveTextContent('1');
            });

            // Submit a payment under User A
            await user.click(screen.getByRole('button', { name: 'Submit Payment' }));
            await waitFor(() => {
                expect(createPaymentQueue).toHaveLength(1);
            });
            createPaymentQueue[0].resolve({
                status: 201,
                data: {
                    payment: {
                        ...buildPaymentPayload(
                            'created-pay-a',
                            500,
                            TEST_TENANT_ALPHA,
                            'PENDING_VERIFICATION'
                        ),
                        studentId: 'stu-alpha-1',
                    },
                },
            });
            await waitFor(() => {
                expect(screen.getByTestId('pc-created-id')).toHaveTextContent('created-pay-a');
            });

            // Switch User A -> User B in same tenant -> search options, selection, balance, fees, and createdPayment clear immediately!
            harness.transition(accB);
            expect(screen.getByTestId('pc-options')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-selected-id')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-balance')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-fees')).toHaveTextContent('0');
            expect(screen.getByTestId('pc-created-id')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-searching')).toHaveTextContent('true');

            await waitFor(() => {
                expect(balancesQueue).toHaveLength(2);
            });

            // Even with preloadedStudents from Tenant A passed as props:
            // revoking payments.read blocks preloaded financial options immediately
            const preloadedAlpha = [buildStudentBalanceItem('stu-pre-a', 2500, TEST_TENANT_ALPHA)];
            harness.transition(
                {
                    ...accB,
                    permissions: [PERMISSIONS.PAYMENTS.CREATE, PERMISSIONS.STUDENTS.READ],
                },
                undefined,
                <PaymentCreationProbe preloadedStudents={preloadedAlpha} />
            );
            expect(screen.getByTestId('pc-options')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-balance')).toHaveTextContent('NONE');

            // Tenant B switch rejects Tenant A preloadedStudents cleanly
            harness.transition(
                accTenantB,
                { tenantId: TEST_TENANT_BETA },
                <PaymentCreationProbe preloadedStudents={preloadedAlpha} />
            );
            expect(screen.getByTestId('pc-options')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-selected-id')).toHaveTextContent('NONE');

            // Stale search response from User B in Tenant Alpha resolves after Tenant B transition -> must NOT leak
            balancesQueue[1].resolve({
                status: 200,
                data: buildStudentBalancesListPayload('stu-stale-alpha', 777, TEST_TENANT_ALPHA),
            });
            await Promise.resolve();
            await Promise.resolve();
            expect(screen.getByTestId('pc-options')).toHaveTextContent('NONE');

            // Logout clears session, loading, and data
            harness.transition(null);
            expect(screen.getByTestId('pc-session')).toHaveTextContent('false');
            expect(screen.getByTestId('pc-options')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-searching')).toHaveTextContent('false');
            expect(screen.getByTestId('pc-balance-loading')).toHaveTextContent('false');
        });

        it('immediately hides cached selectedStudentPreview and balance data when read permissions are revoked while preserving payments.create', async () => {
            const user = userEvent.setup();
            const getSpy = vi.spyOn(apiClient, 'get');
            const balancesQueue: Deferred<TestHttpResponse>[] = [];
            const studentPaymentsQueue: Deferred<TestHttpResponse>[] = [];
            const createPaymentQueue: Deferred<TestHttpResponse>[] = [];

            const api = installApiTestBoundary(async (req) => {
                if (req.method === 'GET' && req.url === API_ENDPOINTS.FINANCE.BALANCES) {
                    const d = createDeferred<TestHttpResponse>();
                    balancesQueue.push(d);
                    return d.promise;
                }
                if (req.method === 'GET' && req.url.endsWith('/payments')) {
                    const d = createDeferred<TestHttpResponse>();
                    studentPaymentsQueue.push(d);
                    return d.promise;
                }
                if (req.method === 'POST' && req.url === API_ENDPOINTS.FINANCE.PAYMENTS) {
                    const d = createDeferred<TestHttpResponse>();
                    createPaymentQueue.push(d);
                    return d.promise;
                }
                return { status: 404 };
            });
            restoreApi = api.restore;

            const accFull = buildTestSchoolUser('SCHOOL_ACCOUNTANT', {
                id: 'pc-preview-user',
                permissions: [
                    PERMISSIONS.PAYMENTS.CREATE,
                    PERMISSIONS.PAYMENTS.READ,
                    PERMISSIONS.STUDENTS.READ,
                ],
            });

            const harness = createControlledHookHarness(accFull);
            harness.mount(<PaymentCreationProbe />);

            await waitFor(() => {
                expect(balancesQueue).toHaveLength(1);
            });
            balancesQueue[0].resolve({
                status: 200,
                data: buildStudentBalancesListPayload('stu-alpha-1', 4200, TEST_TENANT_ALPHA),
            });
            await waitFor(() => {
                expect(screen.getByTestId('pc-options')).toHaveTextContent('stu-alpha-1');
            });

            await user.click(screen.getByRole('button', { name: 'Select First Student' }));
            await waitFor(() => {
                expect(studentPaymentsQueue).toHaveLength(1);
            });
            studentPaymentsQueue[0].resolve({
                status: 200,
                data: {
                    studentId: 'stu-alpha-1',
                    balanceSummary: buildStudentBalanceItem('stu-alpha-1', 3800, TEST_TENANT_ALPHA),
                    payments: [],
                    feeAssignments: [
                        {
                            id: 'fee-1',
                            tenantId: TEST_TENANT_ALPHA,
                            studentId: 'stu-alpha-1',
                            title: 'Term 1 Tuition',
                            totalAmount: 4800,
                            currency: 'ETB',
                            status: 'PARTIALLY_PAID',
                        },
                    ],
                },
            });

            await waitFor(() => {
                expect(screen.getByTestId('pc-balance')).toHaveTextContent('3800');
                expect(screen.getByTestId('pc-fees')).toHaveTextContent('1');
            });
            expect(screen.getByTestId('pc-preview')).toHaveTextContent(
                'Dawit stu-alpha-1 (stu-alpha-1@school.test)'
            );

            const getCountBeforeRevoke = getSpy.mock.calls.length;

            // Revoke both payments.read and students.read while retaining payments.create
            harness.transition({
                ...accFull,
                permissions: [PERMISSIONS.PAYMENTS.CREATE],
            });

            // Cached preview, balance, fees, and student options must clear synchronously
            expect(screen.getByTestId('pc-preview')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-balance')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-fees')).toHaveTextContent('0');
            expect(screen.getByTestId('pc-options')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-searching')).toHaveTextContent('false');
            expect(screen.getByTestId('pc-balance-loading')).toHaveTextContent('false');
            expect(screen.getByTestId('pc-can-read-balances')).toHaveTextContent('false');
            expect(screen.getByTestId('pc-can-read-students')).toHaveTextContent('false');

            // Authorized payment creation capability stays intact and no unauthorized GET is issued
            expect(screen.getByTestId('pc-can-create')).toHaveTextContent('true');
            expect(screen.getByTestId('pc-session')).toHaveTextContent('true');
            expect(getSpy.mock.calls.length).toBe(getCountBeforeRevoke);

            // Submit payment with create-only permission -> POST /finance/payments succeeds while preview/balance stay hidden
            await user.click(screen.getByRole('button', { name: 'Submit Payment' }));
            await waitFor(() => {
                expect(createPaymentQueue).toHaveLength(1);
            });
            createPaymentQueue[0].resolve({
                status: 201,
                data: {
                    payment: {
                        ...buildPaymentPayload(
                            'created-pay-create-only',
                            500,
                            TEST_TENANT_ALPHA,
                            'PENDING_VERIFICATION'
                        ),
                        studentId: 'stu-alpha-1',
                    },
                    balanceSummary: buildStudentBalanceItem('stu-alpha-1', 3300, TEST_TENANT_ALPHA),
                },
            });

            await waitFor(() => {
                expect(screen.getByTestId('pc-created-id')).toHaveTextContent(
                    'created-pay-create-only'
                );
            });
            expect(screen.getByTestId('pc-preview')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-balance')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-fees')).toHaveTextContent('0');
            expect(screen.getByTestId('pc-options')).toHaveTextContent('NONE');
            expect(getSpy.mock.calls.length).toBe(getCountBeforeRevoke);
        });

        it('clears cached selectedStudentPreview when either payments.read or students.read is individually revoked', async () => {
            const user = userEvent.setup();
            const getSpy = vi.spyOn(apiClient, 'get');
            const balancesQueue: Deferred<TestHttpResponse>[] = [];

            const api = installApiTestBoundary(async (req) => {
                if (req.method === 'GET' && req.url === API_ENDPOINTS.FINANCE.BALANCES) {
                    const d = createDeferred<TestHttpResponse>();
                    balancesQueue.push(d);
                    return d.promise;
                }
                return { status: 404 };
            });
            restoreApi = api.restore;

            const accFull = buildTestSchoolUser('SCHOOL_ACCOUNTANT', {
                id: 'pc-single-revoke',
                permissions: [
                    PERMISSIONS.PAYMENTS.CREATE,
                    PERMISSIONS.PAYMENTS.READ,
                    PERMISSIONS.STUDENTS.READ,
                ],
            });

            const harness = createControlledHookHarness(accFull);
            harness.mount(<PaymentCreationProbe />);

            await waitFor(() => {
                expect(balancesQueue).toHaveLength(1);
            });
            balancesQueue[0].resolve({
                status: 200,
                data: buildStudentBalancesListPayload('stu-alpha-1', 4200, TEST_TENANT_ALPHA),
            });
            await waitFor(() => {
                expect(screen.getByTestId('pc-options')).toHaveTextContent('stu-alpha-1');
            });

            await user.click(screen.getByRole('button', { name: 'Select First Student' }));
            expect(screen.getByTestId('pc-preview')).toHaveTextContent(
                'Dawit stu-alpha-1 (stu-alpha-1@school.test)'
            );

            // 1. Revoke payments.read alone -> finance-cached preview clears immediately
            harness.transition({
                ...accFull,
                permissions: [PERMISSIONS.PAYMENTS.CREATE, PERMISSIONS.STUDENTS.READ],
            });
            expect(screen.getByTestId('pc-preview')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-balance')).toHaveTextContent('NONE');

            // 2. Restore full permissions, re-select, then revoke students.read alone -> preview clears immediately with zero GETs
            harness.transition(accFull);
            await waitFor(() => {
                expect(balancesQueue).toHaveLength(2);
            });
            balancesQueue[1].resolve({
                status: 200,
                data: buildStudentBalancesListPayload('stu-alpha-1', 4200, TEST_TENANT_ALPHA),
            });
            await waitFor(() => {
                expect(screen.getByTestId('pc-options')).toHaveTextContent('stu-alpha-1');
            });
            await user.click(screen.getByRole('button', { name: 'Select First Student' }));
            expect(screen.getByTestId('pc-preview')).toHaveTextContent(
                'Dawit stu-alpha-1 (stu-alpha-1@school.test)'
            );

            const countBeforeStudentsRevoke = getSpy.mock.calls.length;
            harness.transition({
                ...accFull,
                permissions: [PERMISSIONS.PAYMENTS.CREATE, PERMISSIONS.PAYMENTS.READ],
            });
            expect(screen.getByTestId('pc-preview')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-balance')).toHaveTextContent('NONE');
            expect(screen.getByTestId('pc-options')).toHaveTextContent('NONE');
            expect(getSpy.mock.calls.length).toBe(countBeforeStudentsRevoke);
        });
    });
});
