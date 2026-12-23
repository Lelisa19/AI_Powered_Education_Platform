import React from 'react';
import { Link } from 'react-router-dom';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardOverviewCard } from '../../../components/Dashboards/DashboardOverviewCard';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { useAuth } from '../../../hooks/useAuth';
import { AcademicCalendarStatusBadge } from '../../academic/components/AcademicStatusBadge';
import {
    OfferingLifecycleBadge,
    ProgramTypeBadge,
} from '../../programs-courses/components/CatalogBadgesAndPagination';
import {
    TeacherAssignmentScopeBadge,
    TeacherInstructorRoleBadge,
} from '../components/TeacherPortalBadges';
import { useTeacherDashboard } from '../hooks/useTeacherDashboard';
import { formatTeacherAssignmentContextLabel } from '../schemas/teacher-portal-schema';

interface TeacherWorkspaceShortcut {
    id: string;
    title: string;
    subtitle: string;
    description: string;
    to: string;
    actionLabel: string;
    isImplemented: boolean;
}

const TEACHER_DASHBOARD_PREVIEW_LIMIT = 6;

export const TeacherDashboardPage: React.FC = () => {
    const { user } = useAuth();
    const {
        assignments,
        assignmentsPagination,
        isLoading,
        error,
        errorKind,
        authOrTenantError,
        isSchoolSessionValid,
        schoolName,
        tenantId,
        hostname,
        canViewClasses,
        canViewStudentRoster,
        canViewAssignments,
        canViewAttendance,
        canViewAssessments,
        canViewAnnouncements,
        hasAnyWorkspacePermission,
        hasZeroPermissions,
        reload,
    } = useTeacherDashboard();

    const teacherFullName =
        [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() || 'Teacher';

    const permittedShortcuts: TeacherWorkspaceShortcut[] = [];
    if (canViewClasses) {
        permittedShortcuts.push({
            id: 'classes',
            title: 'My Classes',
            subtitle: canViewStudentRoster
                ? 'Assigned courses & student rosters'
                : 'Assigned courses & teaching details',
            description: canViewStudentRoster
                ? 'View your assigned program and standalone courses, teaching scope, and assignment-scoped student rosters.'
                : 'Inspect your assigned program and standalone course offerings and instructional details.',
            to: '/teacher/classes',
            actionLabel: 'Open My Classes',
            isImplemented: true,
        });
    }
    if (canViewAssignments) {
        permittedShortcuts.push({
            id: 'assignments',
            title: 'Assignments',
            subtitle: 'Coursework & submissions',
            description:
                'Create and manage coursework assignments and inspect student submissions for your assigned classes.',
            to: '/teacher/assignments',
            actionLabel: 'Open Assignments',
            isImplemented: true,
        });
    }
    if (canViewAttendance) {
        permittedShortcuts.push({
            id: 'attendance',
            title: 'Attendance',
            subtitle: 'Daily offering attendance',
            description:
                'Record and inspect daily attendance sheets and attendance history for your authorized offerings.',
            to: '/teacher/attendance',
            actionLabel: 'Open Attendance',
            isImplemented: true,
        });
    }
    if (canViewAssessments) {
        permittedShortcuts.push({
            id: 'assessments',
            title: 'Assessments',
            subtitle: 'Exams, quizzes & scorebook',
            description:
                'Create assessments, publish results, and maintain student score records for your assigned offerings.',
            to: '/teacher/assessments',
            actionLabel: 'Open Assessments',
            isImplemented: true,
        });
    }
    if (canViewAnnouncements) {
        permittedShortcuts.push({
            id: 'announcements',
            title: 'Announcements',
            subtitle: 'Course notices & updates',
            description: 'Create, publish, and manage plain-text course announcements scoped to your assigned offerings.',
            to: '/teacher/announcements',
            actionLabel: 'Open Announcements',
            isImplemented: true,
        });
    }

    const totalAssignedCount = assignmentsPagination?.total ?? assignments.length;
    const programCourseCount = assignments.filter(
        (item) => item.scope === 'PROGRAM_COURSE'
    ).length;
    const standaloneCourseCount = assignments.filter(
        (item) => item.scope === 'STANDALONE_COURSE'
    ).length;
    const distinctSectionNames = Array.from(
        new Set(
            assignments
                .map((item) => item.sectionName?.trim())
                .filter((name): name is string => Boolean(name))
        )
    );
    const previewAssignments = assignments.slice(0, TEACHER_DASHBOARD_PREVIEW_LIMIT);

    return (
        <div className="mx-auto max-w-7xl space-y-8">
            {/* Header */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <DashboardPageHeader
                    title="Teacher Portal"
                    subtitle={`Welcome back, ${teacherFullName}. Review your teaching assignments and access your authorized classroom workspaces.`}
                />
                {isSchoolSessionValid && canViewClasses && (
                    <button
                        type="button"
                        onClick={reload}
                        disabled={isLoading}
                        className="inline-flex items-center self-start rounded-md border border-gray-300 bg-white px-3.5 py-2 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 sm:self-auto"
                        aria-label="Refresh teacher dashboard"
                    >
                        <svg
                            className={`mr-2 h-4 w-4 text-gray-500 ${isLoading ? 'animate-spin' : ''}`}
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            aria-hidden="true"
                        >
                            <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                            />
                        </svg>
                        Refresh
                    </button>
                )}
            </div>

            {/* Authentication or Tenant Validation Failure */}
            {authOrTenantError ? (
                <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-800 shadow-sm"
                >
                    <h2 className="font-semibold text-red-900">
                        Authentication or Tenant Validation Failed
                    </h2>
                    <p className="mt-1 text-xs text-red-800">{authOrTenantError}</p>
                </div>
            ) : (
                <>
                    {/* Verified Account & School Context */}
                    <section aria-labelledby="teacher-account-context-heading">
                        <div className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
                            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                <div>
                                    <h2
                                        id="teacher-account-context-heading"
                                        className="text-sm font-semibold text-gray-900"
                                    >
                                        Account &amp; School Context
                                    </h2>
                                    <p className="mt-0.5 text-xs text-gray-500">
                                        Verified multi-tenant session details for your teaching
                                        workspace.
                                    </p>
                                </div>
                                <span className="inline-flex items-center self-start rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 sm:self-auto">
                                    Teacher Role
                                </span>
                            </div>

                            <dl className="mt-4 grid grid-cols-1 gap-4 border-t border-gray-100 pt-4 text-xs sm:grid-cols-3">
                                <div>
                                    <dt className="font-medium text-gray-500">Instructor</dt>
                                    <dd className="mt-1 font-semibold text-gray-900">
                                        {teacherFullName}
                                    </dd>
                                    {user?.email && (
                                        <dd className="mt-0.5 text-gray-500">{user.email}</dd>
                                    )}
                                </div>
                                <div>
                                    <dt className="font-medium text-gray-500">Active School</dt>
                                    <dd className="mt-1 font-semibold text-gray-900">
                                        {schoolName || hostname}
                                    </dd>
                                    <dd className="mt-0.5 font-mono text-[11px] text-gray-500">
                                        {hostname}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="font-medium text-gray-500">Tenant Scope</dt>
                                    <dd className="mt-1 font-mono text-gray-700">{tenantId}</dd>
                                    <dd className="mt-0.5 text-gray-500">
                                        {user?.accountType === 'SCHOOL'
                                            ? `${user.permissions.length} granted permission(s)`
                                            : ''}
                                    </dd>
                                </div>
                            </dl>
                        </div>
                    </section>

                    {/* Zero-Permission / Missing Functional Permissions Notice */}
                    {(!hasAnyWorkspacePermission || hasZeroPermissions) && (
                        <section aria-labelledby="teacher-access-status-heading">
                            <div className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900 shadow-sm">
                                <h2
                                    id="teacher-access-status-heading"
                                    className="font-semibold text-amber-900"
                                >
                                    Functional Permissions Pending
                                </h2>
                                <p className="mt-1 text-xs text-amber-800">
                                    {hasZeroPermissions
                                        ? 'Your teacher account currently has no functional permissions assigned (permissions list is empty). Contact your School Administrator to grant access to My Classes (courses.read) or other classroom tools.'
                                        : 'Your account does not currently hold functional permissions for Teacher Portal workspaces. Contact your School Administrator if you expect access to assigned courses or teaching modules.'}
                                </p>
                            </div>
                        </section>
                    )}

                    {/* Authorized Feature Shortcuts (Only renders permitted shortcuts) */}
                    {permittedShortcuts.length > 0 && (
                        <section aria-labelledby="teacher-shortcuts-heading">
                            <h2
                                id="teacher-shortcuts-heading"
                                className="mb-4 text-base font-semibold text-gray-900"
                            >
                                Authorized Workspaces
                            </h2>
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                                {permittedShortcuts.map((shortcut) => (
                                    <Link
                                        key={shortcut.id}
                                        to={shortcut.to}
                                        className="group flex flex-col justify-between rounded-lg border border-gray-200 bg-white p-5 shadow-sm transition-all hover:border-blue-400 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
                                    >
                                        <div>
                                            <div className="flex items-start justify-between gap-2">
                                                <div>
                                                    <h3 className="text-sm font-semibold text-gray-900 group-hover:text-blue-600">
                                                        {shortcut.title}
                                                    </h3>
                                                    <p className="text-xs text-gray-500">
                                                        {shortcut.subtitle}
                                                    </p>
                                                </div>
                                                <span
                                                    className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                                                        shortcut.isImplemented
                                                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                                            : 'border-amber-200 bg-amber-50 text-amber-800'
                                                    }`}
                                                >
                                                    {shortcut.isImplemented
                                                        ? 'Available'
                                                        : 'Not Yet Implemented'}
                                                </span>
                                            </div>
                                            <p className="mt-3 text-xs text-gray-600">
                                                {shortcut.description}
                                            </p>
                                        </div>
                                        <span className="mt-4 inline-flex items-center text-xs font-medium text-blue-600 group-hover:underline">
                                            {shortcut.actionLabel} &rarr;
                                        </span>
                                    </Link>
                                ))}
                            </div>
                        </section>
                    )}

                    {/* Assigned Teaching Overview (only called when `courses.read` is held) */}
                    {hasAnyWorkspacePermission && (
                        <section aria-labelledby="assigned-teaching-overview-heading">
                            <DashboardOverviewCard title="Assigned Courses & Classes">
                                {!canViewClasses ? (
                                    <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                                        <p className="font-semibold text-amber-800">
                                            Assigned Course Overview Restricted
                                        </p>
                                        <p className="mt-1">
                                            Viewing your assigned courses and classes requires{' '}
                                            <code className="font-mono font-semibold">
                                                courses.read
                                            </code>{' '}
                                            permission.
                                        </p>
                                    </div>
                                ) : isLoading ? (
                                    <div className="space-y-4" aria-busy="true">
                                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                                            <div className="h-20 animate-pulse rounded-lg bg-gray-100" />
                                            <div className="h-20 animate-pulse rounded-lg bg-gray-100" />
                                            <div className="h-20 animate-pulse rounded-lg bg-gray-100" />
                                        </div>
                                        <div className="h-24 animate-pulse rounded-lg bg-gray-100" />
                                    </div>
                                ) : errorKind === 'BACKEND_UNAVAILABLE' ? (
                                    <div className="space-y-4">
                                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                                            <p className="font-semibold text-amber-800">
                                                Backend Pending: Teaching Assignments Endpoint
                                            </p>
                                            <p className="mt-1 text-amber-800">
                                                {error ||
                                                    'Your assigned courses summary will appear once GET /teacher/assignments is implemented on the backend.'}
                                            </p>
                                        </div>
                                        <DashboardEmptyState
                                            headingLevel="h3"
                                            title="Assigned Classes Pending Backend Integration"
                                            description="Once backend teacher endpoints are deployed, your program courses, standalone courses, and sections will load here automatically."
                                        />
                                    </div>
                                ) : errorKind !== 'NONE' ? (
                                    <div
                                        role="alert"
                                        className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800"
                                    >
                                        <p className="font-semibold">
                                            {errorKind === 'PERMISSION_DENIED'
                                                ? 'Permission Denied'
                                                : errorKind === 'AUTH_ERROR'
                                                  ? 'Authentication Validation Error'
                                                  : errorKind === 'SECURITY_OR_CONTRACT'
                                                    ? 'Response Verification Failed'
                                                    : 'Unable to Load Teaching Assignments'}
                                        </p>
                                        <p className="mt-1">{error}</p>
                                        {(errorKind === 'REQUEST_FAILED' ||
                                            errorKind === 'AUTH_ERROR') && (
                                            <button
                                                type="button"
                                                onClick={reload}
                                                className="mt-2 font-medium text-red-900 underline hover:no-underline"
                                            >
                                                Try again
                                            </button>
                                        )}
                                    </div>
                                ) : (
                                    <div className="space-y-6">
                                        {/* Real Assignment Summary Cards (no fabricated metrics) */}
                                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                                            <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4">
                                                <p className="text-xs font-medium text-gray-500">
                                                    Assigned Courses
                                                </p>
                                                <p className="mt-1 text-2xl font-bold text-gray-900">
                                                    {totalAssignedCount}
                                                </p>
                                                <p className="mt-1 text-xs text-gray-500">
                                                    {programCourseCount} program &bull;{' '}
                                                    {standaloneCourseCount} standalone
                                                </p>
                                            </div>
                                            <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4">
                                                <p className="text-xs font-medium text-gray-500">
                                                    Assigned Sections
                                                </p>
                                                <p className="mt-1 text-2xl font-bold text-gray-900">
                                                    {distinctSectionNames.length}
                                                </p>
                                                <p className="mt-1 text-xs text-gray-500">
                                                    {distinctSectionNames.length > 0
                                                        ? distinctSectionNames
                                                              .slice(0, 3)
                                                              .map((s) => `Section ${s}`)
                                                              .join(', ')
                                                        : 'No section-bound assignments in view'}
                                                </p>
                                            </div>
                                            <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4">
                                                <p className="text-xs font-medium text-gray-500">
                                                    Student Roster Access
                                                </p>
                                                <p className="mt-1 text-sm font-semibold text-gray-900">
                                                    {canViewStudentRoster
                                                        ? 'Authorized'
                                                        : 'Restricted'}
                                                </p>
                                                <p className="mt-1 text-xs text-gray-500">
                                                    {canViewStudentRoster
                                                        ? 'Permitted via courses.read + students.read'
                                                        : 'Requires students.read permission'}
                                                </p>
                                            </div>
                                        </div>

                                        {assignments.length === 0 ? (
                                            <DashboardEmptyState
                                                headingLevel="h3"
                                                title="No Teaching Assignments Yet"
                                                description="You have not been assigned to any courses or sections yet. Assigned courses will appear here once configured by your School Administrator."
                                            />
                                        ) : (
                                            <div className="space-y-3">
                                                <div className="flex items-center justify-between">
                                                    <h3
                                                        id="assigned-teaching-overview-heading"
                                                        className="text-sm font-semibold text-gray-900"
                                                    >
                                                        Recent Teaching Assignments
                                                    </h3>
                                                    <Link
                                                        to="/teacher/classes"
                                                        className="text-xs font-medium text-blue-600 hover:text-blue-800 hover:underline"
                                                    >
                                                        View all assigned classes &rarr;
                                                    </Link>
                                                </div>

                                                <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
                                                    {previewAssignments.map((assignment) => (
                                                        <div
                                                            key={assignment.id}
                                                            className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                                                        >
                                                            <div className="space-y-1.5">
                                                                <div className="flex flex-wrap items-center gap-2">
                                                                    <span className="text-sm font-semibold text-gray-900">
                                                                        {assignment.courseTitle}
                                                                    </span>
                                                                    {assignment.courseCode && (
                                                                        <span className="font-mono text-xs text-gray-500">
                                                                            ({assignment.courseCode}
                                                                            )
                                                                        </span>
                                                                    )}
                                                                    <TeacherAssignmentScopeBadge
                                                                        scope={assignment.scope}
                                                                    />
                                                                    {assignment.programType && (
                                                                        <ProgramTypeBadge
                                                                            programType={
                                                                                assignment.programType
                                                                            }
                                                                        />
                                                                    )}
                                                                    {assignment.courseStatus && (
                                                                        <OfferingLifecycleBadge
                                                                            status={
                                                                                assignment.courseStatus
                                                                            }
                                                                        />
                                                                    )}
                                                                    <TeacherInstructorRoleBadge
                                                                        isPrimaryInstructor={
                                                                            assignment.isPrimaryInstructor
                                                                        }
                                                                    />
                                                                </div>

                                                                <p className="text-xs text-gray-600">
                                                                    {formatTeacherAssignmentContextLabel(
                                                                        assignment
                                                                    )}
                                                                </p>

                                                                <div className="flex flex-wrap items-center gap-2">
                                                                    {assignment.academicYearName &&
                                                                        assignment.academicYearStatus && (
                                                                            <span className="inline-flex items-center gap-1 text-[11px] text-gray-500">
                                                                                <span>
                                                                                    Year:
                                                                                </span>
                                                                                <AcademicCalendarStatusBadge
                                                                                    status={
                                                                                        assignment.academicYearStatus
                                                                                    }
                                                                                />
                                                                            </span>
                                                                        )}
                                                                    {assignment.termName &&
                                                                        assignment.termStatus && (
                                                                            <span className="inline-flex items-center gap-1 text-[11px] text-gray-500">
                                                                                <span>
                                                                                    Term:
                                                                                </span>
                                                                                <AcademicCalendarStatusBadge
                                                                                    status={
                                                                                        assignment.termStatus
                                                                                    }
                                                                                />
                                                                            </span>
                                                                        )}
                                                                </div>
                                                            </div>

                                                            <div className="shrink-0">
                                                                <Link
                                                                    to={`/teacher/classes?assignmentId=${encodeURIComponent(
                                                                        assignment.id
                                                                    )}`}
                                                                    className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                                                                >
                                                                    {canViewStudentRoster
                                                                        ? 'Open Class & Roster'
                                                                        : 'View Details'}
                                                                </Link>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </DashboardOverviewCard>
                        </section>
                    )}
                </>
            )}
        </div>
    );
};
