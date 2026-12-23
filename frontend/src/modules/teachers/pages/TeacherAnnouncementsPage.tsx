import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { AcademicConfirmDialog } from '../../academic/components/AcademicConfirmDialog';
import { CatalogPaginationBar } from '../../programs-courses/components/CatalogBadgesAndPagination';
import { TeacherAnnouncementDetailModal } from '../components/TeacherAnnouncementDetailModal';
import { TeacherAnnouncementFormModal } from '../components/TeacherAnnouncementFormModal';
import {
    TeacherAnnouncementEditedBadge,
    TeacherAnnouncementStatusBadge,
} from '../components/TeacherPortalBadges';
import {
    type TeacherAnnouncementStatusFilter,
    useTeacherAnnouncements,
} from '../hooks/useTeacherAnnouncements';
import {
    formatAnnouncementContextLabel,
    formatAnnouncementOfferingOptionLabel,
    formatAnnouncementStatusLabel,
    formatTeacherDateTimeDisplay,
    TEACHER_ANNOUNCEMENT_STATUSES,
} from '../schemas/teacher-portal-schema';
import type { TeacherAnnouncementSummary } from '../types/teacher-portal.types';

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
    value: TeacherAnnouncementStatusFilter;
    label: string;
}> = [
    { value: 'ALL', label: 'All Statuses' },
    ...TEACHER_ANNOUNCEMENT_STATUSES.map((status) => ({
        value: status,
        label: formatAnnouncementStatusLabel(status),
    })),
];

type PendingDirectoryAction =
    | { kind: 'PUBLISH'; announcement: TeacherAnnouncementSummary }
    | { kind: 'ARCHIVE'; announcement: TeacherAnnouncementSummary }
    | { kind: 'DELETE_DRAFT'; announcement: TeacherAnnouncementSummary };

