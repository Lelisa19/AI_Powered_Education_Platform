import React, { useEffect, useState } from 'react';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import type {
    AnnouncementActionResult,
    TeacherAnnouncementDetailErrorKind,
} from '../hooks/useTeacherAnnouncements';
import {
    formatAnnouncementContextLabel,
    formatTeacherDateTimeDisplay,
} from '../schemas/teacher-portal-schema';
import type { TeacherAnnouncementSummary } from '../types/teacher-portal.types';
import {
    TeacherAnnouncementEditedBadge,
    TeacherAnnouncementStatusBadge,
} from './TeacherPortalBadges';

type PendingAnnouncementConfirmation = 'PUBLISH' | 'ARCHIVE' | 'DELETE_DRAFT';

interface TeacherAnnouncementDetailModalProps {
    announcementId: string;
    announcementDetail: TeacherAnnouncementSummary | null;
    isDetailLoading: boolean;
    isDetailOwnershipVerified: boolean;
    detailError: string | null;
    detailErrorKind: TeacherAnnouncementDetailErrorKind;
    canUpdateAnnouncements: boolean;
    canPublishAnnouncements: boolean;
    canDeleteAnnouncements: boolean;
    isMutating: boolean;
    onRetryDetail: () => void;
    onRequestEdit: (announcement: TeacherAnnouncementSummary) => void;
    onPublish: (announcementId: string) => Promise<AnnouncementActionResult>;
    onArchive: (announcementId: string) => Promise<AnnouncementActionResult>;
    onDeleteDraft: (announcementId: string) => Promise<AnnouncementActionResult>;
    onDeleted: (message: string) => void;
    onClose: () => void;
}

