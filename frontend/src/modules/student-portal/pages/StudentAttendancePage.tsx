import React from 'react';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { CatalogPaginationBar } from '../../programs-courses/components/CatalogBadgesAndPagination';
import { TeacherAttendanceStatusBadge } from '../../teachers/components/TeacherPortalBadges';
import { useStudentAttendance } from '../hooks/useStudentAttendance';
import {
    formatAttendanceStatusLabel,
    formatStudentCalendarDateDisplay,
    formatStudentTimestampDisplay,
    STUDENT_ATTENDANCE_STATUSES,
} from '../schemas/student-portal-schema';

export const StudentAttendancePage: React.FC = () => {
    const {
        items,
        summary,
        isSummaryComplete,
        schoolTimezone,
        pagination,
        offerings,
        isLoading,
        error,
        selectedOfferingId,
        setSelectedOfferingId,
        selectedStatus,
        setSelectedStatus,
        fromDate,
        setFromDate,
        toDate,
        setToDate,
        dateRangeError,
        hasActiveFilters,
        setPage,
        resetFilters,
        retry,
    } = useStudentAttendance();

    return (
        <div className="space-y-6">
            <DashboardPageHeader
                title="Attendance History"
                subtitle="Read-only record of your attendance across your active course offerings"
            />

            <div className="flex flex-col gap-2 rounded-lg border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs text-sky-950 sm:flex-row sm:items-center sm:justify-between">
                <p>
                    Dates use the school-local calendar. Missing or unmarked dates are never converted
                    automatically into <span className="font-semibold">ABSENT</span>.
                </p>
                {schoolTimezone && (
                    <span className="shrink-0 rounded-md border border-sky-300 bg-white px-2.5 py-1 font-medium text-sky-900">
                        School timezone: {schoolTimezone}
                    </span>
                )}
            </div>

            {/* Summary Cards (Only shown when summary is authoritative & complete) */}
            {!error && (
                <>
                    {summary && isSummaryComplete ? (
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                            <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                                <p className="text-xs font-medium text-gray-500">Total Recorded</p>
                                <p className="mt-1 text-2xl font-bold text-gray-900">
                                    {summary.totalSessions}
                                </p>
                            </div>
                            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 shadow-sm">
                                <p className="text-xs font-medium text-emerald-800">Present</p>
                                <p className="mt-1 text-2xl font-bold text-emerald-900">
                                    {summary.presentCount}
                                </p>
                            </div>
                            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 shadow-sm">
                                <p className="text-xs font-medium text-rose-800">Absent</p>
                                <p className="mt-1 text-2xl font-bold text-rose-900">
                                    {summary.absentCount}
                                </p>
                            </div>
                            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 shadow-sm">
                                <p className="text-xs font-medium text-amber-800">Late</p>
                                <p className="mt-1 text-2xl font-bold text-amber-900">
                                    {summary.lateCount}
                                </p>
                            </div>
                            <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-4 shadow-sm">
                                <p className="text-xs font-medium text-sky-800">Excused</p>
                                <p className="mt-1 text-2xl font-bold text-sky-900">
                                    {summary.excusedCount}
                                </p>
                            </div>
                        </div>
                    ) : !isLoading && items.length > 0 ? (
                        <div
                            role="status"
                            className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
                        >
                            Overall attendance totals are omitted for this paginated view because
                            complete summary counts were not supplied by the server. Showing records for
                            the current page only.
                        </div>
                    ) : null}
                </>
            )}

            {/* Filter Toolbar */}
            <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 lg:items-end">
                    <div className="lg:col-span-4">
                        <label
                            htmlFor="student-attendance-offering-filter"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Course Offering
                        </label>
                        <select
                            id="student-attendance-offering-filter"
                            value={selectedOfferingId}
                            onChange={(event) => setSelectedOfferingId(event.target.value)}
                            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        >
                            <option value="ALL">All Enrolled Courses</option>
                            {offerings.map((offering) => (
                                <option key={offering.offeringId} value={offering.offeringId}>
                                    {offering.courseTitle}
                                    {offering.courseCode ? ` (${offering.courseCode})` : ''}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="lg:col-span-2">
                        <label
                            htmlFor="student-attendance-status-filter"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Status
                        </label>
                        <select
                            id="student-attendance-status-filter"
                            value={selectedStatus}
                            onChange={(event) => setSelectedStatus(event.target.value)}
                            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        >
                            <option value="ALL">All Statuses</option>
                            {STUDENT_ATTENDANCE_STATUSES.map((status) => (
                                <option key={status} value={status}>
                                    {formatAttendanceStatusLabel(status)}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="lg:col-span-2">
                        <label
                            htmlFor="student-attendance-from-date"
                            className="block text-xs font-medium text-gray-700"
                        >
                            From Date
                        </label>
                        <input
                            id="student-attendance-from-date"
                            type="date"
                            value={fromDate}
                            onChange={(event) => setFromDate(event.target.value)}
                            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        />
                    </div>

                    <div className="lg:col-span-2">
                        <label
                            htmlFor="student-attendance-to-date"
                            className="block text-xs font-medium text-gray-700"
                        >
                            To Date
                        </label>
                        <input
                            id="student-attendance-to-date"
                            type="date"
                            value={toDate}
                            onChange={(event) => setToDate(event.target.value)}
                            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        />
                    </div>

                    <div className="flex justify-end lg:col-span-2">
                        {hasActiveFilters && (
                            <button
                                type="button"
                                onClick={resetFilters}
                                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 lg:w-auto"
                            >
                                Clear Filters
                            </button>
                        )}
                    </div>
                </div>

                {dateRangeError && (
                    <p role="alert" className="mt-2 text-xs font-medium text-red-700">
                        {dateRangeError}
                    </p>
                )}
            </div>

            {/* Records Area */}
            {isLoading && items.length === 0 ? (
                <div
                    role="status"
                    aria-live="polite"
                    className="flex flex-col items-center justify-center rounded-xl border border-gray-200 bg-white p-10 text-center shadow-sm"
                >
                    <div className="h-7 w-7 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
                    <p className="mt-3 text-sm font-medium text-gray-800">
                        Loading your attendance history...
                    </p>
                </div>
            ) : error ? (
                <div
                    role="alert"
                    className={`rounded-xl border p-5 shadow-sm ${
                        error.kind === 'BACKEND_UNAVAILABLE'
                            ? 'border-amber-200 bg-amber-50 text-amber-950'
                            : 'border-red-200 bg-red-50 text-red-900'
                    }`}
                >
                    <h2 className="text-sm font-semibold">{error.title}</h2>
                    <p className="mt-1 text-xs opacity-90">{error.message}</p>
                    {error.isRetryable && (
                        <button
                            type="button"
                            onClick={retry}
                            className="mt-3 rounded-md border border-current/25 bg-white px-3 py-1.5 text-xs font-medium hover:bg-gray-50"
                        >
                            Retry
                        </button>
                    )}
                </div>
            ) : items.length === 0 ? (
                hasActiveFilters ? (
                    <div className="space-y-4">
                        <DashboardEmptyState
                            title="No attendance records match your filters"
                            description="Try adjusting your course, status, or calendar date range filters."
                        />
                        <div className="flex justify-center">
                            <button
                                type="button"
                                onClick={resetFilters}
                                className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
                            >
                                Clear All Filters
                            </button>
                        </div>
                    </div>
                ) : (
                    <DashboardEmptyState
                        title="No attendance records yet"
                        description="Your recorded attendance sessions for enrolled courses will appear here."
                    />
                )
            ) : (
                <div className="space-y-4">
                    {/* Desktop Table */}
                    <div className="hidden overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm md:block">
                        <table className="min-w-full divide-y divide-gray-200 text-left text-sm">
                            <thead className="bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-600">
                                <tr>
                                    <th scope="col" className="px-4 py-3">
                                        Date
                                    </th>
                                    <th scope="col" className="px-4 py-3">
                                        Course Offering
                                    </th>
                                    <th scope="col" className="px-4 py-3">
                                        Status
                                    </th>
                                    <th scope="col" className="px-4 py-3">
                                        Recorded At
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 bg-white">
                                {items.map((record) => {
                                    const offeringContext = [
                                        record.programName,
                                        record.academicClassName,
                                        record.sectionName,
                                        record.termName,
                                    ]
                                        .filter((part): part is string =>
                                            Boolean(part && part.trim())
                                        )
                                        .join(' · ');

                                    return (
                                        <tr key={record.id} className="hover:bg-gray-50/70">
                                            <td className="whitespace-nowrap px-4 py-3 align-top">
                                                <div className="font-medium text-gray-900">
                                                    {formatStudentCalendarDateDisplay(
                                                        record.attendanceDate
                                                    )}
                                                </div>
                                                <div className="text-xs text-gray-500">
                                                    {record.attendanceDate}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 align-top">
                                                <div className="font-medium text-gray-900">
                                                    {record.courseTitle}
                                                    {record.courseCode
                                                        ? ` (${record.courseCode})`
                                                        : ''}
                                                </div>
                                                {offeringContext && (
                                                    <div className="text-xs text-gray-500">
                                                        {offeringContext}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="whitespace-nowrap px-4 py-3 align-top">
                                                <TeacherAttendanceStatusBadge
                                                    status={record.status}
                                                />
                                            </td>
                                            <td className="whitespace-nowrap px-4 py-3 align-top text-xs text-gray-600">
                                                <div>
                                                    {formatStudentTimestampDisplay(record.recordedAt)}
                                                </div>
                                                {record.updatedAt && (
                                                    <div className="mt-0.5 text-amber-700">
                                                        Updated:{' '}
                                                        {formatStudentTimestampDisplay(
                                                            record.updatedAt
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Cards */}
                    <div className="space-y-3 md:hidden">
                        {items.map((record) => {
                            const offeringContext = [
                                record.programName,
                                record.academicClassName,
                                record.sectionName,
                                record.termName,
                            ]
                                .filter((part): part is string => Boolean(part && part.trim()))
                                .join(' · ');

                            return (
                                <div
                                    key={record.id}
                                    className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm"
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <p className="text-sm font-semibold text-gray-900">
                                                {formatStudentCalendarDateDisplay(
                                                    record.attendanceDate
                                                )}
                                            </p>
                                            <p className="text-xs text-gray-500">
                                                {record.attendanceDate}
                                            </p>
                                        </div>
                                        <TeacherAttendanceStatusBadge status={record.status} />
                                    </div>
                                    <p className="mt-2 text-sm font-medium text-gray-800">
                                        {record.courseTitle}
                                        {record.courseCode ? ` (${record.courseCode})` : ''}
                                    </p>
                                    {offeringContext && (
                                        <p className="mt-0.5 text-xs text-gray-500">
                                            {offeringContext}
                                        </p>
                                    )}
                                    <div className="mt-2 border-t border-gray-100 pt-2 text-xs text-gray-500">
                                        <p>
                                            Recorded:{' '}
                                            {formatStudentTimestampDisplay(record.recordedAt)}
                                        </p>
                                        {record.updatedAt && (
                                            <p className="text-amber-700">
                                                Updated:{' '}
                                                {formatStudentTimestampDisplay(record.updatedAt)}
                                            </p>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    <CatalogPaginationBar
                        pagination={pagination ?? null}
                        isLoading={isLoading}
                        itemLabel="attendance records"
                        onPageChange={setPage}
                    />
                </div>
            )}
        </div>
    );
};
