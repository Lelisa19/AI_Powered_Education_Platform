import React from 'react';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { AcademicCalendarStatusBadge } from '../../academic/components/AcademicStatusBadge';
import {
    EnrollmentStatusBadge,
    EnrollmentTypeBadge,
} from '../../enrollment/components/EnrollmentBadges';
import {
    ENROLLMENT_STATUSES,
    ENROLLMENT_TYPES,
} from '../../enrollment/schemas/enrollment-schema';
import {
    CatalogPaginationBar,
    ProgramTypeBadge,
} from '../../programs-courses/components/CatalogBadgesAndPagination';
import { StudentAsyncSection } from '../components/StudentAsyncSection';
import { StudentEnrollmentHistoryModal } from '../components/StudentEnrollmentHistoryModal';
import {
    type StudentEnrollmentStatusFilter,
    type StudentEnrollmentTypeFilter,
    useStudentEnrollments,
} from '../hooks/useStudentEnrollments';
import {
    formatEnrollmentStatusLabel,
    formatEnrollmentTypeLabel,
    formatStaffDateTime,
    formatStudentEnrollmentContextLabel,
} from '../schemas/student-portal-schema';
import type { StudentSelfEnrollmentSummary } from '../types/student-portal.types';

const STATUS_OPTIONS: ReadonlyArray<{ value: StudentEnrollmentStatusFilter; label: string }> = [
    { value: 'ALL', label: 'All Statuses' },
    ...ENROLLMENT_STATUSES.map((status) => ({
        value: status,
        label: formatEnrollmentStatusLabel(status),
    })),
];

const TYPE_OPTIONS: ReadonlyArray<{ value: StudentEnrollmentTypeFilter; label: string }> = [
    { value: 'ALL', label: 'All Enrollment Types' },
    ...ENROLLMENT_TYPES.map((type) => ({
        value: type,
        label: formatEnrollmentTypeLabel(type),
    })),
];

function EnrollmentCard({
    enrollment,
    onViewHistory,
}: {
    enrollment: StudentSelfEnrollmentSummary;
    onViewHistory: (item: StudentSelfEnrollmentSummary) => void;
}) {
    const title =
        enrollment.programName || enrollment.courseTitle || 'Program / Course Enrollment';
    const code = enrollment.programCode || enrollment.courseCode;
    const contextText = formatStudentEnrollmentContextLabel(enrollment);

    return (
        <div className="flex flex-col justify-between gap-4 rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:flex-row sm:items-start">
            <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-semibold text-gray-900">
                        {title}
                        {code ? ` (${code})` : ''}
                    </h3>
                    <EnrollmentTypeBadge type={enrollment.enrollmentType} />
                    <EnrollmentStatusBadge status={enrollment.status} />
                    {enrollment.programType && (
                        <ProgramTypeBadge programType={enrollment.programType} />
                    )}
                </div>

                {contextText && <p className="text-xs font-medium text-gray-700">{contextText}</p>}

                <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500">
                    {enrollment.academicYearStatus && (
                        <span className="inline-flex items-center gap-1.5">
                            <span>Academic Year:</span>
                            <AcademicCalendarStatusBadge status={enrollment.academicYearStatus} />
                        </span>
                    )}
                    {enrollment.enrolledAt && (
                        <span>Enrolled: {formatStaffDateTime(enrollment.enrolledAt)}</span>
                    )}
                    {enrollment.completedAt && (
                        <span>Completed: {formatStaffDateTime(enrollment.completedAt)}</span>
                    )}
                    {enrollment.replacesEnrollmentId && (
                        <span className="font-mono text-[11px] text-gray-500">
                            Follows program change from {enrollment.replacesEnrollmentId}
                        </span>
                    )}
                </div>
            </div>

            {enrollment.enrollmentType === 'GRADE_BASED_PROGRAM' && (
                <div className="shrink-0">
                    <button
                        type="button"
                        onClick={() => onViewHistory(enrollment)}
                        className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                        Section Transfer History
                    </button>
                </div>
            )}
        </div>
    );
}

