import React from 'react';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { CatalogPaginationBar } from '../../programs-courses/components/CatalogBadgesAndPagination';
import {
    TeacherAssessmentKindBadge,
    TeacherAssessmentStatusBadge,
    TeacherScoreEntryStatusBadge,
} from '../../teachers/components/TeacherPortalBadges';
import { StudentAssessmentDetailModal } from '../components/StudentAssessmentDetailModal';
import { StudentAsyncSection } from '../components/StudentAsyncSection';
import {
    type StudentAssessmentKindFilter,
    type StudentAssessmentPublicationFilter,
    type StudentAssessmentStatusFilter,
    useStudentAssessments,
} from '../hooks/useStudentAssessments';
import {
    STUDENT_ASSESSMENT_KINDS,
    STUDENT_ASSESSMENT_VISIBLE_STATUSES,
    evaluateStudentAssessmentDisplayState,
    formatAssessmentKindLabel,
    formatAssessmentStatusLabel,
    formatStudentAssessmentScheduleDisplay,
    formatStudentAssessmentScoreSummary,
    formatStudentAssessmentScoreValue,
} from '../schemas/student-portal-schema';

export const StudentAssessmentsPage: React.FC = () => {
    const {
        items,
        pagination,
        offerings,
        isLoading,
        error,
        selectedOfferingId,
        setSelectedOfferingId,
        statusFilter,
        setStatusFilter,
        kindFilter,
        setKindFilter,
        publicationFilter,
        setPublicationFilter,
        searchInput,
        setSearchInput,
        filterValidationError,
        hasActiveFilters,
        setPage,
        resetFilters,
        retry,
        selectedSummary,
        detail,
        isDetailLoading,
        detailError,
        openAssessmentDetail,
        closeAssessmentDetail,
        retryDetail,
    } = useStudentAssessments();

    return (
        <div className="space-y-6">
            <DashboardPageHeader
                title="Assessments & Results"
                subtitle="Assessment schedules for your active courses and officially published personal results"
            />

            <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-xs text-indigo-950">
                Only <span className="font-semibold">PUBLISHED</span> and read-only{' '}
                <span className="font-semibold">CLOSED</span> assessments tied to your active
                course offerings are visible here. Individual scores and feedback appear strictly
                after your instructor officially publishes assessment results.
            </div>

            {/* Search & Filters */}
            <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                    <div className="md:col-span-3">
                        <label
                            htmlFor="student-assessments-search"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Search Assessments
                        </label>
                        <input
                            id="student-assessments-search"
                            type="search"
                            value={searchInput}
                            onChange={(event) => setSearchInput(event.target.value)}
                            placeholder="Search by assessment title..."
                            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        />
                    </div>

                    <div className="md:col-span-3">
                        <label
                            htmlFor="student-assessments-offering-filter"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Course Offering
                        </label>
                        <select
                            id="student-assessments-offering-filter"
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

                    <div className="md:col-span-2">
                        <label
                            htmlFor="student-assessments-kind-filter"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Type
                        </label>
                        <select
                            id="student-assessments-kind-filter"
                            value={kindFilter}
                            onChange={(event) =>
                                setKindFilter(event.target.value as StudentAssessmentKindFilter)
                            }
                            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        >
                            <option value="ALL">All Types</option>
                            {STUDENT_ASSESSMENT_KINDS.map((kindOption) => (
                                <option key={kindOption} value={kindOption}>
                                    {formatAssessmentKindLabel(kindOption)}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="md:col-span-2">
                        <label
                            htmlFor="student-assessments-status-filter"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Lifecycle Status
                        </label>
                        <select
                            id="student-assessments-status-filter"
                            value={statusFilter}
                            onChange={(event) =>
                                setStatusFilter(
                                    event.target.value as StudentAssessmentStatusFilter
                                )
                            }
                            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        >
                            <option value="ALL">All Visible</option>
                            {STUDENT_ASSESSMENT_VISIBLE_STATUSES.map((statusOption) => (
                                <option key={statusOption} value={statusOption}>
                                    {formatAssessmentStatusLabel(statusOption)}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="md:col-span-2">
                        <label
                            htmlFor="student-assessments-publication-filter"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Result Publication
                        </label>
                        <select
                            id="student-assessments-publication-filter"
                            value={publicationFilter}
                            onChange={(event) =>
                                setPublicationFilter(
                                    event.target.value as StudentAssessmentPublicationFilter
                                )
                            }
                            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        >
                            <option value="ALL">All Results</option>
                            <option value="PUBLISHED_RESULTS">Results Published</option>
                            <option value="AWAITING_RESULTS">Awaiting Results</option>
                        </select>
                    </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                        {filterValidationError && (
                            <p role="alert" className="text-xs font-medium text-red-700">
                                {filterValidationError}
                            </p>
                        )}
                    </div>
                    {(hasActiveFilters || filterValidationError) && (
                        <button
                            type="button"
                            onClick={resetFilters}
                            className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                        >
                            Clear Filters
                        </button>
                    )}
                </div>
            </div>

            {/* Assessments List Area */}
            <StudentAsyncSection
                isLoading={isLoading && items.length === 0}
                loadingMessage="Loading assessments and published results..."
                error={error?.message ?? null}
                errorKind={error?.kind ?? 'NONE'}
                backendPendingTitle="Student Assessments Endpoint Awaiting Backend Implementation"
                backendPendingHint="Expected endpoints: GET /student/assessments, GET /student/assessments/:assessmentId"
                onRetry={retry}
                isEmpty={items.length === 0 && !hasActiveFilters}
                emptyTitle="No assessments available yet"
                emptyDescription="Published or closed assessments associated with your active course offerings will appear here."
            >
                {items.length === 0 && hasActiveFilters ? (
                    <div className="space-y-4">
                        <DashboardEmptyState
                            title="No assessments match your filters"
                            description="Try adjusting your course, type, lifecycle, result publication, or search filters."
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
                    <div className="space-y-4">
                        <div className="space-y-3">
                            {items.map((assessment) => {
                                const displayState =
                                    evaluateStudentAssessmentDisplayState(assessment);
                                const scheduleDisplay =
                                    formatStudentAssessmentScheduleDisplay(assessment);
                                const scoreSummary =
                                    formatStudentAssessmentScoreSummary(assessment);

                                const contextLine = [
                                    assessment.programName,
                                    assessment.academicClassName,
                                    assessment.sectionName,
                                    assessment.termName,
                                ]
                                    .filter((part): part is string =>
                                        Boolean(part && part.trim())
                                    )
                                    .join(' · ');

                                return (
                                    <article
                                        key={assessment.id}
                                        className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm transition hover:border-indigo-200"
                                    >
                                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                            <div className="min-w-0 flex-1 space-y-2">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-800">
                                                        {assessment.courseTitle}
                                                        {assessment.courseCode
                                                            ? ` (${assessment.courseCode})`
                                                            : ''}
                                                    </span>
                                                    <TeacherAssessmentKindBadge
                                                        kind={assessment.kind}
                                                    />
                                                    <TeacherAssessmentStatusBadge
                                                        status={assessment.status}
                                                    />
                                                    <span
                                                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                                                            assessment.resultsPublished
                                                                ? 'border-blue-200 bg-blue-50 text-blue-800'
                                                                : 'border-slate-200 bg-slate-50 text-slate-700'
                                                        }`}
                                                    >
                                                        {assessment.resultsPublished
                                                            ? 'Results Published'
                                                            : 'Results Not Yet Published'}
                                                    </span>
                                                    {assessment.resultsPublished &&
                                                        assessment.ownResult && (
                                                            <TeacherScoreEntryStatusBadge
                                                                entryStatus={
                                                                    assessment.ownResult.entryStatus
                                                                }
                                                            />
                                                        )}
                                                    {contextLine && (
                                                        <span className="text-xs text-gray-500">
                                                            {contextLine}
                                                        </span>
                                                    )}
                                                </div>

                                                <h2 className="break-words text-base font-semibold text-gray-900">
                                                    {assessment.title}
                                                </h2>

                                                {assessment.description && (
                                                    <p className="line-clamp-2 whitespace-pre-wrap break-words text-sm text-gray-700">
                                                        {assessment.description}
                                                    </p>
                                                )}

                                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-gray-600">
                                                    <span>
                                                        Date:{' '}
                                                        <span className="font-medium text-gray-900">
                                                            {scheduleDisplay.dateLabel}
                                                        </span>
                                                    </span>
                                                    {scheduleDisplay.dueLabel && (
                                                        <span>
                                                            Due:{' '}
                                                            <span className="font-medium text-gray-900">
                                                                {scheduleDisplay.dueLabel}
                                                            </span>
                                                        </span>
                                                    )}
                                                    <span>
                                                        Maximum Score:{' '}
                                                        <span className="font-medium text-gray-900">
                                                            {formatStudentAssessmentScoreValue(
                                                                assessment.maxScore
                                                            )}{' '}
                                                            pts
                                                        </span>
                                                    </span>
                                                    {displayState.publicationState ===
                                                        'PUBLISHED_WITH_RESULT' && scoreSummary ? (
                                                        <span className="font-semibold text-emerald-700">
                                                            Your Result: {scoreSummary}
                                                        </span>
                                                    ) : displayState.publicationState ===
                                                      'PUBLISHED_NO_RESULT' ? (
                                                        <span className="font-medium text-amber-800">
                                                            Results published · No individual entry
                                                            recorded
                                                        </span>
                                                    ) : (
                                                        <span className="text-slate-600">
                                                            {assessment.status === 'CLOSED'
                                                                ? 'Closed · Awaiting result publication'
                                                                : 'Awaiting result publication'}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={() => openAssessmentDetail(assessment)}
                                                    className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                                                >
                                                    {assessment.resultsPublished
                                                        ? 'View Assessment & Result'
                                                        : 'View Assessment Details'}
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
                            itemLabel="assessments"
                            onPageChange={setPage}
                        />
                    </div>
                )}
            </StudentAsyncSection>

            {selectedSummary && (
                <StudentAssessmentDetailModal
                    key={selectedSummary.id}
                    selectedSummary={selectedSummary}
                    detail={detail}
                    isLoading={isDetailLoading}
                    error={detailError}
                    onRetryDetail={retryDetail}
                    onClose={closeAssessmentDetail}
                />
            )}
        </div>
    );
};
