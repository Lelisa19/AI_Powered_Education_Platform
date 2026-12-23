import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useAuth } from '../../../hooks/useAuth';
import type { PaginationMeta } from '../../../types/api.types';
import {
    STUDENT_FINANCIAL_PAYMENT_METHODS,
    STUDENT_FINANCIAL_PAYMENT_STATUSES,
    classifyStudentPortalError,
    deriveStudentPortalIdentityKey,
    isPaymentMethod,
    isPaymentStatus,
    toStudentPortalUiError,
    validateStudentPaymentQueryFilters,
    type StudentPortalUiError,
} from '../schemas/student-portal-schema';
import {
    getMyFinancialOverview,
    isStudentPortalBackendUnavailableError,
    isStudentPortalSecurityOrContractError,
    listMyFinancialPayments,
} from '../services/student-portal-service';
import type {
    StudentFinanceOverviewResponse,
    StudentFinancialPaymentMethod,
    StudentFinancialPaymentStatus,
    StudentFinancialPaymentSummary,
} from '../types/student-portal.types';

export type StudentPaymentStatusFilter = 'ALL' | StudentFinancialPaymentStatus;
export type StudentPaymentMethodFilter = 'ALL' | StudentFinancialPaymentMethod;

interface FinanceFilterState {
    ownerKey: string | null;
    statusFilter: StudentPaymentStatusFilter;
    paymentMethodFilter: StudentPaymentMethodFilter;
    page: number;
}

export interface FinanceOverviewState {
    ownerKey: string | null;
    requestKey: string | null;
    overview: StudentFinanceOverviewResponse | null;
    error: StudentPortalUiError | null;
}

export interface FinancePaymentsState {
    ownerKey: string | null;
    requestKey: string | null;
    items: StudentFinancialPaymentSummary[];
    currency?: string;
    pagination?: PaginationMeta;
    error: StudentPortalUiError | null;
}

function isAbortError(error: unknown): boolean {
    if (error instanceof DOMException && error.name === 'AbortError') return true;
    if (
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        (error as { name?: unknown }).name === 'CanceledError'
    ) {
        return true;
    }
    return false;
}

export const deriveStudentFinanceIdentityKey = deriveStudentPortalIdentityKey;

export function shouldCommitScopedFinanceResponse(
    activeIdentityKey: string | null,
    capturedIdentityKey: string,
    currentVersion: number,
    capturedVersion: number,
    aborted: boolean
): boolean {
    return (
        Boolean(activeIdentityKey) &&
        activeIdentityKey === capturedIdentityKey &&
        currentVersion === capturedVersion &&
        !aborted
    );
}

export function selectScopedFinanceView(
    identityKey: string | null,
    overviewRequestKey: string | null,
    paymentsRequestKey: string | null,
    overviewState: FinanceOverviewState,
    paymentsState: FinancePaymentsState
) {
    const isOverviewMatch = Boolean(identityKey) && overviewState.ownerKey === identityKey;
    const isPaymentsMatch = Boolean(identityKey) && paymentsState.ownerKey === identityKey;

    const scopedOverview = isOverviewMatch ? overviewState.overview : null;
    const scopedItems = isPaymentsMatch ? paymentsState.items : [];
    const scopedPaymentCurrency = isPaymentsMatch ? paymentsState.currency : undefined;

    let currencyMismatchError: StudentPortalUiError | null = null;
    if (
        scopedOverview &&
        scopedPaymentCurrency &&
        scopedOverview.currency !== scopedPaymentCurrency
    ) {
        currencyMismatchError = toStudentPortalUiError({
            kind: 'SECURITY_OR_CONTRACT',
            message:
                'Contract violation: Payment history currency does not match your financial overview currency.',
        });
    }

    return {
        overview: scopedOverview,
        isOverviewLoading: Boolean(
            overviewRequestKey && overviewState.requestKey !== overviewRequestKey
        ),
        overviewError: isOverviewMatch ? overviewState.error : null,
        payments: currencyMismatchError ? [] : scopedItems,
        paymentsCurrency: scopedPaymentCurrency ?? scopedOverview?.currency,
        pagination: isPaymentsMatch && !currencyMismatchError ? paymentsState.pagination : undefined,
        isPaymentsLoading: Boolean(
            paymentsRequestKey && paymentsState.requestKey !== paymentsRequestKey
        ),
        paymentsError:
            currencyMismatchError ?? (isPaymentsMatch ? paymentsState.error : null),
    };
}

