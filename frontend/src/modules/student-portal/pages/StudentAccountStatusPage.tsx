import React, { useState } from 'react';
import { useAuth } from '../../../hooks/useAuth';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { DashboardOverviewCard } from '../../../components/Dashboards/DashboardOverviewCard';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { formatStudentStatusLabel, resolveStudentPortalAccess } from '../schemas/student-portal-schema';
import type { StudentPortalAccessEvaluation } from '../types/student-portal.types';

interface StudentAccountStatusPageProps {
    accessEvaluation?: StudentPortalAccessEvaluation;
}

export const StudentAccountStatusPage: React.FC<StudentAccountStatusPageProps> = ({
    accessEvaluation,
}) => {
    const { user, logout } = useAuth();
    const { allowPendingStudentPortalAccess, schoolName } = useTenantContext();
    const [isSigningOut, setIsSigningOut] = useState(false);

    const resolved =
        accessEvaluation ?? resolveStudentPortalAccess(user, allowPendingStudentPortalAccess);

    const isRestrictedPending = resolved.mode === 'RESTRICTED_PENDING';
    const statusLabel = resolved.accountStatus
        ? formatStudentStatusLabel(resolved.accountStatus)
        : 'Unverified Status';

    const handleSignOut = async () => {
        setIsSigningOut(true);
        try {
            await logout();
        } catch (error) {
            console.error('Logout error:', error);
        } finally {
            setIsSigningOut(false);
        }
    };

    return (
        <div className="mx-auto max-w-3xl space-y-6">
            <DashboardPageHeader
                title={resolved.title}
                subtitle={
                    schoolName
                        ? `${schoolName} • Student Account Status`
                        : 'Student Account Access Status'
                }
            />

            <DashboardOverviewCard title="Account Verification & Access Restrictions">
                <div className="space-y-4 text-sm text-gray-700">
                    <div
                        role={isRestrictedPending ? 'status' : 'alert'}
                        className={`rounded-md border p-4 ${
                            isRestrictedPending
                                ? 'border-amber-200 bg-amber-50 text-amber-950'
                                : 'border-red-200 bg-red-50 text-red-900'
                        }`}
                    >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold">{resolved.title}</span>
                            <span
                                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                                    isRestrictedPending
                                        ? 'border-amber-300 bg-white text-amber-900'
                                        : 'border-red-300 bg-white text-red-800'
                                }`}
                            >
                                {statusLabel}
                            </span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed">{resolved.message}</p>
                    </div>

                    <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs text-gray-700">
                        <p className="font-semibold text-gray-900">Protected Student Resources Locked</p>
                        <p className="mt-1 leading-relaxed text-gray-600">
                            Course offerings, course announcements, assignments, assessment results,
                            attendance history, and student financial records require an{' '}
                            <span className="font-semibold text-gray-900">ACTIVE</span> Student
                            account (and an eligible <span className="font-semibold text-gray-900">ACTIVE</span>{' '}
                            enrollment for learning workspaces).
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                        <p className="text-xs text-gray-500">
                            Need assistance? Contact your school administration office.
                        </p>
                        <button
                            type="button"
                            disabled={isSigningOut}
                            onClick={() => void handleSignOut()}
                            className="rounded-md border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:ring-offset-2 disabled:opacity-50"
                        >
                            {isSigningOut ? 'Signing Out...' : 'Sign Out'}
                        </button>
                    </div>
                </div>
            </DashboardOverviewCard>
        </div>
    );
};
