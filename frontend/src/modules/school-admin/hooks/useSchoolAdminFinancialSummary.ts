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
} from '../../accountants/services/accountant-service';
import type { FinancialReportSummary } from '../../accountants/types/accountant.types';
import {
    deriveFinanceOwnerKey,
    deriveSchoolFinanceIdentity,
    shouldCommitScopedFinanceResponse,
} from '../../accountants/utils/finance-owner-scope';

export interface SchoolAdminFinancialSummaryState {
    summary: FinancialReportSummary | null;
    isLoading: boolean;
    error: string | null;
    isBackendUnavailable: boolean;
    canReadReports: boolean;
    canAccessFinance: boolean;
    reload: () => void;
}

interface ScopedAdminSummaryState {
    ownerKey: string | null;
    requestKey: string | null;
    summary: FinancialReportSummary | null;
    error: string | null;
    isBackendUnavailable: boolean;
}

export function useSchoolAdminFinancialSummary(): SchoolAdminFinancialSummaryState {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();
    const { hasPermission } = usePermissions();

    const canReadReports = hasPermission(PERMISSIONS.REPORTS.READ);
    const canReadPayments = hasPermission(PERMISSIONS.PAYMENTS.READ);
    const canAccessFinance = canReadReports && canReadPayments;

    const identity = useMemo(
        () => deriveSchoolFinanceIdentity(user, tenantId, classification),
        [classification, tenantId, user]
    );
    const ownerKey = deriveFinanceOwnerKey(
        identity,
        canReadReports,
        PERMISSIONS.REPORTS.READ
    );

    const [summaryState, setSummaryState] = useState<ScopedAdminSummaryState>({
        ownerKey: null,
        requestKey: null,
        summary: null,
        error: null,
        isBackendUnavailable: false,
    });

    const [reloadCounter, setReloadCounter] = useState(0);
    const activeOwnerRef = useRef<string | null>(ownerKey);
    const requestVersionRef = useRef(0);

    const requestKey = ownerKey ? `${ownerKey}|${reloadCounter}` : null;
    const isLoading = Boolean(requestKey && summaryState.requestKey !== requestKey);

    const reload = useCallback(() => {
        setReloadCounter((prev) => prev + 1);
    }, []);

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

        getFinancialReportSummary(identity.tenantId, user, abortController.signal)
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
                setSummaryState({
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
                setSummaryState({
                    ownerKey: capturedOwner,
                    requestKey,
                    summary: null,
                    isBackendUnavailable: backendUnavailable,
                    error: backendUnavailable
                        ? 'Financial summary endpoint (/finance/reports/summary) is pending backend implementation.'
                        : formatFinanceOperationError(
                              err,
                              'Unable to load financial summary.'
                          ),
                });
            });

        return () => {
            abortController.abort();
        };
    }, [identity, user, ownerKey, requestKey]);

    const isOwned = Boolean(ownerKey) && summaryState.ownerKey === ownerKey;

    return {
        summary: isOwned ? summaryState.summary : null,
        isLoading,
        error: isOwned ? summaryState.error : null,
        isBackendUnavailable: isOwned ? summaryState.isBackendUnavailable : false,
        canReadReports,
        canAccessFinance,
        reload,
    };
}

