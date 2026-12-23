import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { usePermissions } from '../../../hooks/usePermissions';
import { ApiError } from '../../../services/api/api-error';
import {
    formatFinanceOperationError,
    getFinancialReportSummary,
    isFinanceBackendUnavailableError,
    listPayments,
} from '../services/accountant-service';
import type { FinancialReportSummary, PaymentRecord } from '../types/accountant.types';
import {
    deriveFinanceOwnerKey,
    deriveSchoolFinanceIdentity,
    shouldCommitScopedFinanceResponse,
} from '../utils/finance-owner-scope';

export interface AccountantDashboardState {
    // Report Summary Metrics
    summary: FinancialReportSummary | null;
    isSummaryLoading: boolean;
    summaryError: string | null;
    isSummaryBackendUnavailable: boolean;

    // Recent Payment Activity
    recentPayments: PaymentRecord[];
    isPaymentsLoading: boolean;
    paymentsError: string | null;
    isPaymentsBackendUnavailable: boolean;

    // Permissions
    canReadPayments: boolean;
    canVerifyPayments: boolean;
    canReadStudents: boolean;
    canReadReports: boolean;

    // Action
    reload: () => void;
}

interface DashboardSummaryState {
    ownerKey: string | null;
    requestKey: string | null;
    summary: FinancialReportSummary | null;
    error: string | null;
    isBackendUnavailable: boolean;
}

interface DashboardPaymentsState {
    ownerKey: string | null;
    requestKey: string | null;
    recentPayments: PaymentRecord[];
    error: string | null;
    isBackendUnavailable: boolean;
}

