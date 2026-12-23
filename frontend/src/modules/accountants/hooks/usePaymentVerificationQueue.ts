import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { usePermissions } from '../../../hooks/usePermissions';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import {
    formatFinanceOperationError,
    isFinanceBackendUnavailableError,
    listPayments,
    submitPaymentVerification,
} from '../services/accountant-service';
import type {
    PaymentMethod,
    PaymentRecord,
    PaymentStatus,
    PaymentVerificationResponse,
} from '../types/accountant.types';
import {
    deriveFinanceOwnerKey,
    deriveSchoolFinanceIdentity,
    shouldCommitScopedFinanceResponse,
} from '../utils/finance-owner-scope';

export interface PaymentQueueFilterState {
    page: number;
    limit: number;
    search: string;
    status: PaymentStatus | 'ALL';
    paymentMethod: PaymentMethod | 'ALL';
    startDate: string;
    endDate: string;
}

export interface UsePaymentVerificationQueueResult {
    // Queue Records & Meta
    payments: PaymentRecord[];
    pagination: PaginationMeta | null;
    isLoading: boolean;
    error: string | null;
    isBackendUnavailable: boolean;

    // Filter Controls
    filters: PaymentQueueFilterState;
    dateRangeError: string | null;
    setPage: (page: number) => void;
    setSearch: (search: string) => void;
    setStatusFilter: (status: PaymentStatus | 'ALL') => void;
    setPaymentMethodFilter: (method: PaymentMethod | 'ALL') => void;
    setDateRange: (startDate: string, endDate: string) => void;
    resetFilters: () => void;

    // Refresh Action
    reload: () => void;

    // Decision Submissions
    isSubmittingDecision: boolean;
    decisionError: string | null;
    submitDecision: (
        payment: PaymentRecord,
        decision: 'APPROVE' | 'REJECT',
        note?: string | null
    ) => Promise<PaymentVerificationResponse>;

    // Permission Flags
    canReadPayments: boolean;
    canVerifyPayments: boolean;
    canRejectPayments: boolean;
}

export const DEFAULT_QUEUE_FILTERS: PaymentQueueFilterState = {
    page: 1,
    limit: 10,
    search: '',
    status: 'ALL',
    paymentMethod: 'ALL',
    startDate: '',
    endDate: '',
};

interface VerificationQueueState {
    ownerKey: string | null;
    requestKey: string | null;
    payments: PaymentRecord[];
    pagination: PaginationMeta | null;
    error: string | null;
    isBackendUnavailable: boolean;
}

interface ScopedQueueFilterState {
    ownerKey: string | null;
    filters: PaymentQueueFilterState;
    dateRangeError: string | null;
}

interface ScopedDecisionState {
    identityKey: string | null;
    decisionType: 'APPROVE' | 'REJECT' | null;
    isSubmitting: boolean;
    error: string | null;
}