const VALID_PAYMENT_STATUS_SET = new Set<string>(STUDENT_FINANCIAL_PAYMENT_STATUSES);
const VALID_PAYMENT_METHOD_SET = new Set<string>(STUDENT_FINANCIAL_PAYMENT_METHODS);

export function useStudentFinance(defaultPageSize = 10) {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();

    const identityKey = useMemo(
        () => deriveStudentFinanceIdentityKey(user, tenantId, classification),
        [classification, tenantId, user]
    );

    const [filterState, setFilterState] = useState<FinanceFilterState>({
        ownerKey: null,
        statusFilter: 'ALL',
        paymentMethodFilter: 'ALL',
        page: 1,
    });
    const [overviewReloadNonce, setOverviewReloadNonce] = useState<number>(0);
    const [paymentsReloadNonce, setPaymentsReloadNonce] = useState<number>(0);

    const [overviewState, setOverviewState] = useState<FinanceOverviewState>({
        ownerKey: null,
        requestKey: null,
        overview: null,
        error: null,
    });
    const [paymentsState, setPaymentsState] = useState<FinancePaymentsState>({
        ownerKey: null,
        requestKey: null,
        items: [],
        error: null,
    });

    const activeIdentityRef = useRef<string | null>(identityKey);
    const overviewVersionRef = useRef<number>(0);
    const paymentsVersionRef = useRef<number>(0);

    const statusFilter = filterState.ownerKey === identityKey ? filterState.statusFilter : 'ALL';
    const paymentMethodFilter =
        filterState.ownerKey === identityKey ? filterState.paymentMethodFilter : 'ALL';
    const page = filterState.ownerKey === identityKey ? filterState.page : 1;

    const filterValidationError = useMemo(
        () =>
            validateStudentPaymentQueryFilters({
                ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}),
                ...(paymentMethodFilter !== 'ALL' ? { paymentMethod: paymentMethodFilter } : {}),
                page,
                limit: defaultPageSize,
            }),
        [defaultPageSize, page, paymentMethodFilter, statusFilter]
    );

    const overviewRequestKey = useMemo(() => {
        if (!identityKey || !user) return null;
        return `${identityKey}|${overviewReloadNonce}`;
    }, [identityKey, overviewReloadNonce, user]);

    const paymentsRequestKey = useMemo(() => {
        if (!identityKey || !user || filterValidationError) return null;
        return `${identityKey}|${statusFilter}|${paymentMethodFilter}|${page}|${defaultPageSize}|${paymentsReloadNonce}`;
    }, [
        defaultPageSize,
        filterValidationError,
        identityKey,
        page,
        paymentMethodFilter,
        paymentsReloadNonce,
        statusFilter,
        user,
    ]);

    useEffect(() => {
        activeIdentityRef.current = identityKey;
        return () => {
            overviewVersionRef.current += 1;
            paymentsVersionRef.current += 1;
        };
    }, [identityKey]);

    useEffect(() => {
        const version = ++overviewVersionRef.current;
        if (!identityKey || !user || !overviewRequestKey) return;

        const capturedIdentity = identityKey;
        const controller = new AbortController();

        getMyFinancialOverview(tenantId, user, controller.signal)
            .then((overview) => {
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeIdentityRef.current,
                        capturedIdentity,
                        overviewVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setOverviewState({
                    ownerKey: capturedIdentity,
                    requestKey: overviewRequestKey,
                    overview,
                    error: null,
                });
            })
            .catch((err: unknown) => {
                if (controller.signal.aborted || isAbortError(err)) {
                    return;
                }
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeIdentityRef.current,
                        capturedIdentity,
                        overviewVersionRef.current,
                        version,
                        false
                    )
                ) {
                    return;
                }
                setOverviewState({
                    ownerKey: capturedIdentity,
                    requestKey: overviewRequestKey,
                    overview: null,
                    error: toStudentPortalUiError(
                        classifyStudentPortalError(
                            err,
                            'Student financial overview endpoint (GET /student/finance/overview) is awaiting backend implementation.',
                            'Unable to load your student financial overview right now.',
                            isStudentPortalBackendUnavailableError,
                            isStudentPortalSecurityOrContractError
                        )
                    ),
                });
            });

        return () => controller.abort();
    }, [identityKey, overviewRequestKey, tenantId, user]);

    useEffect(() => {
        const version = ++paymentsVersionRef.current;
        if (!identityKey || !user || !paymentsRequestKey) return;

        const capturedIdentity = identityKey;
        const controller = new AbortController();

        listMyFinancialPayments(
            {
                ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}),
                ...(paymentMethodFilter !== 'ALL' ? { paymentMethod: paymentMethodFilter } : {}),
                page,
                limit: defaultPageSize,
            },
            tenantId,
            user,
            controller.signal
        )
            .then((response) => {
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeIdentityRef.current,
                        capturedIdentity,
                        paymentsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setPaymentsState({
                    ownerKey: capturedIdentity,
                    requestKey: paymentsRequestKey,
                    items: response.items,
                    currency: response.currency,
                    pagination: response.pagination,
                    error: null,
                });
            })
            .catch((err: unknown) => {
                if (controller.signal.aborted || isAbortError(err)) {
                    return;
                }
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeIdentityRef.current,
                        capturedIdentity,
                        paymentsVersionRef.current,
                        version,
                        false
                    )
                ) {
                    return;
                }
                setPaymentsState((prev) => ({
                    ownerKey: capturedIdentity,
                    requestKey: paymentsRequestKey,
                    items: prev.ownerKey === capturedIdentity ? prev.items : [],
                    currency: prev.ownerKey === capturedIdentity ? prev.currency : undefined,
                    pagination: prev.ownerKey === capturedIdentity ? prev.pagination : undefined,
                    error: toStudentPortalUiError(
                        classifyStudentPortalError(
                            err,
                            'Student payment history endpoint (GET /student/finance/payments) is awaiting backend implementation.',
                            'Unable to load your payment history right now.',
                            isStudentPortalBackendUnavailableError,
                            isStudentPortalSecurityOrContractError
                        )
                    ),
                }));
            });

        return () => controller.abort();
    }, [
        defaultPageSize,
        identityKey,
        page,
        paymentMethodFilter,
        paymentsRequestKey,
        statusFilter,
        tenantId,
        user,
    ]);

    const setStatusFilter = useCallback(
        (nextStatus: string) => {
            const normalized: StudentPaymentStatusFilter =
                VALID_PAYMENT_STATUS_SET.has(nextStatus) && isPaymentStatus(nextStatus)
                    ? nextStatus
                    : 'ALL';
            setFilterState((prev) => ({
                ownerKey: identityKey,
                statusFilter: normalized,
                paymentMethodFilter:
                    prev.ownerKey === identityKey ? prev.paymentMethodFilter : 'ALL',
                page: 1,
            }));
        },
        [identityKey]
    );

    const setPaymentMethodFilter = useCallback(
        (nextMethod: string) => {
            const normalized: StudentPaymentMethodFilter =
                VALID_PAYMENT_METHOD_SET.has(nextMethod) && isPaymentMethod(nextMethod)
                    ? nextMethod
                    : 'ALL';
            setFilterState((prev) => ({
                ownerKey: identityKey,
                statusFilter: prev.ownerKey === identityKey ? prev.statusFilter : 'ALL',
                paymentMethodFilter: normalized,
                page: 1,
            }));
        },
        [identityKey]
    );

    const setPage = useCallback(
        (nextPage: number) => {
            setFilterState((prev) => ({
                ownerKey: identityKey,
                statusFilter: prev.ownerKey === identityKey ? prev.statusFilter : 'ALL',
                paymentMethodFilter:
                    prev.ownerKey === identityKey ? prev.paymentMethodFilter : 'ALL',
                page: Math.max(1, nextPage),
            }));
        },
        [identityKey]
    );

    const resetFilters = useCallback(() => {
        setFilterState({
            ownerKey: identityKey,
            statusFilter: 'ALL',
            paymentMethodFilter: 'ALL',
            page: 1,
        });
    }, [identityKey]);

    const retryOverview = useCallback(() => {
        setOverviewReloadNonce((n) => n + 1);
    }, []);

    const retryPayments = useCallback(() => {
        setPaymentsReloadNonce((n) => n + 1);
    }, []);

    const retryAll = useCallback(() => {
        setOverviewReloadNonce((n) => n + 1);
        setPaymentsReloadNonce((n) => n + 1);
    }, []);

    const hasActiveFilters = statusFilter !== 'ALL' || paymentMethodFilter !== 'ALL';
    const scopedView = selectScopedFinanceView(
        identityKey,
        overviewRequestKey,
        paymentsRequestKey,
        overviewState,
        paymentsState
    );

    return {
        ...scopedView,
        statusFilter,
        setStatusFilter,
        paymentMethodFilter,
        setPaymentMethodFilter,
        filterValidationError,
        hasActiveFilters,
        page,
        setPage,
        resetFilters,
        retryOverview,
        retryPayments,
        retryAll,
    };
}
