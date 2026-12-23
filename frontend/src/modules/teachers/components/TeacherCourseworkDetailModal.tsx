import React, { useState } from 'react';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import { CatalogPaginationBar } from '../../programs-courses/components/CatalogBadgesAndPagination';
import {
    type CourseworkSubmissionStatusFilter,
    useCourseworkSubmissions,
} from '../hooks/useCourseworkSubmissions';
import type { TeacherCourseworkDetailErrorKind } from '../hooks/useTeacherAssignments';
import {
    formatSubmissionStatusLabel,
    formatTeacherDateTimeDisplay,
    TEACHER_SUBMISSION_STATUSES,
} from '../schemas/teacher-portal-schema';
import type {
    TeacherCourseworkAssignmentSummary,
    TeacherSubmissionSummary,
} from '../types/teacher-portal.types';
import {
    TeacherCourseworkStatusBadge,
    TeacherSubmissionStatusBadge,
} from './TeacherPortalBadges';

export type AssignmentDetailTab = 'OVERVIEW' | 'SUBMISSIONS';

interface ScopedSelectedSubmission {
    assignmentId: string;
    submission: TeacherSubmissionSummary;
}

interface TeacherSubmissionsPanelProps {
    assignmentId: string;
    assignmentTitle: string;
    isAssignmentVerified: boolean;
}

