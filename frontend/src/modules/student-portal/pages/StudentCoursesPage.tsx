import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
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
import { TeacherAssignmentScopeBadge } from '../../teachers/components/TeacherPortalBadges';
import { StudentAsyncSection } from '../components/StudentAsyncSection';
import { StudentCourseDetailModal } from '../components/StudentCourseDetailModal';
import {
    type StudentCourseScopeFilter,
    useStudentCourses,
} from '../hooks/useStudentCourses';
import { formatStudentEnrollmentContextLabel } from '../schemas/student-portal-schema';
import type { StudentEnrolledCourseOffering } from '../types/student-portal.types';

const SCOPE_OPTIONS: ReadonlyArray<{ value: StudentCourseScopeFilter; label: string }> = [
    { value: 'ALL', label: 'All Course Scopes' },
    { value: 'PROGRAM_COURSE', label: 'Program Courses' },
    { value: 'STANDALONE_COURSE', label: 'Standalone Courses' },
];

export const StudentCoursesPage: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const urlOfferingId = searchParams.get('offeringId')?.trim() || null;

    const {
        courses,
        pagination,
        isLoading,
        hasNoActiveEnrollment,
        error,
        errorKind,
        filters,
        searchInput,
        setSearchInput,
        setScopeFilter,
        setPage,
        resetFilters,
        reload,
        selectedOfferingId,
        selectedCourseDetail,
        isDetailLoading,
        isDetailVerified,
        detailError,
        detailErrorKind,
        retryCourseDetail,
    } = useStudentCourses({ selectedOfferingId: urlOfferingId });

    const hasActiveFilters = Boolean(filters.search) || filters.scope !== 'ALL';

    const updateOfferingUrl = (nextOfferingId: string | null) => {
        const next = new URLSearchParams(searchParams);
        if (nextOfferingId) {
            next.set('offeringId', nextOfferingId);
        } else {
            next.delete('offeringId');
        }
        setSearchParams(next);
    };

    const handleOpenDetail = (course: StudentEnrolledCourseOffering) => {
        updateOfferingUrl(course.offeringId);
    };

    return (
        <div className="mx-auto max-w-6xl space-y-6">
            <DashboardPageHeader
                title="My Courses"
                subtitle="Authorized course offerings resolved strictly from your eligible ACTIVE enrollments"
            />

            {/* Filter Toolbar */}
            <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                        <label
                            htmlFor="student-courses-search"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Search Courses
                        </label>
                        <input
                            id="student-courses-search"
                            type="search"
                            value={searchInput}
                            onChange={(e) => setSearchInput(e.target.value)}
                            placeholder="Course title or code..."
                            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                    </div>

                    <div>
                        <label
                            htmlFor="student-courses-scope"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Offering Scope
                        </label>
                        <select
                            id="student-courses-scope"
                            value={filters.scope}
                            onChange={(e) =>
                                setScopeFilter(e.target.value as StudentCourseScopeFilter)
                            }
                            className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        >
                            {SCOPE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="flex items-end gap-2">
                        {hasActiveFilters && (
                            <button
                                type="button"
                                onClick={resetFilters}
                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                            >
                                Clear Filters
                            </button>
                        )}
                        <button
                            type="button"
                            disabled={isLoading}
                            onClick={reload}
                            className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                        >
                            Refresh
                        </button>
                    </div>
                </div>
            </div>

            {hasNoActiveEnrollment ? (
                <div className="space-y-4">
                    <DashboardEmptyState
                        title="No Active Course Enrollments"
                        description="Course discovery requires at least one eligible ACTIVE enrollment. Pending, suspended, completed, or withdrawn enrollments do not unlock course access."
                    />
                    <div className="text-center">
                        <Link
                            to="/student/enrollments"
                            className="inline-flex items-center rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                        >
                            View My Enrollments
                        </Link>
                    </div>
                </div>
            ) : (
                <StudentAsyncSection
                    isLoading={isLoading}
                    loadingMessage="Verifying active enrollments and loading your courses..."
                    error={error}
                    errorKind={errorKind}
                    backendPendingTitle="Student Courses Endpoint Awaiting Backend Implementation"
                    backendPendingHint="Expected endpoints: GET /student/enrollments, GET /student/courses"
                    onRetry={reload}
                    isEmpty={false}
                    emptyTitle="No Enrolled Courses Found"
                    emptyDescription="No course offerings are currently assigned to your active enrollments."
                >
                    {courses.length === 0 ? (
                        hasActiveFilters ? (
                            <div className="space-y-4">
                                <DashboardEmptyState
                                    title="No Matching Courses"
                                    description="No enrolled courses match your current search or scope filter."
                                />
                                <div className="text-center">
                                    <button
                                        type="button"
                                        onClick={resetFilters}
                                        className="rounded-md border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                    >
                                        Reset All Filters
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <DashboardEmptyState
                                title="No Active Course Offerings Yet"
                                description="No active courses were returned for your current enrollment period."
                            />
                        )
                    ) : (
                        <div className="space-y-4">
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                {courses.map((course) => {
                                    const contextLabel = formatStudentEnrollmentContextLabel(course);
                                    return (
                                        <div
                                            key={course.offeringId}
                                            className="flex flex-col justify-between gap-4 rounded-lg border border-gray-200 bg-white p-5 shadow-sm"
                                        >
                                            <div className="space-y-2">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <h2 className="text-base font-semibold text-gray-900">
                                                        {course.courseTitle}
                                                        {course.courseCode
                                                            ? ` (${course.courseCode})`
                                                            : ''}
                                                    </h2>
                                                    <EnrollmentStatusBadge
                                                        status={course.enrollmentStatus}
                                                    />
                                                </div>

                                                <div className="flex flex-wrap items-center gap-2">
                                                    <TeacherAssignmentScopeBadge
                                                        scope={course.scope}
                                                    />
                                                    {course.programType && (
                                                        <ProgramTypeBadge
                                                            programType={course.programType}
                                                        />
                                                    )}
                                                    <EnrollmentTypeBadge
                                                        type={course.enrollmentType}
                                                    />
                                                    {course.courseStatus && (
                                                        <OfferingLifecycleBadge
                                                            status={course.courseStatus}
                                                        />
                                                    )}
                                                </div>

                                                <p className="text-xs font-medium text-gray-700">
                                                    {course.programName || 'Standalone Course'}
                                                    {contextLabel ? ` • ${contextLabel}` : ''}
                                                </p>

                                                {course.courseDescription && (
                                                    <p className="line-clamp-2 text-xs leading-relaxed text-gray-600">
                                                        {course.courseDescription}
                                                    </p>
                                                )}

                                                <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500">
                                                    {course.academicYearStatus && (
                                                        <AcademicCalendarStatusBadge
                                                            status={course.academicYearStatus}
                                                        />
                                                    )}
                                                    {course.instructorNames &&
                                                        course.instructorNames.length > 0 && (
                                                            <span>
                                                                Instructors:{' '}
                                                                {course.instructorNames.join(', ')}
                                                            </span>
                                                        )}
                                                </div>
                                            </div>

                                            <div className="flex items-center justify-between border-t border-gray-100 pt-3">
                                                <span className="font-mono text-[11px] text-gray-400">
                                                    {course.offeringId}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => handleOpenDetail(course)}
                                                    className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600"
                                                >
                                                    View Course Details
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            <CatalogPaginationBar
                                pagination={pagination}
                                isLoading={isLoading}
                                itemLabel="courses"
                                onPageChange={setPage}
                            />
                        </div>
                    )}
                </StudentAsyncSection>
            )}

            {selectedOfferingId && (
                <StudentCourseDetailModal
                    key={selectedOfferingId}
                    offeringId={selectedOfferingId}
                    courseDetail={selectedCourseDetail}
                    isDetailLoading={isDetailLoading}
                    isDetailVerified={isDetailVerified}
                    detailError={detailError}
                    detailErrorKind={detailErrorKind}
                    onRetry={retryCourseDetail}
                    onClose={() => updateOfferingUrl(null)}
                />
            )}
        </div>
    );
};
