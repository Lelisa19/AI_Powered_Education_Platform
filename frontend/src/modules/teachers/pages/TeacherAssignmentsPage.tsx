import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { CatalogPaginationBar } from '../../programs-courses/components/CatalogBadgesAndPagination';
import {
    type AssignmentDetailTab,
    TeacherCourseworkDetailModal,
} from '../components/TeacherCourseworkDetailModal';
import { TeacherCourseworkFormModal } from '../components/TeacherCourseworkFormModal';
import { TeacherCourseworkStatusBadge } from '../components/TeacherPortalBadges';
import {
    type TeacherCourseworkStatusFilter,
    useTeacherAssignments,
} from '../hooks/useTeacherAssignments';
import {
    formatCourseworkStatusLabel,
    formatTeacherAssignmentContextLabel,
    formatTeacherDateTimeDisplay,
    TEACHER_COURSEWORK_STATUSES,
} from '../schemas/teacher-portal-schema';
import type { TeacherCourseworkAssignmentSummary } from '../types/teacher-portal.types';

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
    value: TeacherCourseworkStatusFilter;
    label: string;
}> = [
    { value: 'ALL', label: 'All Statuses' },
    ...TEACHER_COURSEWORK_STATUSES.map((status) => ({
        value: status,
        label: formatCourseworkStatusLabel(status),
    })),
];

