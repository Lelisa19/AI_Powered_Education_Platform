import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
} from '../../accountants/services/accountant-service';
import type {
    FinancialReportSummary,
    PaymentMethod,
    PaymentRecord,
    PaymentStatus,
} from '../../accountants/types/accountant.types';
import {
    deriveFinanceOwnerKey,
    deriveSchoolFinanceIdentity,
    shouldCommitScopedFinanceResponse,
} from '../../accountants/utils/finance-owner-scope';
import type { PaginationMeta } from '../../../types/api.types';

export interface FinancialOversightQuery {
    page: number;
    limit: number;
    search: string;
    status: PaymentStatus | 'ALL';
    paymentMethod: PaymentMethod | 'ALL';
}

export interface SchoolAdminFinancialOversightState {
    // Summary Metrics
    summary: FinancialReportSummary | null;
    isSummaryLoading: boolean;
    summaryError: string | null;
    isSummaryBackendUnavailable: boolean;

    // Payment History Table
    payments: PaymentRecord[];
    pagination: PaginationMeta | null;
    isPaymentsLoading: boolean;
    paymentsError: string | null;
    isPaymentsBackendUnavailable: boolean;

    // Query Controls
    query: FinancialOversightQuery;
    setQuery: React.Dispatch<React.SetStateAction<FinancialOversightQuery>>;
    setPage: (page: number) => void;
    setSearch: (search: string) => void;
    setStatusFilter: (status: PaymentStatus | 'ALL') => void;
    setPaymentMethodFilter: (method: PaymentMethod | 'ALL') => void;
    resetFilters: () => void;

    // Permissions & Context
    canReadReports: boolean;
    canReadPayments: boolean;
    isSchoolSession: boolean;

    // Refresh Action
    reload: () => void;
}

const DEFAULT_QUERY: FinancialOversightQuery = {
    page: 1,
    limit: 10,
    search: '',
    status: 'ALL',
    paymentMethod: 'ALL',
};

interface ScopedOversightSummaryState {
    ownerKey: string | null;
    requestKey: string | null;
    summary: FinancialReportSummary | null;
    error: string | null;
    isBackendUnavailable: boolean;
}

interface ScopedOversightPaymentsState {
    ownerKey: string | null;
    requestKey: string | null;
    payments: PaymentRecord[];
    pagination: PaginationMeta | null;
    error: string | null;
    isBackendUnavailable: boolean;
}

interface ScopedOversightQueryState {
    ownerKey: string | null;
    value: FinancialOversightQuery;
}