export const StudentEnrollmentsPage: React.FC = () => {
    const {
        enrollments,
        activeEnrollments,
        historicalEnrollments,
        pagination,
        isLoading,
        error,
        errorKind,
        filters,
        searchInput,
        setSearchInput,
        setStatusFilter,
        setEnrollmentTypeFilter,
        setPage,
        resetFilters,
        reload,
        selectedHistoryEnrollment,
        historyDetail,
        isHistoryLoading,
        historyError,
        openEnrollmentHistory,
        retryEnrollmentHistory,
        closeEnrollmentHistory,
    } = useStudentEnrollments();

    const hasActiveFilters =
        Boolean(filters.search) ||
        filters.status !== 'ALL' ||
        filters.enrollmentType !== 'ALL';

    return (
        <div className="mx-auto max-w-6xl space-y-6">
            <DashboardPageHeader
                title="My Programs & Enrollments"
                subtitle="Read-only academic enrollment history across grade-based programs, skill programs, and standalone courses"
            />

            <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-3 text-xs leading-relaxed text-blue-950">
                Enrollment eligibility depends on verified academic enrollment status (not payment
                status). Grade-based tracks permit one active enrollment per academic year, while
                skill-based tracks support multiple concurrent active programs. Program changes
                require School Admin approval.
            </div>

            {/* Filter Toolbar */}
            <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                        <label
                            htmlFor="student-enrollments-search"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Search Enrollments
                        </label>
                        <input
                            id="student-enrollments-search"
                            type="search"
                            value={searchInput}
                            onChange={(e) => setSearchInput(e.target.value)}
                            placeholder="Program or course..."
                            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                    </div>

                    <div>
                        <label
                            htmlFor="student-enrollments-type"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Enrollment Type
                        </label>
                        <select
                            id="student-enrollments-type"
                            value={filters.enrollmentType}
                            onChange={(e) =>
                                setEnrollmentTypeFilter(
                                    e.target.value as StudentEnrollmentTypeFilter
                                )
                            }
                            className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        >
                            {TYPE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div>
                        <label
                            htmlFor="student-enrollments-status"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Status
                        </label>
                        <select
                            id="student-enrollments-status"
                            value={filters.status}
                            onChange={(e) =>
                                setStatusFilter(e.target.value as StudentEnrollmentStatusFilter)
                            }
                            className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        >
                            {STATUS_OPTIONS.map((opt) => (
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

            <StudentAsyncSection
                isLoading={isLoading}
                loadingMessage="Loading your academic enrollments..."
                error={error}
                errorKind={errorKind}
                backendPendingTitle="Student Enrollments Endpoint Awaiting Backend Implementation"
                backendPendingHint="Expected endpoint: GET /student/enrollments"
                onRetry={reload}
                isEmpty={false}
                emptyTitle="No Enrollments Found"
                emptyDescription="You do not have any academic enrollments yet."
            >
                {enrollments.length === 0 ? (
                    hasActiveFilters ? (
                        <div className="space-y-4">
                            <DashboardEmptyState
                                title="No Matching Enrollments"
                                description="No enrollment records match your active search or filter criteria."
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
                            title="No Enrollments Recorded"
                            description="You do not currently have any program or course enrollments at this school."
                        />
                    )
                ) : (
                    <div className="space-y-6">
                        {activeEnrollments.length > 0 && (
                            <section aria-labelledby="active-enrollments-heading" className="space-y-3">
                                <h2
                                    id="active-enrollments-heading"
                                    className="text-sm font-semibold uppercase tracking-wide text-emerald-800"
                                >
                                    Active Enrollments ({activeEnrollments.length})
                                </h2>
                                <div className="space-y-3">
                                    {activeEnrollments.map((item) => (
                                        <EnrollmentCard
                                            key={item.id}
                                            enrollment={item}
                                            onViewHistory={openEnrollmentHistory}
                                        />
                                    ))}
                                </div>
                            </section>
                        )}

                        {historicalEnrollments.length > 0 && (
                            <section aria-labelledby="historical-enrollments-heading" className="space-y-3">
                                <h2
                                    id="historical-enrollments-heading"
                                    className="text-sm font-semibold uppercase tracking-wide text-gray-600"
                                >
                                    Historical &amp; Non-Active Enrollments ({historicalEnrollments.length})
                                </h2>
                                <div className="space-y-3">
                                    {historicalEnrollments.map((item) => (
                                        <EnrollmentCard
                                            key={item.id}
                                            enrollment={item}
                                            onViewHistory={openEnrollmentHistory}
                                        />
                                    ))}
                                </div>
                            </section>
                        )}

                        <CatalogPaginationBar
                            pagination={pagination}
                            isLoading={isLoading}
                            itemLabel="enrollments"
                            onPageChange={setPage}
                        />
                    </div>
                )}
            </StudentAsyncSection>

            {selectedHistoryEnrollment && (
                <StudentEnrollmentHistoryModal
                    enrollment={selectedHistoryEnrollment}
                    historyDetail={historyDetail}
                    isLoading={isHistoryLoading}
                    error={historyError}
                    onRetry={retryEnrollmentHistory}
                    onClose={closeEnrollmentHistory}
                />
            )}
        </div>
    );
};
