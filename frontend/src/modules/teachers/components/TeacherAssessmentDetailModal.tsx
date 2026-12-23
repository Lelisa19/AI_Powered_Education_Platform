import React, { useEffect, useState } from 'react';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import { CatalogPaginationBar } from '../../programs-courses/components/CatalogBadgesAndPagination';
import { useAssessmentScorebook } from '../hooks/useAssessmentScorebook';
import type {
    AssessmentActionResult,
    TeacherAssessmentDetailErrorKind,
} from '../hooks/useTeacherAssessments';
import {
    formatAssessmentContextLabel,
    formatScoreEntryStatusLabel,
    formatTeacherDateTimeDisplay,
    fromScoreHundredths,
    TEACHER_PORTAL_LIMITS,
    TEACHER_SCORE_ENTRY_STATUSES,
    toScoreHundredths,
} from '../schemas/teacher-portal-schema';
import type {
    TeacherAssessmentDetailTab,
    TeacherAssessmentScoreEntryStatus,
    TeacherAssessmentSummary,
} from '../types/teacher-portal.types';
import {
    TeacherAssessmentKindBadge,
    TeacherAssessmentStatusBadge,
    TeacherResultsPublishedBadge,
    TeacherScoreEntryStatusBadge,
} from './TeacherPortalBadges';

type PendingModalConfirmation =
    | { kind: 'PUBLISH_RESULTS'; nextPublished: boolean }
    | { kind: 'DELETE_DRAFT' }
    | {
          kind: 'DISCARD_SCOREBOOK';
          targetAction:
              | { kind: 'TAB'; tab: TeacherAssessmentDetailTab }
              | { kind: 'CLOSE' };
      };

interface TeacherAssessmentDetailModalProps {
    assessmentId: string;
    activeTab: TeacherAssessmentDetailTab;
    assessmentSummary: TeacherAssessmentSummary | null;
    assessmentDetail: TeacherAssessmentSummary | null;
    isDetailLoading: boolean;
    isDetailOwnershipVerified: boolean;
    detailError: string | null;
    detailErrorKind: TeacherAssessmentDetailErrorKind;
    canUpdateAssessments: boolean;
    canDeleteAssessments: boolean;
    canGradeAssessments: boolean;
    isMutatingAssessment: boolean;
    onChangeTab: (tab: TeacherAssessmentDetailTab) => void;
    onRetryDetail: () => void;
    onAssessmentUpdated: (updated: TeacherAssessmentSummary) => void;
    onRequestEditMetadata: (assessment: TeacherAssessmentSummary) => void;
    onPublishResults: (
        assessmentId: string,
        resultsPublished: boolean
    ) => Promise<AssessmentActionResult>;
    onDeleteDraft: (assessmentId: string) => Promise<AssessmentActionResult>;
    onDeleted: (message: string) => void;
    onClose: () => void;
}

function formatScoreValue(score: number | null, entryStatus: TeacherAssessmentScoreEntryStatus): string {
    if (entryStatus !== 'SCORED' || score === null) {
        return formatScoreEntryStatusLabel(entryStatus);
    }
    return String(fromScoreHundredths(toScoreHundredths(score)));
}

