import React from 'react';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import {
    FeeAssignmentStatusBadge,
    PaymentStatusBadge,
} from '../../accountants/components/PaymentStatusBadge';
import { CatalogPaginationBar } from '../../programs-courses/components/CatalogBadgesAndPagination';
import { StudentAsyncSection } from '../components/StudentAsyncSection';
import {
    type StudentPaymentMethodFilter,
    type StudentPaymentStatusFilter,
    useStudentFinance,
} from '../hooks/useStudentFinance';
import {
    STUDENT_FINANCIAL_PAYMENT_METHODS,
    STUDENT_FINANCIAL_PAYMENT_STATUSES,
    formatPaymentMethodLabel,
    formatPaymentStatusLabel,
    formatStudentCalendarDateDisplay,
    formatStudentFeeCategoryLabel,
    formatStudentMinorCurrency,
    formatStudentTimestampDisplay,
    getStudentPaymentStatusNotice,
} from '../schemas/student-portal-schema';

export const StudentFinancePage: React.FC = () => {
    const {
        overview,
        isOverviewLoading,
        overviewError,
        payments,
        pagination,
        isPaymentsLoading,
        paymentsError,
        statusFilter,
        setStatusFilter,
        paymentMethodFilter,
        setPaymentMethodFilter,
        filterValidationError,
        hasActiveFilters,
        setPage,
        resetFilters,
        retryOverview,
        retryPayments,
    } = useStudentFinance();

    const summary = overview?.balanceSummary ?? null;
    const feeObligations = overview?.feeObligations ?? [];

    return (
        <div className="space-y-6">
            <DashboardPageHeader
                title="Financial Overview"
                subtitle="Read-only summary of your assigned school fees, verified vs pending payments, and transaction history"
            />

            {/* Strict Read-Only Accounting & Privacy Policy Banner */}
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-xs text-indigo-950 space-y-1">
                <p className="font-semibold">Read-Only Financial Workspace Policy</p>
                <p>
                    This page displays strictly read-only financial information for your account.
                    Payment creation, receipt handling, and verification decisions are managed by
                    your School Accountant.
                </p>
                <p>
                    Only <span className="font-semibold">Verified</span> payments reduce your
                    outstanding balance; <span className="font-semibold">Pending Verification</span>{' '}
                    and <span className="font-semibold">Rejected</span> submissions never count as
                    credited. Academic enrollment eligibility remains independent of payment status.
                </p>
            </div>

            {/* Section 1: Authoritative Financial Summary & Assigned Fees */}
            <StudentAsyncSection
                isLoading={isOverviewLoading && !overview}
                loadingMessage="Loading your financial overview..."
                error={overviewError?.message ?? null}
                errorKind={overviewError?.kind ?? 'NONE'}
                backendPendingTitle="Student Financial Overview Endpoint Awaiting Backend Implementation"
                backendPendingHint="Expected endpoint: GET /student/finance/overview"
                onRetry={retryOverview}
                isEmpty={!isOverviewLoading && !overviewError && !overview}
                emptyTitle="No financial overview available"
                emptyDescription="Your financial summary could not be retrieved right now."
            >
                {summary && overview && (
                    <div className="space-y-6">
                        {/* Balance Summary Cards */}
                        <section aria-labelledby="student-finance-summary-heading" className="space-y-3">
                            <h2
                                id="student-finance-summary-heading"
                                className="text-sm font-semibold text-gray-900"
                            >
                                Balance Summary ({summary.currency})
                            </h2>

                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                                <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                                    <p className="text-xs font-medium text-gray-500">
                                        Total Assigned Fees
                                    </p>
                                    <p className="mt-1.5 text-lg font-bold text-gray-900">
                                        {formatStudentMinorCurrency(
                                            summary.totalAssignedFeesMinor,
                                            summary.currency
                                        )}
                                    </p>
                                    <p className="mt-1 text-[11px] text-gray-500">
                                        Excludes waived fee items
                                    </p>
                                </div>

                                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 shadow-sm">
                                    <p className="text-xs font-medium text-emerald-800">
                                        Verified Payments
                                    </p>
                                    <p className="mt-1.5 text-lg font-bold text-emerald-800">
                                        {formatStudentMinorCurrency(
                                            summary.totalVerifiedPaymentsMinor,
                                            summary.currency
                                        )}
                                    </p>
                                    <p className="mt-1 text-[11px] text-emerald-700">
                                        Credited toward balance
                                    </p>
                                </div>

                                <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 shadow-sm">
                                    <p className="text-xs font-medium text-amber-800">
                                        Pending Verification
                                    </p>
                                    <p className="mt-1.5 text-lg font-bold text-amber-800">
                                        {formatStudentMinorCurrency(
                                            summary.totalPendingPaymentsMinor,
                                            summary.currency
                                        )}
                                    </p>
                                    <p className="mt-1 text-[11px] text-amber-700">
                                        Not yet credited
                                    </p>
                                </div>

                                <div
                                    className={`rounded-xl border p-4 shadow-sm ${
                                        summary.outstandingBalanceMinor > 0
                                            ? summary.isOverdue
                                                ? 'border-rose-200 bg-rose-50/60'
                                                : 'border-indigo-200 bg-indigo-50/40'
                                            : 'border-emerald-200 bg-white'
                                    }`}
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <p className="text-xs font-medium text-gray-700">
                                            Outstanding Balance
                                        </p>
                                        {summary.isOverdue && (
                                            <span className="inline-flex items-center rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-800">
                                                Overdue
                                            </span>
                                        )}
                                    </div>
                                    <p
                                        className={`mt-1.5 text-lg font-bold ${
                                            summary.outstandingBalanceMinor > 0
                                                ? summary.isOverdue
                                                    ? 'text-rose-800'
                                                    : 'text-indigo-900'
                                                : 'text-emerald-800'
                                        }`}
                                    >
                                        {formatStudentMinorCurrency(
                                            summary.outstandingBalanceMinor,
                                            summary.currency
                                        )}
                                    </p>
                                    <p className="mt-1 text-[11px] text-gray-600">
                                        {summary.nextDueDate
                                            ? `Next due: ${formatStudentCalendarDateDisplay(
                                                  summary.nextDueDate
                                              )}`
                                            : summary.outstandingBalanceMinor === 0
                                              ? 'All assigned balances settled'
                                              : 'No next due date specified'}
                                    </p>
                                </div>

                                <div className="rounded-xl border border-rose-200 bg-white p-4 shadow-sm">
                                    <p className="text-xs font-medium text-rose-700">
                                        Rejected Payments
                                    </p>
                                    <p className="mt-1.5 text-lg font-bold text-rose-800">
                                        {formatStudentMinorCurrency(
                                            summary.totalRejectedPaymentsMinor,
                                            summary.currency
                                        )}
                                    </p>
                                    <p className="mt-1 text-[11px] text-rose-700">Not credited</p>
                                </div>
                            </div>
                        </section>

                        {/* Section 2: Assigned Fees */}
                        <section aria-labelledby="student-assigned-fees-heading" className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                                <h2
                                    id="student-assigned-fees-heading"
                                    className="text-sm font-semibold text-gray-900"
                                >
                                    Assigned Fee Obligations
                                </h2>
                                <span className="text-xs text-gray-500">
                                    {feeObligations.length} obligation(s)
                                </span>
                            </div>

                            {feeObligations.length === 0 ? (
                                <DashboardEmptyState
                                    title="No assigned fees recorded"
                                    description="School fee obligations assigned to your account will appear here."
                                />
                            ) : (
                                <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
                                    <table className="min-w-full divide-y divide-gray-200 text-left text-xs">
                                        <thead className="bg-gray-50 font-semibold text-gray-700">
                                            <tr>
                                                <th scope="col" className="px-4 py-3">
                                                    Fee Title &amp; Category
                                                </th>
                                                <th scope="col" className="px-4 py-3">
                                                    Program / Course / Year
                                                </th>
                                                <th scope="col" className="px-4 py-3">
                                                    Assigned Amount
                                                </th>
                                                <th scope="col" className="px-4 py-3">
                                                    Due Date
                                                </th>
                                                <th scope="col" className="px-4 py-3">
                                                    Partial Payment Policy
                                                </th>
                                                <th scope="col" className="px-4 py-3">
                                                    Status
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-200 bg-white">
                                            {feeObligations.map((fee) => {
                                                const contextParts = [
                                                    fee.programName,
                                                    fee.courseTitle,
                                                    fee.academicYearName,
                                                ].filter((part): part is string =>
                                                    Boolean(part && part.trim())
                                                );

                                                return (
                                                    <tr key={fee.id} className="hover:bg-gray-50/70">
                                                        <td className="px-4 py-3 align-top">
                                                            <p className="font-semibold text-gray-900">
                                                                {fee.title}
                                                            </p>
                                                            <p className="mt-0.5 text-[11px] text-gray-500">
                                                                {formatStudentFeeCategoryLabel(
                                                                    fee.category
                                                                )}
                                                            </p>
                                                            {fee.description && (
                                                                <p className="mt-1 max-w-md whitespace-pre-wrap break-words text-[11px] text-gray-600">
                                                                    {fee.description}
                                                                </p>
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-3 align-top text-gray-700">
                                                            {contextParts.length > 0
                                                                ? contextParts.join(' · ')
                                                                : 'General School Fee'}
                                                        </td>
                                                        <td className="px-4 py-3 align-top font-semibold text-gray-900">
                                                            {formatStudentMinorCurrency(
                                                                fee.totalAmountMinor,
                                                                fee.currency
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-3 align-top text-gray-700">
                                                            {fee.dueDate
                                                                ? formatStudentCalendarDateDisplay(
                                                                      fee.dueDate
                                                                  )
                                                                : 'No due date'}
                                                        </td>
                                                        <td className="px-4 py-3 align-top text-gray-700">
                                                            {fee.allowPartialPayments
                                                                ? 'Partial payments allowed (on/before due date)'
                                                                : 'Full payment required'}
                                                        </td>
                                                        <td className="px-4 py-3 align-top">
                                                            <FeeAssignmentStatusBadge
                                                                status={fee.status}
                                                            />
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </section>
                    </div>
                )}
            </StudentAsyncSection>

            {/* Section 3: Read-Only Payment History */}
            <section aria-labelledby="student-payment-history-heading" className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                        <h2
                            id="student-payment-history-heading"
                            className="text-sm font-semibold text-gray-900"
                        >
                            Payment History
                        </h2>
                        <p className="text-xs text-gray-600">
                            Chronological read-only payment records and verification states for your
                            Student account.
                        </p>
                    </div>
                </div>

                {/* Filters */}
                <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                        <div className="sm:col-span-5">
                            <label
                                htmlFor="student-finance-status-filter"
                                className="block text-xs font-medium text-gray-700"
                            >
                                Payment Status
                            </label>
                            <select
                                id="student-finance-status-filter"
                                value={statusFilter}
                                onChange={(event) =>
                                    setStatusFilter(
                                        event.target.value as StudentPaymentStatusFilter
                                    )
                                }
                                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                            >
                                <option value="ALL">All Statuses</option>
                                {STUDENT_FINANCIAL_PAYMENT_STATUSES.map((statusOption) => (
                                    <option key={statusOption} value={statusOption}>
                                        {formatPaymentStatusLabel(statusOption)}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="sm:col-span-5">
                            <label
                                htmlFor="student-finance-method-filter"
                                className="block text-xs font-medium text-gray-700"
                            >
                                Payment Method
                            </label>
                            <select
                                id="student-finance-method-filter"
                                value={paymentMethodFilter}
                                onChange={(event) =>
                                    setPaymentMethodFilter(
                                        event.target.value as StudentPaymentMethodFilter
                                    )
                                }
                                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                            >
                                <option value="ALL">All Methods</option>
                                {STUDENT_FINANCIAL_PAYMENT_METHODS.map((methodOption) => (
                                    <option key={methodOption} value={methodOption}>
                                        {formatPaymentMethodLabel(methodOption)}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="flex justify-end sm:col-span-2">
                            {(hasActiveFilters || filterValidationError) && (
                                <button
                                    type="button"
                                    onClick={resetFilters}
                                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 sm:w-auto"
                                >
                                    Clear Filters
                                </button>
                            )}
                        </div>
                    </div>

                    {filterValidationError && (
                        <p role="alert" className="mt-2 text-xs font-medium text-red-700">
                            {filterValidationError}
                        </p>
                    )}
                </div>

                <StudentAsyncSection
                    isLoading={isPaymentsLoading && payments.length === 0}
                    loadingMessage="Loading payment history..."
                    error={paymentsError?.message ?? null}
                    errorKind={paymentsError?.kind ?? 'NONE'}
                    backendPendingTitle="Student Payment History Endpoint Awaiting Backend Implementation"
                    backendPendingHint="Expected endpoint: GET /student/finance/payments"
                    onRetry={retryPayments}
                    isEmpty={payments.length === 0 && !hasActiveFilters}
                    emptyTitle="No payment transactions recorded yet"
                    emptyDescription="Your recorded payments and verification statuses will appear here."
                >
                    {payments.length === 0 && hasActiveFilters ? (
                        <div className="space-y-4">
                            <DashboardEmptyState
                                title="No payments match your filters"
                                description="Try selecting a different payment status or payment method."
                            />
                            <div className="flex justify-center">
                                <button
                                    type="button"
                                    onClick={resetFilters}
                                    className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                >
                                    Clear Filters
                                </button>
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
                                <table className="min-w-full divide-y divide-gray-200 text-left text-xs">
                                    <thead className="bg-gray-50 font-semibold text-gray-700">
                                        <tr>
                                            <th scope="col" className="px-4 py-3">
                                                Payment Date &amp; Submitted
                                            </th>
                                            <th scope="col" className="px-4 py-3">
                                                Reference &amp; Fee
                                            </th>
                                            <th scope="col" className="px-4 py-3">
                                                Method
                                            </th>
                                            <th scope="col" className="px-4 py-3">
                                                Amount
                                            </th>
                                            <th scope="col" className="px-4 py-3">
                                                Verification Status
                                            </th>
                                            <th scope="col" className="px-4 py-3">
                                                Receipt Indicator
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-200 bg-white">
                                        {payments.map((payment) => (
                                            <tr key={payment.id} className="hover:bg-gray-50/70">
                                                <td className="px-4 py-3 align-top">
                                                    <p className="font-semibold text-gray-900">
                                                        {formatStudentCalendarDateDisplay(
                                                            payment.paymentDate
                                                        )}
                                                    </p>
                                                    <p className="mt-0.5 text-[11px] text-gray-500">
                                                        Recorded:{' '}
                                                        {formatStudentTimestampDisplay(
                                                            payment.submittedAt
                                                        )}
                                                    </p>
                                                </td>
                                                <td className="px-4 py-3 align-top">
                                                    <p className="font-mono font-medium text-gray-900">
                                                        {payment.transactionReference?.trim() ||
                                                            'Not provided'}
                                                    </p>
                                                    {payment.feeTitle && (
                                                        <p className="mt-0.5 text-[11px] text-gray-600">
                                                            {payment.feeTitle}
                                                        </p>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 align-top">
                                                    <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-800">
                                                        {formatPaymentMethodLabel(
                                                            payment.paymentMethod
                                                        )}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-3 align-top font-semibold text-gray-900">
                                                    {formatStudentMinorCurrency(
                                                        payment.amountMinor,
                                                        payment.currency
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 align-top space-y-1">
                                                    <PaymentStatusBadge status={payment.status} />
                                                    <p className="max-w-xs text-[11px] text-gray-600">
                                                        {getStudentPaymentStatusNotice(
                                                            payment.status
                                                        )}
                                                    </p>
                                                </td>
                                                <td className="px-4 py-3 align-top text-gray-600">
                                                    {payment.hasReceiptAttachment === true
                                                        ? 'Receipt on file'
                                                        : payment.hasReceiptAttachment === false
                                                          ? 'No receipt attached'
                                                          : 'Not indicated'}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            <CatalogPaginationBar
                                pagination={pagination ?? null}
                                isLoading={isPaymentsLoading}
                                itemLabel="payments"
                                onPageChange={setPage}
                            />
                        </div>
                    )}
                </StudentAsyncSection>
            </section>
        </div>
    );
};
