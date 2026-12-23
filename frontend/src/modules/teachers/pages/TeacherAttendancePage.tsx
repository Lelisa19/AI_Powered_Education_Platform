import React from 'react';
import { Link } from 'react-router-dom';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { useAuth } from '../../../hooks/useAuth';
import {
    AcademicConfirmDialog,
    AcademicModalShell,
} from '../../academic/components/AcademicConfirmDialog';
import { AcademicCalendarStatusBadge } from '../../academic/components/AcademicStatusBadge';
import {
    CatalogPaginationBar,
    ProgramTypeBadge,
} from '../../programs-courses/components/CatalogBadgesAndPagination';
import {
    TeacherAssignmentScopeBadge,
    TeacherAttendanceStatusBadge,
} from '../components/TeacherPortalBadges';
import { useTeacherAttendance } from '../hooks/useTeacherAttendance';
import {
    formatAttendanceStatusLabel,
    formatTeacherAttendanceOfferingContextLabel,
    formatTeacherDateTimeDisplay,
    TEACHER_ATTENDANCE_STATUSES,
    TEACHER_PORTAL_LIMITS,
} from '../schemas/teacher-portal-schema';
import type { TeacherAttendanceStatus } from '../types/teacher-portal.types';

const STATUS_BUTTON_ACTIVE_CLASSES: Readonly<Record<TeacherAttendanceStatus, string>> = {
    PRESENT: 'border-emerald-600 bg-emerald-50 text-emerald-800 ring-1 ring-emerald-500',
    ABSENT: 'border-rose-600 bg-rose-50 text-rose-800 ring-1 ring-rose-500',
    LATE: 'border-amber-600 bg-amber-50 text-amber-800 ring-1 ring-amber-500',
    EXCUSED: 'border-blue-600 bg-blue-50 text-blue-800 ring-1 ring-blue-500',
};