export const TeacherAnnouncementDetailModal: React.FC<TeacherAnnouncementDetailModalProps> = ({
    announcementId,
    announcementDetail,
    isDetailLoading,
    isDetailOwnershipVerified,
    detailError,
    detailErrorKind,
    canUpdateAnnouncements,
    canPublishAnnouncements,
    canDeleteAnnouncements,
    isMutating,
    onRetryDetail,
    onRequestEdit,
    onPublish,
    onArchive,
    onDeleteDraft,
    onDeleted,
    onClose,
}) => {
    const [pendingConfirmation, setPendingConfirmation] =
        useState<PendingAnnouncementConfirmation | null>(null);
    const [actionFeedback, setActionFeedback] = useState<{
        tone: 'success' | 'error' | 'warning';
        message: string;
    } | null>(null);

    const verified = isDetailOwnershipVerified ? announcementDetail : null;

    // Close inline confirmation dialog on Escape before allowing modal close.
    useEffect(() => {
        if (!pendingConfirmation) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !isMutating) {
                event.preventDefault();
                setPendingConfirmation(null);
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [isMutating, pendingConfirmation]);

    const handleConfirmAction = async () => {
        if (!pendingConfirmation || !verified) {
            setPendingConfirmation(null);
            return;
        }

        if (pendingConfirmation === 'PUBLISH') {
            const result = await onPublish(verified.id);
            setPendingConfirmation(null);
            if (!result.ok) {
                setActionFeedback({
                    tone: result.isBackendUnavailable ? 'warning' : 'error',
                    message: result.errorMessage ?? 'Unable to publish announcement.',
                });
                return;
            }
            setActionFeedback({
                tone: 'success',
                message: 'Course announcement published and visible to eligible enrolled students.',
            });
            return;
        }

        if (pendingConfirmation === 'ARCHIVE') {
            const result = await onArchive(verified.id);
            setPendingConfirmation(null);
            if (!result.ok) {
                setActionFeedback({
                    tone: result.isBackendUnavailable ? 'warning' : 'error',
                    message: result.errorMessage ?? 'Unable to archive announcement.',
                });
                return;
            }
            setActionFeedback({
                tone: 'success',
                message:
                    'Course announcement archived and removed from active student announcement feeds.',
            });
            return;
        }

        if (pendingConfirmation === 'DELETE_DRAFT') {
            const result = await onDeleteDraft(verified.id);
            setPendingConfirmation(null);
            if (!result.ok) {
                setActionFeedback({
                    tone: result.isBackendUnavailable ? 'warning' : 'error',
                    message: result.errorMessage ?? 'Unable to delete draft announcement.',
                });
                return;
            }
            onDeleted('Draft course announcement deleted permanently.');
        }
    };

    const canTriggerEdit = Boolean(
        verified &&
            canUpdateAnnouncements &&
            verified.isEditable &&
            (verified.status !== 'PUBLISHED' || verified.supportsRevisionHistory)
    );
    const canTriggerPublish = Boolean(
        verified &&
            canPublishAnnouncements &&
            verified.status === 'DRAFT' &&
            verified.canPublish
    );
    const canTriggerArchive = Boolean(
        verified &&
            canUpdateAnnouncements &&
            verified.status === 'PUBLISHED' &&
            verified.canArchive
    );
    const canTriggerDelete = Boolean(
        verified &&
            canDeleteAnnouncements &&
            verified.status === 'DRAFT' &&
            verified.canDelete
    );

    return (
        <AcademicModalShell
            title={verified?.title ?? 'Course Announcement Details'}
            subtitle={
                verified
                    ? `${verified.courseTitle}${
                          verified.courseCode ? ` (${verified.courseCode})` : ''
                      }`
                    : `Announcement ID: ${announcementId}`
            }
            isSubmitting={isMutating || Boolean(pendingConfirmation)}
            onClose={onClose}
            maxWidthClass="max-w-3xl"
        >
            <div className="space-y-5">
                {pendingConfirmation && verified && (
                    <div
                        role="alertdialog"
                        aria-labelledby="announcement-confirm-title"
                        className="rounded-lg border-2 border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
                    >
                        <h3 id="announcement-confirm-title" className="font-semibold">
                            {pendingConfirmation === 'PUBLISH'
                                ? 'Publish Course Announcement?'
                                : pendingConfirmation === 'ARCHIVE'
                                  ? 'Archive Course Announcement?'
                                  : 'Delete Draft Announcement?'}
                        </h3>
                        <p className="mt-1 text-xs text-amber-900">
                            {pendingConfirmation === 'PUBLISH'
                                ? 'Publishing makes this plain-text announcement visible to eligible active students in this offering. Published announcements cannot be permanently deleted.'
                                : pendingConfirmation === 'ARCHIVE'
                                  ? 'Archiving moves this announcement to read-only historical status and removes it from active student feeds.'
                                  : 'This permanently deletes the DRAFT announcement. This action cannot be undone.'}
                        </p>
                        <div className="mt-3 flex items-center justify-end gap-2">
                            <button
                                type="button"
                                disabled={isMutating}
                                onClick={() => setPendingConfirmation(null)}
                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                disabled={isMutating}
                                onClick={() => void handleConfirmAction()}
                                className={`rounded-md px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 ${
                                    pendingConfirmation === 'DELETE_DRAFT'
                                        ? 'bg-red-600 hover:bg-red-700'
                                        : pendingConfirmation === 'ARCHIVE'
                                          ? 'bg-amber-700 hover:bg-amber-800'
                                          : 'bg-blue-600 hover:bg-blue-700'
                                }`}
                            >
                                {isMutating
                                    ? 'Processing...'
                                    : pendingConfirmation === 'PUBLISH'
                                      ? 'Confirm Publish'
                                      : pendingConfirmation === 'ARCHIVE'
                                        ? 'Confirm Archive'
                                        : 'Delete Draft'}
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

                {isDetailLoading ? (
                    <div className="space-y-3 py-6">
                        <div className="h-5 w-1/3 animate-pulse rounded bg-gray-200" />
                        <div className="h-32 animate-pulse rounded bg-gray-100" />
                    </div>
                ) : !verified ? (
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
                                ? 'Awaiting Backend Announcement Detail Endpoint'
                                : 'Announcement Ownership & Detail Verification Failed'}
                        </p>
                        <p className="mt-1 text-xs">
                            {detailError ??
                                'Unable to verify offering membership for this announcement.'}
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
                ) : (
                    <>
                        {/* Badges & Offering Context */}
                        <div className="flex flex-wrap items-center gap-2">
                            <TeacherAnnouncementStatusBadge status={verified.status} />
                            <TeacherAnnouncementEditedBadge isEdited={verified.isEdited} />
                        </div>

                        {verified.lockReason && (
                            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                                <span className="font-semibold">Policy Notice: </span>
                                {verified.lockReason}
                            </div>
                        )}

                        <div className="grid grid-cols-1 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs sm:grid-cols-2">
                            <div>
                                <p className="text-gray-500">Course &amp; Offering Context</p>
                                <p className="mt-1 font-semibold text-gray-900">
                                    {verified.courseTitle}
                                    {verified.courseCode ? ` (${verified.courseCode})` : ''}
                                </p>
                                <p className="mt-0.5 text-gray-600">
                                    {verified.scope
                                        ? formatAnnouncementContextLabel({
                                              scope: verified.scope,
                                              programName: verified.programName,
                                              academicClassName: verified.academicClassName,
                                              sectionName: verified.sectionName,
                                              academicYearName: verified.academicYearName,
                                              termName: verified.termName,
                                          })
                                        : [verified.academicYearName, verified.termName]
                                              .filter(Boolean)
                                              .join(' • ') ||
                                          `Offering ${verified.offeringId}`}
                                </p>
                            </div>

                            <div>
                                <p className="text-gray-500">Academic Period</p>
                                <p className="mt-1 font-semibold text-gray-900">
                                    {[verified.academicYearName, verified.termName]
                                        .filter(Boolean)
                                        .join(' • ') || 'Derived from offering'}
                                </p>
                                <p className="mt-0.5 text-gray-600">
                                    Visibility:{' '}
                                    {verified.status === 'PUBLISHED'
                                        ? 'Active enrolled students'
                                        : verified.status === 'DRAFT'
                                          ? 'Instructors only (Draft)'
                                          : 'Archived (Removed from active feed)'}
                                </p>
                            </div>
                        </div>

                        {/* Plain-text Body (Safe JSX rendering, zero HTML) */}
                        <div className="rounded-lg border border-gray-200 bg-white p-4">
                            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                Announcement Message
                            </h3>
                            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-900">
                                {verified.body}
                            </p>
                        </div>

                        {/* Immutable Attribution & Audit Timestamps */}
                        <div className="grid grid-cols-1 gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs sm:grid-cols-2">
                            {verified.createdAt || verified.createdByTeacherName ? (
                                <div>
                                    <p className="font-medium text-gray-600">Created</p>
                                    <p className="mt-0.5 text-gray-900">
                                        {verified.createdAt
                                            ? formatTeacherDateTimeDisplay(verified.createdAt)
                                            : 'Recorded'}
                                        {verified.createdByTeacherName
                                            ? ` by ${verified.createdByTeacherName}`
                                            : ''}
                                    </p>
                                </div>
                            ) : null}

                            {verified.publishedAt || verified.publishedByTeacherName ? (
                                <div>
                                    <p className="font-medium text-gray-600">Published</p>
                                    <p className="mt-0.5 text-gray-900">
                                        {verified.publishedAt
                                            ? formatTeacherDateTimeDisplay(verified.publishedAt)
                                            : 'Published'}
                                        {verified.publishedByTeacherName
                                            ? ` by ${verified.publishedByTeacherName}`
                                            : ''}
                                    </p>
                                </div>
                            ) : null}

                            {verified.updatedAt || verified.updatedByTeacherName ? (
                                <div>
                                    <p className="font-medium text-gray-600">Last Updated</p>
                                    <p className="mt-0.5 text-gray-900">
                                        {verified.updatedAt
                                            ? formatTeacherDateTimeDisplay(verified.updatedAt)
                                            : 'Updated'}
                                        {verified.updatedByTeacherName
                                            ? ` by ${verified.updatedByTeacherName}`
                                            : ''}
                                    </p>
                                </div>
                            ) : null}

                            {verified.archivedAt || verified.archivedByTeacherName ? (
                                <div>
                                    <p className="font-medium text-gray-600">Archived</p>
                                    <p className="mt-0.5 text-gray-900">
                                        {verified.archivedAt
                                            ? formatTeacherDateTimeDisplay(verified.archivedAt)
                                            : 'Archived'}
                                        {verified.archivedByTeacherName
                                            ? ` by ${verified.archivedByTeacherName}`
                                            : ''}
                                    </p>
                                </div>
                            ) : null}
                        </div>

                        {/* Actions Footer (Both Permission + Backend Capability Required) */}
                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4">
                            <div className="flex flex-wrap items-center gap-2">
                                {canTriggerEdit && (
                                    <button
                                        type="button"
                                        disabled={isMutating}
                                        onClick={() => onRequestEdit(verified)}
                                        className="rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
                                    >
                                        Edit Content
                                    </button>
                                )}

                                {canTriggerPublish && (
                                    <button
                                        type="button"
                                        disabled={isMutating}
                                        onClick={() => setPendingConfirmation('PUBLISH')}
                                        className="rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                                    >
                                        Publish Now
                                    </button>
                                )}

                                {canTriggerArchive && (
                                    <button
                                        type="button"
                                        disabled={isMutating}
                                        onClick={() => setPendingConfirmation('ARCHIVE')}
                                        className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                                    >
                                        Archive
                                    </button>
                                )}

                                {canTriggerDelete && (
                                    <button
                                        type="button"
                                        disabled={isMutating}
                                        onClick={() => setPendingConfirmation('DELETE_DRAFT')}
                                        className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                                    >
                                        Delete Draft
                                    </button>
                                )}
                            </div>

                            <button
                                type="button"
                                disabled={isMutating}
                                onClick={onClose}
                                className="rounded-md border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                            >
                                Close
                            </button>
                        </div>
                    </>
                )}
            </div>
        </AcademicModalShell>
    );
};
