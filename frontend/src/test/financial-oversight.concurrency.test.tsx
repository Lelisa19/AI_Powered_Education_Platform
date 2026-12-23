import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../app/providers/AuthProvider';
import { TenantProvider } from '../app/providers/TenantProvider';
import { useSchoolAdminFinancialOversight } from '../modules/school-admin/hooks/useSchoolAdminFinancialOversight';
import { apiClient } from '../services/api/api-client';
import { API_ENDPOINTS } from '../services/api/api-endpoints';
import * as tenantService from '../services/api/tenant-service';
import {
    TEST_TENANT_ALPHA,
    buildTestSchoolUser,
    configureTestUrl,
    installApiTestBoundary,
    resetTestUrl,
} from './http-test-boundary';

type TestHttpResponse = Awaited<ReturnType<Parameters<typeof installApiTestBoundary>[0]>>;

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

function buildSummaryPayload(totalCollectedVerified: number, tenantId = TEST_TENANT_ALPHA) {
    return {
        tenantId,
        currency: 'ETB',
        totalCollectedVerified,
        totalPendingVerification: 2500,
        totalOutstandingBalances: 10000,
        pendingPaymentCount: 1,
        verifiedPaymentCount: 4,
        rejectedPaymentCount: 0,
        studentCountWithOutstandingBalance: 2,
        collectionsByMethod: {
            TELEBIRR: totalCollectedVerified,
            CBE_BIRR: 0,
            PAGUME: 0,
            CASH: 0,
            BANK_TRANSFER: 0,
        },
    };
}

function buildPaymentListPayload(
    id: string,
    amount: number,
    page = 1,
    total = 40,
    tenantId = TEST_TENANT_ALPHA
) {
    return {
        payments: [
            {
                id,
                tenantId,
                studentId: `student-${id}`,
                student: {
                    id: `student-${id}`,
                    firstName: 'Abebe',
                    lastName: 'Kebede',
                    email: `${id}@alpha.school.test`,
                    studentCode: `STU-${id}`,
                },
                amount,
                currency: 'ETB',
                paymentMethod: 'TELEBIRR',
                status: 'VERIFIED',
                paymentDate: '2026-03-01',
                submittedAt: '2026-03-01T08:00:00Z',
                receipt: null,
                verification: null,
            },
        ],
        pagination: {
            page,
            limit: 20,
            total,
            totalPages: Math.max(1, Math.ceil(total / 20)),
        },
    };
}

function FinancialOversightProbe() {
    const {
        summary,
        isSummaryLoading,
        summaryError,
        payments,
        pagination,
        isPaymentsLoading,
        paymentsError,
        query,
        setPage,
        setSearch,
        setStatusFilter,
        canReadReports,
        canReadPayments,
        reload,
    } = useSchoolAdminFinancialOversight();

    return (
        <div>
            <span data-testid="can-read-reports">{String(canReadReports)}</span>
            <span data-testid="can-read-payments">{String(canReadPayments)}</span>
            <span data-testid="summary-loading">{String(isSummaryLoading)}</span>
            <span data-testid="summary-error">{summaryError ?? 'NONE'}</span>
            <span data-testid="summary-total">
                {summary ? String(summary.totalCollectedVerified) : 'NONE'}
            </span>
            <span data-testid="payments-loading">{String(isPaymentsLoading)}</span>
            <span data-testid="payments-error">{paymentsError ?? 'NONE'}</span>
            <span data-testid="payments-ids">
                {payments.length > 0 ? payments.map((p) => p.id).join(',') : 'NONE'}
            </span>
            <span data-testid="payments-page">
                {pagination ? String(pagination.page) : 'NONE'}
            </span>
            <span data-testid="query-page">{String(query.page)}</span>
            <span data-testid="query-status">{query.status}</span>
            <button type="button" onClick={() => setPage(2)}>
                Go Page 2
            </button>
            <button type="button" onClick={() => setPage(3)}>
                Go Page 3
            </button>
            <button type="button" onClick={() => setStatusFilter('VERIFIED')}>
                Filter Verified
            </button>
            <button type="button" onClick={() => setSearch('Abebe')}>
                Search Abebe
            </button>
            <button type="button" onClick={() => reload()}>
                Reload Oversight
            </button>
        </div>
    );
}

