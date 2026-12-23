import React from 'react';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { CatalogPaginationBar } from '../../programs-courses/components/CatalogBadgesAndPagination';
import {
    TeacherCourseworkStatusBadge,
    TeacherSubmissionStatusBadge,
} from '../../teachers/components/TeacherPortalBadges';
import { StudentAssignmentDetailModal } from '../components/StudentAssignmentDetailModal';
import { StudentAsyncSection } from '../components/StudentAsyncSection';
import {
    type StudentAssignmentStatusFilter,
    useStudentAssignments,
} from '../hooks/useStudentAssignments';
import {
    formatStudentAssignmentDueDisplay,
    STUDENT_ASSIGNMENT_VISIBLE_STATUSES,
} from '../schemas/student-portal-schema';

export const StudentAssignmentsPage: React.FC = () => {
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
        searchInput,
        setSearchInput,
        searchError,
        hasActiveFilters,
        setPage,
        resetFilters,
        retry,
        selectedSummary,
        detail,
        submission,
        isDetailLoading,
        detailError,
        draftText,
        setDraftText,
        isSubmitting,
        isReconciling,
        validationError,
        submitOutcome,
        submitError,
        openAssignmentDetail,
        closeAssignmentDetail,
        retryDetail,
        submitAssignmentResponse,
        reconcileSubmissionStatus,
    } = useStudentAssignments();

    return (
        <div className="space-y-6">
            <DashboardPageHeader
                title="Assignments"
                subtitle="Coursework instructions, plain-text submissions, and published grading results"
            />

            <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-xs text-indigo-950">
                Only <span className="font-semibold">PUBLISHED</span> and read-only{' '}
                <span className="font-semibold">CLOSED</span> coursework tied to your active
                course offerings is displayed. Plain-text responses (1–10,000 characters) are
                validated against authoritative backend deadlines and grade publication controls.
            </div>

            {/* Search & Filters */}
            <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                    <div className="md:col-span-5">
                        <label
                            htmlFor="student-assignments-search"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Search Assignments
                        </label>
                        <input
                            id="student-assignments-search"
                            type="search"
                            value={searchInput}
                            onChange={(event) => setSearchInput(event.target.value)}
                            placeholder="Search by assignment title or course..."
                            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        />
                    </div>

                    <div className="md:col-span-3">
                        <label
                            htmlFor="student-assignments-offering-filter"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Course Offering
                        </label>
                        <select
                            id="student-assignments-offering-filter"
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
                            htmlFor="student-assignments-status-filter"
                            className="block text-xs font-medium text-gray-700"
                        >
                            Status
                        </label>
                        <select
                            id="student-assignments-status-filter"
                            value={statusFilter}
                            onChange={(event) =>
                                setStatusFilter(
                                    event.target.value as StudentAssignmentStatusFilter
                                )
                            }
                            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        >
                            <option value="ALL">All Visible</option>
                            {STUDENT_ASSIGNMENT_VISIBLE_STATUSES.map((statusOption) => (
                                <option key={statusOption} value={statusOption}>
                                    {statusOption === 'PUBLISHED' ? 'Published' : 'Closed'}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="flex justify-end md:col-span-2">
                        {(hasActiveFilters || searchError) && (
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

            {/* Assignments List Area */}
            <StudentAsyncSection
                isLoading={isLoading && items.length === 0}
                loadingMessage="Loading coursework assignments..."
                error={error?.message ?? null}
                errorKind={error?.kind ?? 'NONE'}
                backendPendingTitle="Student Assignments Endpoint Awaiting Backend Implementation"
                backendPendingHint="Expected endpoints: GET /student/assignments, GET /student/assignments/:assignmentId, GET /student/assignments/:assignmentId/submission, POST /student/assignments/:assignmentId/submissions"
                onRetry={retry}
                isEmpty={items.length === 0 && !hasActiveFilters}
                emptyTitle="No assignments available yet"
                emptyDescription="Published or closed assignments for your active courses will appear here."
            >
                {items.length === 0 && hasActiveFilters ? (
                    <div className="space-y-4">
                        <DashboardEmptyState
                            title="No assignments match your filters"
                            description="Try adjusting your course, status, or search filters."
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
                            {items.map((assignment) => {
                                const dueDisplay = formatStudentAssignmentDueDisplay(
                                    assignment.dueAt,
                                    assignment.schoolTimezone
                                );
                                const showSummaryScore = Boolean(
                                    assignment.isGradePublished === true &&
                                        typeof assignment.score === 'number' &&
                                        (assignment.submissionStatus === 'GRADED' ||
                                            assignment.submissionStatus === 'RETURNED')
                                );

                                const contextLine = [
                                    assignment.programName,
                                    assignment.academicClassName,
                                    assignment.sectionName,
                                    assignment.termName,
                                ]
                                    .filter((part): part is string => Boolean(part && part.trim()))
                                    .join(' · ');

                                return (
                                    <article
                                        key={assignment.id}
                                        className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm transition hover:border-indigo-200"
                                    >
                                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                            <div className="min-w-0 flex-1 space-y-2">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-800">
                                                        {assignment.courseTitle}
                                                        {assignment.courseCode
                                                            ? ` (${assignment.courseCode})`
                                                            : ''}
                                                    </span>
                                                    <TeacherCourseworkStatusBadge
                                                        status={assignment.status}
                                                    />
                                                    <TeacherSubmissionStatusBadge
                                                        status={
                                                            assignment.submissionStatus ??
                                                            'NOT_SUBMITTED'
                                                        }
                                                    />
                                                    {contextLine && (
                                                        <span className="text-xs text-gray-500">
                                                            {contextLine}
                                                        </span>
                                                    )}
                                                </div>

                                                <h2 className="break-words text-base font-semibold text-gray-900">
                                                    {assignment.title}
                                                </h2>

                                                {assignment.description && (
                                                    <p className="line-clamp-2 whitespace-pre-wrap break-words text-sm text-gray-700">
                                                        {assignment.description}
                                                    </p>
                                                )}

                                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-gray-600">
                                                    <span>
                                                        Due:{' '}
                                                        <span className="font-medium text-gray-900">
                                                            {dueDisplay.label}
                                                        </span>
                                                    </span>
                                                    {typeof assignment.maxScore === 'number' && (
                                                        <span>
                                                            Max Score:{' '}
                                                            <span className="font-medium text-gray-900">
                                                                {assignment.maxScore} pts
                                                            </span>
                                                        </span>
                                                    )}
                                                    {showSummaryScore && (
                                                        <span className="font-semibold text-emerald-700">
                                                            Score: {assignment.score}
                                                            {typeof assignment.maxScore ===
                                                            'number'
                                                                ? ` / ${assignment.maxScore}`
                                                                : ''}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={() => openAssignmentDetail(assignment)}
                                                    className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                                                >
                                                    {assignment.status === 'PUBLISHED'
                                                        ? assignment.submissionStatus &&
                                                          assignment.submissionStatus !==
                                                              'NOT_SUBMITTED'
                                                            ? 'View Assignment & Submission'
                                                            : 'Open & Submit'
                                                        : 'View Assignment (Read-Only)'}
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
                            itemLabel="assignments"
                            onPageChange={setPage}
                        />
                    </div>
                )}
            </StudentAsyncSection>

            {selectedSummary && (
                <StudentAssignmentDetailModal
                    key={selectedSummary.id}
                    selectedSummary={selectedSummary}
                    detail={detail}
                    submission={submission}
                    isLoading={isDetailLoading}
                    error={detailError}
                    draftText={draftText}
                    isSubmitting={isSubmitting}
                    isReconciling={isReconciling}
                    validationError={validationError}
                    submitOutcome={submitOutcome}
                    submitError={submitError}
                    onChangeDraftText={setDraftText}
                    onSubmitResponse={submitAssignmentResponse}
                    onReconcileSubmission={reconcileSubmissionStatus}
                    onRetryDetail={retryDetail}
                    onClose={closeAssignmentDetail}
                />
            )}
        </div>
    );
};
