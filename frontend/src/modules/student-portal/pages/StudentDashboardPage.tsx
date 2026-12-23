import React from 'react';
import { Link } from 'react-router-dom';
import { DashboardOverviewCard } from '../../../components/Dashboards/DashboardOverviewCard';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { useAuth } from '../../../hooks/useAuth';
import { EnrollmentStatusBadge, EnrollmentTypeBadge } from '../../enrollment/components/EnrollmentBadges';
import { StudentAccountStatusBadge } from '../../students/components/StudentBadges';
import { StudentAsyncSection } from '../components/StudentAsyncSection';
import { useStudentDashboard } from '../hooks/useStudentDashboard';
import { formatStudentEnrollmentContextLabel } from '../schemas/student-portal-schema';
import { StudentAccountStatusPage } from './StudentAccountStatusPage';

interface StudentWorkspaceShortcut {
    id: string;
    title: string;
    category: string;
    description: string;
    to: string;
}

const STEP_7_11_WORKSPACE_SHORTCUTS: readonly StudentWorkspaceShortcut[] = [
    {
        id: 'profile',
        title: 'My Profile',
        category: 'Account (Read-Only)',
        description: 'View your verified school student identity, code, and emergency contact info.',
        to: '/student/profile',
    },
    {
        id: 'enrollments',
        title: 'My Programs & Enrollments',
        category: 'Academics (Read-Only)',
        description: 'Inspect active programs, standalone courses, and section transfer history.',
        to: '/student/enrollments',
    },
    {
        id: 'courses',
        title: 'My Courses',
        category: 'Learning Space',
        description: 'Browse verified course offerings associated with your eligible ACTIVE enrollments.',
        to: '/student/courses',
    },
    {
        id: 'announcements',
        title: 'Course Announcements',
        category: 'Updates (Read-Only)',
        description: 'Read published announcements scoped strictly to your active enrolled course offerings.',
        to: '/student/announcements',
    },
    {
        id: 'attendance',
        title: 'Attendance History',
        category: 'Attendance (Read-Only)',
        description: 'Review your recorded attendance entries and summary across your active course offerings.',
        to: '/student/attendance',
    },
    {
        id: 'assignments',
        title: 'Assignments',
        category: 'Coursework',
        description: 'Review coursework instructions, submit plain-text responses, and view published grades.',
        to: '/student/assignments',
    },
    {
        id: 'assessments',
        title: 'Assessments & Results',
        category: 'Evaluation',
        description: 'View assessment schedules and your official published scores and instructor remarks.',
        to: '/student/assessments',
    },
    {
        id: 'finance',
        title: 'Financial Overview',
        category: 'Finance (Read-Only)',
        description: 'Review assigned school fees, verified vs pending payments, and your outstanding balance.',
        to: '/student/finance',
    },
];