function renderFinancialOversightProbe() {
    return render(
        <TenantProvider>
            <AuthProvider>
                <FinancialOversightProbe />
            </AuthProvider>
        </TenantProvider>
    );
}

describe('useSchoolAdminFinancialOversight stream concurrency isolation (ISOL-01)', () => {
    let restoreApi: (() => void) | null = null;

    beforeEach(() => {
        vi.stubEnv('VITE_ENABLE_SCHOOL_DEV_AUTH', 'false');
        vi.stubEnv('VITE_ENABLE_PLATFORM_ADMIN_DEV_AUTH', 'false');
        configureTestUrl('https://alpha.school.test/admin/finance');
        vi.spyOn(tenantService, 'verifyDomain').mockResolvedValue({
            isValid: true,
            tenantId: TEST_TENANT_ALPHA,
            schoolName: 'Alpha Test School',
        });
    });

    afterEach(() => {
        restoreApi?.();
        restoreApi = null;
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
        window.sessionStorage.clear();
        resetTestUrl();
    });

    function setupDeferredFinanceBoundary() {
        const schoolAdmin = buildTestSchoolUser('SCHOOL_ADMIN');
        const getSpy = vi.spyOn(apiClient, 'get');
        const summaryQueue: Deferred<TestHttpResponse>[] = [];
        const paymentsQueue: Deferred<TestHttpResponse>[] = [];

        const api = installApiTestBoundary(async (req) => {
            if (req.method === 'GET' && req.url === API_ENDPOINTS.AUTH.ME) {
                return { status: 200, data: schoolAdmin };
            }

            if (req.method === 'GET' && req.url === API_ENDPOINTS.FINANCE.REPORTS_SUMMARY) {
                const deferred = createDeferred<TestHttpResponse>();
                summaryQueue.push(deferred);
                return deferred.promise;
            }

            if (req.method === 'GET' && req.url === API_ENDPOINTS.FINANCE.PAYMENTS) {
                const deferred = createDeferred<TestHttpResponse>();
                paymentsQueue.push(deferred);
                return deferred.promise;
            }

            return { status: 404, data: { message: 'Unexpected endpoint' } };
        });

        restoreApi = api.restore;
        return { summaryQueue, paymentsQueue, getSpy };
    }

    it('Test A: concurrent initial loading retains both summary and payments when payments resolves before summary', async () => {
        const { summaryQueue, paymentsQueue } = setupDeferredFinanceBoundary();

        renderFinancialOversightProbe();

        await waitFor(() => {
            expect(summaryQueue).toHaveLength(1);
            expect(paymentsQueue).toHaveLength(1);
        });

        expect(screen.getByTestId('can-read-reports')).toHaveTextContent('true');
        expect(screen.getByTestId('can-read-payments')).toHaveTextContent('true');
        expect(screen.getByTestId('summary-loading')).toHaveTextContent('true');
        expect(screen.getByTestId('payments-loading')).toHaveTextContent('true');

        // Resolve payment list BEFORE financial summary
        paymentsQueue[0].resolve({
            status: 200,
            data: buildPaymentListPayload('pay-initial', 500, 1),
        });

        await waitFor(() => {
            expect(screen.getByTestId('payments-loading')).toHaveTextContent('false');
        });
        expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-initial');
        expect(screen.getByTestId('summary-loading')).toHaveTextContent('true');

        // Resolve financial summary AFTER payment list already completed
        summaryQueue[0].resolve({
            status: 200,
            data: buildSummaryPayload(15000),
        });

        await waitFor(() => {
            expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
        });

        expect(screen.getByTestId('summary-total')).toHaveTextContent('15000');
        expect(screen.getByTestId('summary-error')).toHaveTextContent('NONE');
        expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-initial');
        expect(screen.getByTestId('payments-error')).toHaveTextContent('NONE');
    });

    it('Test B: payment pagination and filter changes while initial summary is pending do not discard summary response', async () => {
        const user = userEvent.setup();
        const { summaryQueue, paymentsQueue, getSpy } = setupDeferredFinanceBoundary();

        renderFinancialOversightProbe();

        await waitFor(() => {
            expect(summaryQueue).toHaveLength(1);
            expect(paymentsQueue).toHaveLength(1);
        });

        // Resolve initial page 1 payments while initial summary stays in flight
        paymentsQueue[0].resolve({
            status: 200,
            data: buildPaymentListPayload('pay-page-1', 400, 1),
        });

        await waitFor(() => {
            expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-page-1');
        });
        expect(screen.getByTestId('summary-loading')).toHaveTextContent('true');

        // Trigger payment pagination & filter updates while summary is STILL pending
        await user.click(screen.getByRole('button', { name: 'Go Page 2' }));
        await waitFor(() => {
            expect(paymentsQueue).toHaveLength(2);
        });

        await user.click(screen.getByRole('button', { name: 'Filter Verified' }));
        await waitFor(() => {
            expect(paymentsQueue).toHaveLength(3);
        });

        expect(summaryQueue).toHaveLength(1);
        const summaryCalls = getSpy.mock.calls.filter(
            ([url]) => url === API_ENDPOINTS.FINANCE.REPORTS_SUMMARY
        );
        expect(summaryCalls).toHaveLength(1);
        expect(summaryCalls[0]?.[1]?.signal?.aborted).toBe(false);

        // Resolve the filtered payment request before the original summary finishes
        paymentsQueue[2].resolve({
            status: 200,
            data: buildPaymentListPayload('pay-verified-filtered', 750, 1),
        });

        await waitFor(() => {
            expect(screen.getByTestId('payments-loading')).toHaveTextContent('false');
        });
        expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-verified-filtered');
        expect(screen.getByTestId('summary-loading')).toHaveTextContent('true');

        // Now resolve the original summary request; it must NOT be discarded
        summaryQueue[0].resolve({
            status: 200,
            data: buildSummaryPayload(24500),
        });

        await waitFor(() => {
            expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
        });
        expect(screen.getByTestId('summary-total')).toHaveTextContent('24500');
        expect(screen.getByTestId('summary-error')).toHaveTextContent('NONE');
        expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-verified-filtered');
    });

    it('Test C: independent summary invalidation prevents stale summary A from overwriting newer summary B and stays unaffected by payments', async () => {
        const user = userEvent.setup();
        const { summaryQueue, paymentsQueue } = setupDeferredFinanceBoundary();

        renderFinancialOversightProbe();

        await waitFor(() => {
            expect(summaryQueue).toHaveLength(1);
            expect(paymentsQueue).toHaveLength(1);
        });

        paymentsQueue[0].resolve({
            status: 200,
            data: buildPaymentListPayload('pay-initial', 500, 1),
        });
        await waitFor(() => {
            expect(screen.getByTestId('payments-loading')).toHaveTextContent('false');
        });

        // Summary A (summaryQueue[0]) is still pending; trigger reload() for Summary B
        await user.click(screen.getByRole('button', { name: 'Reload Oversight' }));

        await waitFor(() => {
            expect(summaryQueue).toHaveLength(2);
            expect(paymentsQueue).toHaveLength(2);
        });

        // Trigger another payment search request AFTER Summary B started (paymentsQueue[2])
        paymentsQueue[1].resolve({
            status: 200,
            data: buildPaymentListPayload('pay-reloaded', 600, 1),
        });
        await user.click(screen.getByRole('button', { name: 'Search Abebe' }));
        await waitFor(() => {
            expect(paymentsQueue).toHaveLength(3);
        });
        paymentsQueue[2].resolve({
            status: 200,
            data: buildPaymentListPayload('pay-searched', 900, 1),
        });

        await waitFor(() => {
            expect(screen.getByTestId('payments-loading')).toHaveTextContent('false');
        });
        expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-searched');

        // Summary B must still be valid and populate when it resolves BEFORE Summary A
        summaryQueue[1].resolve({
            status: 200,
            data: buildSummaryPayload(32000),
        });

        await waitFor(() => {
            expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
        });
        expect(screen.getByTestId('summary-total')).toHaveTextContent('32000');

        // Stale Summary A now resolves late; summaryVersionRef must reject overwriting Summary B
        summaryQueue[0].resolve({
            status: 200,
            data: buildSummaryPayload(11111),
        });

        // Give microtasks a tick to settle
        await Promise.resolve();
        await Promise.resolve();

        expect(screen.getByTestId('summary-total')).toHaveTextContent('32000');
        expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
        expect(screen.getByTestId('summary-error')).toHaveTextContent('NONE');
    });

    it('Test D: independent payment invalidation prevents stale payment A from overwriting newer payment B and stays unaffected by summary reloads', async () => {
        const user = userEvent.setup();
        const { summaryQueue, paymentsQueue } = setupDeferredFinanceBoundary();

        renderFinancialOversightProbe();

        await waitFor(() => {
            expect(summaryQueue).toHaveLength(1);
            expect(paymentsQueue).toHaveLength(1);
        });

        summaryQueue[0].resolve({
            status: 200,
            data: buildSummaryPayload(10000),
        });
        await waitFor(() => {
            expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
        });

        // Payment A (page 1, paymentsQueue[0]) is still pending; change page to 2 -> Payment B
        await user.click(screen.getByRole('button', { name: 'Go Page 2' }));
        await waitFor(() => {
            expect(paymentsQueue).toHaveLength(2);
        });

        // Resolve Payment B BEFORE Payment A
        paymentsQueue[1].resolve({
            status: 200,
            data: buildPaymentListPayload('pay-page-2', 2200, 2),
        });

        await waitFor(() => {
            expect(screen.getByTestId('payments-loading')).toHaveTextContent('false');
        });
        expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-page-2');
        expect(screen.getByTestId('payments-page')).toHaveTextContent('2');

        // Late resolution of stale Payment A must NOT overwrite Payment B
        paymentsQueue[0].resolve({
            status: 200,
            data: buildPaymentListPayload('pay-stale-page-1', 100, 1),
        });

        await Promise.resolve();
        await Promise.resolve();

        expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-page-2');
        expect(screen.getByTestId('payments-page')).toHaveTextContent('2');

        // Trigger reload() (new summary request alongside payment request) and verify
        // summary completing or failing cannot invalidate the in-flight payment request
        await user.click(screen.getByRole('button', { name: 'Reload Oversight' }));
        await waitFor(() => {
            expect(summaryQueue).toHaveLength(2);
            expect(paymentsQueue).toHaveLength(3);
        });

        // Resolve new summary first while paymentsQueue[2] is still pending
        summaryQueue[1].resolve({
            status: 200,
            data: buildSummaryPayload(45000),
        });
        await waitFor(() => {
            expect(screen.getByTestId('summary-loading')).toHaveTextContent('false');
        });
        expect(screen.getByTestId('summary-total')).toHaveTextContent('45000');
        expect(screen.getByTestId('payments-loading')).toHaveTextContent('true');

        // Now resolve paymentsQueue[2]; it must NOT have been invalidated by summary completion
        paymentsQueue[2].resolve({
            status: 200,
            data: buildPaymentListPayload('pay-page-2-reloaded', 3300, 2),
        });
        await waitFor(() => {
            expect(screen.getByTestId('payments-loading')).toHaveTextContent('false');
        });
        expect(screen.getByTestId('payments-ids')).toHaveTextContent('pay-page-2-reloaded');
        expect(screen.getByTestId('payments-error')).toHaveTextContent('NONE');
    });
});
