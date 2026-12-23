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
} from '../services/accountant-service';
import type { FinancialReportSummary } from '../types/accountant.types';
import {
    deriveFinanceOwnerKey,
    deriveSchoolFinanceIdentity,
    shouldCommitScopedFinanceResponse,
} from '../utils/finance-owner-scope';

export interface DateRangeFilter {
    startDate: string;
    endDate: string;
}

export interface UseFinancialReportsResult {
    // Summary Data
    summary: FinancialReportSummary | null;
    isLoading: boolean;
    error: string | null;
    isBackendUnavailable: boolean;

    // Date Range Controls
    dateRange: DateRangeFilter;
    validationError: string | null;
    setDateRange: (startDate: string, endDate: string) => void;
    resetDateRange: () => void;
    hasActiveDateFilter: boolean;
    periodLabel: string;

    // Refresh Action
    reload: () => void;

    // Permission Flags
    canReadReports: boolean;
    canExportReports: boolean;
}

interface FinancialReportState {
    ownerKey: string | null;
    requestKey: string | null;
    summary: FinancialReportSummary | null;
    error: string | null;
    isBackendUnavailable: boolean;
}

interface ScopedDateRangeFilterState {
    ownerKey: string | null;
    dateRange: DateRangeFilter;
    validationError: string | null;
}

const EMPTY_DATE_RANGE: DateRangeFilter = {
    startDate: '',
    endDate: '',
};

export function useFinancialReports(): UseFinancialReportsResult {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();
    const { hasPermission } = usePermissions();

    const canReadReports = hasPermission(PERMISSIONS.REPORTS.READ);
    const canExportReports = hasPermission(PERMISSIONS.REPORTS.EXPORT);

    const identity = useMemo(
        () => deriveSchoolFinanceIdentity(user, tenantId, classification),
        [classification, tenantId, user]
    );
    const ownerKey = deriveFinanceOwnerKey(
        identity,
        canReadReports,
        PERMISSIONS.REPORTS.READ
    );

    const [reportState, setReportState] = useState<FinancialReportState>({
        ownerKey: null,
        requestKey: null,
        summary: null,
        error: null,
        isBackendUnavailable: false,
    });
    const [filterState, setFilterState] = useState<ScopedDateRangeFilterState>({
        ownerKey: null,
        dateRange: EMPTY_DATE_RANGE,
        validationError: null,
    });

    const [reloadCounter, setReloadCounter] = useState(0);
    const activeOwnerRef = useRef<string | null>(ownerKey);
    const requestVersionRef = useRef(0);

    const isFilterOwned = Boolean(ownerKey) && filterState.ownerKey === ownerKey;
    const dateRange = isFilterOwned ? filterState.dateRange : EMPTY_DATE_RANGE;
    const validationError = isFilterOwned ? filterState.validationError : null;

    const requestKey = ownerKey
        ? `${ownerKey}|${reloadCounter}|${dateRange.startDate}|${dateRange.endDate}`
        : null;

    const isLoading = Boolean(requestKey && reportState.requestKey !== requestKey);

    const hasActiveDateFilter = Boolean(dateRange.startDate || dateRange.endDate);

    const periodLabel = dateRange.startDate && dateRange.endDate
        ? `${dateRange.startDate} to ${dateRange.endDate}`
        : dateRange.startDate
          ? `From ${dateRange.startDate}`
          : dateRange.endDate
            ? `Up to ${dateRange.endDate}`
            : 'All-Time Cumulative';

    const reload = useCallback(() => {
        setReloadCounter((prev) => prev + 1);
    }, []);

    const setDateRange = useCallback(
        (startDate: string, endDate: string) => {
            if (!ownerKey) return;
            const cleanStart = startDate.trim();
            const cleanEnd = endDate.trim();

            if (cleanStart && cleanEnd && cleanStart > cleanEnd) {
                setFilterState((prev) => ({
                    ownerKey,
                    dateRange: prev.ownerKey === ownerKey ? prev.dateRange : EMPTY_DATE_RANGE,
                    validationError: 'Start date must be on or before end date.',
                }));
                return;
            }

            setFilterState({
                ownerKey,
                dateRange: {
                    startDate: cleanStart,
                    endDate: cleanEnd,
                },
                validationError: null,
            });
        },
        [ownerKey]
    );

    const resetDateRange = useCallback(() => {
        if (!ownerKey) return;
        setFilterState({
            ownerKey,
            dateRange: EMPTY_DATE_RANGE,
            validationError: null,
        });
    }, [ownerKey]);

    useEffect(() => {
        activeOwnerRef.current = ownerKey;
        return () => {
            requestVersionRef.current += 1;
        };
    }, [ownerKey]);

    useEffect(() => {
        const currentVersion = ++requestVersionRef.current;
        if (!identity || !user || !ownerKey || !requestKey) {
            return;
        }

        const capturedOwner = ownerKey;
        const abortController = new AbortController();

        const queryParams = hasActiveDateFilter
            ? {
                  startDate: dateRange.startDate || undefined,
                  endDate: dateRange.endDate || undefined,
              }
            : undefined;

        getFinancialReportSummary(
            identity.tenantId,
            user,
            abortController.signal,
            queryParams
        )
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
                setReportState({
                    ownerKey: capturedOwner,
                    requestKey,
                    summary: data,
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
                setReportState({
                    ownerKey: capturedOwner,
                    requestKey,
                    summary: null,
                    isBackendUnavailable: backendUnavailable,
                    error: backendUnavailable
                        ? null
                        : formatFinanceOperationError(
                              err,
                              'Failed to load financial report summary.'
                          ),
                });
            });

        return () => {
            abortController.abort();
        };
    }, [
        identity,
        user,
        ownerKey,
        requestKey,
        dateRange.startDate,
        dateRange.endDate,
        hasActiveDateFilter,
    ]);

    const isOwned = Boolean(ownerKey) && reportState.ownerKey === ownerKey;

    return {
        summary: isOwned ? reportState.summary : null,
        isLoading,
        error: isOwned ? reportState.error : null,
        isBackendUnavailable: isOwned ? reportState.isBackendUnavailable : false,
        dateRange,
        validationError,
        setDateRange,
        resetDateRange,
        hasActiveDateFilter,
        periodLabel,
        reload,
        canReadReports,
        canExportReports,
    };
}