const TeacherSubmissionsPanel: React.FC<TeacherSubmissionsPanelProps> = ({
    assignmentId,
    assignmentTitle,
    isAssignmentVerified,
}) => {
    const {
        submissions,
        pagination,
        isLoading,
        error,
        errorKind,
        filters,
        searchInput,
        setSearchInput,
        setStatusFilter,
        setPage,
        resetFilters,
        reload,
        hasRequiredPermission,
    } = useCourseworkSubmissions({
        assignmentId,
        isAssignmentVerified,
    });

    const [scopedSelected, setScopedSelected] = useState<ScopedSelectedSubmission | null>(null);
    const inspectedSubmission =
        scopedSelected && scopedSelected.assignmentId === assignmentId
            ? scopedSelected.submission
            : null;

    if (!hasRequiredPermission) {
        return (
            <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800"
            >
                <p className="font-semibold">Access Denied</p>
                <p className="mt-1">
                    Viewing student submissions requires{' '}
                    <code className="font-mono font-semibold">assignments.read</code> permission.
                </p>
            </div>
        );
    }

    // Inline read-only Submission Inspection View (avoids nested Escape modal listeners)
    if (inspectedSubmission) {
        const displayStudentName =
            inspectedSubmission.studentName?.trim() || `Student ${inspectedSubmission.studentId}`;

        return (
            <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-3">
                    <button
                        type="button"
                        onClick={() => setScopedSelected(null)}
                        className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                    >
                        &larr; Back to All Submissions
                    </button>
                    <TeacherSubmissionStatusBadge status={inspectedSubmission.status} />
                </div>

                <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4">
                    <h3 className="text-sm font-semibold text-gray-900">
                        Submission Record &mdash; {displayStudentName}
                    </h3>
                    <p className="mt-0.5 text-xs text-gray-500">Assignment: {assignmentTitle}</p>

                    <dl className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
                        <div>
                            <dt className="font-medium text-gray-500">Student Name</dt>
                            <dd className="mt-1 font-semibold text-gray-900">
                                {displayStudentName}
                            </dd>
                        </div>
                        <div>
                            <dt className="font-medium text-gray-500">Student Code</dt>
                            <dd className="mt-1 font-mono text-gray-700">
                                {inspectedSubmission.studentCode || 'Not provided'}
                            </dd>
                        </div>
                        <div>
                            <dt className="font-medium text-gray-500">Submission Status</dt>
                            <dd className="mt-1">
                                <TeacherSubmissionStatusBadge status={inspectedSubmission.status} />
                            </dd>
                        </div>
                        <div>
                            <dt className="font-medium text-gray-500">Submitted At</dt>
                            <dd className="mt-1 font-medium text-gray-900">
                                {inspectedSubmission.submittedAt
                                    ? formatTeacherDateTimeDisplay(inspectedSubmission.submittedAt)
                                    : 'No submission timestamp'}
                            </dd>
                        </div>
                        <div>
                            <dt className="font-medium text-gray-500">Submission ID</dt>
                            <dd className="mt-1 font-mono text-[11px] text-gray-600">
                                {inspectedSubmission.id}
                            </dd>
                        </div>
                        <div>
                            <dt className="font-medium text-gray-500">Coursework Assignment ID</dt>
                            <dd className="mt-1 font-mono text-[11px] text-gray-600">
                                {inspectedSubmission.courseworkAssignmentId}
                            </dd>
                        </div>
                    </dl>
                </div>

                {/* Read-only contract boundaries: no unverified file URLs & no grading */}
                <div className="space-y-3">
                    <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs">
                        <p className="font-semibold text-slate-900">
                            Submitted Work &amp; Attachments
                        </p>
                        <p className="mt-1 text-slate-600">
                            The current submission summary contract (
                            <code className="font-mono text-[11px]">TeacherSubmissionSummary</code>{' '}
                            and <code className="font-mono text-[11px]">API_ENDPOINTS.LMS</code>)
                            provides student identity, submission status, and timestamps only. No
                            submission text content or signed file download endpoint is defined yet;
                            internal storage references are never exposed or synthesized.
                        </p>
                    </div>

                    <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-4 text-xs text-blue-900">
                        <p className="font-semibold text-blue-900">
                            Read-Only Inspection Mode (Grading Excluded)
                        </p>
                        <p className="mt-1 text-blue-800">
                            Score entry, feedback authoring, and grade calculation are disabled in
                            Step 7.4 and will be delivered in the dedicated grading milestone.
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    const totalCount = pagination?.total ?? submissions.length;
    const hasActiveFilters = searchInput.trim() !== '' || filters.status !== 'ALL';

    return (
        <section aria-labelledby="assignment-submissions-heading" className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h3
                        id="assignment-submissions-heading"
                        className="text-sm font-semibold text-gray-900"
                    >
                        Student Submissions
                    </h3>
                    <p className="text-xs text-gray-500">
                        Read-only submission directory scoped to {assignmentTitle}
                        {!isLoading && errorKind === 'NONE'
                            ? ` (${totalCount} ${totalCount === 1 ? 'record' : 'records'})`
                            : ''}
                    </p>
                </div>

                <button
                    type="button"
                    onClick={reload}
                    disabled={isLoading}
                    className="inline-flex items-center self-start rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 disabled:opacity-50"
                >
                    Refresh Submissions
                </button>
            </div>

            {/* Filter Controls */}
            {errorKind !== 'BACKEND_UNAVAILABLE' &&
                errorKind !== 'PERMISSION_DENIED' &&
                errorKind !== 'INVALID_OR_UNAUTHORIZED_ASSIGNMENT' && (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="relative flex-1 sm:max-w-xs">
                            <label htmlFor="submission-search-input" className="sr-only">
                                Search submissions by student name or code
                            </label>
                            <input
                                id="submission-search-input"
                                type="text"
                                value={searchInput}
                                onChange={(e) => setSearchInput(e.target.value)}
                                placeholder="Search student name or code..."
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

                        <div className="flex flex-wrap items-center gap-2">
                            <label htmlFor="submission-status-filter" className="sr-only">
                                Filter by submission status
                            </label>
                            <select
                                id="submission-status-filter"
                                value={filters.status}
                                onChange={(e) =>
                                    setStatusFilter(
                                        e.target.value as CourseworkSubmissionStatusFilter
                                    )
                                }
                                className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-700 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                            >
                                <option value="ALL">All Statuses</option>
                                {TEACHER_SUBMISSION_STATUSES.map((statusOption) => (
                                    <option key={statusOption} value={statusOption}>
                                        {formatSubmissionStatusLabel(statusOption)}
                                    </option>
                                ))}
                            </select>

                            {hasActiveFilters && (
                                <button
                                    type="button"
                                    onClick={resetFilters}
                                    className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
                                >
                                    Clear Filters
                                </button>
                            )}
                        </div>
                    </div>
                )}

            {/* Submissions Directory States */}
            {errorKind === 'BACKEND_UNAVAILABLE' ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                    <p className="font-semibold text-amber-800">
                        Backend Pending: Student Submissions Endpoint Not Yet Implemented
                    </p>
                    <p className="mt-1 text-amber-800">
                        {error ||
                            'The assignment submissions endpoint (GET /lms/assignments/:assignmentId/submissions) is awaiting backend implementation.'}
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
                            ? 'Submissions Permission Denied'
                            : 'Submission Access Verification Failed'}
                    </p>
                    <p className="mt-1">{error}</p>
                </div>
            ) : errorKind === 'REQUEST_FAILED' ? (
                <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800"
                >
                    <p className="font-semibold">Unable to Load Submissions</p>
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
                    className="overflow-hidden rounded-lg border border-gray-200 bg-white p-4"
                    aria-busy="true"
                    aria-label="Loading student submissions"
                >
                    <div className="space-y-3">
                        {Array.from({ length: 4 }).map((_, index) => (
                            <div
                                key={`submission-skeleton-${index}`}
                                className="flex animate-pulse items-center justify-between border-b border-gray-100 pb-2.5 last:border-b-0 last:pb-0"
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
            ) : submissions.length === 0 ? (
                hasActiveFilters ? (
                    <div className="rounded-lg border border-gray-200 bg-gray-50 p-6 text-center">
                        <p className="text-sm font-semibold text-gray-900">
                            No Matching Submissions Found
                        </p>
                        <p className="mt-1 text-xs text-gray-600">
                            No submissions matched your current search or status filter.
                        </p>
                        <button
                            type="button"
                            onClick={resetFilters}
                            className="mt-3 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                        >
                            Clear Filters
                        </button>
                    </div>
                ) : (
                    <DashboardEmptyState
                        headingLevel="h3"
                        title="No Student Submissions Yet"
                        description="No students have submitted work for this assignment yet."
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
                                            Student &amp; Code
                                        </th>
                                        <th scope="col" className="px-4 py-3">
                                            Status
                                        </th>
                                        <th scope="col" className="px-4 py-3">
                                            Submitted At
                                        </th>
                                        <th scope="col" className="px-4 py-3 text-right">
                                            Inspect
                                        </th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-200 bg-white">
                                    {submissions.map((submission) => {
                                        const displayStudent =
                                            submission.studentName?.trim() ||
                                            `Student ${submission.studentId}`;

                                        return (
                                            <tr key={submission.id} className="hover:bg-gray-50/75">
                                                <td className="px-4 py-3">
                                                    <p className="font-semibold text-gray-900">
                                                        {displayStudent}
                                                    </p>
                                                    <p className="mt-0.5 font-mono text-[11px] text-gray-500">
                                                        {submission.studentCode || 'No student code'}
                                                    </p>
                                                </td>
                                                <td className="px-4 py-3">
                                                    <TeacherSubmissionStatusBadge
                                                        status={submission.status}
                                                    />
                                                </td>
                                                <td className="px-4 py-3 text-gray-600">
                                                    {submission.submittedAt ? (
                                                        <span>
                                                            {formatTeacherDateTimeDisplay(
                                                                submission.submittedAt
                                                            )}
                                                        </span>
                                                    ) : (
                                                        <span className="text-gray-400">
                                                            Not submitted
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 text-right">
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setScopedSelected({
                                                                assignmentId,
                                                                submission,
                                                            })
                                                        }
                                                        className="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                                                    >
                                                        Inspect
                                                    </button>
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
                        itemLabel="student submissions"
                        onPageChange={setPage}
                    />
                </div>
            )}
        </section>
    );
};

interface TeacherCourseworkDetailModalProps {
    assignmentId: string | null;
    activeTab: AssignmentDetailTab;
    assignmentSummary: TeacherCourseworkAssignmentSummary | null;
    assignmentDetail: TeacherCourseworkAssignmentSummary | null;
    isDetailLoading: boolean;
    isDetailOwnershipVerified: boolean;
    detailError: string | null;
    detailErrorKind: TeacherCourseworkDetailErrorKind;
    canUpdateAssignments: boolean;
    onChangeTab: (tab: AssignmentDetailTab) => void;
    onRequestEdit: (assignment: TeacherCourseworkAssignmentSummary) => void;
    onRetryDetail: () => void;
    onClose: () => void;
}

export const TeacherCourseworkDetailModal: React.FC<TeacherCourseworkDetailModalProps> = ({
    assignmentId,
    activeTab,
    assignmentSummary,
    assignmentDetail,
    isDetailLoading,
    isDetailOwnershipVerified,
    detailError,
    detailErrorKind,
    canUpdateAssignments,
    onChangeTab,
    onRequestEdit,
    onRetryDetail,
    onClose,
}) => {
    if (!assignmentId) {
        return null;
    }

    const isAssignmentBlocked =
        detailErrorKind === 'INVALID_OR_UNAUTHORIZED' ||
        detailErrorKind === 'PERMISSION_DENIED' ||
        detailErrorKind === 'SECURITY_OR_CONTRACT' ||
        detailErrorKind === 'AUTH_ERROR';

    const canRetryDetail =
        detailErrorKind === 'SECURITY_OR_CONTRACT' ||
        detailErrorKind === 'BACKEND_UNAVAILABLE' ||
        detailErrorKind === 'AUTH_ERROR' ||
        detailErrorKind === 'REQUEST_FAILED';

    const displayRecord = isDetailOwnershipVerified
        ? assignmentDetail
        : isDetailLoading
          ? assignmentSummary
          : null;

    const modalTitle = isAssignmentBlocked
        ? 'Assignment Ownership Verification Failed'
        : displayRecord
          ? displayRecord.title
          : 'Coursework Assignment Details';
    const modalSubtitle = isAssignmentBlocked
        ? `Assignment ID: ${assignmentId}`
        : displayRecord
          ? `Course: ${displayRecord.courseTitle}`
          : `Assignment ID: ${assignmentId}`;

    return (
        <AcademicModalShell
            title={modalTitle}
            subtitle={modalSubtitle}
            onClose={onClose}
            maxWidthClass="max-w-4xl"
        >
            <div className="space-y-5">
                {/* Tab Switcher */}
                <div
                    className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-3"
                    role="tablist"
                    aria-label="Assignment inspection views"
                >
                    <div className="inline-flex rounded-md shadow-sm">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={activeTab === 'OVERVIEW'}
                            onClick={() => onChangeTab('OVERVIEW')}
                            className={`rounded-l-md border px-3.5 py-1.5 text-xs font-medium ${
                                activeTab === 'OVERVIEW'
                                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                                    : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                            }`}
                        >
                            Assignment Overview
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={activeTab === 'SUBMISSIONS'}
                            onClick={() => onChangeTab('SUBMISSIONS')}
                            className={`rounded-r-md border border-l-0 px-3.5 py-1.5 text-xs font-medium ${
                                activeTab === 'SUBMISSIONS'
                                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                                    : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                            }`}
                        >
                            Student Submissions
                            {typeof displayRecord?.submissionCount === 'number'
                                ? ` (${displayRecord.submissionCount})`
                                : ''}
                        </button>
                    </div>

                    {canUpdateAssignments && assignmentDetail && isDetailOwnershipVerified && (
                        <button
                            type="button"
                            onClick={() => onRequestEdit(assignmentDetail)}
                            className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                        >
                            Edit Assignment
                        </button>
                    )}
                </div>

                {/* Loading / Ownership Verification States */}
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
                        {canRetryDetail && (
                            <button
                                type="button"
                                onClick={onRetryDetail}
                                className="mt-2 font-medium text-amber-900 underline hover:no-underline"
                            >
                                Retry Verification
                            </button>
                        )}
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
                        {canRetryDetail && (
                            <button
                                type="button"
                                onClick={onRetryDetail}
                                className="mt-2 font-medium text-red-900 underline hover:no-underline"
                            >
                                Retry Verification
                            </button>
                        )}
                    </div>
                ) : null}

                {/* Tab 1: Overview */}
                {activeTab === 'OVERVIEW' &&
                    isDetailOwnershipVerified &&
                    assignmentDetail &&
                    !detailError && (
                    <div className="space-y-4">
                        <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <TeacherCourseworkStatusBadge status={assignmentDetail.status} />
                                <button
                                    type="button"
                                    onClick={() => onChangeTab('SUBMISSIONS')}
                                    className="inline-flex items-center rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-blue-700"
                                >
                                    View Student Submissions &rarr;
                                </button>
                            </div>

                            <dl className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
                                <div>
                                    <dt className="font-medium text-gray-500">Course</dt>
                                    <dd className="mt-1 font-semibold text-gray-900">
                                        {assignmentDetail.courseTitle}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="font-medium text-gray-500">Due Date</dt>
                                    <dd className="mt-1 font-medium text-gray-900">
                                        {assignmentDetail.dueAt
                                            ? formatTeacherDateTimeDisplay(assignmentDetail.dueAt)
                                            : 'No due date'}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="font-medium text-gray-500">Max Points</dt>
                                    <dd className="mt-1 font-semibold text-gray-900">
                                        {typeof assignmentDetail.maxScore === 'number'
                                            ? assignmentDetail.maxScore
                                            : 'Not specified'}
                                    </dd>
                                </div>
                                {typeof assignmentDetail.submissionCount === 'number' && (
                                    <div>
                                        <dt className="font-medium text-gray-500">
                                            Reported Submissions
                                        </dt>
                                        <dd className="mt-1 font-semibold text-gray-900">
                                            {assignmentDetail.submissionCount}
                                        </dd>
                                    </div>
                                )}
                                <div>
                                    <dt className="font-medium text-gray-500">
                                        Teaching Assignment ID
                                    </dt>
                                    <dd className="mt-1 font-mono text-[11px] text-gray-700">
                                        {assignmentDetail.teacherAssignmentId}
                                    </dd>
                                </div>
                                {assignmentDetail.updatedAt && (
                                    <div>
                                        <dt className="font-medium text-gray-500">Last Updated</dt>
                                        <dd className="mt-1 text-gray-700">
                                            {formatTeacherDateTimeDisplay(
                                                assignmentDetail.updatedAt
                                            )}
                                        </dd>
                                    </div>
                                )}
                            </dl>

                            <div className="mt-4 border-t border-gray-200 pt-3 text-xs">
                                <p className="font-medium text-gray-500">Instructions</p>
                                <p className="mt-1 whitespace-pre-wrap text-gray-800">
                                    {assignmentDetail.description?.trim() ||
                                        'No additional instructions provided.'}
                                </p>
                            </div>
                        </div>
                    </div>
                )}

                {/* Tab 2: Student Submissions (strictly gated by ownership verification) */}
                {activeTab === 'SUBMISSIONS' && (
                    <div>
                        {isDetailLoading ? (
                            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs text-gray-600">
                                Verifying assignment ownership before loading student submissions...
                            </div>
                        ) : isAssignmentBlocked ? (
                            <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800">
                                Student submissions cannot be displayed because this assignment
                                failed ownership or authorization verification.
                            </div>
                        ) : assignmentDetail && isDetailOwnershipVerified ? (
                            <TeacherSubmissionsPanel
                                key={assignmentDetail.id}
                                assignmentId={assignmentDetail.id}
                                assignmentTitle={assignmentDetail.title}
                                isAssignmentVerified={true}
                            />
                        ) : (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                                <p className="font-semibold text-amber-800">
                                    Submissions Waiting on Assignment Verification
                                </p>
                                <p className="mt-1 text-amber-800">
                                    Assignment ownership must first be verified via{' '}
                                    <code className="font-mono font-semibold">
                                        GET /lms/assignments/:id
                                    </code>{' '}
                                    before retrieving{' '}
                                    <code className="font-mono font-semibold">
                                        GET /lms/assignments/:assignmentId/submissions
                                    </code>
                                    .
                                </p>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </AcademicModalShell>
    );
};