export const StudentDashboardPage: React.FC = () => {
    const { user } = useAuth();
    const {
        dashboardData,
        isLoading,
        error,
        errorKind,
        access,
        schoolName,
        reload,
    } = useStudentDashboard();

    if (!access.canAccessProtectedResources) {
        return <StudentAccountStatusPage accessEvaluation={access} />;
    }

    const fullName =
        [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() || 'Student';
    const effectiveSchoolName = dashboardData?.schoolName || schoolName;

    return (
        <div className="mx-auto max-w-7xl space-y-6">
            <DashboardPageHeader
                title="Student Learning Center"
                subtitle={`Welcome, ${fullName}${effectiveSchoolName ? ` • ${effectiveSchoolName}` : ''}`}
            />

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3 text-xs shadow-sm">
                <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-medium text-gray-600">Account Status:</span>
                    {access.accountStatus && (
                        <StudentAccountStatusBadge status={access.accountStatus} />
                    )}
                </div>
                <span className="text-gray-500">
                    Enrollment eligibility and payment status remain independent policies.
                </span>
            </div>

            <StudentAsyncSection
                isLoading={isLoading}
                loadingMessage="Loading your student overview..."
                error={error}
                errorKind={errorKind}
                backendPendingTitle="Student Dashboard Data Awaiting Backend Implementation"
                backendPendingHint="Expected endpoints: GET /student/dashboard (or fallback GET /student/enrollments + GET /student/courses)"
                onRetry={reload}
                isEmpty={false}
                emptyTitle="No Student Overview Available"
                emptyDescription="Your dashboard summary could not be retrieved."
            >
                {dashboardData && (
                    <div className="space-y-6">
                        {dashboardData.partialWarning && (
                            <div
                                role="status"
                                className="rounded-md border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950"
                            >
                                <span className="font-semibold">Partial Course Data Notice: </span>
                                {dashboardData.partialWarning}
                            </div>
                        )}

                        {/* Real Aggregate Metrics Only — Unavailable Values Stay Explicit */}
                        <div
                            className={`grid grid-cols-1 gap-4 ${
                                dashboardData.openAssignmentCount !== null ||
                                dashboardData.upcomingAssessmentCount !== null
                                    ? 'sm:grid-cols-2 lg:grid-cols-5'
                                    : 'sm:grid-cols-3'
                            }`}
                        >
                            <DashboardOverviewCard title="Active Enrollments">
                                <p className="text-2xl font-bold text-gray-900">
                                    {dashboardData.activeEnrollmentCount !== null
                                        ? dashboardData.activeEnrollmentCount
                                        : 'Unavailable'}
                                </p>
                                {dashboardData.totalEnrollmentCount !== null && (
                                    <p className="mt-1 text-xs text-gray-500">
                                        {dashboardData.totalEnrollmentCount} total recorded
                                        enrollment(s)
                                    </p>
                                )}
                            </DashboardOverviewCard>

                            <DashboardOverviewCard title="Enrolled Active Courses">
                                <p className="text-2xl font-bold text-gray-900">
                                    {dashboardData.enrolledCourseCount !== null
                                        ? dashboardData.enrolledCourseCount
                                        : 'Unavailable'}
                                </p>
                                <p className="mt-1 text-xs text-gray-500">
                                    Resolved strictly from ACTIVE enrollments
                                </p>
                            </DashboardOverviewCard>

                            <DashboardOverviewCard title="Current Academic Period">
                                <p className="text-base font-semibold text-gray-900">
                                    {[
                                        dashboardData.currentAcademicYearName,
                                        dashboardData.currentTermName,
                                    ]
                                        .filter(Boolean)
                                        .join(' • ') || 'Not specified'}
                                </p>
                                <p className="mt-1 text-xs text-gray-500">
                                    From authoritative backend records
                                </p>
                            </DashboardOverviewCard>

                            {dashboardData.openAssignmentCount !== null && (
                                <DashboardOverviewCard title="Open Assignments">
                                    <p className="text-2xl font-bold text-gray-900">
                                        {dashboardData.openAssignmentCount}
                                    </p>
                                    <Link
                                        to="/student/assignments"
                                        className="mt-1 inline-block text-xs font-medium text-blue-700 hover:underline"
                                    >
                                        View assignments →
                                    </Link>
                                </DashboardOverviewCard>
                            )}

                            {dashboardData.upcomingAssessmentCount !== null && (
                                <DashboardOverviewCard title="Upcoming Assessments">
                                    <p className="text-2xl font-bold text-gray-900">
                                        {dashboardData.upcomingAssessmentCount}
                                    </p>
                                    <Link
                                        to="/student/assessments"
                                        className="mt-1 inline-block text-xs font-medium text-blue-700 hover:underline"
                                    >
                                        View assessments →
                                    </Link>
                                </DashboardOverviewCard>
                            )}
                        </div>

                        {dashboardData.activePrograms && dashboardData.activePrograms.length > 0 && (
                            <DashboardOverviewCard title="Current Active Programs & Enrollments">
                                <div className="space-y-3">
                                    {dashboardData.activePrograms.map((enrollment) => {
                                        const contextText =
                                            formatStudentEnrollmentContextLabel(enrollment);
                                        return (
                                            <div
                                                key={enrollment.id}
                                                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-gray-200 px-3.5 py-2.5 text-xs"
                                            >
                                                <div>
                                                    <p className="font-semibold text-gray-900">
                                                        {enrollment.programName ||
                                                            enrollment.courseTitle ||
                                                            'Active Enrollment'}
                                                    </p>
                                                    {contextText && (
                                                        <p className="mt-0.5 text-gray-600">
                                                            {contextText}
                                                        </p>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <EnrollmentTypeBadge
                                                        type={enrollment.enrollmentType}
                                                    />
                                                    <EnrollmentStatusBadge
                                                        status={enrollment.status}
                                                    />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </DashboardOverviewCard>
                        )}

                        {dashboardData.recentCourses && dashboardData.recentCourses.length > 0 && (
                            <DashboardOverviewCard title="Active Enrolled Courses">
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                    {dashboardData.recentCourses.map((course) => (
                                        <Link
                                            key={course.offeringId}
                                            to={`/student/courses?offeringId=${encodeURIComponent(
                                                course.offeringId
                                            )}`}
                                            className="rounded-md border border-gray-200 p-3.5 text-xs transition-colors hover:border-blue-300 hover:bg-blue-50/30"
                                        >
                                            <p className="font-semibold text-gray-900">
                                                {course.courseTitle}
                                                {course.courseCode ? ` (${course.courseCode})` : ''}
                                            </p>
                                            <p className="mt-1 text-gray-600">
                                                {course.programName || 'Standalone Course'}
                                            </p>
                                        </Link>
                                    ))}
                                </div>
                            </DashboardOverviewCard>
                        )}
                    </div>
                )}
            </StudentAsyncSection>

            <DashboardOverviewCard title="Implemented Student Workspaces">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {STEP_7_11_WORKSPACE_SHORTCUTS.map((shortcut) => (
                        <Link
                            key={shortcut.id}
                            to={shortcut.to}
                            className="group flex flex-col justify-between rounded-lg border border-gray-200 bg-white p-4 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50/30 focus:outline-none focus:ring-2 focus:ring-blue-600"
                        >
                            <div>
                                <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">
                                    {shortcut.category}
                                </p>
                                <h3 className="mt-1 text-sm font-semibold text-gray-900 group-hover:text-blue-800">
                                    {shortcut.title}
                                </h3>
                                <p className="mt-1.5 text-xs leading-relaxed text-gray-600">
                                    {shortcut.description}
                                </p>
                            </div>
                            <span className="mt-3 text-xs font-medium text-blue-700">
                                Open workspace →
                            </span>
                        </Link>
                    ))}
                </div>
            </DashboardOverviewCard>
        </div>
    );
};
