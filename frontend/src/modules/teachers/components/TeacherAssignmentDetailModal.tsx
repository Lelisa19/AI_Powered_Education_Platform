import React from 'react';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import { AcademicCalendarStatusBadge } from '../../academic/components/AcademicStatusBadge';
import {
    EnrollmentStatusBadge,
    EnrollmentTypeBadge,
} from '../../enrollment/components/EnrollmentBadges';
import {
    CatalogPaginationBar,
    OfferingLifecycleBadge,
    ProgramTypeBadge,
} from '../../programs-courses/components/CatalogBadgesAndPagination';
import type { TeacherAssignmentDetailErrorKind } from '../hooks/useTeacherClasses';
import { useAssignmentRoster } from '../hooks/useAssignmentRoster';
import type { TeacherAssignedCourseRecord } from '../types/teacher-portal.types';
import {
    TeacherAssignmentScopeBadge,
    TeacherInstructorRoleBadge,
} from './TeacherPortalBadges';

interface TeacherAssignmentRosterSectionProps {
    assignmentId: string;
    courseTitle: string;
    isAssignmentVerified: boolean;
}

const TeacherAssignmentRosterSection: React.FC<TeacherAssignmentRosterSectionProps> = ({
    assignmentId,
    courseTitle,
    isAssignmentVerified,
}) => {
    const {
        students,
        pagination,
        isLoading,
        error,
        errorKind,
        filters,
        searchInput,
        setSearchInput,
        setPage,
        resetFilters,
        reload,
        hasRosterPermissions,
    } = useAssignmentRoster({
        assignmentId,
        isAssignmentVerified,
    });

    if (!hasRosterPermissions) {
        return (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                <p className="font-semibold text-amber-800">Student Roster Access Restricted</p>
                <p className="mt-1">
                    Viewing the assignment-scoped student roster requires both{' '}
                    <code className="font-mono font-semibold">courses.read</code> and{' '}
                    <code className="font-mono font-semibold">students.read</code> permissions.
                </p>
            </div>
        );
    }

    const totalRosterCount = pagination?.total ?? students.length;

    return (
        <section aria-labelledby="assignment-roster-heading" className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h3
                        id="assignment-roster-heading"
                        className="text-sm font-semibold text-gray-900"
                    >
                        Enrolled Student Roster
                    </h3>
                    <p className="text-xs text-gray-500">
                        Students actively scoped to {courseTitle}
                        {!isLoading && errorKind === 'NONE'
                            ? ` (${totalRosterCount} ${totalRosterCount === 1 ? 'student' : 'students'})`
                            : ''}
                    </p>
                </div>

                <button
                    type="button"
                    onClick={reload}
                    disabled={isLoading}
                    className="inline-flex items-center self-start rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
                >
                    Refresh Roster
                </button>
            </div>

            {/* Search bar when roster endpoint is active or user filtered */}
            {errorKind !== 'BACKEND_UNAVAILABLE' &&
                errorKind !== 'PERMISSION_DENIED' &&
                errorKind !== 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT' && (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="relative flex-1 sm:max-w-xs">
                            <label htmlFor="roster-search-input" className="sr-only">
                                Search enrolled students by name, code, or email
                            </label>
                            <input
                                id="roster-search-input"
                                type="text"
                                value={searchInput}
                                onChange={(e) => setSearchInput(e.target.value)}
                                placeholder="Search student name, code, or email..."
                                className="block w-full rounded-md border border-gray-300 py-1.5 pl-8 pr-3 text-xs shadow-sm placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                            />
                            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5">
                                <svg
                                    className="h-3.5 w-3.5 text-gray-400"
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

                        {searchInput.trim() !== '' && (
                            <button
                                type="button"
                                onClick={resetFilters}
                                className="self-start rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 sm:self-auto"
                            >
                                Clear Search
                            </button>
                        )}
                    </div>
                )}

            {/* Roster States */}
            {errorKind === 'BACKEND_UNAVAILABLE' ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                    <p className="font-semibold text-amber-800">
                        Backend Pending: Student Roster Endpoint Not Yet Implemented
                    </p>
                    <p className="mt-1 text-amber-800">
                        {error ||
                            'The assignment-scoped student roster endpoint (GET /teacher/assignments/:assignmentId/students) is awaiting backend deployment.'}
                    </p>
                </div>
            ) : errorKind === 'PERMISSION_DENIED' ||
              errorKind === 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT' ||
              errorKind === 'SECURITY_OR_CONTRACT' ||
              errorKind === 'AUTH_ERROR' ? (
                <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800"
                >
                    <p className="font-semibold">
                        {errorKind === 'PERMISSION_DENIED'
                            ? 'Roster Permission Denied'
                            : 'Assignment Roster Verification Failed'}
                    </p>
                    <p className="mt-1">{error}</p>
                </div>
            ) : errorKind === 'REQUEST_FAILED' ? (
                <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800"
                >
                    <p className="font-semibold">Unable to Load Student Roster</p>
                    <p className="mt-1">{error}</p>
                    <button
                        type="button"
                        onClick={reload}
                        className="mt-2 font-medium text-red-900 underline hover:no-underline"
                    >
                        Try Again
                    </button>
                </div>
            ) : isLoading ? (
                <div
                    className="overflow-hidden rounded-lg border border-gray-200 bg-white"
                    aria-busy="true"
                    aria-label="Loading assignment student roster"
                >
                    <div className="divide-y divide-gray-200 p-4">
                        {Array.from({ length: 4 }).map((_, index) => (
                            <div
                                key={`roster-skeleton-${index}`}
                                className="flex animate-pulse items-center justify-between py-2.5"
                            >
                                <div className="space-y-1.5">
                                    <div className="h-3 w-40 rounded bg-gray-200" />
                                    <div className="h-2.5 w-24 rounded bg-gray-100" />
                                </div>
                                <div className="h-5 w-20 rounded-full bg-gray-200" />
                            </div>
                        ))}
                    </div>
                </div>
            ) : students.length === 0 ? (
                filters.search.trim() !== '' ? (
                    <div className="rounded-lg border border-gray-200 bg-gray-50 p-6 text-center">
                        <p className="text-sm font-semibold text-gray-900">
                            No Matching Students Found
                        </p>
                        <p className="mt-1 text-xs text-gray-600">
                            No enrolled students matched &ldquo;{filters.search}&rdquo; in this assignment.
                        </p>
                        <button
                            type="button"
                            onClick={resetFilters}
                            className="mt-3 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                        >
                            Clear Search
                        </button>
                    </div>
                ) : (
                    <DashboardEmptyState
                        headingLevel="h3"
                        title="No Students Enrolled Yet"
                        description="There are currently no students enrolled in this teaching assignment."
                    />
                )
            ) : (
                <div className="space-y-3">
                    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
                        <div className="overflow-x-auto">
                            <table className="min-w-full divide-y divide-gray-200 text-left text-xs">
                                <thead className="bg-gray-50 font-semibold text-gray-600">
                                    <tr>
                                        <th scope="col" className="px-4 py-3">
                                            Student Name &amp; Code
                                        </th>
                                        <th scope="col" className="px-4 py-3">
                                            Authorized Contact
                                        </th>
                                        <th scope="col" className="px-4 py-3">
                                            Enrollment Context
                                        </th>
                                        <th scope="col" className="px-4 py-3">
                                            Status
                                        </th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-200 bg-white">
                                    {students.map((student) => {
                                        const fullName =
                                            `${student.firstName} ${student.lastName}`.trim();
                                        const contextParts = [
                                            student.programName,
                                            student.academicClassName,
                                            student.sectionName
                                                ? `Section ${student.sectionName}`
                                                : null,
                                        ].filter(Boolean);

                                        return (
                                            <tr
                                                key={`${student.studentId}-${student.enrollmentId}`}
                                                className="hover:bg-gray-50/75"
                                            >
                                                <td className="px-4 py-3">
                                                    <p className="font-semibold text-gray-900">
                                                        {fullName}
                                                    </p>
                                                    <p className="mt-0.5 font-mono text-[11px] text-gray-500">
                                                        {student.studentCode || 'No student code'}
                                                    </p>
                                                </td>
                                                <td className="px-4 py-3 text-gray-600">
                                                    {student.email ? (
                                                        <span>{student.email}</span>
                                                    ) : (
                                                        <span className="text-gray-400">
                                                            Not provided
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3">
                                                    <EnrollmentTypeBadge
                                                        type={student.enrollmentType}
                                                    />
                                                    {contextParts.length > 0 && (
                                                        <p className="mt-1 text-[11px] text-gray-500">
                                                            {contextParts.join(' • ')}
                                                        </p>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3">
                                                    <EnrollmentStatusBadge
                                                        status={student.enrollmentStatus}
                                                    />
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <CatalogPaginationBar
                        pagination={pagination}
                        isLoading={isLoading}
                        itemLabel="enrolled students"
                        onPageChange={setPage}
                    />
                </div>
            )}
        </section>
    );
};

interface TeacherAssignmentDetailModalProps {
    assignmentId: string | null;
    assignmentSummary: TeacherAssignedCourseRecord | null;
    assignmentDetail: TeacherAssignedCourseRecord | null;
    isDetailLoading: boolean;
    detailError: string | null;
    detailErrorKind: TeacherAssignmentDetailErrorKind;
    canViewStudentRoster: boolean;
    onRetryDetail: () => void;
    onClose: () => void;
}

export const TeacherAssignmentDetailModal: React.FC<TeacherAssignmentDetailModalProps> = ({
    assignmentId,
    assignmentSummary,
    assignmentDetail,
    isDetailLoading,
    detailError,
    detailErrorKind,
    canViewStudentRoster,
    onRetryDetail,
    onClose,
}) => {
    if (!assignmentId) {
        return null;
    }

    const displayRecord = assignmentDetail ?? assignmentSummary;
    const modalTitle = displayRecord
        ? displayRecord.courseCode
            ? `${displayRecord.courseTitle} (${displayRecord.courseCode})`
            : displayRecord.courseTitle
        : 'Teaching Assignment Details';

    const subtitle = displayRecord
        ? displayRecord.scope === 'STANDALONE_COURSE'
            ? 'Standalone Course Assignment'
            : displayRecord.programName || 'Program Course Assignment'
        : `Assignment ID: ${assignmentId}`;

    const isAssignmentBlocked =
        detailErrorKind === 'INVALID_OR_UNAUTHORIZED' ||
        detailErrorKind === 'PERMISSION_DENIED' ||
        detailErrorKind === 'SECURITY_OR_CONTRACT' ||
        detailErrorKind === 'AUTH_ERROR';

    return (
        <AcademicModalShell
            title={modalTitle}
            subtitle={subtitle}
            onClose={onClose}
            maxWidthClass="max-w-4xl"
        >
            <div className="space-y-6">
                {/* Section 1: Assignment Details (`getMyTeachingAssignmentById`) */}
                {isDetailLoading ? (
                    <div
                        className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4"
                        aria-busy="true"
                    >
                        <div className="h-4 w-48 animate-pulse rounded bg-gray-200" />
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            <div className="h-12 animate-pulse rounded bg-gray-200" />
                            <div className="h-12 animate-pulse rounded bg-gray-200" />
                            <div className="h-12 animate-pulse rounded bg-gray-200" />
                        </div>
                    </div>
                ) : detailErrorKind === 'BACKEND_UNAVAILABLE' ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                        <p className="font-semibold text-amber-800">
                            Assignment Detail Endpoint Pending Backend Integration
                        </p>
                        <p className="mt-1 text-amber-800">{detailError}</p>
                    </div>
                ) : detailError ? (
                    <div
                        role="alert"
                        className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800"
                    >
                        <p className="font-semibold">
                            {isAssignmentBlocked
                                ? 'Assignment Verification Failed'
                                : 'Unable to Load Assignment Details'}
                        </p>
                        <p className="mt-1">{detailError}</p>
                        {!isAssignmentBlocked && (
                            <button
                                type="button"
                                onClick={onRetryDetail}
                                className="mt-2 font-medium text-red-900 underline hover:no-underline"
                            >
                                Try Again
                            </button>
                        )}
                    </div>
                ) : null}

                {assignmentDetail && (
                    <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <TeacherAssignmentScopeBadge scope={assignmentDetail.scope} />
                            {assignmentDetail.programType && (
                                <ProgramTypeBadge programType={assignmentDetail.programType} />
                            )}
                            {assignmentDetail.courseStatus && (
                                <OfferingLifecycleBadge status={assignmentDetail.courseStatus} />
                            )}
                            <TeacherInstructorRoleBadge
                                isPrimaryInstructor={assignmentDetail.isPrimaryInstructor}
                            />
                        </div>

                        {assignmentDetail.scope === 'STANDALONE_COURSE' && (
                            <p className="mt-3 rounded-md border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs text-teal-900">
                                Independent standalone course offering &mdash; not bound to a
                                grade-based program, academic class, or section.
                            </p>
                        )}

                        <dl className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
                            <div>
                                <dt className="font-medium text-gray-500">Course</dt>
                                <dd className="mt-1 font-semibold text-gray-900">
                                    {assignmentDetail.courseTitle}
                                    {assignmentDetail.courseCode
                                        ? ` (${assignmentDetail.courseCode})`
                                        : ''}
                                </dd>
                            </div>

                            {assignmentDetail.scope === 'PROGRAM_COURSE' && (
                                <div>
                                    <dt className="font-medium text-gray-500">Program</dt>
                                    <dd className="mt-1 font-medium text-gray-900">
                                        {assignmentDetail.programName || 'Assigned Program'}
                                    </dd>
                                </div>
                            )}

                            {assignmentDetail.scope === 'PROGRAM_COURSE' &&
                                assignmentDetail.academicClassName && (
                                    <div>
                                        <dt className="font-medium text-gray-500">
                                            Academic Class
                                        </dt>
                                        <dd className="mt-1 font-medium text-gray-900">
                                            {assignmentDetail.academicClassName}
                                        </dd>
                                    </div>
                                )}

                            {assignmentDetail.scope === 'PROGRAM_COURSE' &&
                                assignmentDetail.sectionName && (
                                    <div>
                                        <dt className="font-medium text-gray-500">Section</dt>
                                        <dd className="mt-1 font-medium text-gray-900">
                                            Section {assignmentDetail.sectionName}
                                        </dd>
                                    </div>
                                )}

                            {assignmentDetail.academicYearName && (
                                <div>
                                    <dt className="font-medium text-gray-500">Academic Year</dt>
                                    <dd className="mt-1 flex flex-wrap items-center gap-2 font-medium text-gray-900">
                                        <span>{assignmentDetail.academicYearName}</span>
                                        {assignmentDetail.academicYearStatus && (
                                            <AcademicCalendarStatusBadge
                                                status={assignmentDetail.academicYearStatus}
                                            />
                                        )}
                                    </dd>
                                </div>
                            )}

                            {assignmentDetail.termName && (
                                <div>
                                    <dt className="font-medium text-gray-500">Term</dt>
                                    <dd className="mt-1 flex flex-wrap items-center gap-2 font-medium text-gray-900">
                                        <span>{assignmentDetail.termName}</span>
                                        {assignmentDetail.termStatus && (
                                            <AcademicCalendarStatusBadge
                                                status={assignmentDetail.termStatus}
                                            />
                                        )}
                                    </dd>
                                </div>
                            )}

                            {assignmentDetail.enrolledStudentCount !== undefined && (
                                <div>
                                    <dt className="font-medium text-gray-500">
                                        Reported Enrolled Count
                                    </dt>
                                    <dd className="mt-1 font-semibold text-gray-900">
                                        {assignmentDetail.enrolledStudentCount}
                                    </dd>
                                </div>
                            )}
                        </dl>
                    </div>
                )}

                {/* Section 2: Assignment-Scoped Student Roster */}
                <div className="border-t border-gray-200 pt-5">
                    {isDetailLoading ? (
                        <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs text-gray-600">
                            Verifying teaching assignment ownership before loading student roster...
                        </div>
                    ) : isAssignmentBlocked ? (
                        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800">
                            Student roster cannot be displayed because this teaching assignment
                            could not be verified for your account.
                        </div>
                    ) : !canViewStudentRoster ? (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                            <p className="font-semibold text-amber-800">
                                Student Roster Access Not Granted
                            </p>
                            <p className="mt-1">
                                You can inspect your assigned course details with{' '}
                                <code className="font-mono font-semibold">courses.read</code>,
                                while viewing assignment student rosters additionally requires{' '}
                                <code className="font-mono font-semibold">students.read</code>.
                            </p>
                        </div>
                    ) : assignmentDetail ? (
                        <TeacherAssignmentRosterSection
                            key={assignmentDetail.id}
                            assignmentId={assignmentDetail.id}
                            courseTitle={assignmentDetail.courseTitle}
                            isAssignmentVerified={true}
                        />
                    ) : (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                            <p className="font-semibold text-amber-800">
                                Student Roster Waiting on Verified Assignment Detail
                            </p>
                            <p className="mt-1 text-amber-800">
                                Assignment ownership must be verified via{' '}
                                <code className="font-mono font-semibold">
                                    GET /teacher/assignments/:assignmentId
                                </code>{' '}
                                before retrieving{' '}
                                <code className="font-mono font-semibold">
                                    GET /teacher/assignments/:assignmentId/students
                                </code>
                                .
                            </p>
                        </div>
                    )}
                </div>
            </div>
        </AcademicModalShell>
    );
};