export const TeacherAssignmentsPage: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const urlAssignmentId = searchParams.get('assignmentId')?.trim() || null;
    const rawTabParam = searchParams.get('tab');
    const activeDetailTab: AssignmentDetailTab =
        rawTabParam === 'submissions' ? 'SUBMISSIONS' : 'OVERVIEW';

    const {
        assignments,
        pagination,
        isLoading,
        error,
        errorKind,
        authOrTenantError,
        teachingAssignments,
        isTeachingAssignmentsLoading,
        teachingAssignmentsError,
        isTeachingAssignmentsBackendUnavailable,
        filters,
        searchInput,
        setSearchInput,
        setStatusFilter,
        setTeacherAssignmentFilter,
        setPage,
        resetFilters,
        reload,
        selectedAssignmentId,
        selectedAssignmentSummary,
        selectedAssignmentDetail,
        isDetailLoading,
        isDetailOwnershipVerified,
        detailError,
        detailErrorKind,
        retryAssignmentDetail,
        isSubmitting,
        isVerifyingEdit,
        submitCreateAssignment,
        verifyAssignmentForEdit,
        submitUpdateAssignment,
        canReadAssignments,
        canCreateAssignments,
        canUpdateAssignments,
        canReadCourses,
        isSchoolSessionValid,
        schoolName,
    } = useTeacherAssignments({ selectedAssignmentId: urlAssignmentId });

    const [formModalState, setFormModalState] = useState<{
        mode: 'CREATE' | 'EDIT';
        assignment: TeacherCourseworkAssignmentSummary | null;
    } | null>(null);

    const [actionBanner, setActionBanner] = useState<{
        tone: 'success' | 'warning' | 'error';
        message: string;
        retryAssignmentId?: string;
    } | null>(null);

    const handleOpenDetailOrSubmissions = (
        assignment: TeacherCourseworkAssignmentSummary,
        tab: AssignmentDetailTab
    ) => {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.set('assignmentId', assignment.id);
        nextParams.set('tab', tab === 'SUBMISSIONS' ? 'submissions' : 'overview');
        setSearchParams(nextParams, { replace: false });
    };

    const handleChangeDetailTab = (tab: AssignmentDetailTab) => {
        if (!selectedAssignmentId) return;
        const nextParams = new URLSearchParams(searchParams);
        nextParams.set('assignmentId', selectedAssignmentId);
        nextParams.set('tab', tab === 'SUBMISSIONS' ? 'submissions' : 'overview');
        setSearchParams(nextParams, { replace: true });
    };

    const handleCloseDetailModal = () => {
        if (searchParams.has('assignmentId') || searchParams.has('tab')) {
            const nextParams = new URLSearchParams(searchParams);
            nextParams.delete('assignmentId');
            nextParams.delete('tab');
            setSearchParams(nextParams, { replace: true });
        }
    };

    const handleOpenCreateModal = () => {
        if (!canCreateAssignments) return;
        setActionBanner(null);
        setFormModalState({ mode: 'CREATE', assignment: null });
    };

    const handleRequestEdit = async (assignmentId: string) => {
        if (!canUpdateAssignments) return;
        setActionBanner(null);
        handleCloseDetailModal();

        const verification = await verifyAssignmentForEdit(assignmentId);
        if (!verification.ok || !verification.assignment) {
            const canRetryEditVerification =
                verification.errorKind === 'SECURITY_OR_CONTRACT' ||
                verification.errorKind === 'BACKEND_UNAVAILABLE' ||
                verification.errorKind === 'AUTH_ERROR' ||
                verification.errorKind === 'REQUEST_FAILED';

            setActionBanner({
                tone: verification.errorKind === 'BACKEND_UNAVAILABLE' ? 'warning' : 'error',
                message:
                    verification.errorMessage ??
                    'Unable to verify this assignment before opening the edit dialog.',
                ...(canRetryEditVerification ? { retryAssignmentId: assignmentId } : {}),
            });
            return;
        }

        setFormModalState({
            mode: 'EDIT',
            assignment: verification.assignment,
        });
    };

    const handleFormSuccess = (_assignment: TeacherCourseworkAssignmentSummary, message: string) => {
        setFormModalState(null);
        setActionBanner({ tone: 'success', message });
    };

    const hasActiveFilters =
        searchInput.trim() !== '' ||
        filters.status !== 'ALL' ||
        filters.teacherAssignmentId.trim() !== '';

    const draftCount = assignments.filter((item) => item.status === 'DRAFT').length;
    const publishedCount = assignments.filter((item) => item.status === 'PUBLISHED').length;
    const closedCount = assignments.filter((item) => item.status === 'CLOSED').length;

    return (
        <div className="mx-auto max-w-7xl space-y-6">
            {/* Page Header */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <DashboardPageHeader
                    title="Assignments & Submissions"
                    subtitle={
                        schoolName
                            ? `Manage coursework assignments and inspect student submissions at ${schoolName}.`
                            : 'Manage your coursework assignments and inspect student submissions.'
                    }
                />
                <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                    <Link
                        to="/teacher"
                        className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                    >
                        &larr; Dashboard
                    </Link>
                    {isSchoolSessionValid && canReadAssignments && (
                        <button
                            type="button"
                            onClick={reload}
                            disabled={isLoading}
                            className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
                            aria-label="Refresh coursework assignments"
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
                    {isSchoolSessionValid && canReadAssignments && canCreateAssignments && (
                        <button
                            type="button"
                            onClick={handleOpenCreateModal}
                            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
                        >
                            <svg
                                className="h-3.5 w-3.5"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                                aria-hidden="true"
                            >
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M12 4v16m8-8H4"
                                />
                            </svg>
                            Create Assignment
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
            ) : !canReadAssignments ? (
                <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-5 text-xs text-red-800 shadow-sm"
                >
                    <p className="font-semibold">Access Restricted</p>
                    <p className="mt-1">
                        Viewing coursework assignments and submissions requires{' '}
                        <code className="font-mono font-semibold">assignments.read</code>{' '}
                        permission.
                    </p>
                </div>
            ) : (
                <>
                    {/* Feedback Banner (Create/Edit Outcome or Pre-Edit Verification Errors) */}
                    {actionBanner && (
                        <div
                            role={actionBanner.tone === 'error' ? 'alert' : 'status'}
                            className={`flex items-center justify-between rounded-lg border p-3.5 text-xs shadow-sm ${
                                actionBanner.tone === 'success'
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                    : actionBanner.tone === 'warning'
                                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                                      : 'border-red-200 bg-red-50 text-red-800'
                            }`}
                        >
                            <div className="flex flex-wrap items-center gap-2">
                                <span>{actionBanner.message}</span>
                                {actionBanner.retryAssignmentId && (
                                    <button
                                        type="button"
                                        disabled={isVerifyingEdit}
                                        onClick={() => {
                                            if (actionBanner.retryAssignmentId) {
                                                void handleRequestEdit(
                                                    actionBanner.retryAssignmentId
                                                );
                                            }
                                        }}
                                        className="font-semibold underline hover:no-underline disabled:opacity-50"
                                    >
                                        Retry Verification
                                    </button>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setActionBanner(null)}
                                aria-label="Dismiss notification"
                                className="ml-4 font-bold hover:opacity-75"
                            >
                                &times;
                            </button>
                        </div>
                    )}

                    {/* Search & Filters */}
                    <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
                        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                            <div className="relative max-w-md flex-1">
                                <label htmlFor="teacher-assignments-search" className="sr-only">
                                    Search coursework assignments by title or course
                                </label>
                                <input
                                    id="teacher-assignments-search"
                                    type="text"
                                    value={searchInput}
                                    onChange={(e) => setSearchInput(e.target.value)}
                                    placeholder="Search assignments by title or instructions..."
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
                                {/* Status Filter Pills */}
                                <div
                                    className="inline-flex rounded-md shadow-sm"
                                    role="group"
                                    aria-label="Filter assignments by status"
                                >
                                    {STATUS_FILTER_OPTIONS.map((option, idx) => {
                                        const isActive = filters.status === option.value;
                                        const roundedClass =
                                            idx === 0
                                                ? 'rounded-l-md'
                                                : idx === STATUS_FILTER_OPTIONS.length - 1
                                                  ? 'rounded-r-md border-l-0'
                                                  : 'border-l-0';

                                        return (
                                            <button
                                                key={option.value}
                                                type="button"
                                                onClick={() => setStatusFilter(option.value)}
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

                                {/* Optional Teaching Assignment Selector Filter (only if courses.read is granted) */}
                                {canReadCourses && teachingAssignments.length > 0 && (
                                    <div>
                                        <label
                                            htmlFor="assignments-class-filter"
                                            className="sr-only"
                                        >
                                            Filter by assigned class or course
                                        </label>
                                        <select
                                            id="assignments-class-filter"
                                            value={filters.teacherAssignmentId}
                                            onChange={(e) =>
                                                setTeacherAssignmentFilter(e.target.value)
                                            }
                                            className="max-w-xs rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-700 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                        >
                                            <option value="">All My Classes / Courses</option>
                                            {teachingAssignments.map((item) => (
                                                <option key={item.id} value={item.id}>
                                                    {item.courseTitle} &mdash;{' '}
                                                    {formatTeacherAssignmentContextLabel(item)}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                )}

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
                            <div className="grid grid-cols-2 gap-2 border-t border-gray-100 pt-3 text-xs sm:grid-cols-4">
                                <div className="rounded bg-gray-50 p-2">
                                    <span className="text-gray-500">Shown:</span>{' '}
                                    <span className="font-semibold text-gray-900">
                                        {assignments.length}
                                    </span>
                                    {pagination?.total !== undefined &&
                                        pagination.total !== assignments.length && (
                                            <span className="text-gray-500">
                                                {' '}
                                                (of {pagination.total})
                                            </span>
                                        )}
                                </div>
                                <div className="rounded bg-gray-50 p-2">
                                    <span className="text-gray-500">Published:</span>{' '}
                                    <span className="font-semibold text-emerald-700">
                                        {publishedCount}
                                    </span>
                                </div>
                                <div className="rounded bg-gray-50 p-2">
                                    <span className="text-gray-500">Draft:</span>{' '}
                                    <span className="font-semibold text-slate-700">
                                        {draftCount}
                                    </span>
                                </div>
                                <div className="rounded bg-gray-50 p-2">
                                    <span className="text-gray-500">Closed:</span>{' '}
                                    <span className="font-semibold text-amber-800">
                                        {closedCount}
                                    </span>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Directory States */}
                    {errorKind === 'BACKEND_UNAVAILABLE' ? (
                        <div className="space-y-4">
                            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 shadow-sm">
                                <p className="font-semibold text-amber-800">
                                    Backend Notice: LMS Coursework Assignments Endpoint Pending
                                </p>
                                <p className="mt-1 text-amber-800">
                                    {error ||
                                        'The Teacher Portal assignments endpoint (GET /lms/assignments) is awaiting backend implementation.'}
                                </p>
                            </div>
                            <DashboardEmptyState
                                title="Coursework Assignments Pending Backend Integration"
                                description="Once GET /lms/assignments, POST /lms/assignments, and GET /lms/assignments/:assignmentId/submissions are active on the backend, your coursework assignments and student submissions will load here automatically."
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
                                        ? 'Response Validation Failed'
                                        : 'Unable to Load Assignments'}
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
                            className="overflow-hidden rounded-lg border border-gray-200 bg-white p-5 shadow-sm"
                            aria-busy="true"
                            aria-label="Loading coursework assignments"
                        >
                            <div className="space-y-4">
                                {Array.from({ length: 4 }).map((_, index) => (
                                    <div
                                        key={`assignment-skeleton-${index}`}
                                        className="flex animate-pulse items-center justify-between border-b border-gray-100 pb-4 last:border-b-0 last:pb-0"
                                    >
                                        <div className="space-y-2">
                                            <div className="h-4 w-56 rounded bg-gray-200" />
                                            <div className="h-3 w-36 rounded bg-gray-100" />
                                        </div>
                                        <div className="h-7 w-28 rounded bg-gray-200" />
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : assignments.length === 0 ? (
                        hasActiveFilters ? (
                            <div className="rounded-lg border border-gray-200 bg-white p-8 text-center shadow-sm">
                                <p className="text-sm font-semibold text-gray-900">
                                    No Matching Coursework Assignments
                                </p>
                                <p className="mt-1 text-xs text-gray-500">
                                    No assignments matched your search or selected status/class
                                    filters.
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
                                title="No Coursework Assignments Yet"
                                description={
                                    canCreateAssignments
                                        ? 'You have not created any coursework assignments yet. Use "Create Assignment" to publish or draft coursework for one of your assigned classes.'
                                        : 'You do not have any coursework assignments in your assigned classes yet.'
                                }
                            />
                        )
                    ) : (
                        <div className="space-y-4">
                            <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
                                <div className="overflow-x-auto">
                                    <table className="min-w-full divide-y divide-gray-200 text-left text-xs">
                                        <thead className="bg-gray-50 font-semibold text-gray-600">
                                            <tr>
                                                <th scope="col" className="px-5 py-3">
                                                    Assignment &amp; Course
                                                </th>
                                                <th scope="col" className="px-4 py-3">
                                                    Status
                                                </th>
                                                <th scope="col" className="px-4 py-3">
                                                    Due Date
                                                </th>
                                                <th scope="col" className="px-4 py-3">
                                                    Max Points
                                                </th>
                                                <th scope="col" className="px-4 py-3">
                                                    Submissions
                                                </th>
                                                <th scope="col" className="px-5 py-3 text-right">
                                                    Actions
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-200 bg-white">
                                            {assignments.map((assignment) => {
                                                const matchedTeachingAssignment =
                                                    teachingAssignments.find(
                                                        (t) =>
                                                            t.id === assignment.teacherAssignmentId
                                                    );

                                                return (
                                                    <tr
                                                        key={assignment.id}
                                                        className="hover:bg-gray-50/75"
                                                    >
                                                        <td className="px-5 py-4">
                                                            <p className="font-semibold text-gray-900">
                                                                {assignment.title}
                                                            </p>
                                                            <p className="mt-0.5 text-[11px] text-gray-600">
                                                                {assignment.courseTitle}
                                                                {matchedTeachingAssignment
                                                                    ? ` • ${formatTeacherAssignmentContextLabel(
                                                                          matchedTeachingAssignment
                                                                      )}`
                                                                    : ''}
                                                            </p>
                                                        </td>
                                                        <td className="px-4 py-4">
                                                            <TeacherCourseworkStatusBadge
                                                                status={assignment.status}
                                                            />
                                                        </td>
                                                        <td className="px-4 py-4 text-gray-600">
                                                            {assignment.dueAt ? (
                                                                <span>
                                                                    {formatTeacherDateTimeDisplay(
                                                                        assignment.dueAt
                                                                    )}
                                                                </span>
                                                            ) : (
                                                                <span className="text-gray-400">
                                                                    No due date
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-4 font-medium text-gray-800">
                                                            {typeof assignment.maxScore === 'number'
                                                                ? assignment.maxScore
                                                                : '—'}
                                                        </td>
                                                        <td className="px-4 py-4 text-gray-700">
                                                            {typeof assignment.submissionCount ===
                                                            'number' ? (
                                                                <span className="font-medium">
                                                                    {assignment.submissionCount}
                                                                </span>
                                                            ) : (
                                                                <span className="text-gray-400">
                                                                    —
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td className="px-5 py-4 text-right">
                                                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        handleOpenDetailOrSubmissions(
                                                                            assignment,
                                                                            'OVERVIEW'
                                                                        )
                                                                    }
                                                                    className="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                                                                >
                                                                    Details
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        handleOpenDetailOrSubmissions(
                                                                            assignment,
                                                                            'SUBMISSIONS'
                                                                        )
                                                                    }
                                                                    className="rounded-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white shadow-sm hover:bg-blue-700"
                                                                >
                                                                    Submissions
                                                                </button>
                                                                {canUpdateAssignments && (
                                                                    <button
                                                                        type="button"
                                                                        disabled={isVerifyingEdit}
                                                                        onClick={() =>
                                                                            handleRequestEdit(
                                                                                assignment.id
                                                                            )
                                                                        }
                                                                        className="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 disabled:opacity-50"
                                                                    >
                                                                        Edit
                                                                    </button>
                                                                )}
                                                            </div>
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
                                itemLabel="coursework assignments"
                                onPageChange={setPage}
                            />
                        </div>
                    )}
                </>
            )}

            {/* Create / Edit Coursework Modal */}
            {formModalState && (
                <TeacherCourseworkFormModal
                    key={
                        formModalState.mode === 'EDIT' && formModalState.assignment
                            ? `edit-${formModalState.assignment.id}`
                            : 'create-assignment'
                    }
                    mode={formModalState.mode}
                    editingAssignment={formModalState.assignment}
                    teachingAssignments={teachingAssignments}
                    canReadCourses={canReadCourses}
                    isTeachingAssignmentsLoading={isTeachingAssignmentsLoading}
                    teachingAssignmentsError={teachingAssignmentsError}
                    isTeachingAssignmentsBackendUnavailable={
                        isTeachingAssignmentsBackendUnavailable
                    }
                    isSubmitting={isSubmitting}
                    onCreateSubmit={submitCreateAssignment}
                    onUpdateSubmit={submitUpdateAssignment}
                    onSuccess={handleFormSuccess}
                    onClose={() => setFormModalState(null)}
                />
            )}

            {/* Verified Assignment Details & Read-Only Student Submissions Modal */}
            <TeacherCourseworkDetailModal
                assignmentId={selectedAssignmentId}
                activeTab={activeDetailTab}
                assignmentSummary={selectedAssignmentSummary}
                assignmentDetail={selectedAssignmentDetail}
                isDetailLoading={isDetailLoading}
                isDetailOwnershipVerified={isDetailOwnershipVerified}
                detailError={detailError}
                detailErrorKind={detailErrorKind}
                canUpdateAssignments={canUpdateAssignments}
                onChangeTab={handleChangeDetailTab}
                onRequestEdit={(assignment) => {
                    void handleRequestEdit(assignment.id);
                }}
                onRetryDetail={retryAssignmentDetail}
                onClose={handleCloseDetailModal}
            />
        </div>
    );
};
