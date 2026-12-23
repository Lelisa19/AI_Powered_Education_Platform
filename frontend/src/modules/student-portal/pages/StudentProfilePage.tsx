import React from 'react';
import { DashboardOverviewCard } from '../../../components/Dashboards/DashboardOverviewCard';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { StudentAccountStatusBadge } from '../../students/components/StudentBadges';
import { formatStaffDate, formatStaffDateTime } from '../schemas/student-portal-schema';
import { useStudentProfile } from '../hooks/useStudentProfile';
import { StudentAsyncSection } from '../components/StudentAsyncSection';

export const StudentProfilePage: React.FC = () => {
    const {
        profile,
        isLoading,
        error,
        errorKind,
        schoolName,
        reload,
    } = useStudentProfile();

    return (
        <div className="mx-auto max-w-5xl space-y-6">
            <DashboardPageHeader
                title="My Profile"
                subtitle="Read-only verified school identity and contact information"
            />

            <StudentAsyncSection
                isLoading={isLoading}
                loadingMessage="Loading your student profile..."
                error={error}
                errorKind={errorKind}
                backendPendingTitle="Student Profile Endpoint Awaiting Backend Implementation"
                backendPendingHint="Expected endpoint: GET /student/profile"
                onRetry={reload}
                isEmpty={!isLoading && !error && !profile}
                emptyTitle="No Student Profile Found"
                emptyDescription="Your school student profile details are not available yet."
            >
                {profile && (
                    <div className="space-y-6">
                        <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
                            This profile view is strictly read-only. To update official student
                            records, contact your school administration office.
                        </div>

                        <DashboardOverviewCard title="Verified School Identity">
                            <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
                                <div>
                                    <dt className="text-xs font-medium text-gray-500">Full Name</dt>
                                    <dd className="mt-1 font-semibold text-gray-900">
                                        {profile.firstName} {profile.lastName}
                                    </dd>
                                </div>

                                <div>
                                    <dt className="text-xs font-medium text-gray-500">Email</dt>
                                    <dd className="mt-1 break-words text-gray-900">
                                        {profile.email}
                                    </dd>
                                </div>

                                <div>
                                    <dt className="text-xs font-medium text-gray-500">
                                        Account Status
                                    </dt>
                                    <dd className="mt-1">
                                        <StudentAccountStatusBadge status={profile.status} />
                                    </dd>
                                </div>

                                <div>
                                    <dt className="text-xs font-medium text-gray-500">
                                        Student Code
                                    </dt>
                                    <dd className="mt-1 font-mono text-gray-900">
                                        {profile.studentCode || 'Not assigned'}
                                    </dd>
                                </div>

                                <div>
                                    <dt className="text-xs font-medium text-gray-500">
                                        Student Account ID
                                    </dt>
                                    <dd className="mt-1 font-mono text-xs text-gray-700">
                                        {profile.id}
                                    </dd>
                                </div>

                                {(profile.schoolName || schoolName) && (
                                    <div>
                                        <dt className="text-xs font-medium text-gray-500">School</dt>
                                        <dd className="mt-1 font-medium text-gray-900">
                                            {profile.schoolName || schoolName}
                                        </dd>
                                    </div>
                                )}

                                {profile.programName && (
                                    <div>
                                        <dt className="text-xs font-medium text-gray-500">
                                            Program
                                        </dt>
                                        <dd className="mt-1 text-gray-900">
                                            {profile.programName}
                                        </dd>
                                    </div>
                                )}

                                {profile.academicClassName && (
                                    <div>
                                        <dt className="text-xs font-medium text-gray-500">
                                            Grade / Class
                                        </dt>
                                        <dd className="mt-1 text-gray-900">
                                            {profile.academicClassName}
                                        </dd>
                                    </div>
                                )}

                                {profile.sectionName && (
                                    <div>
                                        <dt className="text-xs font-medium text-gray-500">
                                            Section
                                        </dt>
                                        <dd className="mt-1 text-gray-900">
                                            {profile.sectionName}
                                        </dd>
                                    </div>
                                )}

                                {profile.activatedAt && (
                                    <div>
                                        <dt className="text-xs font-medium text-gray-500">
                                            Activated At
                                        </dt>
                                        <dd className="mt-1 text-xs text-gray-700">
                                            {formatStaffDateTime(profile.activatedAt)}
                                        </dd>
                                    </div>
                                )}

                                {profile.updatedAt && (
                                    <div>
                                        <dt className="text-xs font-medium text-gray-500">
                                            Last Updated
                                        </dt>
                                        <dd className="mt-1 text-xs text-gray-700">
                                            {formatStaffDateTime(profile.updatedAt)}
                                        </dd>
                                    </div>
                                )}
                            </dl>
                        </DashboardOverviewCard>

                        <DashboardOverviewCard title="Personal & Emergency Contact Details">
                            <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
                                <div>
                                    <dt className="text-xs font-medium text-gray-500">Phone</dt>
                                    <dd className="mt-1 text-gray-900">
                                        {profile.phone || 'Not provided'}
                                    </dd>
                                </div>

                                <div>
                                    <dt className="text-xs font-medium text-gray-500">
                                        Date of Birth
                                    </dt>
                                    <dd className="mt-1 text-gray-900">
                                        {profile.dateOfBirth
                                            ? formatStaffDate(profile.dateOfBirth)
                                            : 'Not provided'}
                                    </dd>
                                </div>

                                <div>
                                    <dt className="text-xs font-medium text-gray-500">Gender</dt>
                                    <dd className="mt-1 text-gray-900">
                                        {profile.gender || 'Not provided'}
                                    </dd>
                                </div>

                                <div className="sm:col-span-2 lg:col-span-3">
                                    <dt className="text-xs font-medium text-gray-500">Address</dt>
                                    <dd className="mt-1 text-gray-900">
                                        {profile.address || 'Not provided'}
                                    </dd>
                                </div>

                                <div>
                                    <dt className="text-xs font-medium text-gray-500">
                                        Emergency Contact Name
                                    </dt>
                                    <dd className="mt-1 text-gray-900">
                                        {profile.emergencyContactName || 'Not provided'}
                                    </dd>
                                </div>

                                <div>
                                    <dt className="text-xs font-medium text-gray-500">
                                        Emergency Contact Phone
                                    </dt>
                                    <dd className="mt-1 text-gray-900">
                                        {profile.emergencyContactPhone || 'Not provided'}
                                    </dd>
                                </div>

                                <div>
                                    <dt className="text-xs font-medium text-gray-500">
                                        Emergency Relationship
                                    </dt>
                                    <dd className="mt-1 text-gray-900">
                                        {profile.emergencyContactRelation || 'Not provided'}
                                    </dd>
                                </div>
                            </dl>
                        </DashboardOverviewCard>
                    </div>
                )}
            </StudentAsyncSection>
        </div>
    );
};
