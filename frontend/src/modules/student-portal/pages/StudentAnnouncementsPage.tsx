import React from 'react';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { CatalogPaginationBar } from '../../programs-courses/components/CatalogBadgesAndPagination';
import { TeacherAnnouncementEditedBadge } from '../../teachers/components/TeacherPortalBadges';
import { StudentAnnouncementDetailModal } from '../components/StudentAnnouncementDetailModal';
import { useStudentAnnouncements } from '../hooks/useStudentAnnouncements';
import { formatStudentTimestampDisplay } from '../schemas/student-portal-schema';

export const StudentAnnouncementsPage: React.FC = () => {
    const {
        items,
        pagination,
        offerings,
        isLoading,
        error,
        selectedOfferingId,
        setSelectedOfferingId,
        searchInput,
        setSearchInput,
        searchError,
        hasActiveFilters,
        setPage,
        resetFilters,
        retry,
        selectedSummary,
        detail,
        isDetailLoading,
        detailError,
        openAnnouncementDetail,
        closeAnnouncementDetail,
        retryDetail,
    } = useStudentAnnouncements();

    return (
        <div className="space-y-6">
            <DashboardPageHeader
                title="Course Announcements"
                subtitle="Published plain-text notices scoped to your active course offerings"
            />

            <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-xs text-indigo-950">
                Only <span className="font-semibold">PUBLISHED</span> plain-text announcements from
                offerings tied to your active enrollments are shown. Unpublished instructor drafts and
                archived notices are never displayed.
            </div>

            {/* Search & Offering Filter Bar */}
            <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                    <div className="md:col-span-6">
                        <label
                            htmlFor="student-announcements-search"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Search Announcements
                        </label>
                        <input
                            id="student-announcements-search"
                            type="search"
                            value={searchInput}
                            onChange={(event) => setSearchInput(event.target.value)}
                            placeholder="Search by announcement title or course..."
                            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        />
                    </div>

                    <div className="md:col-span-4">
                        <label
                            htmlFor="student-announcements-offering-filter"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Course Offering
                        </label>
                        <select
                            id="student-announcements-offering-filter"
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

                    <div className="flex justify-end md:col-span-2">
                        {hasActiveFilters && (
                            <button
                                type="button"
                                onClick={resetFilters}
                                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 md:w-auto"
                            >
                                Clear Filters
                            </button>
                        )}
                    </div>
                </div>

                {searchError && (
                    <p role="alert" className="mt-2 text-xs font-medium text-red-700">
                        {searchError}
                    </p>
                )}
            </div>

            {/* Feed Body */}
            {isLoading && items.length === 0 ? (
                <div
                    role="status"
                    aria-live="polite"
                    className="flex flex-col items-center justify-center rounded-xl border border-gray-200 bg-white p-10 text-center shadow-sm"
                >
                    <div className="h-7 w-7 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
                    <p className="mt-3 text-sm font-medium text-gray-800">
                        Loading published course announcements...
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
                            title="No announcements match your filters"
                            description="No published course announcements matched your current search or course filter."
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
                        title="No published announcements yet"
                        description="Published plain-text notices from your active courses will appear here."
                    />
                )
            ) : (
                <div className="space-y-4">
                    <div className="space-y-3">
                        {items.map((announcement) => {
                            const offeringContext = [
                                announcement.programName,
                                announcement.academicClassName,
                                announcement.sectionName,
                                announcement.termName,
                            ]
                                .filter((part): part is string => Boolean(part && part.trim()))
                                .join(' · ');

                            return (
                                <article
                                    key={announcement.id}
                                    className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm transition hover:border-indigo-200"
                                >
                                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                        <div className="min-w-0 flex-1 space-y-2">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-800">
                                                    {announcement.courseTitle}
                                                    {announcement.courseCode
                                                        ? ` (${announcement.courseCode})`
                                                        : ''}
                                                </span>
                                                <TeacherAnnouncementEditedBadge
                                                    isEdited={announcement.isEdited}
                                                />
                                                {offeringContext && (
                                                    <span className="text-xs text-gray-500">
                                                        {offeringContext}
                                                    </span>
                                                )}
                                            </div>

                                            <h2 className="break-words text-base font-semibold text-gray-900">
                                                {announcement.title}
                                            </h2>

                                            <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-gray-700">
                                                {announcement.body}
                                            </p>

                                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-gray-500">
                                                <span>
                                                    Published:{' '}
                                                    {formatStudentTimestampDisplay(
                                                        announcement.publishedAt
                                                    )}
                                                </span>
                                                {announcement.isEdited && announcement.updatedAt && (
                                                    <span className="text-amber-700">
                                                        Edited:{' '}
                                                        {formatStudentTimestampDisplay(
                                                            announcement.updatedAt
                                                        )}
                                                    </span>
                                                )}
                                                {announcement.publishedByTeacherName && (
                                                    <span>
                                                        Instructor:{' '}
                                                        {announcement.publishedByTeacherName}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        <div className="shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => openAnnouncementDetail(announcement)}
                                                className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                                            >
                                                Read Announcement
                                            </button>
                                        </div>
                                    </div>
                                </article>
                            );
                        })}
                    </div>

                    <CatalogPaginationBar
                        pagination={pagination ?? null}
                        isLoading={isLoading}
                        itemLabel="announcements"
                        onPageChange={setPage}
                    />
                </div>
            )}

            {selectedSummary && (
                <StudentAnnouncementDetailModal
                    key={selectedSummary.id}
                    selectedSummary={selectedSummary}
                    detail={detail}
                    isLoading={isDetailLoading}
                    error={detailError}
                    onRetry={retryDetail}
                    onClose={closeAnnouncementDetail}
                />
            )}
        </div>
    );
};
