import React, { useState } from 'react';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import {
    TeacherCourseworkStatusBadge,
    TeacherSubmissionStatusBadge,
} from '../../teachers/components/TeacherPortalBadges';
import {
    evaluateStudentAssignmentSubmissionState,
    formatStudentAssignmentDueDisplay,
    formatStudentTimestampDisplay,
    STUDENT_PORTAL_LIMITS,
    type StudentPortalUiError,
} from '../schemas/student-portal-schema';
import type { StudentSubmissionSubmitOutcome } from '../hooks/useStudentAssignments';
import type {
    StudentAssignmentSummary,
    StudentPlainTextSubmission,
} from '../types/student-portal.types';

interface StudentAssignmentDetailModalProps {
    selectedSummary: StudentAssignmentSummary;
    detail: StudentAssignmentSummary | null;
    submission: StudentPlainTextSubmission | null;
    isLoading: boolean;
    error: StudentPortalUiError | null;
    draftText: string;
    isSubmitting: boolean;
    isReconciling: boolean;
    validationError: string | null;
    submitOutcome: StudentSubmissionSubmitOutcome;
    submitError: StudentPortalUiError | null;
    onChangeDraftText: (value: string) => void;
    onSubmitResponse: () => Promise<void>;
    onReconcileSubmission: () => Promise<void>;
    onRetryDetail: () => void;
    onClose: () => void;
}

