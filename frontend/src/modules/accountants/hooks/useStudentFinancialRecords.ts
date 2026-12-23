import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { PERMISSIONS, SCHOOL_ACCOUNTANT_ROUTE_PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { usePermissions } from '../../../hooks/usePermissions';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import {
    formatFinanceOperationError,
    isFinanceBackendUnavailableError,
    listStudentBalances,
} from '../services/accountant-service';
import type { StudentBalanceSummary } from '../types/accountant.types';
import {
    deriveFinanceOwnerKey,
    deriveSchoolFinanceIdentity,
    shouldCommitScopedFinanceResponse,
} from '../utils/finance-owner-scope';

export interface StudentFinancialFilterState {
    page: number;
    limit: number;
    search: string;
    overdueOnly: boolean;
}

export interface UseStudentFinancialRecordsResult {
    // Records and Metadata
    records: StudentBalanceSummary[];
    pagination: PaginationMeta | null;
    isLoading: boolean;
    error: string | null;
    isBackendUnavailable: boolean;

    // Filter Controls
    filters: StudentFinancialFilterState;
    setPage: (page: number) => void;
    setSearch: (search: string) => void;
    setOverdueOnly: (overdueOnly: boolean) => void;
    resetFilters: () => void;

    // Refresh Action
    reload: () => void;

    // Permission Flags
    canReadPayments: boolean;
    canReadStudents: boolean;
    canCreatePayments: boolean;
    hasRequiredPermissions: boolean;
}

export const DEFAULT_STUDENT_FINANCIAL_FILTERS: StudentFinancialFilterState = {
    page: 1,
    limit: 10,
    search: '',
    overdueOnly: false,
};

interface StudentFinancialRecordsState {
    ownerKey: string | null;
    requestKey: string | null;
    records: StudentBalanceSummary[];
    pagination: PaginationMeta | null;
    error: string | null;
    isBackendUnavailable: boolean;
}

interface ScopedStudentFinancialFilterState {
    ownerKey: string | null;
    filters: StudentFinancialFilterState;
}

export function useStudentFinancialRecords(): UseStudentFinancialRecordsResult {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();
    const { hasPermission, hasAllPermissions } = usePermissions();

    const canReadPayments = hasPermission(PERMISSIONS.PAYMENTS.READ);
    const canReadStudents = hasPermission(PERMISSIONS.STUDENTS.READ);
    const canCreatePayments = hasPermission(PERMISSIONS.PAYMENTS.CREATE);
    const hasRequiredPermissions = hasAllPermissions([
        ...SCHOOL_ACCOUNTANT_ROUTE_PERMISSIONS.STUDENTS,
    ]);

    const identity = useMemo(
        () => deriveSchoolFinanceIdentity(user, tenantId, classification),
        [classification, tenantId, user]
    );
    const ownerKey = deriveFinanceOwnerKey(
        identity,
        hasRequiredPermissions,
        SCHOOL_ACCOUNTANT_ROUTE_PERMISSIONS.STUDENTS.join('+')
    );

    const [filterState, setFilterState] = useState<ScopedStudentFinancialFilterState>({
        ownerKey: null,
        filters: DEFAULT_STUDENT_FINANCIAL_FILTERS,
    });
    const [recordsState, setRecordsState] = useState<StudentFinancialRecordsState>({
        ownerKey: null,
        requestKey: null,
        records: [],
        pagination: null,
        error: null,
        isBackendUnavailable: false,
    });

    const [reloadCounter, setReloadCounter] = useState(0);
    const activeOwnerRef = useRef<string | null>(ownerKey);
    const requestVersionRef = useRef(0);

    const filters =
        ownerKey && filterState.ownerKey === ownerKey
            ? filterState.filters
            : DEFAULT_STUDENT_FINANCIAL_FILTERS;

    const requestKey = ownerKey
        ? `${ownerKey}|${reloadCounter}|${filters.page}|${filters.limit}|${filters.search}|${filters.overdueOnly}`
        : null;

    const isLoading = Boolean(requestKey && recordsState.requestKey !== requestKey);

    const reload = useCallback(() => {
        setReloadCounter((prev) => prev + 1);
    }, []);

    const setPage = useCallback(
        (page: number) => {
            if (!ownerKey) return;
            setFilterState((prev) => {
                const base =
                    prev.ownerKey === ownerKey
                        ? prev.filters
                        : DEFAULT_STUDENT_FINANCIAL_FILTERS;
                return {
                    ownerKey,
                    filters: {
                        ...base,
                        page: Math.max(1, page),
                    },
                };
            });
        },
        [ownerKey]
    );

    const setSearch = useCallback(
        (search: string) => {
            if (!ownerKey) return;
            setFilterState((prev) => {
                const base =
                    prev.ownerKey === ownerKey
                        ? prev.filters
                        : DEFAULT_STUDENT_FINANCIAL_FILTERS;
                return {
                    ownerKey,
                    filters: {
                        ...base,
                        search,
                        page: 1,
                    },
                };
            });
        },
        [ownerKey]
    );

    const setOverdueOnly = useCallback(
        (overdueOnly: boolean) => {
            if (!ownerKey) return;
            setFilterState((prev) => {
                const base =
                    prev.ownerKey === ownerKey
                        ? prev.filters
                        : DEFAULT_STUDENT_FINANCIAL_FILTERS;
                return {
                    ownerKey,
                    filters: {
                        ...base,
                        overdueOnly,
                        page: 1,
                    },
                };
            });
        },
        [ownerKey]
    );

    const resetFilters = useCallback(() => {
        if (!ownerKey) return;
        setFilterState({
            ownerKey,
            filters: DEFAULT_STUDENT_FINANCIAL_FILTERS,
        });
    }, [ownerKey]);

    useEffect(() => {
        activeOwnerRef.current = ownerKey;
        return () => {
            requestVersionRef.current += 1;
        };
    }, [ownerKey]);

    // Fetch records
    useEffect(() => {
        const currentVersion = ++requestVersionRef.current;
        if (!identity || !user || !ownerKey || !requestKey) {
            return;
        }

        const capturedOwner = ownerKey;
        const abortController = new AbortController();

        const query = {
            page: filters.page,
            limit: filters.limit,
            search: filters.search.trim() || undefined,
            isOverdue: filters.overdueOnly ? true : undefined,
        };

        listStudentBalances(query, identity.tenantId, user, abortController.signal)
            .then((data) => {
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeOwnerRef.current,
                        capturedOwner,
                        requestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setRecordsState({
                    ownerKey: capturedOwner,
                    requestKey,
                    records: data.items,
                    pagination: data.pagination ?? null,
                    error: null,
                    isBackendUnavailable: false,
                });
            })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeOwnerRef.current,
                        capturedOwner,
                        requestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                const backendUnavailable = isFinanceBackendUnavailableError(err);
                setRecordsState({
                    ownerKey: capturedOwner,
                    requestKey,
                    records: [],
                    pagination: null,
                    isBackendUnavailable: backendUnavailable,
                    error: backendUnavailable
                        ? null
                        : formatFinanceOperationError(
                              err,
                              'Failed to load student financial records.'
                          ),
                });
            });

        return () => {
            abortController.abort();
        };
    }, [identity, user, ownerKey, requestKey, filters.page, filters.limit, filters.search, filters.overdueOnly]);

    const isOwned = Boolean(ownerKey) && recordsState.ownerKey === ownerKey;

    return {
        records: isOwned ? recordsState.records : [],
        pagination: isOwned ? recordsState.pagination : null,
        isLoading,
        error: isOwned ? recordsState.error : null,
        isBackendUnavailable: isOwned ? recordsState.isBackendUnavailable : false,
        filters,
        setPage,
        setSearch,
        setOverdueOnly,
        resetFilters,
        reload,
        canReadPayments,
        canReadStudents,
        canCreatePayments,
        hasRequiredPermissions,
    };
}