export const TeacherAssessmentDetailModal: React.FC<TeacherAssessmentDetailModalProps> = ({
    assessmentId,
    activeTab,
    assessmentSummary,
    assessmentDetail,
    isDetailLoading,
    isDetailOwnershipVerified,
    detailError,
    detailErrorKind,
    canUpdateAssessments,
    canDeleteAssessments,
    canGradeAssessments,
    isMutatingAssessment,
    onChangeTab,
    onRetryDetail,
    onAssessmentUpdated,
    onRequestEditMetadata,
    onPublishResults,
    onDeleteDraft,
    onDeleted,
    onClose,
}) => {
    const [pendingConfirmation, setPendingConfirmation] =
        useState<PendingModalConfirmation | null>(null);
    const [actionFeedback, setActionFeedback] = useState<{
        tone: 'success' | 'error' | 'warning';
        message: string;
    } | null>(null);

    const verifiedAssessment = isDetailOwnershipVerified ? assessmentDetail : null;

    const scorebook = useAssessmentScorebook({
        assessmentId,
        isOwnershipVerified: isDetailOwnershipVerified,
        verifiedAssessmentMaxScore: verifiedAssessment?.maxScore ?? null,
        loadGradebook: activeTab === 'scorebook',
        loadHistory: activeTab === 'history',
        onAssessmentUpdated,
    });

    // Handle Escape cleanly for inline confirmation dialogs before closing outer shell.
    useEffect(() => {
        if (!pendingConfirmation) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !isMutatingAssessment && !scorebook.isSaving) {
                event.preventDefault();
                setPendingConfirmation(null);
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [isMutatingAssessment, pendingConfirmation, scorebook.isSaving]);

    const headerTitle =
        verifiedAssessment?.title ?? assessmentSummary?.title ?? 'Assessment Details';
    const headerSubtitle =
        verifiedAssessment
            ? `${verifiedAssessment.courseTitle}${
                  verifiedAssessment.courseCode ? ` (${verifiedAssessment.courseCode})` : ''
              }`
            : assessmentSummary
              ? `${assessmentSummary.courseTitle}${
                    assessmentSummary.courseCode ? ` (${assessmentSummary.courseCode})` : ''
                }`
              : `Assessment ID: ${assessmentId}`;

    const requestTabSwitch = (nextTab: TeacherAssessmentDetailTab) => {
        if (nextTab === activeTab) return;
        if (activeTab === 'scorebook' && scorebook.hasUnsavedChanges) {
            setPendingConfirmation({
                kind: 'DISCARD_SCOREBOOK',
                targetAction: { kind: 'TAB', tab: nextTab },
            });
            return;
        }
        onChangeTab(nextTab);
    };

    const requestCloseModal = () => {
        if (activeTab === 'scorebook' && scorebook.hasUnsavedChanges) {
            setPendingConfirmation({
                kind: 'DISCARD_SCOREBOOK',
                targetAction: { kind: 'CLOSE' },
            });
            return;
        }
        onClose();
    };

    const handleConfirmAction = async () => {
        if (!pendingConfirmation || !verifiedAssessment) {
            setPendingConfirmation(null);
            return;
        }

        if (pendingConfirmation.kind === 'DISCARD_SCOREBOOK') {
            const target = pendingConfirmation.targetAction;
            scorebook.resetDraft();
            setPendingConfirmation(null);
            if (target.kind === 'CLOSE') {
                onClose();
            } else {
                onChangeTab(target.tab);
            }
            return;
        }

        if (pendingConfirmation.kind === 'PUBLISH_RESULTS') {
            const nextPublished = pendingConfirmation.nextPublished;
            const result = await onPublishResults(verifiedAssessment.id, nextPublished);
            setPendingConfirmation(null);
            if (!result.ok) {
                setActionFeedback({
                    tone: result.isBackendUnavailable ? 'warning' : 'error',
                    message:
                        result.errorMessage ?? 'Unable to update assessment result publication.',
                });
                return;
            }
            setActionFeedback({
                tone: 'success',
                message: nextPublished
                    ? 'Assessment results are now published. Post-publication score edits require a correction reason.'
                    : 'Assessment results have been hidden from publication.',
            });
            return;
        }

        if (pendingConfirmation.kind === 'DELETE_DRAFT') {
            const result = await onDeleteDraft(verifiedAssessment.id);
            setPendingConfirmation(null);
            if (!result.ok) {
                setActionFeedback({
                    tone: result.isBackendUnavailable ? 'warning' : 'error',
                    message: result.errorMessage ?? 'Unable to delete draft assessment.',
                });
                return;
            }
            onDeleted('Draft assessment deleted successfully.');
        }
    };

    return (
        <AcademicModalShell
            title={headerTitle}
            subtitle={headerSubtitle}
            isSubmitting={
                isMutatingAssessment || scorebook.isSaving || Boolean(pendingConfirmation)
            }
            onClose={requestCloseModal}
            maxWidthClass="max-w-5xl"
        >
            <div className="space-y-5">
                {/* Tab Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-3">
                    <div className="flex flex-wrap items-center gap-2" role="tablist">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={activeTab === 'overview'}
                            onClick={() => requestTabSwitch('overview')}
                            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                                activeTab === 'overview'
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                            }`}
                        >
                            Overview &amp; Lifecycle
                        </button>
                        {canGradeAssessments && (
                            <>
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeTab === 'scorebook'}
                                    onClick={() => requestTabSwitch('scorebook')}
                                    className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                                        activeTab === 'scorebook'
                                            ? 'bg-blue-600 text-white'
                                            : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                    }`}
                                >
                                    Scorebook
                                </button>
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeTab === 'history'}
                                    onClick={() => requestTabSwitch('history')}
                                    className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                                        activeTab === 'history'
                                            ? 'bg-blue-600 text-white'
                                            : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                    }`}
                                >
                                    Revision History
                                </button>
                            </>
                        )}
                    </div>

                    {verifiedAssessment && (
                        <div className="flex flex-wrap items-center gap-2">
                            <TeacherAssessmentKindBadge kind={verifiedAssessment.kind} />
                            <TeacherAssessmentStatusBadge status={verifiedAssessment.status} />
                            <TeacherResultsPublishedBadge
                                published={verifiedAssessment.resultsPublished}
                            />
                        </div>
                    )}
                </div>

                {/* Inline Confirmation Panel (avoids stacking multiple dialog shells) */}
                {pendingConfirmation && (
                    <div
                        role="alertdialog"
                        aria-labelledby="inline-confirm-title"
                        className="rounded-lg border-2 border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
                    >
                        <h3 id="inline-confirm-title" className="font-semibold">
                            {pendingConfirmation.kind === 'DELETE_DRAFT'
                                ? 'Delete Draft Assessment?'
                                : pendingConfirmation.kind === 'DISCARD_SCOREBOOK'
                                  ? 'Discard Unsaved Scorebook Edits?'
                                  : pendingConfirmation.nextPublished
                                    ? 'Publish Assessment Results?'
                                    : 'Hide Assessment Results?'}
                        </h3>
                        <p className="mt-1 text-xs text-amber-900">
                            {pendingConfirmation.kind === 'DELETE_DRAFT'
                                ? 'This permanently deletes the DRAFT assessment. Published, closed, or scored assessments cannot be deleted.'
                                : pendingConfirmation.kind === 'DISCARD_SCOREBOOK'
                                  ? 'You have unsaved score, status, or remark changes in the scorebook. Continuing will discard those edits.'
                                  : pendingConfirmation.nextPublished
                                    ? 'Publishing results makes recorded assessment outcomes visible per school policy. Subsequent score modifications will require a written correction reason.'
                                    : 'Unpublishing hides assessment results from published result views while preserving recorded scores and post-publication correction audit rules.'}
                        </p>
                        <div className="mt-3 flex items-center justify-end gap-2">
                            <button
                                type="button"
                                disabled={isMutatingAssessment || scorebook.isSaving}
                                onClick={() => setPendingConfirmation(null)}
                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                disabled={isMutatingAssessment || scorebook.isSaving}
                                onClick={handleConfirmAction}
                                className={`rounded-md px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 ${
                                    pendingConfirmation.kind === 'DELETE_DRAFT'
                                        ? 'bg-red-600 hover:bg-red-700'
                                        : 'bg-blue-600 hover:bg-blue-700'
                                }`}
                            >
                                {isMutatingAssessment
                                    ? 'Processing...'
                                    : pendingConfirmation.kind === 'DELETE_DRAFT'
                                      ? 'Delete Draft'
                                      : pendingConfirmation.kind === 'DISCARD_SCOREBOOK'
                                        ? 'Discard Changes'
                                        : pendingConfirmation.nextPublished
                                          ? 'Confirm Publish Results'
                                          : 'Confirm Hide Results'}
                            </button>
                        </div>
                    </div>
                )}

                {actionFeedback && (
                    <div
                        role={actionFeedback.tone === 'error' ? 'alert' : 'status'}
                        className={`rounded-md border p-3 text-xs ${
                            actionFeedback.tone === 'success'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                                : actionFeedback.tone === 'warning'
                                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                                  : 'border-red-200 bg-red-50 text-red-800'
                        }`}
                    >
                        {actionFeedback.message}
                    </div>
                )}

                {/* Fail-Closed Ownership & Detail Gate */}
                {isDetailLoading ? (
                    <div className="space-y-3 py-6">
                        <div className="h-5 w-1/3 animate-pulse rounded bg-gray-200" />
                        <div className="h-24 animate-pulse rounded bg-gray-100" />
                    </div>
                ) : !verifiedAssessment ? (
                    <div
                        role="alert"
                        className={`rounded-md border p-4 text-sm ${
                            detailErrorKind === 'BACKEND_UNAVAILABLE'
                                ? 'border-amber-300 bg-amber-50 text-amber-900'
                                : 'border-red-200 bg-red-50 text-red-900'
                        }`}
                    >
                        <p className="font-semibold">
                            {detailErrorKind === 'BACKEND_UNAVAILABLE'
                                ? 'Awaiting Backend Assessment Detail Endpoint'
                                : 'Assessment Ownership & Detail Verification Failed'}
                        </p>
                        <p className="mt-1 text-xs">
                            {detailError ??
                                'Unable to verify ownership of this assessment with the backend.'}
                        </p>
                        <div className="mt-3">
                            <button
                                type="button"
                                onClick={onRetryDetail}
                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                            >
                                Retry Verification
                            </button>
                        </div>
                    </div>
                ) : activeTab === 'overview' ? (
                    /* ======================== OVERVIEW TAB ======================== */
                    <div className="space-y-5">
                        {(!verifiedAssessment.isMetadataEditable ||
                            !verifiedAssessment.isGradesEditable) && (
                            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                                <span className="font-semibold">Edit Policy Notice: </span>
                                {verifiedAssessment.lockReason ||
                                    'Some editing actions are locked for this assessment status or academic period.'}
                            </div>
                        )}

                        <div className="grid grid-cols-1 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
                            <div>
                                <p className="text-gray-500">Course &amp; Offering Context</p>
                                <p className="mt-1 font-semibold text-gray-900">
                                    {verifiedAssessment.courseTitle}
                                </p>
                                <p className="mt-0.5 text-gray-600">
                                    {verifiedAssessment.scope
                                        ? formatAssessmentContextLabel({
                                              scope: verifiedAssessment.scope,
                                              programName: verifiedAssessment.programName,
                                              academicClassName:
                                                  verifiedAssessment.academicClassName,
                                              sectionName: verifiedAssessment.sectionName,
                                              academicYearName: verifiedAssessment.academicYearName,
                                              termName: verifiedAssessment.termName,
                                          })
                                        : [
                                              verifiedAssessment.academicYearName,
                                              verifiedAssessment.termName,
                                          ]
                                              .filter(Boolean)
                                              .join(' • ') ||
                                          `Offering ${verifiedAssessment.offeringId}`}
                                </p>
                            </div>

                            <div>
                                <p className="text-gray-500">Schedule &amp; Maximum Score</p>
                                <p className="mt-1 font-semibold text-gray-900">
                                    Max Score: {verifiedAssessment.maxScore}
                                </p>
                                <p className="mt-0.5 text-gray-600">
                                    Scheduled:{' '}
                                    {verifiedAssessment.scheduledDate || 'Not scheduled'}
                                </p>
                            </div>

                            <div>
                                <p className="text-gray-500">Result Visibility</p>
                                <p className="mt-1 font-semibold text-gray-900">
                                    {verifiedAssessment.resultsPublished
                                        ? 'Published'
                                        : verifiedAssessment.hasResultsEverBeenPublished
                                          ? 'Hidden (Previously Published)'
                                          : 'Not Published'}
                                </p>
                                <p className="mt-0.5 text-gray-600">
                                    {verifiedAssessment.resultsPublishedAt
                                        ? `At ${formatTeacherDateTimeDisplay(
                                              verifiedAssessment.resultsPublishedAt
                                          )}`
                                        : 'Results hidden until published'}
                                </p>
                            </div>

                            <div>
                                <p className="text-gray-500">Participation &amp; Attribution</p>
                                <p className="mt-1 font-semibold text-gray-900">
                                    {verifiedAssessment.participantCount !== undefined
                                        ? `${verifiedAssessment.participantCount} participants`
                                        : 'Participant count loaded in Scorebook'}
                                </p>
                                <p className="mt-0.5 text-gray-600">
                                    {verifiedAssessment.createdByTeacherName
                                        ? `Created by ${verifiedAssessment.createdByTeacherName}`
                                        : verifiedAssessment.createdAt
                                          ? `Created ${formatTeacherDateTimeDisplay(
                                                verifiedAssessment.createdAt
                                            )}`
                                          : 'Authoritative backend record'}
                                </p>
                            </div>
                        </div>

                        {verifiedAssessment.description && (
                            <div className="rounded-lg border border-gray-200 bg-white p-4">
                                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                    Description / Instructions
                                </h3>
                                <p className="mt-2 whitespace-pre-wrap text-sm text-gray-800">
                                    {verifiedAssessment.description}
                                </p>
                            </div>
                        )}

                        {/* Actions Footer inside Overview */}
                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4">
                            <div className="flex flex-wrap items-center gap-2">
                                {canUpdateAssessments && (
                                    <button
                                        type="button"
                                        disabled={
                                            isMutatingAssessment ||
                                            !verifiedAssessment.isMetadataEditable
                                        }
                                        onClick={() => onRequestEditMetadata(verifiedAssessment)}
                                        className="rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        Edit Details / Lifecycle
                                    </button>
                                )}

                                {canUpdateAssessments && verifiedAssessment.canPublishResults && (
                                    <button
                                        type="button"
                                        disabled={isMutatingAssessment}
                                        onClick={() =>
                                            setPendingConfirmation({
                                                kind: 'PUBLISH_RESULTS',
                                                nextPublished:
                                                    !verifiedAssessment.resultsPublished,
                                            })
                                        }
                                        className={`rounded-md px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                                            verifiedAssessment.resultsPublished
                                                ? 'bg-slate-600 hover:bg-slate-700'
                                                : 'bg-indigo-600 hover:bg-indigo-700'
                                        }`}
                                    >
                                        {verifiedAssessment.resultsPublished
                                            ? 'Hide Results'
                                            : 'Publish Results'}
                                    </button>
                                )}

                                {canDeleteAssessments &&
                                    verifiedAssessment.status === 'DRAFT' &&
                                    verifiedAssessment.canDelete && (
                                        <button
                                            type="button"
                                            disabled={isMutatingAssessment}
                                            onClick={() =>
                                                setPendingConfirmation({ kind: 'DELETE_DRAFT' })
                                            }
                                            className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                                        >
                                            Delete Draft
                                        </button>
                                    )}
                            </div>

                            {canGradeAssessments && (
                                <button
                                    type="button"
                                    onClick={() => requestTabSwitch('scorebook')}
                                    className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                                >
                                    Open Scorebook
                                </button>
                            )}
                        </div>
                    </div>
                ) : activeTab === 'scorebook' ? (
                    /* ======================== SCOREBOOK TAB ======================== */
                    !canGradeAssessments ? (
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                            Scorebook entry requires the <code className="font-mono">assessments.grade</code>{' '}
                            permission alongside <code className="font-mono">assessments.read</code>.
                        </div>
                    ) : scorebook.isGradebookLoading ? (
                        <div className="space-y-3 py-6">
                            <div className="h-8 animate-pulse rounded bg-gray-100" />
                            <div className="h-40 animate-pulse rounded bg-gray-100" />
                        </div>
                    ) : scorebook.gradebookError ? (
                        <div
                            role="alert"
                            className={`rounded-md border p-4 text-sm ${
                                scorebook.gradebookErrorKind === 'BACKEND_UNAVAILABLE'
                                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                                    : 'border-red-200 bg-red-50 text-red-900'
                            }`}
                        >
                            <p className="font-semibold">
                                {scorebook.gradebookErrorKind === 'BACKEND_UNAVAILABLE'
                                    ? 'Awaiting Assessment Scorebook Endpoint'
                                    : 'Unable to Load Scorebook'}
                            </p>
                            <p className="mt-1 text-xs">{scorebook.gradebookError}</p>
                            <button
                                type="button"
                                onClick={scorebook.reloadGradebook}
                                className="mt-3 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                            >
                                Retry Scorebook
                            </button>
                        </div>
                    ) : !scorebook.gradebook ? null : (
                        <div className="space-y-4">
                            {/* Summary Counts (Strict counts only — no averages/GPA/ranks) */}
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                                <div className="rounded-md border border-gray-200 bg-gray-50 p-3">
                                    <p className="text-xs text-gray-500">Participants</p>
                                    <p className="mt-1 text-lg font-bold text-gray-900">
                                        {scorebook.counts.totalParticipants}
                                    </p>
                                </div>
                                <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3">
                                    <p className="text-xs text-emerald-700">Scored</p>
                                    <p className="mt-1 text-lg font-bold text-emerald-900">
                                        {scorebook.counts.scoredCount}
                                    </p>
                                </div>
                                <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                                    <p className="text-xs text-slate-600">Ungraded</p>
                                    <p className="mt-1 text-lg font-bold text-slate-900">
                                        {scorebook.counts.ungradedCount}
                                    </p>
                                </div>
                                <div className="rounded-md border border-rose-200 bg-rose-50 p-3">
                                    <p className="text-xs text-rose-700">Absent</p>
                                    <p className="mt-1 text-lg font-bold text-rose-900">
                                        {scorebook.counts.absentCount}
                                    </p>
                                </div>
                                <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3">
                                    <p className="text-xs text-indigo-700">Exempt</p>
                                    <p className="mt-1 text-lg font-bold text-indigo-900">
                                        {scorebook.counts.exemptCount}
                                    </p>
                                </div>
                            </div>

                            {!scorebook.gradebook.assessment.isGradesEditable && (
                                <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                                    <span className="font-semibold">Scorebook Read-Only: </span>
                                    {scorebook.gradebook.assessment.lockReason ||
                                        'Ordinary score edits are disabled for closed, cancelled, or archived assessments.'}
                                </div>
                            )}

                            {(scorebook.gradebook.assessment.resultsPublished ||
                                scorebook.gradebook.assessment.hasResultsEverBeenPublished) &&
                                scorebook.gradebook.assessment.isGradesEditable && (
                                    <div className="rounded-md border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900">
                                        <span className="font-semibold">
                                            {scorebook.gradebook.assessment.resultsPublished
                                                ? 'Results Published: '
                                                : 'Results Previously Published (Currently Hidden): '}
                                        </span>
                                        Any score entry or adjustment after result publication
                                        requires a written correction reason ({
                                            TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MIN
                                        }
                                        –{TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MAX}{' '}
                                        characters) and will be recorded in Revision History.
                                    </div>
                                )}

                            {scorebook.rows.length === 0 ? (
                                <div className="rounded-md border border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-600">
                                    No eligible students are enrolled on this offering for this
                                    assessment.
                                </div>
                            ) : (
                                <div className="overflow-x-auto rounded-lg border border-gray-200">
                                    <table className="min-w-full divide-y divide-gray-200 text-left text-xs">
                                        <thead className="bg-gray-50 text-gray-600">
                                            <tr>
                                                <th className="px-3 py-2.5 font-semibold">Student</th>
                                                <th className="px-3 py-2.5 font-semibold">State</th>
                                                <th className="px-3 py-2.5 font-semibold">
                                                    Score / {scorebook.gradebook.assessment.maxScore}
                                                </th>
                                                <th className="px-3 py-2.5 font-semibold">Remarks</th>
                                                <th className="px-3 py-2.5 font-semibold">
                                                    Last Recorded
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-200 bg-white">
                                            {scorebook.rows.map((row) => {
                                                const isRowEditable =
                                                    scorebook.gradebook!.assessment
                                                        .isGradesEditable;
                                                const isScoreDisabled =
                                                    !isRowEditable ||
                                                    row.entryStatus === 'ABSENT' ||
                                                    row.entryStatus === 'EXEMPT';

                                                return (
                                                    <tr
                                                        key={row.participant.studentId}
                                                        className={
                                                            row.isModified ? 'bg-blue-50/40' : undefined
                                                        }
                                                    >
                                                        <td className="px-3 py-2.5 align-top">
                                                            <div className="font-medium text-gray-900">
                                                                {row.participant.studentName}
                                                            </div>
                                                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-gray-500">
                                                                {row.participant.studentCode && (
                                                                    <span>
                                                                        {row.participant.studentCode}
                                                                    </span>
                                                                )}
                                                                {row.participant
                                                                    .isHistoricalParticipant && (
                                                                    <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
                                                                        Historical (
                                                                        {row.participant
                                                                            .enrollmentStatus ??
                                                                            'PRESERVED'}
                                                                        )
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </td>

                                                        <td className="px-3 py-2.5 align-top">
                                                            <select
                                                                aria-label={`Score state for ${row.participant.studentName}`}
                                                                disabled={!isRowEditable || scorebook.isSaving}
                                                                value={row.entryStatus}
                                                                onChange={(e) =>
                                                                    scorebook.setParticipantEntryStatus(
                                                                        row.participant.studentId,
                                                                        e.target
                                                                            .value as TeacherAssessmentScoreEntryStatus
                                                                    )
                                                                }
                                                                className="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 disabled:bg-gray-100"
                                                            >
                                                                {TEACHER_SCORE_ENTRY_STATUSES.map(
                                                                    (status) => (
                                                                        <option
                                                                            key={status}
                                                                            value={status}
                                                                        >
                                                                            {formatScoreEntryStatusLabel(
                                                                                status
                                                                            )}
                                                                        </option>
                                                                    )
                                                                )}
                                                            </select>
                                                        </td>

                                                        <td className="px-3 py-2.5 align-top">
                                                            <div className="flex items-center gap-1.5">
                                                                <input
                                                                    aria-label={`Score for ${row.participant.studentName}`}
                                                                    type="text"
                                                                    inputMode="decimal"
                                                                    disabled={
                                                                        isScoreDisabled ||
                                                                        scorebook.isSaving
                                                                    }
                                                                    value={
                                                                        row.entryStatus ===
                                                                            'ABSENT' ||
                                                                        row.entryStatus === 'EXEMPT'
                                                                            ? ''
                                                                            : row.scoreInput
                                                                    }
                                                                    placeholder={
                                                                        row.entryStatus === 'ABSENT'
                                                                            ? 'Absent (null)'
                                                                            : row.entryStatus ===
                                                                                'EXEMPT'
                                                                              ? 'Exempt (null)'
                                                                              : '—'
                                                                    }
                                                                    onChange={(e) =>
                                                                        scorebook.setParticipantScoreInput(
                                                                            row.participant
                                                                                .studentId,
                                                                            e.target.value
                                                                        )
                                                                    }
                                                                    className="w-24 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 disabled:bg-gray-100"
                                                                />
                                                                <span className="text-gray-500">
                                                                    /{' '}
                                                                    {
                                                                        scorebook.gradebook!
                                                                            .assessment.maxScore
                                                                    }
                                                                </span>
                                                            </div>
                                                            {row.scoreError && (
                                                                <p className="mt-1 text-[11px] text-red-600">
                                                                    {row.scoreError}
                                                                </p>
                                                            )}
                                                        </td>

                                                        <td className="px-3 py-2.5 align-top">
                                                            <input
                                                                aria-label={`Remarks for ${row.participant.studentName}`}
                                                                type="text"
                                                                maxLength={
                                                                    TEACHER_PORTAL_LIMITS.ASSESSMENT_REMARKS_MAX
                                                                }
                                                                disabled={
                                                                    !isRowEditable ||
                                                                    scorebook.isSaving
                                                                }
                                                                value={row.remarks}
                                                                onChange={(e) =>
                                                                    scorebook.setParticipantRemarks(
                                                                        row.participant.studentId,
                                                                        e.target.value
                                                                    )
                                                                }
                                                                placeholder="Optional remark"
                                                                className="w-44 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 disabled:bg-gray-100"
                                                            />
                                                            {row.remarkError && (
                                                                <p className="mt-1 text-[11px] text-red-600">
                                                                    {row.remarkError}
                                                                </p>
                                                            )}
                                                        </td>

                                                        <td className="px-3 py-2.5 align-top text-[11px] text-gray-500">
                                                            {row.participant.updatedAt ||
                                                            row.participant.recordedAt ? (
                                                                <div>
                                                                    <div>
                                                                        {formatTeacherDateTimeDisplay(
                                                                            row.participant
                                                                                .updatedAt ??
                                                                                row.participant
                                                                                    .recordedAt
                                                                        )}
                                                                    </div>
                                                                    {(row.participant
                                                                        .updatedByTeacherName ||
                                                                        row.participant
                                                                            .recordedByTeacherName) && (
                                                                        <div className="mt-0.5 text-gray-600">
                                                                            by{' '}
                                                                            {row.participant
                                                                                .updatedByTeacherName ??
                                                                                row.participant
                                                                                    .recordedByTeacherName}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            ) : (
                                                                <span>Not yet recorded</span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            )}

                            {/* Correction Reason & Save Controls */}
                            {scorebook.gradebook.assessment.isGradesEditable &&
                                scorebook.rows.length > 0 && (
                                    <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
                                        <div>
                                            <label
                                                htmlFor="scorebook-correction-reason"
                                                className="block text-xs font-medium text-gray-800"
                                            >
                                                Correction / Revision Reason{' '}
                                                {scorebook.requiresCorrectionReason ? (
                                                    <span className="text-red-600">
                                                        * (Required after result publication)
                                                    </span>
                                                ) : (
                                                    <span className="text-gray-500">(Optional)</span>
                                                )}
                                            </label>
                                            <input
                                                id="scorebook-correction-reason"
                                                type="text"
                                                maxLength={
                                                    TEACHER_PORTAL_LIMITS.ASSESSMENT_CORRECTION_REASON_MAX
                                                }
                                                disabled={scorebook.isSaving}
                                                value={scorebook.correctionReason}
                                                onChange={(e) =>
                                                    scorebook.setCorrectionReason(e.target.value)
                                                }
                                                placeholder={
                                                    scorebook.requiresCorrectionReason
                                                        ? 'Explain why published scores are being adjusted...'
                                                        : 'Optional note for score audit history...'
                                                }
                                                className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                                            />
                                            {scorebook.reasonError && (
                                                <p className="mt-1 text-xs text-red-600">
                                                    {scorebook.reasonError}
                                                </p>
                                            )}
                                        </div>

                                        {(scorebook.validationError || scorebook.saveError) && (
                                            <div
                                                role="alert"
                                                className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800"
                                            >
                                                {scorebook.validationError ?? scorebook.saveError}
                                            </div>
                                        )}

                                        {scorebook.saveSuccessMessage && (
                                            <div
                                                role="status"
                                                className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900"
                                            >
                                                {scorebook.saveSuccessMessage}
                                            </div>
                                        )}

                                        <div className="flex flex-wrap items-center justify-between gap-3">
                                            <span className="text-xs text-gray-600">
                                                {scorebook.hasUnsavedChanges
                                                    ? 'Unsaved edits present. Ungraded rows remain allowed during partial saves.'
                                                    : 'No unsaved changes.'}
                                            </span>
                                            <div className="flex items-center gap-2">
                                                <button
                                                    type="button"
                                                    disabled={
                                                        scorebook.isSaving ||
                                                        !scorebook.hasUnsavedChanges
                                                    }
                                                    onClick={scorebook.resetDraft}
                                                    className="rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                                                >
                                                    Discard Edits
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={
                                                        scorebook.isSaving ||
                                                        !scorebook.hasUnsavedChanges
                                                    }
                                                    onClick={() => void scorebook.submitScorebook()}
                                                    className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                                                >
                                                    {scorebook.isSaving
                                                        ? 'Saving Scores...'
                                                        : 'Save Scorebook'}
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                )}
                        </div>
                    )
                ) : (
                    /* ======================== REVISION HISTORY TAB ======================== */
                    !canGradeAssessments ? (
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                            Score revision history requires{' '}
                            <code className="font-mono">assessments.grade</code>.
                        </div>
                    ) : scorebook.isHistoryLoading ? (
                        <div className="space-y-3 py-6">
                            <div className="h-8 animate-pulse rounded bg-gray-100" />
                            <div className="h-32 animate-pulse rounded bg-gray-100" />
                        </div>
                    ) : scorebook.historyError ? (
                        <div
                            role="alert"
                            className={`rounded-md border p-4 text-sm ${
                                scorebook.historyErrorKind === 'BACKEND_UNAVAILABLE'
                                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                                    : 'border-red-200 bg-red-50 text-red-900'
                            }`}
                        >
                            <p className="font-semibold">
                                {scorebook.historyErrorKind === 'BACKEND_UNAVAILABLE'
                                    ? 'Awaiting Score Revision History Endpoint'
                                    : 'Unable to Load Score Revision History'}
                            </p>
                            <p className="mt-1 text-xs">{scorebook.historyError}</p>
                            <button
                                type="button"
                                onClick={scorebook.reloadHistory}
                                className="mt-3 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                            >
                                Retry History
                            </button>
                        </div>
                    ) : scorebook.historyItems.length === 0 ? (
                        <div className="rounded-md border border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-600">
                            No score revisions have been recorded for this assessment yet.
                        </div>
                    ) : (
                        <div className="space-y-4">
                            <div className="overflow-x-auto rounded-lg border border-gray-200">
                                <table className="min-w-full divide-y divide-gray-200 text-left text-xs">
                                    <thead className="bg-gray-50 text-gray-600">
                                        <tr>
                                            <th className="px-3 py-2.5 font-semibold">Timestamp</th>
                                            <th className="px-3 py-2.5 font-semibold">Student</th>
                                            <th className="px-3 py-2.5 font-semibold">Previous</th>
                                            <th className="px-3 py-2.5 font-semibold">Updated</th>
                                            <th className="px-3 py-2.5 font-semibold">
                                                Reason / Attribution
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-200 bg-white">
                                        {scorebook.historyItems.map((rev) => (
                                            <tr key={rev.id}>
                                                <td className="px-3 py-2.5 align-top text-gray-600">
                                                    <div>
                                                        {formatTeacherDateTimeDisplay(rev.changedAt)}
                                                    </div>
                                                    {rev.wasPostPublicationCorrection && (
                                                        <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                                            Post-Publication
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-3 py-2.5 align-top">
                                                    <div className="font-medium text-gray-900">
                                                        {rev.studentName}
                                                    </div>
                                                    {rev.studentCode && (
                                                        <div className="text-[11px] text-gray-500">
                                                            {rev.studentCode}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-3 py-2.5 align-top">
                                                    {rev.previousEntryStatus ? (
                                                        <div className="space-y-1">
                                                            <TeacherScoreEntryStatusBadge
                                                                entryStatus={rev.previousEntryStatus}
                                                            />
                                                            <div className="text-gray-700">
                                                                {formatScoreValue(
                                                                    rev.previousScore,
                                                                    rev.previousEntryStatus
                                                                )}
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <span className="text-gray-400">
                                                            Initial Entry
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-3 py-2.5 align-top">
                                                    <div className="space-y-1">
                                                        <TeacherScoreEntryStatusBadge
                                                            entryStatus={rev.newEntryStatus}
                                                        />
                                                        <div className="font-semibold text-gray-900">
                                                            {formatScoreValue(
                                                                rev.newScore,
                                                                rev.newEntryStatus
                                                            )}
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="px-3 py-2.5 align-top text-gray-700">
                                                    {rev.correctionReason && (
                                                        <div className="font-medium">
                                                            {rev.correctionReason}
                                                        </div>
                                                    )}
                                                    {rev.changedByTeacherName && (
                                                        <div className="mt-0.5 text-[11px] text-gray-500">
                                                            By {rev.changedByTeacherName}
                                                        </div>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            <CatalogPaginationBar
                                pagination={scorebook.historyPagination}
                                isLoading={scorebook.isHistoryLoading}
                                itemLabel="revisions"
                                onPageChange={scorebook.setHistoryPage}
                            />
                        </div>
                    )
                )}
            </div>
        </AcademicModalShell>
    );
};
