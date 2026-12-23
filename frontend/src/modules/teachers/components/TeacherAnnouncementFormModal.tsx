import React, { useState } from 'react';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import type { AnnouncementSubmitResult } from '../hooks/useTeacherAnnouncements';
import {
    createEmptyAnnouncementFormValues,
    formatAnnouncementContextLabel,
    formatAnnouncementOfferingOptionLabel,
    isAcademicPeriodOpenForInstruction,
    TEACHER_PORTAL_LIMITS,
    toAnnouncementFormValues,
    validateAnnouncementCreateForm,
    validateAnnouncementUpdateForm,
} from '../schemas/teacher-portal-schema';
import type {
    CreateTeacherAnnouncementRequest,
    TeacherAnnouncementFieldErrors,
    TeacherAnnouncementFormValues,
    TeacherAnnouncementOfferingSummary,
    TeacherAnnouncementSummary,
    UpdateTeacherAnnouncementRequest,
} from '../types/teacher-portal.types';

interface TeacherAnnouncementFormModalProps {
    mode: 'CREATE' | 'EDIT';
    editingAnnouncement: TeacherAnnouncementSummary | null;
    offerings: readonly TeacherAnnouncementOfferingSummary[];
    isOfferingsLoading: boolean;
    offeringsError: string | null;
    isOfferingsBackendUnavailable: boolean;
    canCreate: boolean;
    canPublish: boolean;
    isSubmitting: boolean;
    onCreateSubmit: (
        payload: CreateTeacherAnnouncementRequest
    ) => Promise<AnnouncementSubmitResult>;
    onUpdateSubmit: (
        announcementId: string,
        payload: UpdateTeacherAnnouncementRequest
    ) => Promise<AnnouncementSubmitResult>;
    onSuccess: (announcement: TeacherAnnouncementSummary, message: string) => void;
    onClose: () => void;
}

