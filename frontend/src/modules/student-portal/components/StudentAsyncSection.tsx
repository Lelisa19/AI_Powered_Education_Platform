import React from 'react';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import type { StudentPortalErrorKind } from '../schemas/student-portal-schema';

interface StudentAsyncSectionProps {
    isLoading: boolean;
    loadingMessage: string;
    error: string | null;
    errorKind: StudentPortalErrorKind;
    backendPendingTitle?: string;
    backendPendingHint?: string;
    onRetry: () => void;
    isEmpty: boolean;
    emptyTitle: string;
    emptyDescription: string;
    children: React.ReactNode;
}

export const StudentAsyncSection: React.FC<StudentAsyncSectionProps> = ({
    isLoading,
    loadingMessage,
    error,
    errorKind,
    backendPendingTitle = 'Awaiting Backend Student Endpoint Implementation',
    backendPendingHint,
    onRetry,
    isEmpty,
    emptyTitle,
    emptyDescription,
    children,
}) => {
    if (isLoading) {
        return (
            <div
                role="status"
                className="flex flex-col items-center justify-center rounded-lg border border-gray-200 bg-white py-12 text-center shadow-sm"
            >
                <div
                    className="mb-3 h-7 w-7 animate-spin rounded-full border-4 border-blue-600 border-t-transparent"
                    aria-hidden="true"
                />
                <p className="text-sm font-medium text-gray-700">{loadingMessage}</p>
            </div>
        );
    }

    if (error) {
        const isUnavailable = errorKind === 'BACKEND_UNAVAILABLE';
        const isSecurityOrForbidden =
            errorKind === 'SECURITY_OR_CONTRACT' || errorKind === 'FORBIDDEN';

        return (
            <div
                role="alert"
                className={`rounded-lg border p-6 shadow-sm ${
                    isUnavailable
                        ? 'border-amber-200 bg-amber-50 text-amber-950'
                        : 'border-red-200 bg-red-50 text-red-900'
                }`}
            >
                <h2 className="text-sm font-semibold">
                    {isUnavailable
                        ? backendPendingTitle
                        : isSecurityOrForbidden
                          ? 'Verification & Ownership Guard Triggered'
                          : 'Unable to Load Student Records'}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed">{error}</p>
                {isUnavailable && backendPendingHint && (
                    <p className="mt-2 font-mono text-xs text-amber-800">{backendPendingHint}</p>
                )}
                <button
                    type="button"
                    onClick={onRetry}
                    className="mt-4 rounded-md border border-gray-300 bg-white px-3.5 py-1.5 text-xs font-medium text-gray-800 shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                    Retry
                </button>
            </div>
        );
    }

    if (isEmpty) {
        return (
            <DashboardEmptyState
                title={emptyTitle}
                description={emptyDescription}
                headingLevel="h2"
            />
        );
    }

    return <>{children}</>;
};
