import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { AcademicCalendarStatusBadge } from '../../academic/components/AcademicStatusBadge';
import {
    CatalogPaginationBar,
    OfferingLifecycleBadge,
    ProgramTypeBadge,
} from '../../programs-courses/components/CatalogBadgesAndPagination';
import { TeacherAssignmentDetailModal } from '../components/TeacherAssignmentDetailModal';
import {
    TeacherAssignmentScopeBadge,
    TeacherInstructorRoleBadge,
} from '../components/TeacherPortalBadges';
import {
    type TeacherClassesScopeFilter,
    useTeacherClasses,
} from '../hooks/useTeacherClasses';
import type { TeacherAssignedCourseRecord } from '../types/teacher-portal.types';

const SCOPE_FILTER_OPTIONS: ReadonlyArray<{
    value: TeacherClassesScopeFilter;
    label: string;
}> = [
    { value: 'ALL', label: 'All Assignments' },
    { value: 'PROGRAM_COURSE', label: 'Program Courses' },
    { value: 'STANDALONE_COURSE', label: 'Standalone Courses' },
];

export const TeacherClassesPage: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const urlAssignmentId = searchParams.get('assignmentId')?.trim() || null;

    const {
        assignments,
        pagination,
        isLoading,
        error,
        errorKind,
        authOrTenantError,
        filters,
        searchInput,
        setSearchInput,
        setScopeFilter,
        setPage,
        resetFilters,
        reload,
        selectedAssignmentId,
        selectedAssignmentSummary,
        selectedAssignmentDetail,
        isDetailLoading,
        detailError,
        detailErrorKind,
        retryAssignmentDetail,
        hasRequiredPermission,
        canViewStudentRoster,
        isSchoolSessionValid,
        schoolName,
    } = useTeacherClasses({ selectedAssignmentId: urlAssignmentId });

    const handleSelectAssignment = (assignment: TeacherAssignedCourseRecord) => {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.set('assignmentId', assignment.id);
        setSearchParams(nextParams, { replace: false });
    };

    const handleCloseDetailModal = () => {
        if (searchParams.has('assignmentId')) {
            const nextParams = new URLSearchParams(searchParams);
            nextParams.delete('assignmentId');
            setSearchParams(nextParams, { replace: true });
        }
    };

    const hasActiveFilters = searchInput.trim() !== '' || filters.scope !== 'ALL';
    const programAssignmentsCount = assignments.filter(
        (item) => item.scope === 'PROGRAM_COURSE'
    ).length;
    const standaloneAssignmentsCount = assignments.filter(
        (item) => item.scope === 'STANDALONE_COURSE'
    ).length;

    return (
        <div className="mx-auto max-w-7xl space-y-6">
            {/* Page Header */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <DashboardPageHeader
                    title="My Classes & Assigned Courses"
                    subtitle={
                        schoolName
                            ? `Review your assigned program and standalone courses at ${schoolName}.`
                            : 'Review your assigned program courses, standalone courses, and class rosters.'
                    }
                />
                <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                    <Link
                        to="/teacher"
                        className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                    >
                        &larr; Dashboard
                    </Link>
                    {isSchoolSessionValid && hasRequiredPermission && (
                        <button
                            type="button"
                            onClick={reload}
                            disabled={isLoading}
                            className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
                            aria-label="Refresh assigned classes"
                        >
                            <svg
                                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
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
            </div>

            {/* Session or Tenant Failure */}
            {authOrTenantError ? (
                <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-800 shadow-sm"
                >
                    <p className="font-semibold text-red-900">
                        Authentication or Tenant Validation Failed
                    </p>
                    <p className="mt-1 text-xs">{authOrTenantError}</p>
                </div>
            ) : !hasRequiredPermission ? (
                <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-5 text-xs text-red-800 shadow-sm"
                >
                    <p className="font-semibold">Access Restricted</p>
                    <p className="mt-1">
                        Viewing your assigned classes and courses requires{' '}
                        <code className="font-mono font-semibold">courses.read</code> permission.
                        Contact your School Administrator if you believe this is in error.
                    </p>
                </div>
            ) : (
                <>
                    {/* Roster Permission Notice when courses.read is held without students.read */}
                    {!canViewStudentRoster && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 shadow-sm">
                            <p className="font-semibold text-amber-800">
                                Course View Active &mdash; Student Roster Restricted
                            </p>
                            <p className="mt-1 text-amber-800">
                                You can inspect your assigned courses with{' '}
                                <code className="font-mono font-semibold">courses.read</code>.
                                Viewing assignment-scoped student rosters also requires{' '}
                                <code className="font-mono font-semibold">students.read</code>{' '}
                                permission.
                            </p>
                        </div>
                    )}

                    {/* Search & Scope Filter Bar */}
                    <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="relative max-w-md flex-1">
                                <label htmlFor="teacher-classes-search" className="sr-only">
                                    Search assigned courses, programs, or sections
                                </label>
                                <input
                                    id="teacher-classes-search"
                                    type="text"
                                    value={searchInput}
                                    onChange={(e) => setSearchInput(e.target.value)}
                                    placeholder="Search by course title, code, program, or section..."
                                    className="block w-full rounded-md border border-gray-300 py-2 pl-9 pr-3 text-xs shadow-sm placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                />
                                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
                                    <svg
                                        className="h-4 w-4 text-gray-400"
                                        fill="none"
                                        viewBox="0 0 24 24"
                                        stroke="currentColor"
                                        aria-hidden="true"
                                    >
                                        <path
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                            strokeWidth={2}
                                            d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                                        />
                                    </svg>
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                                <div
                                    className="inline-flex rounded-md shadow-sm"
                                    role="group"
                                    aria-label="Filter assignments by teaching scope"
                                >
                                    {SCOPE_FILTER_OPTIONS.map((option, idx) => {
                                        const isActive = filters.scope === option.value;
                                        const roundedClass =
                                            idx === 0
                                                ? 'rounded-l-md'
                                                : idx === SCOPE_FILTER_OPTIONS.length - 1
                                                  ? 'rounded-r-md border-l-0'
                                                  : 'border-l-0';

                                        return (
                                            <button
                                                key={option.value}
                                                type="button"
                                                onClick={() => setScopeFilter(option.value)}
                                                className={`border px-3 py-1.5 text-xs font-medium ${roundedClass} ${
                                                    isActive
                                                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                                                        : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                                                }`}
                                            >
                                                {option.label}
                                            </button>
                                        );
                                    })}
                                </div>

                                {hasActiveFilters && (
                                    <button
                                        type="button"
                                        onClick={resetFilters}
                                        className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 shadow-sm hover:bg-gray-50"
                                    >
                                        Clear Filters
                                    </button>
                                )}
                            </div>
                        </div>

                        {assignments.length > 0 && errorKind === 'NONE' && (
                            <div className="grid grid-cols-1 gap-2 border-t border-gray-100 pt-3 text-xs sm:grid-cols-3">
                                <div className="rounded bg-gray-50 p-2">
                                    <span className="text-gray-500">Shown Assignments:</span>{' '}
                                    <span className="font-semibold text-gray-900">
                                        {assignments.length}
                                    </span>
                                    {pagination?.total !== undefined &&
                                        pagination.total !== assignments.length && (
                                            <span className="text-gray-500">
                                                {' '}
                                                (of {pagination.total} total)
                                            </span>
                                        )}
                                </div>
                                <div className="rounded bg-gray-50 p-2">
                                    <span className="text-gray-500">Program Courses:</span>{' '}
                                    <span className="font-semibold text-indigo-800">
                                        {programAssignmentsCount}
                                    </span>
                                </div>
                                <div className="rounded bg-gray-50 p-2">
                                    <span className="text-gray-500">Standalone Courses:</span>{' '}
                                    <span className="font-semibold text-teal-800">
                                        {standaloneAssignmentsCount}
                                    </span>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Backend Unavailable / Error / Loaded States */}
                    {errorKind === 'BACKEND_UNAVAILABLE' ? (
                        <div className="space-y-4">
                            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 shadow-sm">
                                <p className="font-semibold text-amber-800">
                                    Backend Notice: Teacher Assignments Endpoint Pending
                                </p>
                                <p className="mt-1 text-amber-800">
                                    {error ||
                                        'The self-scoped teaching assignments endpoint (GET /teacher/assignments) is awaiting backend implementation.'}
                                </p>
                            </div>
                            <DashboardEmptyState
                                title="Assigned Classes Endpoint Not Yet Active"
                                description="Once GET /teacher/assignments and GET /teacher/assignments/:assignmentId/students are deployed on the backend, your assigned courses and student rosters will appear here."
                            />
                        </div>
                    ) : errorKind !== 'NONE' ? (
                        <div
                            role="alert"
                            className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800 shadow-sm"
                        >
                            <p className="font-semibold">
                                {errorKind === 'PERMISSION_DENIED'
                                    ? 'Permission Denied'
                                    : errorKind === 'AUTH_ERROR'
                                      ? 'Session Authentication Failed'
                                      : errorKind === 'SECURITY_OR_CONTRACT'
                                        ? 'Assignment Response Validation Failed'
                                        : 'Unable to Load Assigned Classes'}
                            </p>
                            <p className="mt-1">{error}</p>
                            {(errorKind === 'REQUEST_FAILED' || errorKind === 'AUTH_ERROR') && (
                                <button
                                    type="button"
                                    onClick={reload}
                                    className="mt-2 font-medium text-red-900 underline hover:no-underline"
                                >
                                    Try Again
                                </button>
                            )}
                        </div>
                    ) : isLoading ? (
                        <div
                            className="grid grid-cols-1 gap-4 md:grid-cols-2"
                            aria-busy="true"
                            aria-label="Loading assigned courses"
                        >
                            {Array.from({ length: 4 }).map((_, index) => (
                                <div
                                    key={`class-skeleton-${index}`}
                                    className="animate-pulse space-y-3 rounded-lg border border-gray-200 bg-white p-5 shadow-sm"
                                >
                                    <div className="h-4 w-48 rounded bg-gray-200" />
                                    <div className="h-3 w-32 rounded bg-gray-100" />
                                    <div className="h-12 rounded bg-gray-100" />
                                </div>
                            ))}
                        </div>
                    ) : assignments.length === 0 ? (
                        hasActiveFilters ? (
                            <div className="rounded-lg border border-gray-200 bg-white p-8 text-center shadow-sm">
                                <p className="text-sm font-semibold text-gray-900">
                                    No Matching Teaching Assignments
                                </p>
                                <p className="mt-1 text-xs text-gray-500">
                                    Try adjusting your search keywords or switching the teaching
                                    scope filter.
                                </p>
                                <button
                                    type="button"
                                    onClick={resetFilters}
                                    className="mt-4 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                >
                                    Reset Filters
                                </button>
                            </div>
                        ) : (
                            <DashboardEmptyState
                                title="No Assigned Courses or Classes"
                                description="You do not have any course or class teaching assignments yet. Once a School Administrator assigns courses to your account, they will appear here."
                            />
                        )
                    ) : (
                        <div className="space-y-4">
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                {assignments.map((assignment) => {
                                    const isProgramCourse = assignment.scope === 'PROGRAM_COURSE';

                                    return (
                                        <article
                                            key={assignment.id}
                                            className="flex flex-col justify-between rounded-lg border border-gray-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md"
                                        >
                                            <div className="space-y-3">
                                                {/* Title + Lifecycle Badges */}
                                                <div className="flex flex-wrap items-start justify-between gap-2">
                                                    <div>
                                                        <h2 className="text-base font-semibold text-gray-900">
                                                            {assignment.courseTitle}
                                                        </h2>
                                                        {assignment.courseCode && (
                                                            <p className="mt-0.5 font-mono text-xs text-gray-500">
                                                                {assignment.courseCode}
                                                            </p>
                                                        )}
                                                    </div>
                                                    {assignment.courseStatus && (
                                                        <OfferingLifecycleBadge
                                                            status={assignment.courseStatus}
                                                        />
                                                    )}
                                                </div>

                                                {/* Scope & Role Pills */}
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <TeacherAssignmentScopeBadge
                                                        scope={assignment.scope}
                                                    />
                                                    {assignment.programType && (
                                                        <ProgramTypeBadge
                                                            programType={assignment.programType}
                                                        />
                                                    )}
                                                    <TeacherInstructorRoleBadge
                                                        isPrimaryInstructor={
                                                            assignment.isPrimaryInstructor
                                                        }
                                                    />
                                                </div>

                                                {/* Explicit Scope-Accurate Metadata */}
                                                <dl className="grid grid-cols-1 gap-2.5 border-t border-gray-100 pt-3 text-xs sm:grid-cols-2">
                                                    {isProgramCourse ? (
                                                        <>
                                                            <div>
                                                                <dt className="font-medium text-gray-500">
                                                                    Program
                                                                </dt>
                                                                <dd className="mt-0.5 font-medium text-gray-900">
                                                                    {assignment.programName ||
                                                                        'Program Offering'}
                                                                </dd>
                                                            </div>
                                                            {assignment.academicClassName && (
                                                                <div>
                                                                    <dt className="font-medium text-gray-500">
                                                                        Academic Class
                                                                    </dt>
                                                                    <dd className="mt-0.5 font-medium text-gray-900">
                                                                        {
                                                                            assignment.academicClassName
                                                                        }
                                                                    </dd>
                                                                </div>
                                                            )}
                                                            {assignment.sectionName && (
                                                                <div>
                                                                    <dt className="font-medium text-gray-500">
                                                                        Section
                                                                    </dt>
                                                                    <dd className="mt-0.5 font-medium text-gray-900">
                                                                        Section{' '}
                                                                        {assignment.sectionName}
                                                                    </dd>
                                                                </div>
                                                            )}
                                                        </>
                                                    ) : (
                                                        <div className="sm:col-span-2">
                                                            <dt className="font-medium text-gray-500">
                                                                Course Offering Structure
                                                            </dt>
                                                            <dd className="mt-0.5 text-gray-700">
                                                                Standalone course offering (not
                                                                bound to a grade class or section)
                                                            </dd>
                                                        </div>
                                                    )}

                                                    {assignment.academicYearName && (
                                                        <div>
                                                            <dt className="font-medium text-gray-500">
                                                                Academic Year
                                                            </dt>
                                                            <dd className="mt-0.5 flex flex-wrap items-center gap-1.5 font-medium text-gray-900">
                                                                <span>
                                                                    {assignment.academicYearName}
                                                                </span>
                                                                {assignment.academicYearStatus && (
                                                                    <AcademicCalendarStatusBadge
                                                                        status={
                                                                            assignment.academicYearStatus
                                                                        }
                                                                    />
                                                                )}
                                                            </dd>
                                                        </div>
                                                    )}

                                                    {assignment.termName && (
                                                        <div>
                                                            <dt className="font-medium text-gray-500">
                                                                Term
                                                            </dt>
                                                            <dd className="mt-0.5 flex flex-wrap items-center gap-1.5 font-medium text-gray-900">
                                                                <span>{assignment.termName}</span>
                                                                {assignment.termStatus && (
                                                                    <AcademicCalendarStatusBadge
                                                                        status={
                                                                            assignment.termStatus
                                                                        }
                                                                    />
                                                                )}
                                                            </dd>
                                                        </div>
                                                    )}

                                                    {assignment.enrolledStudentCount !==
                                                        undefined && (
                                                        <div>
                                                            <dt className="font-medium text-gray-500">
                                                                Enrolled Students
                                                            </dt>
                                                            <dd className="mt-0.5 font-semibold text-gray-900">
                                                                {assignment.enrolledStudentCount}
                                                            </dd>
                                                        </div>
                                                    )}
                                                </dl>
                                            </div>

                                            <div className="mt-4 flex items-center justify-end border-t border-gray-100 pt-3">
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        handleSelectAssignment(assignment)
                                                    }
                                                    className="inline-flex items-center rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
                                                >
                                                    {canViewStudentRoster
                                                        ? 'Inspect Details & Roster'
                                                        : 'Inspect Assignment Details'}
                                                </button>
                                            </div>
                                        </article>
                                    );
                                })}
                            </div>

                            <CatalogPaginationBar
                                pagination={pagination}
                                isLoading={isLoading}
                                itemLabel="teaching assignments"
                                onPageChange={setPage}
                            />
                        </div>
                    )}
                </>
            )}

            {/* Assignment Details & Scoped Student Roster Modal */}
            <TeacherAssignmentDetailModal
                assignmentId={selectedAssignmentId}
                assignmentSummary={selectedAssignmentSummary}
                assignmentDetail={selectedAssignmentDetail}
                isDetailLoading={isDetailLoading}
                detailError={detailError}
                detailErrorKind={detailErrorKind}
                canViewStudentRoster={canViewStudentRoster}
                onRetryDetail={retryAssignmentDetail}
                onClose={handleCloseDetailModal}
            />
        </div>
    );
};