export const TeacherAttendancePage: React.FC = () => {
    const { user } = useAuth();
    const {
        authOrTenantError,
        isSchoolSessionValid,
        schoolName,
        canReadAttendance,
        canCreateAttendance,
        canUpdateAttendance,
        activeTab,
        requestTabChange,
        pendingNavigation,
        confirmPendingNavigation,
        dismissPendingNavigation,
        hasUnsavedChanges,
        offerings,
        selectedOfferingId,
        selectedOffering,
        isOfferingsLoading,
        offeringsError,
        offeringsErrorKind,
        reloadOfferings,
        requestOfferingChange,
        selectedDate,
        schoolTodayIso,
        schoolTimezone,
        schoolTimezoneSource,
        dateError,
        requestDateChange,
        sheet,
        isSheetLoading,
        sheetError,
        sheetErrorKind,
        reloadSheet,
        rows,
        counts,
        isPeriodReadOnlyWarning,
        isSessionRecorded,
        canStartInitialSubmission,
        canEnterCorrectionMode,
        isCorrectionMode,
        enterCorrectionMode,
        cancelCorrectionMode,
        correctionReason,
        setCorrectionReason,
        correctionReasonError,
        setStudentStatus,
        setStudentNote,
        markAllPresentExplicit,
        isReviewModalOpen,
        openSubmissionReview,
        closeSubmissionReview,
        confirmSubmitAttendance,
        isSubmitting,
        validationError,
        submitError,
        submitErrorIsBackendUnavailable,
        actionNotice,
        dismissActionNotice,
        historyItems,
        historyPagination,
        isHistoryLoading,
        historyError,
        historyErrorKind,
        historyFilters,
        setHistoryOfferingFilter,
        setHistoryDateRange,
        setHistoryPage,
        resetHistoryFilters,
        reloadHistory,
        openSessionFromHistory,
    } = useTeacherAttendance();

    const teacherFullName =
        [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() || 'Teacher';

    const isEditableDraftActive =
        (!isSessionRecorded && canStartInitialSubmission) || isCorrectionMode;

    const hasHistoryFilters =
        historyFilters.offeringId.trim() !== '' ||
        historyFilters.fromDate.trim() !== '' ||
        historyFilters.toDate.trim() !== '';

    return (
        <div className="mx-auto max-w-7xl space-y-6">
            {/* Header */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <DashboardPageHeader
                    title="Daily Class Attendance"
                    subtitle={
                        schoolName
                            ? `Record and inspect daily offering attendance at ${schoolName} (${teacherFullName}).`
                            : `Record and inspect daily offering attendance (${teacherFullName}).`
                    }
                />
                <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                    <Link
                        to="/teacher"
                        className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                    >
                        &larr; Dashboard
                    </Link>
                    {isSchoolSessionValid && canReadAttendance && (
                        <button
                            type="button"
                            onClick={() => {
                                if (activeTab === 'HISTORY') {
                                    reloadHistory();
                                } else {
                                    reloadOfferings();
                                    reloadSheet();
                                }
                            }}
                            disabled={isOfferingsLoading || isSheetLoading || isHistoryLoading}
                            className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 disabled:opacity-50"
                        >
                            Refresh
                        </button>
                    )}
                </div>
            </div>

            {/* Session or Tenant Error */}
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
            ) : !canReadAttendance ? (
                <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-5 text-xs text-red-800 shadow-sm"
                >
                    <p className="font-semibold">Access Restricted</p>
                    <p className="mt-1">
                        Viewing Teacher Attendance requires{' '}
                        <code className="font-mono font-semibold">attendance.read</code>{' '}
                        permission.
                    </p>
                </div>
            ) : (
                <>
                    {/* Action Confirmation Notice */}
                    {actionNotice && (
                        <div
                            role="status"
                            className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800 shadow-sm"
                        >
                            <span>{actionNotice.message}</span>
                            <button
                                type="button"
                                onClick={dismissActionNotice}
                                aria-label="Dismiss notification"
                                className="ml-4 font-bold hover:opacity-75"
                            >
                                &times;
                            </button>
                        </div>
                    )}

                    {/* Workspace Mode Tabs */}
                    <div
                        className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-3"
                        role="tablist"
                        aria-label="Attendance workspace views"
                    >
                        <div className="inline-flex rounded-md shadow-sm">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === 'SHEET'}
                                onClick={() => requestTabChange('SHEET')}
                                className={`rounded-l-md border px-4 py-2 text-xs font-medium ${
                                    activeTab === 'SHEET'
                                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                                        : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                                }`}
                            >
                                Take / Inspect Attendance
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === 'HISTORY'}
                                onClick={() => requestTabChange('HISTORY')}
                                className={`rounded-r-md border border-l-0 px-4 py-2 text-xs font-medium ${
                                    activeTab === 'HISTORY'
                                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                                        : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                                }`}
                            >
                                Attendance History
                            </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500">
                            {hasUnsavedChanges && (
                                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800">
                                    Unsaved changes
                                </span>
                            )}
                            <span>
                                School Calendar Date:{' '}
                                <span className="font-mono font-semibold text-gray-700">
                                    {schoolTodayIso}
                                </span>{' '}
                                {schoolTimezone ? (
                                    <span>({schoolTimezone})</span>
                                ) : schoolTimezoneSource === 'BROWSER_LOCAL_FALLBACK' ? (
                                    <span>(local browser date; awaiting backend timezone)</span>
                                ) : null}
                            </span>
                        </div>
                    </div>

                    {/* ==================== TAB 1: DAILY SHEET ==================== */}
                    {activeTab === 'SHEET' && (
                        <div className="space-y-6">
                            {/* Authorized Offering & Date Selection Card */}
                            <section
                                aria-labelledby="attendance-controls-heading"
                                className="space-y-4 rounded-lg border border-gray-200 bg-white p-5 shadow-sm"
                            >
                                <h2
                                    id="attendance-controls-heading"
                                    className="text-sm font-semibold text-gray-900"
                                >
                                    Teaching Offering &amp; Date
                                </h2>

                                {offeringsErrorKind === 'BACKEND_UNAVAILABLE' ? (
                                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                                        <p className="font-semibold text-amber-800">
                                            Backend Pending: Attendance Offerings Endpoint
                                        </p>
                                        <p className="mt-1 text-amber-800">
                                            {offeringsError ||
                                                'Authorized teaching offerings (GET /lms/attendance/offerings) are awaiting backend implementation so offerings can load under attendance.read without requiring courses.read.'}
                                        </p>
                                    </div>
                                ) : offeringsError ? (
                                    <div
                                        role="alert"
                                        className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800"
                                    >
                                        <p className="font-semibold">
                                            Unable to Load Authorized Offerings
                                        </p>
                                        <p className="mt-1">{offeringsError}</p>
                                        {(offeringsErrorKind === 'REQUEST_FAILED' ||
                                            offeringsErrorKind === 'AUTH_ERROR' ||
                                            offeringsErrorKind === 'SECURITY_OR_CONTRACT') && (
                                            <button
                                                type="button"
                                                onClick={reloadOfferings}
                                                className="mt-2 font-medium text-red-900 underline hover:no-underline"
                                            >
                                                Try Again
                                            </button>
                                        )}
                                    </div>
                                ) : isOfferingsLoading ? (
                                    <div
                                        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
                                        aria-busy="true"
                                    >
                                        <div className="h-10 animate-pulse rounded bg-gray-100" />
                                        <div className="h-10 animate-pulse rounded bg-gray-100" />
                                    </div>
                                ) : offerings.length === 0 ? (
                                    <DashboardEmptyState
                                        headingLevel="h3"
                                        title="No Authorized Teaching Offerings"
                                        description="No active program or standalone offerings are currently assigned to your account for daily attendance."
                                    />
                                ) : (
                                    <div className="space-y-4">
                                        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                                            <div className="md:col-span-2">
                                                <label
                                                    htmlFor="attendance-offering-select"
                                                    className="block text-xs font-semibold text-gray-700"
                                                >
                                                    Teaching Offering
                                                </label>
                                                <select
                                                    id="attendance-offering-select"
                                                    value={selectedOfferingId ?? ''}
                                                    onChange={(e) =>
                                                        requestOfferingChange(e.target.value)
                                                    }
                                                    className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                                >
                                                    {offerings.map((item) => (
                                                        <option
                                                            key={item.offeringId}
                                                            value={item.offeringId}
                                                        >
                                                            {item.courseTitle}
                                                            {item.courseCode
                                                                ? ` (${item.courseCode})`
                                                                : ''}{' '}
                                                            &mdash;{' '}
                                                            {formatTeacherAttendanceOfferingContextLabel(
                                                                item
                                                            )}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>

                                            <div>
                                                <label
                                                    htmlFor="attendance-date-input"
                                                    className="block text-xs font-semibold text-gray-700"
                                                >
                                                    Attendance Date
                                                </label>
                                                <input
                                                    id="attendance-date-input"
                                                    type="date"
                                                    max={schoolTodayIso}
                                                    value={selectedDate}
                                                    onChange={(e) =>
                                                        requestDateChange(e.target.value)
                                                    }
                                                    aria-invalid={Boolean(dateError)}
                                                    className={`mt-1 block w-full rounded-md border px-3 py-2 text-xs shadow-sm focus:outline-none focus:ring-1 ${
                                                        dateError
                                                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                                            : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500'
                                                    }`}
                                                />
                                                {dateError && (
                                                    <p
                                                        role="alert"
                                                        className="mt-1 text-xs text-red-600"
                                                    >
                                                        {dateError}
                                                    </p>
                                                )}
                                            </div>
                                        </div>

                                        {/* Offering Distinction Metadata */}
                                        {selectedOffering && (
                                            <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3 text-xs">
                                                <TeacherAssignmentScopeBadge
                                                    scope={selectedOffering.scope}
                                                />
                                                {selectedOffering.programType && (
                                                    <ProgramTypeBadge
                                                        programType={selectedOffering.programType}
                                                    />
                                                )}
                                                {selectedOffering.scope === 'STANDALONE_COURSE' ? (
                                                    <span className="text-gray-600">
                                                        Standalone Course Offering (not bound to a
                                                        grade class or section)
                                                    </span>
                                                ) : (
                                                    <span className="text-gray-700">
                                                        {formatTeacherAttendanceOfferingContextLabel(
                                                            selectedOffering
                                                        )}
                                                    </span>
                                                )}
                                                {selectedOffering.academicYearStatus && (
                                                    <AcademicCalendarStatusBadge
                                                        status={selectedOffering.academicYearStatus}
                                                    />
                                                )}
                                                {selectedOffering.termStatus && (
                                                    <AcademicCalendarStatusBadge
                                                        status={selectedOffering.termStatus}
                                                    />
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </section>

                            {/* Attendance Sheet States */}
                            {selectedOfferingId && !dateError && (
                                <>
                                    {sheetErrorKind === 'BACKEND_UNAVAILABLE' ? (
                                        <div className="space-y-4">
                                            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 shadow-sm">
                                                <p className="font-semibold text-amber-800">
                                                    Backend Pending: Daily Attendance Sheet Endpoint
                                                </p>
                                                <p className="mt-1 text-amber-800">
                                                    {sheetError ||
                                                        'The daily attendance sheet endpoint (GET /lms/attendance) is awaiting backend implementation.'}
                                                </p>
                                            </div>
                                            <DashboardEmptyState
                                                title="Daily Attendance Pending Backend Integration"
                                                description="Once GET /lms/attendance and POST /lms/attendance are deployed on the backend, active eligible students and shared co-instructor attendance sessions will load here."
                                            />
                                        </div>
                                    ) : sheetErrorKind !== 'NONE' ? (
                                        <div
                                            role="alert"
                                            className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800 shadow-sm"
                                        >
                                            <p className="font-semibold">
                                                {sheetErrorKind === 'PERMISSION_DENIED'
                                                    ? 'Permission Denied'
                                                    : sheetErrorKind === 'SECURITY_OR_CONTRACT'
                                                      ? 'Attendance Security / Contract Error'
                                                      : 'Unable to Load Attendance Sheet'}
                                            </p>
                                            <p className="mt-1">{sheetError}</p>
                                            {(sheetErrorKind === 'REQUEST_FAILED' ||
                                                sheetErrorKind === 'AUTH_ERROR' ||
                                                sheetErrorKind === 'SECURITY_OR_CONTRACT') && (
                                                <button
                                                    type="button"
                                                    onClick={reloadSheet}
                                                    className="mt-2 font-medium text-red-900 underline hover:no-underline"
                                                >
                                                    Retry Sheet Load
                                                </button>
                                            )}
                                        </div>
                                    ) : isSheetLoading ? (
                                        <div
                                            className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm"
                                            aria-busy="true"
                                            aria-label="Loading daily attendance roster"
                                        >
                                            <div className="space-y-3">
                                                {Array.from({ length: 5 }).map((_, index) => (
                                                    <div
                                                        key={`att-skeleton-${index}`}
                                                        className="flex animate-pulse items-center justify-between border-b border-gray-100 pb-3 last:border-b-0 last:pb-0"
                                                    >
                                                        <div className="space-y-1.5">
                                                            <div className="h-3.5 w-44 rounded bg-gray-200" />
                                                            <div className="h-2.5 w-24 rounded bg-gray-100" />
                                                        </div>
                                                        <div className="h-7 w-56 rounded bg-gray-200" />
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    ) : sheet ? (
                                        <div className="space-y-4">
                                            {/* Period Lock / Submission Metadata Banner */}
                                            {isPeriodReadOnlyWarning && (
                                                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                                                    Academic Period Notice: The selected academic
                                                    year or term is marked Completed or Archived.
                                                    Backend editability policy governs whether
                                                    attendance writes are allowed.
                                                </div>
                                            )}

                                            {sheet.session ? (
                                                <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:flex-row sm:items-center sm:justify-between">
                                                    <div className="space-y-1">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                                                                Submitted Session
                                                            </span>
                                                            <span className="font-semibold text-slate-900">
                                                                {sheet.attendanceDate}
                                                            </span>
                                                            <span
                                                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                                                                    sheet.session.isEditable
                                                                        ? 'border-blue-200 bg-blue-50 text-blue-800'
                                                                        : 'border-gray-300 bg-gray-100 text-gray-700'
                                                                }`}
                                                            >
                                                                {sheet.session.isEditable
                                                                    ? 'Editable by Policy'
                                                                    : 'Read-Only / Locked'}
                                                            </span>
                                                        </div>
                                                        <p className="text-slate-600">
                                                            Recorded:{' '}
                                                            {formatTeacherDateTimeDisplay(
                                                                sheet.session.submittedAt
                                                            )}{' '}
                                                            by{' '}
                                                            {sheet.session.createdByTeacherName ||
                                                                sheet.session.createdByTeacherId}
                                                            {sheet.session.updatedAt
                                                                ? ` • Last corrected ${formatTeacherDateTimeDisplay(
                                                                      sheet.session.updatedAt
                                                                  )}${
                                                                      sheet.session
                                                                          .updatedByTeacherName
                                                                          ? ` by ${sheet.session.updatedByTeacherName}`
                                                                          : ''
                                                                  }`
                                                                : ''}
                                                        </p>
                                                        {!sheet.session.isEditable &&
                                                            sheet.session.lockReason && (
                                                                <p className="text-amber-800">
                                                                    {sheet.session.lockReason}
                                                                </p>
                                                            )}
                                                        {sheet.session.isEditable &&
                                                            !canUpdateAttendance && (
                                                                <p className="text-amber-800">
                                                                    Session is editable under
                                                                    backend policy; modifying
                                                                    submitted attendance requires{' '}
                                                                    <code className="font-mono font-semibold">
                                                                        attendance.update
                                                                    </code>
                                                                    .
                                                                </p>
                                                            )}
                                                    </div>

                                                    <div className="shrink-0">
                                                        {canEnterCorrectionMode &&
                                                            !isCorrectionMode && (
                                                                <button
                                                                    type="button"
                                                                    onClick={enterCorrectionMode}
                                                                    className="rounded-md border border-gray-300 bg-white px-3.5 py-2 text-xs font-medium text-gray-800 shadow-sm hover:bg-gray-50"
                                                                >
                                                                    Correct Attendance
                                                                </button>
                                                            )}
                                                        {isCorrectionMode && (
                                                            <button
                                                                type="button"
                                                                onClick={cancelCorrectionMode}
                                                                className="rounded-md border border-gray-300 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                                                            >
                                                                Cancel Correction
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50/70 p-4 text-xs sm:flex-row sm:items-center sm:justify-between">
                                                    <div>
                                                        <p className="font-semibold text-blue-900">
                                                            Attendance Not Yet Recorded
                                                        </p>
                                                        <p className="mt-0.5 text-blue-800">
                                                            {canCreateAttendance
                                                                ? 'All active eligible students start unmarked. Select an explicit status for every student before submitting.'
                                                                : 'Your account holds attendance.read only. Submitting new attendance requires attendance.create.'}
                                                        </p>
                                                    </div>
                                                    {canStartInitialSubmission && (
                                                        <button
                                                            type="button"
                                                            onClick={markAllPresentExplicit}
                                                            className="shrink-0 self-start rounded-md border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 shadow-sm hover:bg-emerald-50 sm:self-auto"
                                                        >
                                                            Mark All Present
                                                        </button>
                                                    )}
                                                </div>
                                            )}

                                            {/* Summary Counts Bar */}
                                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                                                <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-xs">
                                                    <p className="text-emerald-700">Present</p>
                                                    <p className="mt-1 text-lg font-bold text-emerald-900">
                                                        {counts.presentCount}
                                                    </p>
                                                </div>
                                                <div className="rounded-lg border border-rose-200 bg-rose-50/60 p-3 text-xs">
                                                    <p className="text-rose-700">Absent</p>
                                                    <p className="mt-1 text-lg font-bold text-rose-900">
                                                        {counts.absentCount}
                                                    </p>
                                                </div>
                                                <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs">
                                                    <p className="text-amber-700">Late</p>
                                                    <p className="mt-1 text-lg font-bold text-amber-900">
                                                        {counts.lateCount}
                                                    </p>
                                                </div>
                                                <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-xs">
                                                    <p className="text-blue-700">Excused</p>
                                                    <p className="mt-1 text-lg font-bold text-blue-900">
                                                        {counts.excusedCount}
                                                    </p>
                                                </div>
                                                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                                                    <p className="text-slate-600">Unmarked</p>
                                                    <p className="mt-1 text-lg font-bold text-slate-900">
                                                        {counts.unmarkedCount}
                                                    </p>
                                                </div>
                                            </div>

                                            {/* Correction Reason Box when Editing Submitted Sheet */}
                                            {isCorrectionMode && (
                                                <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 space-y-2">
                                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                                        <label
                                                            htmlFor="attendance-correction-reason"
                                                            className="text-xs font-semibold text-gray-800"
                                                        >
                                                            Correction Reason{' '}
                                                            <span className="text-red-600">*</span>
                                                        </label>
                                                        <button
                                                            type="button"
                                                            onClick={markAllPresentExplicit}
                                                            className="rounded border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50"
                                                        >
                                                            Mark All Present
                                                        </button>
                                                    </div>
                                                    <textarea
                                                        id="attendance-correction-reason"
                                                        rows={2}
                                                        maxLength={
                                                            TEACHER_PORTAL_LIMITS.ATTENDANCE_CORRECTION_REASON_MAX
                                                        }
                                                        value={correctionReason}
                                                        onChange={(e) =>
                                                            setCorrectionReason(e.target.value)
                                                        }
                                                        placeholder="Explain why submitted attendance is being updated (minimum 5 characters)..."
                                                        aria-invalid={Boolean(
                                                            correctionReasonError
                                                        )}
                                                        className={`block w-full rounded-md border bg-white px-3 py-2 text-xs shadow-sm focus:outline-none focus:ring-1 ${
                                                            correctionReasonError
                                                                ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                                                : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500'
                                                        }`}
                                                    />
                                                    <div className="flex items-center justify-between text-[11px]">
                                                        <span>
                                                            {correctionReasonError ? (
                                                                <span className="font-medium text-red-600">
                                                                    {correctionReasonError}
                                                                </span>
                                                            ) : (
                                                                <span className="text-gray-600">
                                                                    Audited alongside editor identity
                                                                    and timestamp
                                                                </span>
                                                            )}
                                                        </span>
                                                        <span className="text-gray-500">
                                                            {correctionReason.trim().length}/
                                                            {
                                                                TEACHER_PORTAL_LIMITS.ATTENDANCE_CORRECTION_REASON_MAX
                                                            }
                                                        </span>
                                                    </div>
                                                </div>
                                            )}

                                            {/* Validation Alert */}
                                            {validationError && (
                                                <div
                                                    role="alert"
                                                    className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-800"
                                                >
                                                    {validationError}
                                                </div>
                                            )}

                                            {/* Empty Roster State */}
                                            {rows.length === 0 ? (
                                                <DashboardEmptyState
                                                    headingLevel="h3"
                                                    title="No Eligible Active Students"
                                                    description="No students with ACTIVE enrollment were found for this teaching offering and date."
                                                />
                                            ) : (
                                                <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
                                                    <div className="overflow-x-auto">
                                                        <table className="min-w-full divide-y divide-gray-200 text-left text-xs">
                                                            <thead className="bg-gray-50 font-semibold text-gray-600">
                                                                <tr>
                                                                    <th
                                                                        scope="col"
                                                                        className="px-4 py-3"
                                                                    >
                                                                        Student
                                                                    </th>
                                                                    <th
                                                                        scope="col"
                                                                        className="px-4 py-3"
                                                                    >
                                                                        Attendance Status
                                                                    </th>
                                                                    <th
                                                                        scope="col"
                                                                        className="px-4 py-3"
                                                                    >
                                                                        Optional Note (Max 300)
                                                                    </th>
                                                                </tr>
                                                            </thead>
                                                            <tbody className="divide-y divide-gray-200 bg-white">
                                                                {rows.map((row) => (
                                                                    <tr
                                                                        key={`${row.studentId}-${row.enrollmentId}`}
                                                                        className={
                                                                            row.isUnmarkedError
                                                                                ? 'bg-red-50/40'
                                                                                : 'hover:bg-gray-50/70'
                                                                        }
                                                                    >
                                                                        <td className="px-4 py-3.5">
                                                                            <p className="font-semibold text-gray-900">
                                                                                {row.studentName}
                                                                            </p>
                                                                            <p className="mt-0.5 font-mono text-[11px] text-gray-500">
                                                                                {row.studentCode ||
                                                                                    'No student code'}
                                                                            </p>
                                                                            {row.enrollmentContextLabel && (
                                                                                <p className="mt-0.5 text-[11px] text-gray-500">
                                                                                    {
                                                                                        row.enrollmentContextLabel
                                                                                    }
                                                                                </p>
                                                                            )}
                                                                        </td>

                                                                        <td className="px-4 py-3.5">
                                                                            {isEditableDraftActive ? (
                                                                                <div className="space-y-1.5">
                                                                                    <div
                                                                                        className="flex flex-wrap gap-1.5"
                                                                                        role="radiogroup"
                                                                                        aria-label={`Attendance status for ${row.studentName}`}
                                                                                    >
                                                                                        {TEACHER_ATTENDANCE_STATUSES.map(
                                                                                            (
                                                                                                statusOption
                                                                                            ) => {
                                                                                                const isSelected =
                                                                                                    row.status ===
                                                                                                    statusOption;
                                                                                                return (
                                                                                                    <button
                                                                                                        key={
                                                                                                            statusOption
                                                                                                        }
                                                                                                        type="button"
                                                                                                        role="radio"
                                                                                                        aria-checked={
                                                                                                            isSelected
                                                                                                        }
                                                                                                        onClick={() =>
                                                                                                            setStudentStatus(
                                                                                                                row.studentId,
                                                                                                                statusOption
                                                                                                            )
                                                                                                        }
                                                                                                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                                                                                                            isSelected
                                                                                                                ? STATUS_BUTTON_ACTIVE_CLASSES[
                                                                                                                      statusOption
                                                                                                                  ]
                                                                                                                : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                                                                                                        }`}
                                                                                                    >
                                                                                                        {formatAttendanceStatusLabel(
                                                                                                            statusOption
                                                                                                        )}
                                                                                                    </button>
                                                                                                );
                                                                                            }
                                                                                        )}
                                                                                    </div>
                                                                                    {row.status ===
                                                                                        null && (
                                                                                        <p
                                                                                            className={`text-[11px] ${
                                                                                                row.isUnmarkedError
                                                                                                    ? 'font-semibold text-red-600'
                                                                                                    : 'text-slate-500'
                                                                                            }`}
                                                                                        >
                                                                                            Unmarked
                                                                                            &mdash;
                                                                                            selection
                                                                                            required
                                                                                        </p>
                                                                                    )}
                                                                                </div>
                                                                            ) : row.status ? (
                                                                                <TeacherAttendanceStatusBadge
                                                                                    status={
                                                                                        row.status
                                                                                    }
                                                                                />
                                                                            ) : (
                                                                                <span className="inline-flex rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                                                                                    Unmarked
                                                                                </span>
                                                                            )}
                                                                        </td>

                                                                        <td className="px-4 py-3.5">
                                                                            {isEditableDraftActive ? (
                                                                                <div>
                                                                                    <label
                                                                                        htmlFor={`att-note-${row.studentId}`}
                                                                                        className="sr-only"
                                                                                    >
                                                                                        Note for{' '}
                                                                                        {
                                                                                            row.studentName
                                                                                        }
                                                                                    </label>
                                                                                    <input
                                                                                        id={`att-note-${row.studentId}`}
                                                                                        type="text"
                                                                                        maxLength={
                                                                                            TEACHER_PORTAL_LIMITS.ATTENDANCE_NOTE_MAX
                                                                                        }
                                                                                        value={
                                                                                            row.note
                                                                                        }
                                                                                        onChange={(
                                                                                            e
                                                                                        ) =>
                                                                                            setStudentNote(
                                                                                                row.studentId,
                                                                                                e
                                                                                                    .target
                                                                                                    .value
                                                                                            )
                                                                                        }
                                                                                        placeholder="Optional remark..."
                                                                                        aria-invalid={Boolean(
                                                                                            row.noteError
                                                                                        )}
                                                                                        className={`block w-full min-w-[180px] rounded-md border px-2.5 py-1.5 text-xs shadow-sm focus:outline-none focus:ring-1 ${
                                                                                            row.noteError
                                                                                                ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                                                                                : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500'
                                                                                        }`}
                                                                                    />
                                                                                    {row.noteError && (
                                                                                        <p className="mt-1 text-[11px] text-red-600">
                                                                                            {
                                                                                                row.noteError
                                                                                            }
                                                                                        </p>
                                                                                    )}
                                                                                </div>
                                                                            ) : (
                                                                                <span className="text-gray-600">
                                                                                    {row.note.trim() ||
                                                                                        '—'}
                                                                                </span>
                                                                            )}
                                                                        </td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>

                                                    {/* Footer Submit / Review Action */}
                                                    {isEditableDraftActive && (
                                                        <div className="flex flex-col gap-3 border-t border-gray-200 bg-gray-50 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                                                            <p className="text-xs text-gray-600">
                                                                {isCorrectionMode
                                                                    ? 'All modified rows require a correction reason and explicit review before saving.'
                                                                    : counts.unmarkedCount > 0
                                                                      ? `${counts.unmarkedCount} student(s) still unmarked. All eligible students must be marked before submission.`
                                                                      : `All ${counts.totalCount} eligible student(s) marked and ready for review.`}
                                                            </p>
                                                            <div className="flex items-center gap-2 self-end sm:self-auto">
                                                                {isCorrectionMode && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={
                                                                            cancelCorrectionMode
                                                                        }
                                                                        className="rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                                                    >
                                                                        Cancel
                                                                    </button>
                                                                )}
                                                                <button
                                                                    type="button"
                                                                    disabled={
                                                                        !isCorrectionMode &&
                                                                        counts.unmarkedCount > 0
                                                                    }
                                                                    onClick={openSubmissionReview}
                                                                    className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                                                                >
                                                                    {isCorrectionMode
                                                                        ? 'Review & Save Corrections'
                                                                        : 'Review & Submit Attendance'}
                                                                </button>
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    ) : null}
                                </>
                            )}
                        </div>
                    )}

                    {/* ==================== TAB 2: ATTENDANCE HISTORY ==================== */}
                    {activeTab === 'HISTORY' && (
                        <div className="space-y-4">
                            <div className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 shadow-sm lg:flex-row lg:items-end lg:justify-between">
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:flex-1">
                                    <div>
                                        <label
                                            htmlFor="history-offering-filter"
                                            className="block text-xs font-semibold text-gray-700"
                                        >
                                            Offering
                                        </label>
                                        <select
                                            id="history-offering-filter"
                                            value={historyFilters.offeringId}
                                            onChange={(e) =>
                                                setHistoryOfferingFilter(e.target.value)
                                            }
                                            className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-700 shadow-sm"
                                        >
                                            <option value="">All Offerings</option>
                                            {offerings.map((item) => (
                                                <option
                                                    key={item.offeringId}
                                                    value={item.offeringId}
                                                >
                                                    {item.courseTitle}
                                                    {item.sectionName
                                                        ? ` • Section ${item.sectionName}`
                                                        : ''}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label
                                            htmlFor="history-from-date"
                                            className="block text-xs font-semibold text-gray-700"
                                        >
                                            From Date
                                        </label>
                                        <input
                                            id="history-from-date"
                                            type="date"
                                            max={schoolTodayIso}
                                            value={historyFilters.fromDate}
                                            onChange={(e) =>
                                                setHistoryDateRange(
                                                    e.target.value,
                                                    historyFilters.toDate
                                                )
                                            }
                                            className="mt-1 block w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-xs shadow-sm"
                                        />
                                    </div>
                                    <div>
                                        <label
                                            htmlFor="history-to-date"
                                            className="block text-xs font-semibold text-gray-700"
                                        >
                                            To Date
                                        </label>
                                        <input
                                            id="history-to-date"
                                            type="date"
                                            max={schoolTodayIso}
                                            value={historyFilters.toDate}
                                            onChange={(e) =>
                                                setHistoryDateRange(
                                                    historyFilters.fromDate,
                                                    e.target.value
                                                )
                                            }
                                            className="mt-1 block w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-xs shadow-sm"
                                        />
                                    </div>
                                </div>

                                {hasHistoryFilters && (
                                    <button
                                        type="button"
                                        onClick={resetHistoryFilters}
                                        className="self-start rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 lg:self-auto"
                                    >
                                        Clear Filters
                                    </button>
                                )}
                            </div>

                            {historyErrorKind === 'BACKEND_UNAVAILABLE' ? (
                                <div className="space-y-4">
                                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 shadow-sm">
                                        <p className="font-semibold text-amber-800">
                                            Backend Pending: Attendance History Endpoint
                                        </p>
                                        <p className="mt-1 text-amber-800">
                                            {historyError ||
                                                'The attendance history endpoint (GET /lms/attendance/history) is awaiting backend implementation.'}
                                        </p>
                                    </div>
                                    <DashboardEmptyState
                                        title="Attendance History Pending Backend Integration"
                                        description="Submitted offering sessions, counts, timestamps, and lock status will populate here once the backend history endpoint is active."
                                    />
                                </div>
                            ) : historyErrorKind !== 'NONE' ? (
                                <div
                                    role="alert"
                                    className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800"
                                >
                                    <p className="font-semibold">
                                        Unable to Load Attendance History
                                    </p>
                                    <p className="mt-1">{historyError}</p>
                                    <button
                                        type="button"
                                        onClick={reloadHistory}
                                        className="mt-2 font-medium text-red-900 underline hover:no-underline"
                                    >
                                        Try Again
                                    </button>
                                </div>
                            ) : isHistoryLoading ? (
                                <div
                                    className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm"
                                    aria-busy="true"
                                >
                                    <div className="space-y-3">
                                        {Array.from({ length: 4 }).map((_, index) => (
                                            <div
                                                key={`hist-skeleton-${index}`}
                                                className="h-10 animate-pulse rounded bg-gray-100"
                                            />
                                        ))}
                                    </div>
                                </div>
                            ) : historyItems.length === 0 ? (
                                <DashboardEmptyState
                                    title={
                                        hasHistoryFilters
                                            ? 'No Matching Attendance Sessions'
                                            : 'No Submitted Attendance Sessions Yet'
                                    }
                                    description={
                                        hasHistoryFilters
                                            ? 'Try clearing your offering or date-range filters.'
                                            : 'Submitted daily attendance sheets for your authorized offerings will appear here.'
                                    }
                                />
                            ) : (
                                <div className="space-y-4">
                                    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
                                        <div className="overflow-x-auto">
                                            <table className="min-w-full divide-y divide-gray-200 text-left text-xs">
                                                <thead className="bg-gray-50 font-semibold text-gray-600">
                                                    <tr>
                                                        <th scope="col" className="px-4 py-3">
                                                            Date &amp; Offering
                                                        </th>
                                                        <th scope="col" className="px-4 py-3">
                                                            Summary Counts
                                                        </th>
                                                        <th scope="col" className="px-4 py-3">
                                                            Submitted
                                                        </th>
                                                        <th scope="col" className="px-4 py-3">
                                                            Policy Status
                                                        </th>
                                                        <th
                                                            scope="col"
                                                            className="px-4 py-3 text-right"
                                                        >
                                                            Action
                                                        </th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-gray-200 bg-white">
                                                    {historyItems.map((item) => (
                                                        <tr
                                                            key={item.sessionId}
                                                            className="hover:bg-gray-50/75"
                                                        >
                                                            <td className="px-4 py-3.5">
                                                                <p className="font-mono font-semibold text-gray-900">
                                                                    {item.attendanceDate}
                                                                </p>
                                                                <p className="mt-0.5 font-medium text-gray-800">
                                                                    {item.courseTitle}
                                                                    {item.courseCode
                                                                        ? ` (${item.courseCode})`
                                                                        : ''}
                                                                </p>
                                                                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                                                    <TeacherAssignmentScopeBadge
                                                                        scope={item.scope}
                                                                    />
                                                                    {item.sectionName && (
                                                                        <span className="text-[11px] text-gray-500">
                                                                            Section{' '}
                                                                            {item.sectionName}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </td>
                                                            <td className="px-4 py-3.5 text-gray-700">
                                                                <div className="flex flex-wrap gap-2">
                                                                    <span className="text-emerald-700">
                                                                        P: {item.counts.presentCount}
                                                                    </span>
                                                                    <span className="text-rose-700">
                                                                        A: {item.counts.absentCount}
                                                                    </span>
                                                                    <span className="text-amber-700">
                                                                        L: {item.counts.lateCount}
                                                                    </span>
                                                                    <span className="text-blue-700">
                                                                        E: {item.counts.excusedCount}
                                                                    </span>
                                                                </div>
                                                            </td>
                                                            <td className="px-4 py-3.5 text-gray-600">
                                                                <p>
                                                                    {formatTeacherDateTimeDisplay(
                                                                        item.submittedAt
                                                                    )}
                                                                </p>
                                                                {item.createdByTeacherName && (
                                                                    <p className="mt-0.5 text-[11px] text-gray-500">
                                                                        by{' '}
                                                                        {item.createdByTeacherName}
                                                                    </p>
                                                                )}
                                                            </td>
                                                            <td className="px-4 py-3.5">
                                                                <span
                                                                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                                                                        item.isEditable
                                                                            ? 'border-blue-200 bg-blue-50 text-blue-800'
                                                                            : 'border-gray-300 bg-gray-100 text-gray-700'
                                                                    }`}
                                                                >
                                                                    {item.isEditable
                                                                        ? 'Editable'
                                                                        : 'Locked'}
                                                                </span>
                                                            </td>
                                                            <td className="px-4 py-3.5 text-right">
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        openSessionFromHistory(item)
                                                                    }
                                                                    className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                                                                >
                                                                    Inspect Sheet
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>

                                    <CatalogPaginationBar
                                        pagination={historyPagination}
                                        isLoading={isHistoryLoading}
                                        itemLabel="attendance sessions"
                                        onPageChange={setHistoryPage}
                                    />
                                </div>
                            )}
                        </div>
                    )}
                </>
            )}

            {/* Review Confirmation Modal Before Initial Submit or Correction */}
            {isReviewModalOpen && sheet && (
                <AcademicModalShell
                    title={
                        isCorrectionMode
                            ? 'Confirm Attendance Corrections'
                            : 'Review & Submit Daily Attendance'
                    }
                    subtitle={`${
                        selectedOffering?.courseTitle ??
                        historyItems.find((item) => item.offeringId === sheet.offeringId)
                            ?.courseTitle ??
                        sheet.offeringId
                    } • Date: ${selectedDate}`}
                    isSubmitting={isSubmitting}
                    onClose={closeSubmissionReview}
                    maxWidthClass="max-w-lg"
                >
                    <div className="space-y-4 text-xs">
                        <div className="grid grid-cols-2 gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3 sm:grid-cols-4">
                            <div>
                                <p className="text-gray-500">Present</p>
                                <p className="text-base font-bold text-emerald-700">
                                    {counts.presentCount}
                                </p>
                            </div>
                            <div>
                                <p className="text-gray-500">Absent</p>
                                <p className="text-base font-bold text-rose-700">
                                    {counts.absentCount}
                                </p>
                            </div>
                            <div>
                                <p className="text-gray-500">Late</p>
                                <p className="text-base font-bold text-amber-700">
                                    {counts.lateCount}
                                </p>
                            </div>
                            <div>
                                <p className="text-gray-500">Excused</p>
                                <p className="text-base font-bold text-blue-700">
                                    {counts.excusedCount}
                                </p>
                            </div>
                        </div>

                        {isCorrectionMode && (
                            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900">
                                <p className="font-semibold">Correction Reason</p>
                                <p className="mt-1">{correctionReason}</p>
                            </div>
                        )}

                        {submitError && (
                            <div
                                role="alert"
                                className={`rounded-lg border p-3 ${
                                    submitErrorIsBackendUnavailable
                                        ? 'border-amber-200 bg-amber-50 text-amber-900'
                                        : 'border-red-200 bg-red-50 text-red-800'
                                }`}
                            >
                                <p className="font-semibold">
                                    {submitErrorIsBackendUnavailable
                                        ? 'Backend Endpoint Pending'
                                        : 'Submission Failed'}
                                </p>
                                <p className="mt-1">{submitError}</p>
                            </div>
                        )}

                        <div className="flex items-center justify-end gap-2 border-t border-gray-200 pt-3">
                            <button
                                type="button"
                                disabled={isSubmitting}
                                onClick={closeSubmissionReview}
                                className="rounded-md border border-gray-300 bg-white px-3.5 py-2 font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                            >
                                Back to Sheet
                            </button>
                            <button
                                type="button"
                                disabled={isSubmitting}
                                onClick={() => {
                                    void confirmSubmitAttendance();
                                }}
                                className="rounded-md bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                                {isSubmitting
                                    ? 'Submitting...'
                                    : isCorrectionMode
                                      ? 'Confirm & Save Corrections'
                                      : 'Confirm & Submit'}
                            </button>
                        </div>
                    </div>
                </AcademicModalShell>
            )}

            {/* Unsaved Changes Dirty Navigation Guard */}
            {pendingNavigation && (
                <AcademicConfirmDialog
                    title="Discard Unsaved Attendance Changes?"
                    message="You have unsaved attendance marks or correction edits on this sheet. Leaving now will discard your unsaved changes."
                    confirmLabel="Discard Changes"
                    tone="warning"
                    isSubmitting={false}
                    onCancel={dismissPendingNavigation}
                    onConfirm={confirmPendingNavigation}
                />
            )}
        </div>
    );
};
