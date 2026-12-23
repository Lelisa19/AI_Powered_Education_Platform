import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DashboardEmptyState } from '../../../components/Dashboards/DashboardEmptyState';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';
import { AcademicConfirmDialog } from '../../academic/components/AcademicConfirmDialog';
import { CatalogPaginationBar } from '../../programs-courses/components/CatalogBadgesAndPagination';
import { TeacherAssessmentDetailModal } from '../components/TeacherAssessmentDetailModal';
import { TeacherAssessmentFormModal } from '../components/TeacherAssessmentFormModal';
import {
    TeacherAssessmentKindBadge,
    TeacherAssessmentStatusBadge,
    TeacherResultsPublishedBadge,
} from '../components/TeacherPortalBadges';
import {
    type TeacherAssessmentKindFilter,
    type TeacherAssessmentStatusFilter,
    useTeacherAssessments,
} from '../hooks/useTeacherAssessments';
import {
    formatAssessmentContextLabel,
    formatAssessmentKindLabel,
    formatAssessmentOfferingOptionLabel,
    formatAssessmentStatusLabel,
    TEACHER_ASSESSMENT_KINDS,
    TEACHER_ASSESSMENT_STATUSES,
} from '../schemas/teacher-portal-schema';
import type {
    TeacherAssessmentDetailTab,
    TeacherAssessmentSummary,
} from '../types/teacher-portal.types';

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
    value: TeacherAssessmentStatusFilter;
    label: string;
}> = [
    { value: 'ALL', label: 'All Statuses' },
    ...TEACHER_ASSESSMENT_STATUSES.map((status) => ({
        value: status,
        label: formatAssessmentStatusLabel(status),
    })),
];

const KIND_FILTER_OPTIONS: ReadonlyArray<{
    value: TeacherAssessmentKindFilter;
    label: string;
}> = [
    { value: 'ALL', label: 'All Types' },
    ...TEACHER_ASSESSMENT_KINDS.map((kind) => ({
        value: kind,
        label: formatAssessmentKindLabel(kind),
    })),
];

function parseUrlTab(raw: string | null): TeacherAssessmentDetailTab {
    if (raw === 'scorebook') return 'scorebook';
    if (raw === 'history') return 'history';
    return 'overview';
}