export const TeacherAnnouncementFormModal: React.FC<TeacherAnnouncementFormModalProps> = ({
    mode,
    editingAnnouncement,
    offerings,
    isOfferingsLoading,
    offeringsError,
    isOfferingsBackendUnavailable,
    canCreate,
    canPublish,
    isSubmitting,
    onCreateSubmit,
    onUpdateSubmit,
    onSuccess,
    onClose,
}) => {
    const isEditMode = mode === 'EDIT' && editingAnnouncement !== null;

    const [values, setValues] = useState<TeacherAnnouncementFormValues>(() =>
        isEditMode && editingAnnouncement
            ? toAnnouncementFormValues(editingAnnouncement)
            : createEmptyAnnouncementFormValues(
                  offerings.length === 1 ? offerings[0].offeringId : ''
              )
    );
    const [fieldErrors, setFieldErrors] = useState<TeacherAnnouncementFieldErrors>({});
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [isBackendUnavailableError, setIsBackendUnavailableError] = useState(false);

    const selectedOffering =
        offerings.find((item) => item.offeringId === values.offeringId) ?? null;

    const isSelectedOfferingLocked = selectedOffering
        ? Boolean(selectedOffering.isPeriodLocked) ||
          !isAcademicPeriodOpenForInstruction(
              selectedOffering.academicYearStatus,
              selectedOffering.termStatus
          )
        : false;

    const isPublishedWithoutRevisionSupport = Boolean(
        isEditMode &&
            editingAnnouncement &&
            editingAnnouncement.status === 'PUBLISHED' &&
            !editingAnnouncement.supportsRevisionHistory
    );

    const isEditLocked = isEditMode && editingAnnouncement
        ? !editingAnnouncement.isEditable ||
          editingAnnouncement.status === 'ARCHIVED' ||
          isPublishedWithoutRevisionSupport
        : false;

    const isCreateBlockedByOfferings =
        !isEditMode &&
        (isOfferingsBackendUnavailable ||
            (!isOfferingsLoading && !offeringsError && offerings.length === 0));

    const handleFieldChange = <K extends keyof TeacherAnnouncementFormValues>(
        field: K,
        nextValue: TeacherAnnouncementFormValues[K]
    ) => {
        setSubmitError(null);
        setIsBackendUnavailableError(false);
        setValues((prev) => ({ ...prev, [field]: nextValue }));
        setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
    };

    const handleCreateAction = async (publishImmediately: boolean) => {
        setSubmitError(null);
        setIsBackendUnavailableError(false);

        const validation = validateAnnouncementCreateForm(values, {
            selectedOffering,
            publishImmediately,
            canCreate,
            canPublish,
        });
        if (!validation.valid) {
            setFieldErrors(validation.errors);
            if (validation.generalError) {
                setSubmitError(validation.generalError);
            }
            return;
        }

        const result = await onCreateSubmit(validation.payload);
        if (!result.ok || !result.announcement) {
            if (result.fieldErrors) setFieldErrors(result.fieldErrors);
            setIsBackendUnavailableError(Boolean(result.isBackendUnavailable));
            setSubmitError(result.errorMessage ?? 'Unable to create announcement.');
            return;
        }

        onSuccess(
            result.announcement,
            publishImmediately
                ? 'Course announcement created and published.'
                : 'Course announcement saved as draft.'
        );
    };

    const handleEditSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        setSubmitError(null);
        setIsBackendUnavailableError(false);

        if (!isEditMode || !editingAnnouncement) {
            await handleCreateAction(false);
            return;
        }

        if (isEditLocked) {
            setSubmitError(
                editingAnnouncement.lockReason ||
                    'This announcement cannot be edited in its current state.'
            );
            return;
        }

        const validation = validateAnnouncementUpdateForm(values, editingAnnouncement);
        if (!validation.valid) {
            setFieldErrors(validation.errors);
            if (validation.generalError) {
                setSubmitError(validation.generalError);
            }
            return;
        }

        const result = await onUpdateSubmit(editingAnnouncement.id, validation.payload);
        if (!result.ok || !result.announcement) {
            if (result.fieldErrors) setFieldErrors(result.fieldErrors);
            setIsBackendUnavailableError(Boolean(result.isBackendUnavailable));
            setSubmitError(result.errorMessage ?? 'Unable to save announcement changes.');
            return;
        }

        onSuccess(result.announcement, 'Course announcement updated successfully.');
    };

    return (
        <AcademicModalShell
            title={isEditMode ? 'Edit Course Announcement' : 'New Course Announcement'}
            subtitle={
                isEditMode && editingAnnouncement
                    ? `${editingAnnouncement.courseTitle}${
                          editingAnnouncement.courseCode
                              ? ` (${editingAnnouncement.courseCode})`
                              : ''
                      }`
                    : 'Compose a plain-text course announcement scoped strictly to one authorized teaching offering.'
            }
            isSubmitting={isSubmitting}
            onClose={onClose}
            maxWidthClass="max-w-2xl"
        >
            <form onSubmit={(e) => void handleEditSubmit(e)} className="space-y-4">
                {isEditLocked && editingAnnouncement && (
                    <div
                        role="alert"
                        className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
                    >
                        <p className="font-semibold">Announcement Locked</p>
                        <p className="mt-1">
                            {isPublishedWithoutRevisionSupport
                                ? 'Published announcement editing requires confirmed backend revision history.'
                                : editingAnnouncement.lockReason ||
                                  'This announcement cannot be edited in its current lifecycle state or academic period.'}
                        </p>
                    </div>
                )}

                {isEditMode &&
                    editingAnnouncement &&
                    editingAnnouncement.status === 'PUBLISHED' &&
                    !isEditLocked && (
                        <div className="rounded-md border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900">
                            Editing a published announcement preserves the original creator and{' '}
                            <span className="font-semibold">published</span> timestamp, records an
                            immutable backend revision, and displays an{' '}
                            <span className="font-semibold">Edited</span> indicator.
                        </div>
                    )}

                {!isEditMode && isOfferingsBackendUnavailable && (
                    <div
                        role="alert"
                        className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
                    >
                        <p className="font-semibold">Awaiting Announcement Offerings Endpoint</p>
                        <p className="mt-1">
                            {offeringsError ||
                                'GET /lms/announcements/offerings is awaiting backend implementation.'}
                        </p>
                    </div>
                )}

                {!isEditMode && !isOfferingsBackendUnavailable && offeringsError && (
                    <div
                        role="alert"
                        className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800"
                    >
                        {offeringsError}
                    </div>
                )}

                {!isEditMode &&
                    !isOfferingsLoading &&
                    !offeringsError &&
                    offerings.length === 0 && (
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                            No authorized course offerings are available for your Teacher account.
                        </div>
                    )}

                {/* Offering Context (Read-only in Edit Mode) */}
                {isEditMode && editingAnnouncement ? (
                    <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700">
                        <p className="font-semibold text-gray-900">
                            Target Course Offering (Immutable after creation)
                        </p>
                        <p className="mt-1">
                            {editingAnnouncement.courseTitle}
                            {editingAnnouncement.courseCode
                                ? ` (${editingAnnouncement.courseCode})`
                                : ''}
                        </p>
                        <p className="mt-0.5 text-gray-600">
                            {editingAnnouncement.scope
                                ? formatAnnouncementContextLabel({
                                      scope: editingAnnouncement.scope,
                                      programName: editingAnnouncement.programName,
                                      academicClassName: editingAnnouncement.academicClassName,
                                      sectionName: editingAnnouncement.sectionName,
                                      academicYearName: editingAnnouncement.academicYearName,
                                      termName: editingAnnouncement.termName,
                                  })
                                : [
                                      editingAnnouncement.academicYearName,
                                      editingAnnouncement.termName,
                                  ]
                                      .filter(Boolean)
                                      .join(' • ') ||
                                  `Offering ID: ${editingAnnouncement.offeringId}`}
                        </p>
                    </div>
                ) : (
                    <div>
                        <label
                            htmlFor="announcement-offering-select"
                            className="block text-sm font-medium text-gray-800"
                        >
                            Target Course Offering <span className="text-red-600">*</span>
                        </label>
                        <select
                            id="announcement-offering-select"
                            disabled={
                                isSubmitting || isOfferingsLoading || isCreateBlockedByOfferings
                            }
                            value={values.offeringId}
                            onChange={(e) => handleFieldChange('offeringId', e.target.value)}
                            className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                        >
                            <option value="">
                                {isOfferingsLoading
                                    ? 'Loading authorized offerings...'
                                    : 'Select one of your authorized offerings'}
                            </option>
                            {offerings.map((offering) => (
                                <option key={offering.offeringId} value={offering.offeringId}>
                                    {formatAnnouncementOfferingOptionLabel(offering)}
                                </option>
                            ))}
                        </select>
                        {fieldErrors.offeringId && (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.offeringId}</p>
                        )}
                        {selectedOffering && (
                            <p className="mt-1 text-xs text-gray-500">
                                Academic Period:{' '}
                                {[selectedOffering.academicYearName, selectedOffering.termName]
                                    .filter(Boolean)
                                    .join(' / ') || 'Derived from offering'}
                            </p>
                        )}
                        {isSelectedOfferingLocked && selectedOffering && (
                            <p className="mt-1 text-xs font-medium text-amber-700">
                                {selectedOffering.lockReason ||
                                    'This offering belongs to a completed or archived academic period.'}
                            </p>
                        )}
                    </div>
                )}

                {/* Title */}
                <div>
                    <label
                        htmlFor="announcement-title-input"
                        className="block text-sm font-medium text-gray-800"
                    >
                        Announcement Title <span className="text-red-600">*</span>
                    </label>
                    <input
                        id="announcement-title-input"
                        type="text"
                        maxLength={TEACHER_PORTAL_LIMITS.TITLE_MAX}
                        disabled={isSubmitting || isEditLocked}
                        value={values.title}
                        onChange={(e) => handleFieldChange('title', e.target.value)}
                        placeholder="e.g. Week 5 Lab Schedule Adjustment"
                        className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                    />
                    <div className="mt-1 flex items-center justify-between text-xs">
                        {fieldErrors.title ? (
                            <span className="text-red-600">{fieldErrors.title}</span>
                        ) : (
                            <span className="text-gray-500">
                                Plain text ({TEACHER_PORTAL_LIMITS.TITLE_MIN}–
                                {TEACHER_PORTAL_LIMITS.TITLE_MAX} characters).
                            </span>
                        )}
                        <span className="text-gray-400">
                            {values.title.trim().length}/{TEACHER_PORTAL_LIMITS.TITLE_MAX}
                        </span>
                    </div>
                </div>

                {/* Plain-text Body */}
                <div>
                    <label
                        htmlFor="announcement-body-input"
                        className="block text-sm font-medium text-gray-800"
                    >
                        Message Body <span className="text-red-600">*</span>
                    </label>
                    <textarea
                        id="announcement-body-input"
                        rows={7}
                        maxLength={TEACHER_PORTAL_LIMITS.ANNOUNCEMENT_BODY_MAX}
                        disabled={isSubmitting || isEditLocked}
                        value={values.body}
                        onChange={(e) => handleFieldChange('body', e.target.value)}
                        placeholder="Write clear plain-text instructions or notice updates for students in this offering..."
                        className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                    />
                    <div className="mt-1 flex items-center justify-between text-xs">
                        {fieldErrors.body ? (
                            <span className="text-red-600">{fieldErrors.body}</span>
                        ) : (
                            <span className="text-gray-500">
                                Plain text only (up to {TEACHER_PORTAL_LIMITS.ANNOUNCEMENT_BODY_MAX}{' '}
                                characters). No HTML or scripts.
                            </span>
                        )}
                        <span className="text-gray-400">
                            {values.body.trim().length}/
                            {TEACHER_PORTAL_LIMITS.ANNOUNCEMENT_BODY_MAX}
                        </span>
                    </div>
                </div>

                {submitError && (
                    <div
                        role="alert"
                        className={`rounded-md border p-3 text-xs ${
                            isBackendUnavailableError
                                ? 'border-amber-300 bg-amber-50 text-amber-900'
                                : 'border-red-200 bg-red-50 text-red-800'
                        }`}
                    >
                        <p className="font-semibold">
                            {isBackendUnavailableError
                                ? 'Backend Announcements Endpoint Unavailable'
                                : 'Unable to Save Announcement'}
                        </p>
                        <p className="mt-1">{submitError}</p>
                    </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-200 pt-4">
                    <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={onClose}
                        className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                        Cancel
                    </button>

                    {isEditMode ? (
                        <button
                            type="submit"
                            disabled={isSubmitting || isEditLocked}
                            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {isSubmitting ? 'Saving...' : 'Save Changes'}
                        </button>
                    ) : (
                        <>
                            {canCreate && (
                                <button
                                    type="button"
                                    disabled={
                                        isSubmitting ||
                                        isCreateBlockedByOfferings ||
                                        isSelectedOfferingLocked
                                    }
                                    onClick={() => void handleCreateAction(false)}
                                    className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    {isSubmitting ? 'Saving...' : 'Save as Draft'}
                                </button>
                            )}
                            {canCreate && canPublish && (
                                <button
                                    type="button"
                                    disabled={
                                        isSubmitting ||
                                        isCreateBlockedByOfferings ||
                                        isSelectedOfferingLocked
                                    }
                                    onClick={() => void handleCreateAction(true)}
                                    className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    {isSubmitting ? 'Publishing...' : 'Create & Publish'}
                                </button>
                            )}
                        </>
                    )}
                </div>
            </form>
        </AcademicModalShell>
    );
};