export const StudentAssignmentDetailModal: React.FC<StudentAssignmentDetailModalProps> = ({
    selectedSummary,
    detail,
    submission,
    isLoading,
    error,
    draftText,
    isSubmitting,
    isReconciling,
    validationError,
    submitOutcome,
    submitError,
    onChangeDraftText,
    onSubmitResponse,
    onReconcileSubmission,
    onRetryDetail,
    onClose,
}) => {
    const [confirmingSubmit, setConfirmingSubmit] = useState(false);

    const headerTitle = detail?.title ?? selectedSummary.title;
    const headerCourseTitle = detail?.courseTitle ?? selectedSummary.courseTitle;
    const headerCourseCode = detail?.courseCode ?? selectedSummary.courseCode;

    const effectiveAssignment = detail;
    const dueInfo = effectiveAssignment
        ? formatStudentAssignmentDueDisplay(
              effectiveAssignment.dueAt,
              effectiveAssignment.schoolTimezone
          )
        : null;
    const eligibility = effectiveAssignment
        ? evaluateStudentAssignmentSubmissionState(effectiveAssignment, submission)
        : null;

    const trimmedLength = draftText.trim().length;
    const exceedsMax = trimmedLength > STUDENT_PORTAL_LIMITS.SUBMISSION_TEXT_MAX;

    const contextParts = effectiveAssignment
        ? [
              effectiveAssignment.programName,
              effectiveAssignment.academicClassName,
              effectiveAssignment.sectionName,
              effectiveAssignment.academicYearName,
              effectiveAssignment.termName,
          ].filter((part): part is string => Boolean(part && part.trim().length > 0))
        : [];

    const effectiveMaxScore = submission?.maxScore ?? effectiveAssignment?.maxScore ?? null;
    const canShowPublishedGrade = Boolean(
        submission &&
            submission.isGradePublished === true &&
            (submission.status === 'GRADED' || submission.status === 'RETURNED')
    );

    const handleTriggerConfirm = () => {
        setConfirmingSubmit(true);
    };

    const handleConfirmSubmit = async () => {
        setConfirmingSubmit(false);
        await onSubmitResponse();
    };

    return (
        <AcademicModalShell
            title={headerTitle}
            subtitle={`${headerCourseTitle}${headerCourseCode ? ` (${headerCourseCode})` : ''}`}
            isSubmitting={isSubmitting || isReconciling}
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
                            Verifying offering enrollment and loading assignment details...
                        </p>
                        <p className="mt-1 text-xs text-gray-500">
                            Coursework access and submission records are verified against your ACTIVE
                            enrollments.
                        </p>
                    </div>
                ) : error ? (
                    <div
                        role="alert"
                        className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900"
                    >
                        <p className="font-semibold">{error.title}</p>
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
                ) : effectiveAssignment ? (
                    <>
                        {/* Lifecycle & Submission Status Badges */}
                        <div className="flex flex-wrap items-center gap-2">
                            <TeacherCourseworkStatusBadge status={effectiveAssignment.status} />
                            <TeacherSubmissionStatusBadge
                                status={
                                    submission?.status ??
                                    effectiveAssignment.submissionStatus ??
                                    'NOT_SUBMITTED'
                                }
                            />
                            {canShowPublishedGrade && (
                                <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                                    Grade Published
                                </span>
                            )}
                        </div>

                        {/* Metadata */}
                        <div className="grid grid-cols-1 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs sm:grid-cols-2">
                            <div>
                                <p className="text-gray-500">Course Offering</p>
                                <p className="mt-1 font-semibold text-gray-900">
                                    {effectiveAssignment.courseTitle}
                                    {effectiveAssignment.courseCode
                                        ? ` (${effectiveAssignment.courseCode})`
                                        : ''}
                                </p>
                                {contextParts.length > 0 && (
                                    <p className="mt-0.5 text-gray-600">{contextParts.join(' · ')}</p>
                                )}
                                {effectiveAssignment.publishedAt && (
                                    <p className="mt-1 text-gray-500">
                                        Published:{' '}
                                        {formatStudentTimestampDisplay(
                                            effectiveAssignment.publishedAt
                                        )}
                                    </p>
                                )}
                            </div>

                            <div className="space-y-1">
                                <p className="text-gray-500">Deadline &amp; Points</p>
                                <p className="font-semibold text-gray-900">
                                    Due: {dueInfo?.label ?? 'No due date'}
                                </p>
                                {dueInfo?.timezoneNote && (
                                    <p className="text-[11px] text-gray-600">
                                        Timezone: {dueInfo.timezoneNote}
                                    </p>
                                )}
                                <p className="text-gray-700">
                                    Maximum Score:{' '}
                                    <span className="font-semibold">
                                        {typeof effectiveAssignment.maxScore === 'number'
                                            ? `${effectiveAssignment.maxScore} pts`
                                            : 'Not specified'}
                                    </span>
                                </p>
                            </div>
                        </div>

                        {/* Plain-text Instructions (strict JSX text only) */}
                        <div className="rounded-lg border border-gray-200 bg-white p-4">
                            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                Assignment Instructions
                            </h3>
                            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-900">
                                {effectiveAssignment.description?.trim() ||
                                    'No additional instructions provided.'}
                            </p>
                        </div>

                        {/* Submission Confirmation Receipt */}
                        {(submitOutcome === 'CONFIRMED_SUCCESS' ||
                            submitOutcome === 'RECONCILED_SUCCESS') &&
                            submission && (
                                <div
                                    role="status"
                                    className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-950"
                                >
                                    <p className="font-semibold text-emerald-900">
                                        {submitOutcome === 'RECONCILED_SUCCESS'
                                            ? 'Submission Confirmed via Server Verification'
                                            : 'Assignment Submitted Successfully'}
                                    </p>
                                    <p className="mt-1 text-emerald-800">
                                        Receipt ID:{' '}
                                        <code className="font-mono font-semibold">
                                            {submission.id}
                                        </code>{' '}
                                        · Recorded:{' '}
                                        {formatStudentTimestampDisplay(submission.submittedAt)} ·
                                        Status: <span className="font-semibold">{submission.status}</span>
                                    </p>
                                </div>
                            )}

                        {/* Ambiguous Timeout Recovery Notice */}
                        {submitOutcome === 'AMBIGUOUS_TIMEOUT' && submitError && (
                            <div
                                role="alert"
                                className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950"
                            >
                                <p className="font-semibold">{submitError.title}</p>
                                <p className="mt-1">{submitError.message}</p>
                                <div className="mt-3 flex flex-wrap items-center gap-2">
                                    <button
                                        type="button"
                                        disabled={isReconciling || isSubmitting}
                                        onClick={() => void onReconcileSubmission()}
                                        className="rounded-md border border-amber-400 bg-white px-3 py-1.5 font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                                    >
                                        {isReconciling
                                            ? 'Checking Server Status...'
                                            : 'Refresh Submission Status'}
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Deterministic Submission Rejection */}
                        {submitOutcome === 'CONFIRMED_REJECTED' && submitError && (
                            <div
                                role="alert"
                                className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-900"
                            >
                                <p className="font-semibold">{submitError.title}</p>
                                <p className="mt-1">{submitError.message}</p>
                            </div>
                        )}

                        {/* Own Submission Record */}
                        <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                    Your Submission
                                </h3>
                                {submission && (
                                    <span className="text-xs text-gray-500">
                                        Submitted:{' '}
                                        {formatStudentTimestampDisplay(submission.submittedAt)}
                                    </span>
                                )}
                            </div>

                            {submission ? (
                                <div className="space-y-3">
                                    <div className="flex flex-wrap items-center gap-3 text-xs text-gray-600">
                                        <span>
                                            Submission ID:{' '}
                                            <code className="font-mono text-gray-800">
                                                {submission.id}
                                            </code>
                                        </span>
                                        <TeacherSubmissionStatusBadge status={submission.status} />
                                    </div>
                                    <div className="rounded-md border border-gray-200 bg-gray-50 p-3">
                                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-900">
                                            {submission.textResponse}
                                        </p>
                                    </div>
                                </div>
                            ) : (
                                <p className="text-xs text-gray-600">
                                    No authoritative submission has been recorded yet.
                                </p>
                            )}
                        </div>

                        {/* Grade & Feedback (strictly gated on explicit isGradePublished === true) */}
                        {submission && (
                            <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-2">
                                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                    Grade &amp; Instructor Feedback
                                </h3>
                                {canShowPublishedGrade ? (
                                    <div className="space-y-2 text-xs">
                                        <div className="flex flex-wrap items-center gap-4">
                                            <p className="font-semibold text-gray-900">
                                                Score:{' '}
                                                {typeof submission.score === 'number'
                                                    ? `${submission.score}${
                                                          typeof effectiveMaxScore === 'number'
                                                              ? ` / ${effectiveMaxScore}`
                                                              : ''
                                                      }`
                                                    : 'No numeric score'}
                                            </p>
                                            {submission.gradedAt && (
                                                <p className="text-gray-500">
                                                    Graded:{' '}
                                                    {formatStudentTimestampDisplay(
                                                        submission.gradedAt
                                                    )}
                                                </p>
                                            )}
                                        </div>
                                        <div className="rounded-md border border-emerald-100 bg-emerald-50/40 p-3">
                                            <p className="whitespace-pre-wrap break-words text-sm text-gray-900">
                                                {submission.feedback?.trim() ||
                                                    'No written instructor feedback provided.'}
                                            </p>
                                        </div>
                                    </div>
                                ) : submission.status === 'GRADED' ? (
                                    <p className="text-xs text-amber-800">
                                        Your assignment has been graded, but results are not yet
                                        published for Student viewing.
                                    </p>
                                ) : (
                                    <p className="text-xs text-gray-600">
                                        Grades and instructor feedback will appear here once
                                        evaluated and explicitly published.
                                    </p>
                                )}
                            </div>
                        )}

                        {/* Plain-Text Submission Editor OR Explicit Policy Lock Banner */}
                        {eligibility && (
                            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-3">
                                {eligibility.canShowEditor ? (
                                    <>
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <label
                                                htmlFor="student-assignment-text-response"
                                                className="text-xs font-semibold text-gray-900"
                                            >
                                                {eligibility.isResubmitAllowed
                                                    ? 'Update Plain-Text Response (Resubmission Authorized)'
                                                    : 'Plain-Text Response'}
                                            </label>
                                            <span
                                                className={`text-xs font-medium ${
                                                    exceedsMax
                                                        ? 'text-red-700'
                                                        : trimmedLength === 0
                                                          ? 'text-gray-500'
                                                          : 'text-emerald-700'
                                                }`}
                                            >
                                                {trimmedLength.toLocaleString()} /{' '}
                                                {STUDENT_PORTAL_LIMITS.SUBMISSION_TEXT_MAX.toLocaleString()}{' '}
                                                characters
                                            </span>
                                        </div>

                                        <p className="text-[11px] text-gray-600">
                                            Enter plain text only (1–10,000 characters after
                                            trimming). File uploads and rich-text attachments are
                                            not supported.
                                        </p>

                                        <textarea
                                            id="student-assignment-text-response"
                                            rows={7}
                                            value={draftText}
                                            disabled={isSubmitting || isReconciling}
                                            onChange={(event) => {
                                                setConfirmingSubmit(false);
                                                onChangeDraftText(event.target.value);
                                            }}
                                            placeholder="Type or paste your plain-text assignment response here..."
                                            aria-invalid={Boolean(validationError || exceedsMax)}
                                            className="w-full rounded-lg border border-gray-300 bg-white p-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:bg-gray-100"
                                        />

                                        {(validationError || exceedsMax) && (
                                            <p
                                                role="alert"
                                                className="text-xs font-medium text-red-700"
                                            >
                                                {validationError ||
                                                    `Submission response must not exceed ${STUDENT_PORTAL_LIMITS.SUBMISSION_TEXT_MAX.toLocaleString()} characters.`}
                                            </p>
                                        )}

                                        {confirmingSubmit && !isSubmitting && (
                                            <div
                                                role="alertdialog"
                                                aria-labelledby="confirm-plain-text-submit-title"
                                                className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950"
                                            >
                                                <p
                                                    id="confirm-plain-text-submit-title"
                                                    className="font-semibold"
                                                >
                                                    Confirm Assignment Submission?
                                                </p>
                                                <p className="mt-1 text-indigo-900">
                                                    Once submitted, edits are locked by default
                                                    unless resubmission is explicitly granted. The
                                                    server records the authoritative submission
                                                    timestamp.
                                                </p>
                                                <div className="mt-2.5 flex items-center justify-end gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => setConfirmingSubmit(false)}
                                                        className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                                    >
                                                        Cancel
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={isSubmitting || isReconciling}
                                                        onClick={() => void handleConfirmSubmit()}
                                                        className="rounded-md bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                                                    >
                                                        Confirm &amp; Submit
                                                    </button>
                                                </div>
                                            </div>
                                        )}

                                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                                            {!confirmingSubmit && (
                                                <button
                                                    type="button"
                                                    disabled={
                                                        isSubmitting ||
                                                        isReconciling ||
                                                        trimmedLength <
                                                            STUDENT_PORTAL_LIMITS.SUBMISSION_TEXT_MIN ||
                                                        exceedsMax
                                                    }
                                                    onClick={handleTriggerConfirm}
                                                    className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                                                >
                                                    {isSubmitting
                                                        ? 'Submitting...'
                                                        : submitOutcome === 'AMBIGUOUS_TIMEOUT'
                                                          ? 'Retry Submission'
                                                          : eligibility.isResubmitAllowed
                                                            ? 'Resubmit Response'
                                                            : 'Submit Response'}
                                                </button>
                                            )}
                                        </div>
                                    </>
                                ) : (
                                    <div
                                        role="note"
                                        className="rounded-md border border-slate-200 bg-white p-3 text-xs text-slate-700"
                                    >
                                        <p className="font-semibold text-slate-900">
                                            Submission Editor Locked
                                        </p>
                                        <p className="mt-1">{eligibility.lockMessage}</p>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="flex justify-end border-t border-gray-100 pt-3">
                            <button
                                type="button"
                                disabled={isSubmitting}
                                onClick={onClose}
                                className="rounded-md border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                            >
                                Close
                            </button>
                        </div>
                    </>
                ) : null}
            </div>
        </AcademicModalShell>
    );
};