export const TeacherAssessmentsPage: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const urlAssessmentId = searchParams.get('assessmentId')?.trim() || null;
    const activeTab = parseUrlTab(searchParams.get('tab'));

    const {
        authOrTenantError,
        isSchoolSessionValid,
        schoolName,
        canReadAssessments,
        canCreateAssessments,
        canUpdateAssessments,
        canDeleteAssessments,
        canGradeAssessments,
        offerings,
        isOfferingsLoading,
        offeringsError,
        isOfferingsBackendUnavailable,
        assessments,
        pagination,
        isLoading,
        error,
        errorKind,
        filters,
        searchInput,
        setSearchInput,
        setStatusFilter,
        setKindFilter,
        setOfferingFilter,
        setPage,
        resetFilters,
        reloadList,
        selectedAssessmentId,
        selectedAssessmentSummary,
        selectedAssessmentDetail,
        isDetailLoading,
        isDetailOwnershipVerified,
        detailError,
        detailErrorKind,
        retryAssessmentDetail,
        applyAssessmentUpdateToCache,
        isSubmitting,
        isVerifyingEdit,
        submitCreateAssessment,
        verifyAssessmentForEdit,
        submitUpdateAssessment,
        submitPublishResults,
        submitDeleteDraftAssessment,
    } = useTeacherAssessments({ selectedAssessmentId: urlAssessmentId });

    const [formModalState, setFormModalState] = useState<{
        mode: 'CREATE' | 'EDIT';
        assessment: TeacherAssessmentSummary | null;
    } | null>(null);

    const [pendingListDeleteAssessment, setPendingListDeleteAssessment] =
        useState<TeacherAssessmentSummary | null>(null);

    const [actionBanner, setActionBanner] = useState<{
        tone: 'success' | 'warning' | 'error';
        message: string;
        retryAssessmentId?: string;
    } | null>(null);

    const updateSearchUrl = (
        nextAssessmentId: string | null,
        nextTab: TeacherAssessmentDetailTab = 'overview'
    ) => {
        const next = new URLSearchParams(searchParams);
        if (nextAssessmentId) {
            next.set('assessmentId', nextAssessmentId);
            next.set('tab', nextTab);
        } else {
            next.delete('assessmentId');
            next.delete('tab');
        }
        setSearchParams(next);
    };

    const handleOpenDetail = (
        assessment: TeacherAssessmentSummary,
        tab: TeacherAssessmentDetailTab
    ) => {
        setActionBanner(null);
        updateSearchUrl(assessment.id, tab);
    };

    const handleOpenCreateModal = () => {
        setActionBanner(null);
        setFormModalState({ mode: 'CREATE', assessment: null });
    };

    const handleRequestEdit = async (assessment: TeacherAssessmentSummary) => {
        setActionBanner(null);
        const verification = await verifyAssessmentForEdit(assessment.id);
        if (!verification.ok || !verification.assessment) {
            setActionBanner({
                tone: verification.errorKind === 'BACKEND_UNAVAILABLE' ? 'warning' : 'error',
                message:
                    verification.errorMessage ??
                    'Assessment ownership could not be verified for editing.',
                retryAssessmentId: assessment.id,
            });
            return;
        }
        if (!verification.assessment.isMetadataEditable) {
            setActionBanner({
                tone: 'warning',
                message:
                    verification.assessment.lockReason ||
                    'This assessment is locked and cannot be edited.',
            });
            return;
        }
        updateSearchUrl(null);
        setFormModalState({ mode: 'EDIT', assessment: verification.assessment });
    };

    const handleConfirmListDelete = async () => {
        if (!pendingListDeleteAssessment) return;
        const target = pendingListDeleteAssessment;
        const result = await submitDeleteDraftAssessment(target.id);
        setPendingListDeleteAssessment(null);
        if (!result.ok) {
            setActionBanner({
                tone: result.isBackendUnavailable ? 'warning' : 'error',
                message: result.errorMessage ?? 'Unable to delete draft assessment.',
            });
            return;
        }
        setActionBanner({
            tone: 'success',
            message: `Draft assessment "${target.title}" deleted successfully.`,
        });
    };

    const hasActiveFilters = Boolean(
        filters.search ||
            filters.status !== 'ALL' ||
            filters.kind !== 'ALL' ||
            filters.offeringId
    );

    if (!isSchoolSessionValid || !canReadAssessments) {
        return (
            <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
                <DashboardPageHeader
                    title="Assessments"
                    subtitle="Teacher Portal • School-Scoped Assessments & Scorebook"
                />
                <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-900"
                >
                    <p className="font-semibold">Access Unavailable</p>
                    <p className="mt-1">
                        {authOrTenantError ?? 'You do not have permission to view Assessments.'}
                    </p>
                </div>
            </div>
        );
    }

    return (
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <DashboardPageHeader
                    title="Assessments"
                    subtitle={`${schoolName ?? 'School Workspace'} • Manage exams, quizzes, result publication, and scorebooks`}
                />
                <div className="flex flex-wrap items-center gap-2">
                    <Link
                        to="/teacher"
                        className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                    >
                        Back to Dashboard
                    </Link>
                    {canCreateAssessments && (
                        <button
                            type="button"
                            onClick={handleOpenCreateModal}
                            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                        >
                            New Assessment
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
            <div className="grid grid-cols-1 gap-3 rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
                <div>
                    <label
                        htmlFor="assessments-search-input"
                        className="block text-xs font-medium text-gray-600"
                    >
                        Search Title
                    </label>
                    <input
                        id="assessments-search-input"
                        type="text"
                        value={searchInput}
                        onChange={(e) => setSearchInput(e.target.value)}
                        placeholder="Search assessments..."
                        className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                </div>

                <div>
                    <label
                        htmlFor="assessments-offering-filter"
                        className="block text-xs font-medium text-gray-600"
                    >
                        Course Offering
                    </label>
                    <select
                        id="assessments-offering-filter"
                        disabled={isOfferingsLoading && offerings.length === 0}
                        value={filters.offeringId}
                        onChange={(e) => setOfferingFilter(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                        <option value="">All Offerings</option>
                        {offerings.map((offering) => (
                            <option key={offering.offeringId} value={offering.offeringId}>
                                {formatAssessmentOfferingOptionLabel(offering)}
                            </option>
                        ))}
                    </select>
                </div>

                <div>
                    <label
                        htmlFor="assessments-kind-filter"
                        className="block text-xs font-medium text-gray-600"
                    >
                        Type
                    </label>
                    <select
                        id="assessments-kind-filter"
                        value={filters.kind}
                        onChange={(e) =>
                            setKindFilter(e.target.value as TeacherAssessmentKindFilter)
                        }
                        className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                        {KIND_FILTER_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                </div>

                <div>
                    <label
                        htmlFor="assessments-status-filter"
                        className="block text-xs font-medium text-gray-600"
                    >
                        Status
                    </label>
                    <select
                        id="assessments-status-filter"
                        value={filters.status}
                        onChange={(e) =>
                            setStatusFilter(e.target.value as TeacherAssessmentStatusFilter)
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

                <div className="flex items-end gap-2">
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
                    <div className="h-24 animate-pulse rounded-lg bg-gray-100" />
                    <div className="h-24 animate-pulse rounded-lg bg-gray-100" />
                    <div className="h-24 animate-pulse rounded-lg bg-gray-100" />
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
                            ? 'Awaiting Backend Assessments Endpoint'
                            : errorKind === 'SECURITY_OR_CONTRACT'
                              ? 'Assessment Data Validation Failed'
                              : 'Unable to Load Assessments'}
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
            ) : assessments.length === 0 ? (
                hasActiveFilters ? (
                    <div className="space-y-4">
                        <DashboardEmptyState
                            title="No assessments match these filters"
                            description="Try clearing or adjusting your search terms, course offering, type, or lifecycle status filters."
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
                            title="No assessments created yet"
                            description="Create a Draft or Published quiz, exam, test, project, or practical for one of your assigned course offerings."
                        />
                        {canCreateAssessments && (
                            <div className="flex justify-center">
                                <button
                                    type="button"
                                    onClick={handleOpenCreateModal}
                                    className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                                >
                                    Create First Assessment
                                </button>
                            </div>
                        )}
                    </div>
                )
            ) : (
                <div className="space-y-4">
                    <div className="space-y-3">
                        {assessments.map((item) => {
                            const contextText = item.scope
                                ? formatAssessmentContextLabel({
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

                            return (
                                <div
                                    key={item.id}
                                    className="flex flex-col justify-between gap-4 rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center"
                                >
                                    <div className="space-y-1.5">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h2 className="text-base font-semibold text-gray-900">
                                                {item.title}
                                            </h2>
                                            <TeacherAssessmentKindBadge kind={item.kind} />
                                            <TeacherAssessmentStatusBadge status={item.status} />
                                            <TeacherResultsPublishedBadge
                                                published={item.resultsPublished}
                                            />
                                        </div>

                                        <p className="text-sm text-gray-700">
                                            {item.courseTitle}
                                            {item.courseCode ? ` (${item.courseCode})` : ''}
                                            {contextText ? ` • ${contextText}` : ''}
                                        </p>

                                        <div className="flex flex-wrap items-center gap-4 text-xs text-gray-500">
                                            <span>Max Score: {item.maxScore}</span>
                                            <span>
                                                Scheduled:{' '}
                                                {item.scheduledDate || 'Not scheduled'}
                                            </span>
                                            {item.participantCount !== undefined && (
                                                <span>
                                                    {item.scoredCount ?? 0}/{item.participantCount}{' '}
                                                    scored
                                                </span>
                                            )}
                                            {item.createdByTeacherName && (
                                                <span>Created by {item.createdByTeacherName}</span>
                                            )}
                                        </div>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => handleOpenDetail(item, 'overview')}
                                            className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                        >
                                            Details
                                        </button>

                                        {canGradeAssessments && (
                                            <button
                                                type="button"
                                                onClick={() => handleOpenDetail(item, 'scorebook')}
                                                className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                                            >
                                                Scorebook
                                            </button>
                                        )}

                                        {canUpdateAssessments && item.isMetadataEditable && (
                                            <button
                                                type="button"
                                                disabled={isVerifyingEdit}
                                                onClick={() => void handleRequestEdit(item)}
                                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                                            >
                                                Edit
                                            </button>
                                        )}

                                        {canDeleteAssessments &&
                                            item.status === 'DRAFT' &&
                                            item.canDelete && (
                                                <button
                                                    type="button"
                                                    disabled={isSubmitting}
                                                    onClick={() =>
                                                        setPendingListDeleteAssessment(item)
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
                        itemLabel="assessments"
                        onPageChange={setPage}
                    />
                </div>
            )}

            {/* Create / Edit Modal */}
            {formModalState && (
                <TeacherAssessmentFormModal
                    mode={formModalState.mode}
                    editingAssessment={formModalState.assessment}
                    offerings={offerings}
                    isOfferingsLoading={isOfferingsLoading}
                    offeringsError={offeringsError}
                    isOfferingsBackendUnavailable={isOfferingsBackendUnavailable}
                    isSubmitting={isSubmitting}
                    onCreateSubmit={submitCreateAssessment}
                    onUpdateSubmit={submitUpdateAssessment}
                    onSuccess={(savedAssessment, message) => {
                        setFormModalState(null);
                        setActionBanner({ tone: 'success', message });
                        updateSearchUrl(savedAssessment.id, 'overview');
                    }}
                    onClose={() => setFormModalState(null)}
                />
            )}

            {/* Deep-Linked Detail / Scorebook / Revision History Modal */}
            {selectedAssessmentId && (
                <TeacherAssessmentDetailModal
                    key={selectedAssessmentId}
                    assessmentId={selectedAssessmentId}
                    activeTab={activeTab}
                    assessmentSummary={selectedAssessmentSummary}
                    assessmentDetail={selectedAssessmentDetail}
                    isDetailLoading={isDetailLoading}
                    isDetailOwnershipVerified={isDetailOwnershipVerified}
                    detailError={detailError}
                    detailErrorKind={detailErrorKind}
                    canUpdateAssessments={canUpdateAssessments}
                    canDeleteAssessments={canDeleteAssessments}
                    canGradeAssessments={canGradeAssessments}
                    isMutatingAssessment={isSubmitting}
                    onChangeTab={(nextTab) => updateSearchUrl(selectedAssessmentId, nextTab)}
                    onRetryDetail={retryAssessmentDetail}
                    onAssessmentUpdated={applyAssessmentUpdateToCache}
                    onRequestEditMetadata={(verifiedAssessment) => {
                        updateSearchUrl(null);
                        setFormModalState({ mode: 'EDIT', assessment: verifiedAssessment });
                    }}
                    onPublishResults={submitPublishResults}
                    onDeleteDraft={submitDeleteDraftAssessment}
                    onDeleted={(message) => {
                        updateSearchUrl(null);
                        setActionBanner({ tone: 'success', message });
                    }}
                    onClose={() => updateSearchUrl(null)}
                />
            )}

            {/* Standalone Draft Delete Confirmation (Directory Row Action) */}
            {pendingListDeleteAssessment && (
                <AcademicConfirmDialog
                    title="Delete Draft Assessment"
                    message={`Are you sure you want to permanently delete "${pendingListDeleteAssessment.title}"?`}
                    warningNote="Only DRAFT assessments can be deleted. Published, closed, or scored assessments are preserved."
                    confirmLabel="Delete Draft"
                    tone="danger"
                    isSubmitting={isSubmitting}
                    onCancel={() => setPendingListDeleteAssessment(null)}
                    onConfirm={() => void handleConfirmListDelete()}
                />
            )}
        </div>
    );
};