export const TeacherAnnouncementsPage: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const urlAnnouncementId = searchParams.get('announcementId')?.trim() || null;

    const {
        authOrTenantError,
        isSchoolSessionValid,
        schoolName,
        canReadAnnouncements,
        canCreateAnnouncements,
        canUpdateAnnouncements,
        canDeleteAnnouncements,
        canPublishAnnouncements,
        offerings,
        isOfferingsLoading,
        offeringsError,
        isOfferingsBackendUnavailable,
        announcements,
        pagination,
        isLoading,
        error,
        errorKind,
        filters,
        searchInput,
        setSearchInput,
        setStatusFilter,
        setOfferingFilter,
        setPage,
        resetFilters,
        reloadList,
        selectedAnnouncementId,
        selectedAnnouncementDetail,
        isDetailLoading,
        isDetailOwnershipVerified,
        detailError,
        detailErrorKind,
        retryAnnouncementDetail,
        isSubmitting,
        isVerifyingEdit,
        submitCreateAnnouncement,
        verifyAnnouncementForEdit,
        submitUpdateAnnouncement,
        submitPublishAnnouncement,
        submitArchiveAnnouncement,
        submitDeleteDraftAnnouncement,
    } = useTeacherAnnouncements({ selectedAnnouncementId: urlAnnouncementId });

    const [formModalState, setFormModalState] = useState<{
        mode: 'CREATE' | 'EDIT';
        announcement: TeacherAnnouncementSummary | null;
    } | null>(null);

    const [pendingDirectoryAction, setPendingDirectoryAction] =
        useState<PendingDirectoryAction | null>(null);

    const [actionBanner, setActionBanner] = useState<{
        tone: 'success' | 'warning' | 'error';
        message: string;
    } | null>(null);

    const updateAnnouncementUrl = (nextAnnouncementId: string | null) => {
        const next = new URLSearchParams(searchParams);
        if (nextAnnouncementId) {
            next.set('announcementId', nextAnnouncementId);
        } else {
            next.delete('announcementId');
        }
        setSearchParams(next);
    };

    const handleOpenDetail = (announcement: TeacherAnnouncementSummary) => {
        setActionBanner(null);
        updateAnnouncementUrl(announcement.id);
    };

    const handleOpenCreateModal = () => {
        setActionBanner(null);
        setFormModalState({ mode: 'CREATE', announcement: null });
    };

    const handleRequestEdit = async (announcement: TeacherAnnouncementSummary) => {
        setActionBanner(null);
        const verification = await verifyAnnouncementForEdit(announcement.id);
        if (!verification.ok || !verification.announcement) {
            setActionBanner({
                tone: verification.errorKind === 'BACKEND_UNAVAILABLE' ? 'warning' : 'error',
                message:
                    verification.errorMessage ??
                    'Announcement ownership could not be verified for editing.',
            });
            return;
        }

        const verified = verification.announcement;
        if (
            verified.status === 'ARCHIVED' ||
            (verified.status === 'PUBLISHED' && !verified.supportsRevisionHistory) ||
            !verified.isEditable
        ) {
            setActionBanner({
                tone: 'warning',
                message:
                    verified.status === 'PUBLISHED' && !verified.supportsRevisionHistory
                        ? 'Published announcement editing requires confirmed backend revision history.'
                        : verified.lockReason ||
                          'This announcement is locked and cannot be edited.',
            });
            return;
        }

        updateAnnouncementUrl(null);
        setFormModalState({ mode: 'EDIT', announcement: verified });
    };

    const handleConfirmDirectoryAction = async () => {
        if (!pendingDirectoryAction) return;
        const currentAction = pendingDirectoryAction;

        if (currentAction.kind === 'PUBLISH') {
            const result = await submitPublishAnnouncement(currentAction.announcement.id);
            setPendingDirectoryAction(null);
            setActionBanner(
                result.ok
                    ? {
                          tone: 'success',
                          message: `Course announcement "${currentAction.announcement.title}" published.`,
                      }
                    : {
                          tone: result.isBackendUnavailable ? 'warning' : 'error',
                          message: result.errorMessage ?? 'Unable to publish announcement.',
                      }
            );
            return;
        }

        if (currentAction.kind === 'ARCHIVE') {
            const result = await submitArchiveAnnouncement(currentAction.announcement.id);
            setPendingDirectoryAction(null);
            setActionBanner(
                result.ok
                    ? {
                          tone: 'success',
                          message: `Course announcement "${currentAction.announcement.title}" archived.`,
                      }
                    : {
                          tone: result.isBackendUnavailable ? 'warning' : 'error',
                          message: result.errorMessage ?? 'Unable to archive announcement.',
                      }
            );
            return;
        }

        const result = await submitDeleteDraftAnnouncement(currentAction.announcement.id);
        setPendingDirectoryAction(null);
        setActionBanner(
            result.ok
                ? {
                      tone: 'success',
                      message: `Draft announcement "${currentAction.announcement.title}" deleted permanently.`,
                  }
                : {
                      tone: result.isBackendUnavailable ? 'warning' : 'error',
                      message: result.errorMessage ?? 'Unable to delete draft announcement.',
                  }
        );
    };

    const hasActiveFilters = Boolean(
        filters.search || filters.status !== 'ALL' || filters.offeringId
    );

    if (!isSchoolSessionValid || !canReadAnnouncements) {
        return (
            <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
                <DashboardPageHeader
                    title="Course Announcements"
                    subtitle="Teacher Portal • Offering-Scoped Course Announcements"
                />
                <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-900"
                >
                    <p className="font-semibold">Access Unavailable</p>
                    <p className="mt-1">
                        {authOrTenantError ??
                            'You do not have permission to view Course Announcements.'}
                    </p>
                </div>
            </div>
        );
    }

    return (
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <DashboardPageHeader
                    title="Course Announcements"
                    subtitle={`${schoolName ?? 'School Workspace'} • Share plain-text updates strictly with students in your assigned offerings`}
                />
                <div className="flex flex-wrap items-center gap-2">
                    <Link
                        to="/teacher"
                        className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                    >
                        Back to Dashboard
                    </Link>
                    {canCreateAnnouncements && (
                        <button
                            type="button"
                            onClick={handleOpenCreateModal}
                            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                        >
                            New Announcement
                        </button>
                    )}
                </div>
            </div>

            {actionBanner && (
                <div
                    role={actionBanner.tone === 'error' ? 'alert' : 'status'}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3.5 text-sm ${
                        actionBanner.tone === 'success'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : actionBanner.tone === 'warning'
                              ? 'border-amber-300 bg-amber-50 text-amber-900'
                              : 'border-red-200 bg-red-50 text-red-900'
                    }`}
                >
                    <span>{actionBanner.message}</span>
                    <button
                        type="button"
                        onClick={() => setActionBanner(null)}
                        className="text-xs font-medium underline"
                    >
                        Dismiss
                    </button>
                </div>
            )}

            {/* Filters Bar */}
            <div className="grid grid-cols-1 gap-3 rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
                <div>
                    <label
                        htmlFor="announcements-search-input"
                        className="block text-xs font-medium text-gray-600"
                    >
                        Search Announcements
                    </label>
                    <input
                        id="announcements-search-input"
                        type="text"
                        value={searchInput}
                        onChange={(e) => setSearchInput(e.target.value)}
                        placeholder="Search by title or message..."
                        className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                </div>

                <div>
                    <label
                        htmlFor="announcements-offering-filter"
                        className="block text-xs font-medium text-gray-600"
                    >
                        Course Offering
                    </label>
                    <select
                        id="announcements-offering-filter"
                        disabled={isOfferingsLoading && offerings.length === 0}
                        value={filters.offeringId}
                        onChange={(e) => setOfferingFilter(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                        <option value="">All Authorized Offerings</option>
                        {offerings.map((offering) => (
                            <option key={offering.offeringId} value={offering.offeringId}>
                                {formatAnnouncementOfferingOptionLabel(offering)}
                            </option>
                        ))}
                    </select>
                </div>

                <div>
                    <label
                        htmlFor="announcements-status-filter"
                        className="block text-xs font-medium text-gray-600"
                    >
                        Status
                    </label>
                    <select
                        id="announcements-status-filter"
                        value={filters.status}
                        onChange={(e) =>
                            setStatusFilter(e.target.value as TeacherAnnouncementStatusFilter)
                        }
                        className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                        {STATUS_FILTER_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                </div>

                <div className="flex items-end">
                    <button
                        type="button"
                        disabled={!hasActiveFilters && !searchInput}
                        onClick={resetFilters}
                        className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        Reset Filters
                    </button>
                </div>
            </div>

            {/* Directory State Handling */}
            {isLoading ? (
                <div className="space-y-3">
                    <div className="h-28 animate-pulse rounded-lg bg-gray-100" />
                    <div className="h-28 animate-pulse rounded-lg bg-gray-100" />
                    <div className="h-28 animate-pulse rounded-lg bg-gray-100" />
                </div>
            ) : error ? (
                <div
                    role="alert"
                    className={`rounded-lg border p-5 text-sm ${
                        errorKind === 'BACKEND_UNAVAILABLE'
                            ? 'border-amber-300 bg-amber-50 text-amber-950'
                            : 'border-red-200 bg-red-50 text-red-900'
                    }`}
                >
                    <p className="font-semibold">
                        {errorKind === 'BACKEND_UNAVAILABLE'
                            ? 'Awaiting Backend Announcements Endpoint'
                            : errorKind === 'SECURITY_OR_CONTRACT'
                              ? 'Announcement Data Validation Failed'
                              : 'Unable to Load Announcements'}
                    </p>
                    <p className="mt-1 text-xs">{error}</p>
                    <div className="mt-3">
                        <button
                            type="button"
                            onClick={reloadList}
                            className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                        >
                            Retry Loading
                        </button>
                    </div>
                </div>
            ) : announcements.length === 0 ? (
                hasActiveFilters ? (
                    <div className="space-y-4">
                        <DashboardEmptyState
                            title="No announcements match these filters"
                            description="Clear or adjust your search text, course offering, or lifecycle status filters."
                        />
                        <div className="flex justify-center">
                            <button
                                type="button"
                                onClick={resetFilters}
                                className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                            >
                                Clear All Filters
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className="space-y-4">
                        <DashboardEmptyState
                            title="No course announcements posted yet"
                            description="Draft or publish plain-text notices scoped to one of your assigned course offerings."
                        />
                        {canCreateAnnouncements && (
                            <div className="flex justify-center">
                                <button
                                    type="button"
                                    onClick={handleOpenCreateModal}
                                    className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                                >
                                    Create First Announcement
                                </button>
                            </div>
                        )}
                    </div>
                )
            ) : (
                <div className="space-y-4">
                    <div className="space-y-3">
                        {announcements.map((item) => {
                            const contextText = item.scope
                                ? formatAnnouncementContextLabel({
                                      scope: item.scope,
                                      programName: item.programName,
                                      academicClassName: item.academicClassName,
                                      sectionName: item.sectionName,
                                      academicYearName: item.academicYearName,
                                      termName: item.termName,
                                  })
                                : [item.academicYearName, item.termName]
                                      .filter(Boolean)
                                      .join(' • ');

                            const canEditRow =
                                canUpdateAnnouncements &&
                                item.isEditable &&
                                (item.status !== 'PUBLISHED' || item.supportsRevisionHistory);
                            const canPublishRow =
                                canPublishAnnouncements &&
                                item.status === 'DRAFT' &&
                                item.canPublish;
                            const canArchiveRow =
                                canUpdateAnnouncements &&
                                item.status === 'PUBLISHED' &&
                                item.canArchive;
                            const canDeleteRow =
                                canDeleteAnnouncements &&
                                item.status === 'DRAFT' &&
                                item.canDelete;

                            return (
                                <div
                                    key={item.id}
                                    className="flex flex-col justify-between gap-4 rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:flex-row sm:items-start"
                                >
                                    <div className="min-w-0 flex-1 space-y-1.5">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h2 className="text-base font-semibold text-gray-900">
                                                {item.title}
                                            </h2>
                                            <TeacherAnnouncementStatusBadge status={item.status} />
                                            <TeacherAnnouncementEditedBadge
                                                isEdited={item.isEdited}
                                            />
                                        </div>

                                        <p className="text-xs font-medium text-gray-700">
                                            {item.courseTitle}
                                            {item.courseCode ? ` (${item.courseCode})` : ''}
                                            {contextText ? ` • ${contextText}` : ''}
                                        </p>

                                        <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-gray-600">
                                            {item.body}
                                        </p>

                                        <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-gray-500">
                                            {item.publishedAt ? (
                                                <span>
                                                    Published:{' '}
                                                    {formatTeacherDateTimeDisplay(item.publishedAt)}
                                                    {item.publishedByTeacherName
                                                        ? ` by ${item.publishedByTeacherName}`
                                                        : ''}
                                                </span>
                                            ) : item.createdAt ? (
                                                <span>
                                                    Created:{' '}
                                                    {formatTeacherDateTimeDisplay(item.createdAt)}
                                                    {item.createdByTeacherName
                                                        ? ` by ${item.createdByTeacherName}`
                                                        : ''}
                                                </span>
                                            ) : null}

                                            {item.isEdited && item.updatedAt && (
                                                <span>
                                                    Edited:{' '}
                                                    {formatTeacherDateTimeDisplay(item.updatedAt)}
                                                </span>
                                            )}

                                            {item.archivedAt && (
                                                <span>
                                                    Archived:{' '}
                                                    {formatTeacherDateTimeDisplay(item.archivedAt)}
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => handleOpenDetail(item)}
                                            className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                        >
                                            View Details
                                        </button>

                                        {canEditRow && (
                                            <button
                                                type="button"
                                                disabled={isVerifyingEdit || isSubmitting}
                                                onClick={() => void handleRequestEdit(item)}
                                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                                            >
                                                Edit
                                            </button>
                                        )}

                                        {canPublishRow && (
                                            <button
                                                type="button"
                                                disabled={isSubmitting}
                                                onClick={() =>
                                                    setPendingDirectoryAction({
                                                        kind: 'PUBLISH',
                                                        announcement: item,
                                                    })
                                                }
                                                className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                                            >
                                                Publish
                                            </button>
                                        )}

                                        {canArchiveRow && (
                                            <button
                                                type="button"
                                                disabled={isSubmitting}
                                                onClick={() =>
                                                    setPendingDirectoryAction({
                                                        kind: 'ARCHIVE',
                                                        announcement: item,
                                                    })
                                                }
                                                className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                                            >
                                                Archive
                                            </button>
                                        )}

                                        {canDeleteRow && (
                                            <button
                                                type="button"
                                                disabled={isSubmitting}
                                                onClick={() =>
                                                    setPendingDirectoryAction({
                                                        kind: 'DELETE_DRAFT',
                                                        announcement: item,
                                                    })
                                                }
                                                className="rounded-md border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                                            >
                                                Delete
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    <CatalogPaginationBar
                        pagination={pagination}
                        isLoading={isLoading}
                        itemLabel="announcements"
                        onPageChange={setPage}
                    />
                </div>
            )}

            {/* Create / Edit Form Modal */}
            {formModalState && (
                <TeacherAnnouncementFormModal
                    mode={formModalState.mode}
                    editingAnnouncement={formModalState.announcement}
                    offerings={offerings}
                    isOfferingsLoading={isOfferingsLoading}
                    offeringsError={offeringsError}
                    isOfferingsBackendUnavailable={isOfferingsBackendUnavailable}
                    canCreate={canCreateAnnouncements}
                    canPublish={canPublishAnnouncements}
                    isSubmitting={isSubmitting}
                    onCreateSubmit={submitCreateAnnouncement}
                    onUpdateSubmit={submitUpdateAnnouncement}
                    onSuccess={(saved, message) => {
                        setFormModalState(null);
                        setActionBanner({ tone: 'success', message });
                        updateAnnouncementUrl(saved.id);
                    }}
                    onClose={() => setFormModalState(null)}
                />
            )}

            {/* Deep-Linked Detail Modal (keyed by ID so URL switches reset local state cleanly) */}
            {selectedAnnouncementId && (
                <TeacherAnnouncementDetailModal
                    key={selectedAnnouncementId}
                    announcementId={selectedAnnouncementId}
                    announcementDetail={selectedAnnouncementDetail}
                    isDetailLoading={isDetailLoading}
                    isDetailOwnershipVerified={isDetailOwnershipVerified}
                    detailError={detailError}
                    detailErrorKind={detailErrorKind}
                    canUpdateAnnouncements={canUpdateAnnouncements}
                    canPublishAnnouncements={canPublishAnnouncements}
                    canDeleteAnnouncements={canDeleteAnnouncements}
                    isMutating={isSubmitting}
                    onRetryDetail={retryAnnouncementDetail}
                    onRequestEdit={(verified) => {
                        updateAnnouncementUrl(null);
                        setFormModalState({ mode: 'EDIT', announcement: verified });
                    }}
                    onPublish={submitPublishAnnouncement}
                    onArchive={submitArchiveAnnouncement}
                    onDeleteDraft={submitDeleteDraftAnnouncement}
                    onDeleted={(message) => {
                        updateAnnouncementUrl(null);
                        setActionBanner({ tone: 'success', message });
                    }}
                    onClose={() => updateAnnouncementUrl(null)}
                />
            )}

            {/* Standalone Confirmation Dialog for Directory Row Actions */}
            {pendingDirectoryAction && (
                <AcademicConfirmDialog
                    title={
                        pendingDirectoryAction.kind === 'PUBLISH'
                            ? 'Publish Course Announcement'
                            : pendingDirectoryAction.kind === 'ARCHIVE'
                              ? 'Archive Course Announcement'
                              : 'Delete Draft Announcement'
                    }
                    message={
                        pendingDirectoryAction.kind === 'PUBLISH'
                            ? `Publish "${pendingDirectoryAction.announcement.title}" to active enrolled students in this offering?`
                            : pendingDirectoryAction.kind === 'ARCHIVE'
                              ? `Archive "${pendingDirectoryAction.announcement.title}" and remove it from active student feeds?`
                              : `Permanently delete draft "${pendingDirectoryAction.announcement.title}"?`
                    }
                    warningNote={
                        pendingDirectoryAction.kind === 'PUBLISH'
                            ? 'Once published, announcements cannot be permanently deleted (only edited if revision history is enabled, or archived).'
                            : pendingDirectoryAction.kind === 'ARCHIVE'
                              ? 'Archived announcements become permanently read-only for audit reference.'
                              : 'Only DRAFT announcements can be permanently deleted.'
                    }
                    confirmLabel={
                        pendingDirectoryAction.kind === 'PUBLISH'
                            ? 'Publish Now'
                            : pendingDirectoryAction.kind === 'ARCHIVE'
                              ? 'Archive'
                              : 'Delete Draft'
                    }
                    tone={pendingDirectoryAction.kind === 'DELETE_DRAFT' ? 'danger' : 'warning'}
                    isSubmitting={isSubmitting}
                    onCancel={() => setPendingDirectoryAction(null)}
                    onConfirm={() => void handleConfirmDirectoryAction()}
                />
            )}
        </div>
    );
};