export function useAccountantDashboard(): AccountantDashboardState {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();
    const { hasPermission } = usePermissions();

    const canReadPayments = hasPermission(PERMISSIONS.PAYMENTS.READ);
    const canVerifyPayments = hasPermission(PERMISSIONS.PAYMENTS.VERIFY);
    const canReadStudents = hasPermission(PERMISSIONS.STUDENTS.READ);
    const canReadReports = hasPermission(PERMISSIONS.REPORTS.READ);

    const identity = useMemo(
        () => deriveSchoolFinanceIdentity(user, tenantId, classification),
        [classification, tenantId, user]
    );
    const summaryOwnerKey = deriveFinanceOwnerKey(
        identity,
        canReadReports,
        PERMISSIONS.REPORTS.READ
    );
    const paymentsOwnerKey = deriveFinanceOwnerKey(
        identity,
        canReadPayments,
        PERMISSIONS.PAYMENTS.READ
    );

    const [summaryState, setSummaryState] = useState<DashboardSummaryState>({
        ownerKey: null,
        requestKey: null,
        summary: null,
        error: null,
        isBackendUnavailable: false,
    });
    const [paymentsState, setPaymentsState] = useState<DashboardPaymentsState>({
        ownerKey: null,
        requestKey: null,
        recentPayments: [],
        error: null,
        isBackendUnavailable: false,
    });

    const [reloadCounter, setReloadCounter] = useState<number>(0);
    const activeSummaryOwnerRef = useRef<string | null>(summaryOwnerKey);
    const activePaymentsOwnerRef = useRef<string | null>(paymentsOwnerKey);
    const summaryVersionRef = useRef<number>(0);
    const paymentsVersionRef = useRef<number>(0);

    const summaryRequestKey = summaryOwnerKey ? `${summaryOwnerKey}|${reloadCounter}` : null;
    const paymentsRequestKey = paymentsOwnerKey ? `${paymentsOwnerKey}|${reloadCounter}` : null;

    const isSummaryLoading = Boolean(
        summaryRequestKey && summaryState.requestKey !== summaryRequestKey
    );
    const isPaymentsLoading = Boolean(
        paymentsRequestKey && paymentsState.requestKey !== paymentsRequestKey
    );

    const reload = useCallback(() => {
        setReloadCounter((prev) => prev + 1);
    }, []);

    useEffect(() => {
        activeSummaryOwnerRef.current = summaryOwnerKey;
        return () => {
            summaryVersionRef.current += 1;
        };
    }, [summaryOwnerKey]);

    useEffect(() => {
        activePaymentsOwnerRef.current = paymentsOwnerKey;
        return () => {
            paymentsVersionRef.current += 1;
        };
    }, [paymentsOwnerKey]);

    // 1. Fetch Financial Report Summary (if permitted)
    useEffect(() => {
        const currentVersion = ++summaryVersionRef.current;
        if (!identity || !user || !summaryOwnerKey || !summaryRequestKey) {
            return;
        }

        const capturedOwner = summaryOwnerKey;
        const abortController = new AbortController();

        getFinancialReportSummary(identity.tenantId, user, abortController.signal)
            .then((data) => {
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeSummaryOwnerRef.current,
                        capturedOwner,
                        summaryVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setSummaryState({
                    ownerKey: capturedOwner,
                    requestKey: summaryRequestKey,
                    summary: data,
                    error: null,
                    isBackendUnavailable: false,
                });
            })
            .catch((error: unknown) => {
                if (error instanceof ApiError && error.isCancellation) return;
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeSummaryOwnerRef.current,
                        capturedOwner,
                        summaryVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                const backendUnavailable = isFinanceBackendUnavailableError(error);
                setSummaryState({
                    ownerKey: capturedOwner,
                    requestKey: summaryRequestKey,
                    summary: null,
                    isBackendUnavailable: backendUnavailable,
                    error: backendUnavailable
                        ? 'Financial summary endpoint (/finance/reports/summary) is not yet active on the backend.'
                        : formatFinanceOperationError(
                              error,
                              'Unable to load financial report summary.'
                          ),
                });
            });

        return () => {
            abortController.abort();
        };
    }, [identity, user, summaryOwnerKey, summaryRequestKey]);

    // 2. Fetch Recent Payments (if permitted)
    useEffect(() => {
        const currentVersion = ++paymentsVersionRef.current;
        if (!identity || !user || !paymentsOwnerKey || !paymentsRequestKey) {
            return;
        }

        const capturedOwner = paymentsOwnerKey;
        const abortController = new AbortController();

        listPayments({ limit: 5 }, identity.tenantId, user, abortController.signal)
            .then((data) => {
                if (
                    !shouldCommitScopedFinanceResponse(
                        activePaymentsOwnerRef.current,
                        capturedOwner,
                        paymentsVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setPaymentsState({
                    ownerKey: capturedOwner,
                    requestKey: paymentsRequestKey,
                    recentPayments: data.items,
                    error: null,
                    isBackendUnavailable: false,
                });
            })
            .catch((error: unknown) => {
                if (error instanceof ApiError && error.isCancellation) return;
                if (
                    !shouldCommitScopedFinanceResponse(
                        activePaymentsOwnerRef.current,
                        capturedOwner,
                        paymentsVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                const backendUnavailable = isFinanceBackendUnavailableError(error);
                setPaymentsState({
                    ownerKey: capturedOwner,
                    requestKey: paymentsRequestKey,
                    recentPayments: [],
                    isBackendUnavailable: backendUnavailable,
                    error: backendUnavailable
                        ? 'Payments endpoint (/finance/payments) is not yet active on the backend.'
                        : formatFinanceOperationError(
                              error,
                              'Unable to load recent payment transactions.'
                          ),
                });
            });

        return () => {
            abortController.abort();
        };
    }, [identity, user, paymentsOwnerKey, paymentsRequestKey]);

    const isSummaryOwned =
        Boolean(summaryOwnerKey) && summaryState.ownerKey === summaryOwnerKey;
    const isPaymentsOwned =
        Boolean(paymentsOwnerKey) && paymentsState.ownerKey === paymentsOwnerKey;

    return {
        summary: isSummaryOwned ? summaryState.summary : null,
        isSummaryLoading,
        summaryError: isSummaryOwned ? summaryState.error : null,
        isSummaryBackendUnavailable: isSummaryOwned ? summaryState.isBackendUnavailable : false,
        recentPayments: isPaymentsOwned ? paymentsState.recentPayments : [],
        isPaymentsLoading,
        paymentsError: isPaymentsOwned ? paymentsState.error : null,
        isPaymentsBackendUnavailable: isPaymentsOwned ? paymentsState.isBackendUnavailable : false,
        canReadPayments,
        canVerifyPayments,
        canReadStudents,
        canReadReports,
        reload,
    };
}