export function usePaymentVerificationQueue(
    initialStatus: PaymentStatus | 'ALL' = 'ALL'
): UsePaymentVerificationQueueResult {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();
    const { hasPermission } = usePermissions();

    const canReadPayments = hasPermission(PERMISSIONS.PAYMENTS.READ);
    const canVerifyPayments = hasPermission(PERMISSIONS.PAYMENTS.VERIFY);
    const canRejectPayments = hasPermission(PERMISSIONS.PAYMENTS.REJECT);

    const identity = useMemo(
        () => deriveSchoolFinanceIdentity(user, tenantId, classification),
        [classification, tenantId, user]
    );
    const readOwnerKey = deriveFinanceOwnerKey(
        identity,
        canReadPayments,
        PERMISSIONS.PAYMENTS.READ
    );
    const activeIdentityKey = identity?.identityKey ?? null;

    const defaultFilters = useMemo<PaymentQueueFilterState>(
        () => ({
            ...DEFAULT_QUEUE_FILTERS,
            status: initialStatus,
        }),
        [initialStatus]
    );

    const [filterState, setFilterState] = useState<ScopedQueueFilterState>({
        ownerKey: null,
        filters: defaultFilters,
        dateRangeError: null,
    });
    const [queueState, setQueueState] = useState<VerificationQueueState>({
        ownerKey: null,
        requestKey: null,
        payments: [],
        pagination: null,
        error: null,
        isBackendUnavailable: false,
    });
    const [decisionState, setDecisionState] = useState<ScopedDecisionState>({
        identityKey: null,
        decisionType: null,
        isSubmitting: false,
        error: null,
    });

    const [reloadCounter, setReloadCounter] = useState(0);
    const activeReadOwnerRef = useRef<string | null>(readOwnerKey);
    const activeIdentityRef = useRef<string | null>(activeIdentityKey);
    const requestVersionRef = useRef(0);
    const inFlightDecisionIdentityRef = useRef<string | null>(null);

    const isFilterOwned = Boolean(readOwnerKey) && filterState.ownerKey === readOwnerKey;
    const filters = isFilterOwned ? filterState.filters : defaultFilters;
    const dateRangeError = isFilterOwned ? filterState.dateRangeError : null;

    const requestKey = readOwnerKey
        ? `${readOwnerKey}|${reloadCounter}|${filters.page}|${filters.limit}|${filters.search}|${filters.status}|${filters.paymentMethod}|${filters.startDate}|${filters.endDate}`
        : null;

    const isLoading = Boolean(requestKey && queueState.requestKey !== requestKey);

    const reload = useCallback(() => {
        setReloadCounter((prev) => prev + 1);
    }, []);

    const setPage = useCallback(
        (page: number) => {
            if (!readOwnerKey) return;
            setFilterState((prev) => {
                const base = prev.ownerKey === readOwnerKey ? prev.filters : defaultFilters;
                return {
                    ownerKey: readOwnerKey,
                    filters: {
                        ...base,
                        page: Math.max(1, page),
                    },
                    dateRangeError:
                        prev.ownerKey === readOwnerKey ? prev.dateRangeError : null,
                };
            });
        },
        [readOwnerKey, defaultFilters]
    );

    const setSearch = useCallback(
        (search: string) => {
            if (!readOwnerKey) return;
            setFilterState((prev) => {
                const base = prev.ownerKey === readOwnerKey ? prev.filters : defaultFilters;
                return {
                    ownerKey: readOwnerKey,
                    filters: {
                        ...base,
                        search,
                        page: 1,
                    },
                    dateRangeError:
                        prev.ownerKey === readOwnerKey ? prev.dateRangeError : null,
                };
            });
        },
        [readOwnerKey, defaultFilters]
    );

    const setStatusFilter = useCallback(
        (status: PaymentStatus | 'ALL') => {
            if (!readOwnerKey) return;
            setFilterState((prev) => {
                const base = prev.ownerKey === readOwnerKey ? prev.filters : defaultFilters;
                return {
                    ownerKey: readOwnerKey,
                    filters: {
                        ...base,
                        status,
                        page: 1,
                    },
                    dateRangeError:
                        prev.ownerKey === readOwnerKey ? prev.dateRangeError : null,
                };
            });
        },
        [readOwnerKey, defaultFilters]
    );

    const setPaymentMethodFilter = useCallback(
        (paymentMethod: PaymentMethod | 'ALL') => {
            if (!readOwnerKey) return;
            setFilterState((prev) => {
                const base = prev.ownerKey === readOwnerKey ? prev.filters : defaultFilters;
                return {
                    ownerKey: readOwnerKey,
                    filters: {
                        ...base,
                        paymentMethod,
                        page: 1,
                    },
                    dateRangeError:
                        prev.ownerKey === readOwnerKey ? prev.dateRangeError : null,
                };
            });
        },
        [readOwnerKey, defaultFilters]
    );

    const setDateRange = useCallback(
        (startDate: string, endDate: string) => {
            if (!readOwnerKey) return;
            const cleanStart = startDate.trim();
            const cleanEnd = endDate.trim();

            if (cleanStart && cleanEnd && cleanStart > cleanEnd) {
                setFilterState((prev) => ({
                    ownerKey: readOwnerKey,
                    filters: prev.ownerKey === readOwnerKey ? prev.filters : defaultFilters,
                    dateRangeError: 'From date must be on or before To date.',
                }));
                return;
            }

            setFilterState((prev) => {
                const base = prev.ownerKey === readOwnerKey ? prev.filters : defaultFilters;
                return {
                    ownerKey: readOwnerKey,
                    filters: {
                        ...base,
                        startDate: cleanStart,
                        endDate: cleanEnd,
                        page: 1,
                    },
                    dateRangeError: null,
                };
            });
        },
        [readOwnerKey, defaultFilters]
    );

    const resetFilters = useCallback(() => {
        if (!readOwnerKey) return;
        setFilterState({
            ownerKey: readOwnerKey,
            filters: DEFAULT_QUEUE_FILTERS,
            dateRangeError: null,
        });
    }, [readOwnerKey]);

    useEffect(() => {
        activeReadOwnerRef.current = readOwnerKey;
        return () => {
            requestVersionRef.current += 1;
        };
    }, [readOwnerKey]);

    useEffect(() => {
        activeIdentityRef.current = activeIdentityKey;
        return () => {
            inFlightDecisionIdentityRef.current = null;
        };
    }, [activeIdentityKey]);

    // Fetch payments
    useEffect(() => {
        const currentVersion = ++requestVersionRef.current;
        if (!identity || !user || !readOwnerKey || !requestKey) {
            return;
        }

        const capturedOwner = readOwnerKey;
        const abortController = new AbortController();

        const query = {
            page: filters.page,
            limit: filters.limit,
            search: filters.search.trim() || undefined,
            status: filters.status,
            paymentMethod: filters.paymentMethod,
            startDate: filters.startDate || undefined,
            endDate: filters.endDate || undefined,
        };

        listPayments(query, identity.tenantId, user, abortController.signal)
            .then((data) => {
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeReadOwnerRef.current,
                        capturedOwner,
                        requestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setQueueState({
                    ownerKey: capturedOwner,
                    requestKey,
                    payments: data.items,
                    pagination: data.pagination ?? null,
                    error: null,
                    isBackendUnavailable: false,
                });
            })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeReadOwnerRef.current,
                        capturedOwner,
                        requestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                const backendUnavailable = isFinanceBackendUnavailableError(err);
                setQueueState({
                    ownerKey: capturedOwner,
                    requestKey,
                    payments: [],
                    pagination: null,
                    isBackendUnavailable: backendUnavailable,
                    error: backendUnavailable
                        ? 'Payment verification endpoint (GET /finance/payments) is pending backend service activation.'
                        : formatFinanceOperationError(
                              err,
                              'Failed to load payment verification queue.'
                          ),
                });
            });

        return () => {
            abortController.abort();
        };
    }, [
        identity,
        user,
        readOwnerKey,
        requestKey,
        filters.page,
        filters.limit,
        filters.search,
        filters.status,
        filters.paymentMethod,
        filters.startDate,
        filters.endDate,
    ]);

    const isDecisionOwned =
        Boolean(activeIdentityKey) && decisionState.identityKey === activeIdentityKey;
    const hasDecisionPermission =
        decisionState.decisionType === 'APPROVE'
            ? canVerifyPayments
            : decisionState.decisionType === 'REJECT'
              ? canRejectPayments
              : false;
    const isSubmittingDecision =
        isDecisionOwned && hasDecisionPermission ? decisionState.isSubmitting : false;
    const decisionError = isDecisionOwned && hasDecisionPermission ? decisionState.error : null;

    // Submit Verification Decision
    const submitDecision = useCallback(
        async (
            payment: PaymentRecord,
            decision: 'APPROVE' | 'REJECT',
            note?: string | null
        ): Promise<PaymentVerificationResponse> => {
            if (!identity || !user) {
                throw new Error('A verified school session is required.');
            }

            if (decision === 'APPROVE' && !canVerifyPayments) {
                throw new Error(
                    'Forbidden: You do not have permission (payments.verify) to approve payments.'
                );
            }

            if (decision === 'REJECT' && !canRejectPayments) {
                throw new Error(
                    'Forbidden: You do not have permission (payments.reject) to reject payments.'
                );
            }

            if (payment.tenantId.trim() !== identity.tenantId) {
                throw new Error(
                    'Security violation: payment record belongs to a different school tenant.'
                );
            }

            if (inFlightDecisionIdentityRef.current === identity.identityKey) {
                throw new Error('A decision is already being submitted. Please wait.');
            }

            const capturedIdentityKey = identity.identityKey;
            const capturedReadOwner = readOwnerKey;
            inFlightDecisionIdentityRef.current = capturedIdentityKey;
            setDecisionState({
                identityKey: capturedIdentityKey,
                decisionType: decision,
                isSubmitting: true,
                error: null,
            });

            try {
                const response = await submitPaymentVerification(
                    payment,
                    {
                        paymentId: payment.id,
                        decision,
                        note: note ?? null,
                    },
                    identity.tenantId,
                    user
                );

                // Reconcile authoritative record only if the same owner still holds the queue
                if (activeIdentityRef.current === capturedIdentityKey) {
                    setQueueState((prev) => {
                        if (!capturedReadOwner || prev.ownerKey !== capturedReadOwner) {
                            return prev;
                        }
                        if (activeReadOwnerRef.current !== capturedReadOwner) {
                            return prev;
                        }
                        return {
                            ...prev,
                            payments: prev.payments.map((item) =>
                                item.id === response.payment.id ? response.payment : item
                            ),
                        };
                    });
                }

                return response;
            } catch (err: unknown) {
                if (activeIdentityRef.current === capturedIdentityKey) {
                    const message = formatFinanceOperationError(
                        err,
                        'Failed to submit payment decision.'
                    );
                    setDecisionState({
                        identityKey: capturedIdentityKey,
                        decisionType: decision,
                        isSubmitting: false,
                        error: message,
                    });
                }
                throw err;
            } finally {
                if (inFlightDecisionIdentityRef.current === capturedIdentityKey) {
                    inFlightDecisionIdentityRef.current = null;
                }
                if (activeIdentityRef.current === capturedIdentityKey) {
                    setDecisionState((prev) =>
                        prev.identityKey === capturedIdentityKey
                            ? { ...prev, isSubmitting: false }
                            : prev
                    );
                }
            }
        },
        [identity, user, readOwnerKey, canVerifyPayments, canRejectPayments]
    );

    const isQueueOwned = Boolean(readOwnerKey) && queueState.ownerKey === readOwnerKey;

    return {
        payments: isQueueOwned ? queueState.payments : [],
        pagination: isQueueOwned ? queueState.pagination : null,
        isLoading,
        error: isQueueOwned ? queueState.error : null,
        isBackendUnavailable: isQueueOwned ? queueState.isBackendUnavailable : false,
        filters,
        dateRangeError,
        setPage,
        setSearch,
        setStatusFilter,
        setPaymentMethodFilter,
        setDateRange,
        resetFilters,
        reload,
        isSubmittingDecision,
        decisionError,
        submitDecision,
        canReadPayments,
        canVerifyPayments,
        canRejectPayments,
    };
}

