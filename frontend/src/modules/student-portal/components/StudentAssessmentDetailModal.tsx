import React from 'react';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import {
    TeacherAssessmentKindBadge,
    TeacherAssessmentStatusBadge,
    TeacherScoreEntryStatusBadge,
} from '../../teachers/components/TeacherPortalBadges';
import {
    evaluateStudentAssessmentDisplayState,
    formatStudentAssessmentScheduleDisplay,
    formatStudentAssessmentScoreValue,
    formatStudentTimestampDisplay,
    type StudentPortalUiError,
} from '../schemas/student-portal-schema';
import type { StudentAssessmentSummary } from '../types/student-portal.types';

interface StudentAssessmentDetailModalProps {
    selectedSummary: StudentAssessmentSummary;
    detail: StudentAssessmentSummary | null;
    isLoading: boolean;
    error: StudentPortalUiError | null;
    onRetryDetail: () => void;
    onClose: () => void;
}

export const StudentAssessmentDetailModal: React.FC<StudentAssessmentDetailModalProps> = ({
    selectedSummary,
    detail,
    isLoading,
    error,
    onRetryDetail,
    onClose,
}) => {
    const headerTitle = detail?.title ?? selectedSummary.title;
    const headerCourseTitle = detail?.courseTitle ?? selectedSummary.courseTitle;
    const headerCourseCode = detail?.courseCode ?? selectedSummary.courseCode;

    const effectiveAssessment = detail;
    const scheduleInfo = effectiveAssessment
        ? formatStudentAssessmentScheduleDisplay(effectiveAssessment)
        : null;
    const displayState = effectiveAssessment
        ? evaluateStudentAssessmentDisplayState(effectiveAssessment)
        : null;

    const contextParts = effectiveAssessment
        ? [
              effectiveAssessment.programName,
              effectiveAssessment.academicClassName,
              effectiveAssessment.sectionName,
              effectiveAssessment.academicYearName,
              effectiveAssessment.termName,
          ].filter((part): part is string => Boolean(part && part.trim().length > 0))
        : [];

    const ownResult =
        effectiveAssessment && effectiveAssessment.resultsPublished
            ? effectiveAssessment.ownResult
            : null;

    return (
        <AcademicModalShell
            title={headerTitle}
            subtitle={`${headerCourseTitle}${headerCourseCode ? ` (${headerCourseCode})` : ''}`}
            isSubmitting={false}
            onClose={onClose}
            maxWidthClass="max-w-3xl"
        >
            <div className="space-y-5">
                {isLoading ? (
                    <div
                        role="status"
                        aria-live="polite"
                        className="rounded-lg border border-gray-200 bg-gray-50 p-6 text-center"
                    >
                        <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
                        <p className="mt-3 text-sm font-medium text-gray-800">
                            Verifying offering enrollment and loading assessment details...
                        </p>
                        <p className="mt-1 text-xs text-gray-500">
                            Assessment access and published results are verified against your ACTIVE
                            enrollments.
                        </p>
                    </div>
                ) : error ? (
                    <div
                        role="alert"
                        className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900"
                    >
                        <p className="font-semibold">
                            {error.kind === 'BACKEND_UNAVAILABLE'
                                ? 'Assessment Details Unavailable'
                                : error.title}
                        </p>
                        <p className="mt-1 text-xs text-red-800">{error.message}</p>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                            {error.isRetryable && (
                                <button
                                    type="button"
                                    onClick={onRetryDetail}
                                    className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-50"
                                >
                                    Retry
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={onClose}
                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                ) : effectiveAssessment && displayState ? (
                    <>
                        {/* Lifecycle & Publication Badges */}
                        <div className="flex flex-wrap items-center gap-2">
                            <TeacherAssessmentKindBadge kind={effectiveAssessment.kind} />
                            <TeacherAssessmentStatusBadge status={effectiveAssessment.status} />
                            <span
                                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                                    effectiveAssessment.resultsPublished
                                        ? 'border-blue-200 bg-blue-50 text-blue-800'
                                        : 'border-slate-200 bg-slate-50 text-slate-700'
                                }`}
                            >
                                {effectiveAssessment.resultsPublished
                                    ? 'Results Published'
                                    : 'Results Not Yet Published'}
                            </span>
                            {displayState.isClosedReadOnly && (
                                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                                    Read-Only Closed Assessment
                                </span>
                            )}
                        </div>

                        {/* Metadata */}
                        <div className="grid grid-cols-1 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs sm:grid-cols-2">
                            <div>
                                <p className="text-gray-500">Course Offering</p>
                                <p className="mt-1 font-semibold text-gray-900">
                                    {effectiveAssessment.courseTitle}
                                    {effectiveAssessment.courseCode
                                        ? ` (${effectiveAssessment.courseCode})`
                                        : ''}
                                </p>
                                {contextParts.length > 0 && (
                                    <p className="mt-0.5 text-gray-600">{contextParts.join(' · ')}</p>
                                )}
                                {effectiveAssessment.resultsPublished &&
                                    effectiveAssessment.resultsPublishedAt && (
                                        <p className="mt-1 text-gray-500">
                                            Results Published:{' '}
                                            {formatStudentTimestampDisplay(
                                                effectiveAssessment.resultsPublishedAt
                                            )}
                                        </p>
                                    )}
                            </div>

                            <div className="space-y-1">
                                <p className="text-gray-500">Schedule &amp; Maximum Score</p>
                                <p className="font-semibold text-gray-900">
                                    Assessment Date: {scheduleInfo?.dateLabel ?? 'Date not specified'}
                                </p>
                                {scheduleInfo?.dueLabel && (
                                    <p className="text-gray-700">
                                        Due / Window:{' '}
                                        <span className="font-medium text-gray-900">
                                            {scheduleInfo.dueLabel}
                                        </span>
                                    </p>
                                )}
                                {scheduleInfo?.timezoneNote && (
                                    <p className="text-[11px] text-gray-600">
                                        Timezone: {scheduleInfo.timezoneNote}
                                    </p>
                                )}
                                <p className="text-gray-700">
                                    Maximum Score:{' '}
                                    <span className="font-semibold text-gray-900">
                                        {formatStudentAssessmentScoreValue(
                                            effectiveAssessment.maxScore
                                        )}{' '}
                                        pts
                                    </span>
                                </p>
                            </div>
                        </div>

                        {/* Plain-Text Description Only */}
                        <div className="rounded-lg border border-gray-200 bg-white p-4">
                            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                Assessment Description &amp; Scope
                            </h3>
                            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-900">
                                {effectiveAssessment.description?.trim() ||
                                    'No additional assessment description provided.'}
                            </p>
                        </div>

                        {/* Result Publication & Own Result Panel */}
                        <div className="rounded-lg border border-gray-200 bg-white p-4">
                            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                Your Assessment Result
                            </h3>

                            {displayState.publicationState === 'AWAITING_RESULTS' ? (
                                <div
                                    role="status"
                                    className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-800"
                                >
                                    <p className="font-semibold text-slate-900">
                                        {displayState.statusLabel}
                                    </p>
                                    <p className="mt-1 leading-relaxed">
                                        {displayState.statusDescription}
                                    </p>
                                </div>
                            ) : displayState.publicationState === 'PUBLISHED_NO_RESULT' ||
                              !ownResult ? (
                                <div
                                    role="status"
                                    className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950"
                                >
                                    <p className="font-semibold text-amber-900">
                                        {displayState.statusLabel}
                                    </p>
                                    <p className="mt-1 leading-relaxed">
                                        {displayState.statusDescription}
                                    </p>
                                </div>
                            ) : (
                                <div className="mt-3 space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50/70 p-3.5">
                                        <div className="flex flex-wrap items-center gap-2.5">
                                            <TeacherScoreEntryStatusBadge
                                                entryStatus={ownResult.entryStatus}
                                            />
                                            <span className="text-xs text-emerald-950">
                                                Official result recorded for your account
                                            </span>
                                        </div>

                                        {ownResult.entryStatus === 'SCORED' &&
                                        typeof ownResult.score === 'number' ? (
                                            <p className="text-lg font-bold text-emerald-800">
                                                {formatStudentAssessmentScoreValue(ownResult.score)}{' '}
                                                <span className="text-sm font-medium text-emerald-700">
                                                    /{' '}
                                                    {formatStudentAssessmentScoreValue(
                                                        ownResult.maxScore
                                                    )}
                                                </span>
                                            </p>
                                        ) : (
                                            <p className="text-xs font-semibold text-gray-700">
                                                No numeric score ({ownResult.entryStatus})
                                            </p>
                                        )}
                                    </div>

                                    <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-xs">
                                        <p className="font-semibold text-gray-700">
                                            Instructor Feedback
                                        </p>
                                        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-900">
                                            {ownResult.remarks?.trim() ||
                                                'No instructor feedback provided.'}
                                        </p>
                                        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-500">
                                            {ownResult.publishedAt && (
                                                <span>
                                                    Published:{' '}
                                                    {formatStudentTimestampDisplay(
                                                        ownResult.publishedAt
                                                    )}
                                                </span>
                                            )}
                                            {ownResult.gradedAt && (
                                                <span>
                                                    Recorded:{' '}
                                                    {formatStudentTimestampDisplay(
                                                        ownResult.gradedAt
                                                    )}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-3">
                            <p className="text-[11px] text-gray-500">
                                Assessments and scores are read-only and strictly self-scoped.
                            </p>
                            <button
                                type="button"
                                onClick={onClose}
                                className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                            >
                                Close
                            </button>
                        </div>
                    </>
                ) : (
                    <div
                        role="status"
                        className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950"
                    >
                        <p className="font-semibold">Assessment Unavailable</p>
                        <p className="mt-1">
                            This assessment could not be loaded for your active course offerings.
                        </p>
                        <div className="mt-3">
                            <button
                                type="button"
                                onClick={onClose}
                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </AcademicModalShell>
    );
};