export function useSchoolAdminFinancialOversight(): SchoolAdminFinancialOversightState {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();
    const { hasPermission } = usePermissions();

    const canReadReports = hasPermission(PERMISSIONS.REPORTS.READ);
    const canReadPayments = hasPermission(PERMISSIONS.PAYMENTS.READ);

    const identity = useMemo(
        () => deriveSchoolFinanceIdentity(user, tenantId, classification),
        [classification, tenantId, user]
    );
    const isSchoolSession = Boolean(identity);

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

    // Financial Report Summary State
    const [summaryState, setSummaryState] = useState<ScopedOversightSummaryState>({
        ownerKey: null,
        requestKey: null,
        summary: null,
        error: null,
        isBackendUnavailable: false,
    });

    // Payment List State
    const [queryState, setQueryState] = useState<ScopedOversightQueryState>({
        ownerKey: null,
        value: DEFAULT_QUERY,
    });
    const [paymentsState, setPaymentsState] = useState<ScopedOversightPaymentsState>({
        ownerKey: null,
        requestKey: null,
        payments: [],
        pagination: null,
        error: null,
        isBackendUnavailable: false,
    });

    // Refresh Counter and Independent Stream Version References
    const [reloadCounter, setReloadCounter] = useState(0);
    const activeSummaryOwnerRef = useRef<string | null>(summaryOwnerKey);
    const activePaymentsOwnerRef = useRef<string | null>(paymentsOwnerKey);
    const summaryVersionRef = useRef(0);
    const paymentsVersionRef = useRef(0);

    const query =
        paymentsOwnerKey && queryState.ownerKey === paymentsOwnerKey
            ? queryState.value
            : DEFAULT_QUERY;

    const summaryRequestKey = summaryOwnerKey ? `${summaryOwnerKey}|${reloadCounter}` : null;
    const isSummaryLoading = Boolean(
        summaryRequestKey && summaryState.requestKey !== summaryRequestKey
    );

    const paymentsRequestKey = paymentsOwnerKey
        ? `${paymentsOwnerKey}|${reloadCounter}|${query.page}|${query.limit}|${query.search}|${query.status}|${query.paymentMethod}`
        : null;
    const isPaymentsLoading = Boolean(
        paymentsRequestKey && paymentsState.requestKey !== paymentsRequestKey
    );

    const reload = useCallback(() => {
        setReloadCounter((prev) => prev + 1);
    }, []);

    const setQuery = useCallback<React.Dispatch<React.SetStateAction<FinancialOversightQuery>>>(
        (nextAction) => {
            if (!paymentsOwnerKey) return;
            setQueryState((prev) => {
                const base =
                    prev.ownerKey === paymentsOwnerKey ? prev.value : DEFAULT_QUERY;
                const nextValue =
                    typeof nextAction === 'function' ? nextAction(base) : nextAction;
                return {
                    ownerKey: paymentsOwnerKey,
                    value: nextValue,
                };
            });
        },
        [paymentsOwnerKey]
    );

    const setPage = useCallback(
        (nextPage: number) => {
            if (!paymentsOwnerKey) return;
            setQueryState((prev) => {
                const base =
                    prev.ownerKey === paymentsOwnerKey ? prev.value : DEFAULT_QUERY;
                return {
                    ownerKey: paymentsOwnerKey,
                    value: {
                        ...base,
                        page: Math.max(1, nextPage),
                    },
                };
            });
        },
        [paymentsOwnerKey]
    );

    const setSearch = useCallback(
        (search: string) => {
            if (!paymentsOwnerKey) return;
            setQueryState((prev) => {
                const base =
                    prev.ownerKey === paymentsOwnerKey ? prev.value : DEFAULT_QUERY;
                return {
                    ownerKey: paymentsOwnerKey,
                    value: {
                        ...base,
                        search,
                        page: 1,
                    },
                };
            });
        },
        [paymentsOwnerKey]
    );

    const setStatusFilter = useCallback(
        (status: PaymentStatus | 'ALL') => {
            if (!paymentsOwnerKey) return;
            setQueryState((prev) => {
                const base =
                    prev.ownerKey === paymentsOwnerKey ? prev.value : DEFAULT_QUERY;
                return {
                    ownerKey: paymentsOwnerKey,
                    value: {
                        ...base,
                        status,
                        page: 1,
                    },
                };
            });
        },
        [paymentsOwnerKey]
    );

    const setPaymentMethodFilter = useCallback(
        (paymentMethod: PaymentMethod | 'ALL') => {
            if (!paymentsOwnerKey) return;
            setQueryState((prev) => {
                const base =
                    prev.ownerKey === paymentsOwnerKey ? prev.value : DEFAULT_QUERY;
                return {
                    ownerKey: paymentsOwnerKey,
                    value: {
                        ...base,
                        paymentMethod,
                        page: 1,
                    },
                };
            });
        },
        [paymentsOwnerKey]
    );

    const resetFilters = useCallback(() => {
        if (!paymentsOwnerKey) return;
        setQueryState({
            ownerKey: paymentsOwnerKey,
            value: DEFAULT_QUERY,
        });
    }, [paymentsOwnerKey]);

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

    // Fetch Financial Summary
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
                        ? 'Financial summary endpoint (/finance/reports/summary) is pending backend implementation.'
                        : formatFinanceOperationError(
                              error,
                              'Unable to load school financial overview metrics.'
                          ),
                });
            });

        return () => {
            abortController.abort();
        };
    }, [identity, user, summaryOwnerKey, summaryRequestKey]);

    // Fetch Payment History List
    useEffect(() => {
        const currentVersion = ++paymentsVersionRef.current;
        if (!identity || !user || !paymentsOwnerKey || !paymentsRequestKey) {
            return;
        }

        const capturedOwner = paymentsOwnerKey;
        const abortController = new AbortController();

        listPayments(
            {
                page: query.page,
                limit: query.limit,
                search: query.search.trim() || undefined,
                status: query.status,
                paymentMethod: query.paymentMethod,
            },
            identity.tenantId,
            user,
            abortController.signal
        )
            .then((response) => {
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
                    payments: response.items,
                    pagination: response.pagination ?? null,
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
                    payments: [],
                    pagination: null,
                    isBackendUnavailable: backendUnavailable,
                    error: backendUnavailable
                        ? 'Payment history endpoint (/finance/payments) is pending backend implementation.'
                        : formatFinanceOperationError(
                              error,
                              'Unable to load payment transaction history.'
                          ),
                });
            });

        return () => {
            abortController.abort();
        };
    }, [
        identity,
        user,
        paymentsOwnerKey,
        paymentsRequestKey,
        query.page,
        query.limit,
        query.search,
        query.status,
        query.paymentMethod,
    ]);

    const isSummaryOwned =
        Boolean(summaryOwnerKey) && summaryState.ownerKey === summaryOwnerKey;
    const isPaymentsOwned =
        Boolean(paymentsOwnerKey) && paymentsState.ownerKey === paymentsOwnerKey;

    return {
        summary: isSummaryOwned ? summaryState.summary : null,
        isSummaryLoading,
        summaryError: isSummaryOwned ? summaryState.error : null,
        isSummaryBackendUnavailable: isSummaryOwned
            ? summaryState.isBackendUnavailable
            : false,
        payments: isPaymentsOwned ? paymentsState.payments : [],
        pagination: isPaymentsOwned ? paymentsState.pagination : null,
        isPaymentsLoading,
        paymentsError: isPaymentsOwned ? paymentsState.error : null,
        isPaymentsBackendUnavailable: isPaymentsOwned
            ? paymentsState.isBackendUnavailable
            : false,
        query,
        setQuery,
        setPage,
        setSearch,
        setStatusFilter,
        setPaymentMethodFilter,
        resetFilters,
        canReadReports,
        canReadPayments,
        isSchoolSession,
        reload,
    };
}

