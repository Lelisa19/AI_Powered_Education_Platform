import React, { useState } from 'react';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import type { AssessmentSubmitResult } from '../hooks/useTeacherAssessments';
import {
    createEmptyAssessmentFormValues,
    formatAssessmentContextLabel,
    formatAssessmentKindLabel,
    formatAssessmentOfferingOptionLabel,
    formatAssessmentStatusLabel,
    isAcademicPeriodOpenForInstruction,
    TEACHER_ASSESSMENT_CREATE_STATUSES,
    TEACHER_ASSESSMENT_KINDS,
    TEACHER_ASSESSMENT_STATUSES,
    TEACHER_PORTAL_LIMITS,
    toAssessmentFormValues,
    validateAssessmentCreateForm,
    validateAssessmentUpdateForm,
} from '../schemas/teacher-portal-schema';
import type {
    CreateTeacherAssessmentRequest,
    TeacherAssessmentFieldErrors,
    TeacherAssessmentFormValues,
    TeacherAssessmentKind,
    TeacherAssessmentOfferingSummary,
    TeacherAssessmentStatus,
    TeacherAssessmentSummary,
    UpdateTeacherAssessmentRequest,
} from '../types/teacher-portal.types';

interface TeacherAssessmentFormModalProps {
    mode: 'CREATE' | 'EDIT';
    editingAssessment: TeacherAssessmentSummary | null;
    offerings: readonly TeacherAssessmentOfferingSummary[];
    isOfferingsLoading: boolean;
    offeringsError: string | null;
    isOfferingsBackendUnavailable: boolean;
    isSubmitting: boolean;
    onCreateSubmit: (
        payload: CreateTeacherAssessmentRequest
    ) => Promise<AssessmentSubmitResult>;
    onUpdateSubmit: (
        assessmentId: string,
        payload: UpdateTeacherAssessmentRequest
    ) => Promise<AssessmentSubmitResult>;
    onSuccess: (assessment: TeacherAssessmentSummary, message: string) => void;
    onClose: () => void;
}

export const TeacherAssessmentFormModal: React.FC<TeacherAssessmentFormModalProps> = ({
    mode,
    editingAssessment,
    offerings,
    isOfferingsLoading,
    offeringsError,
    isOfferingsBackendUnavailable,
    isSubmitting,
    onCreateSubmit,
    onUpdateSubmit,
    onSuccess,
    onClose,
}) => {
    const isEditMode = mode === 'EDIT' && editingAssessment !== null;

    const [values, setValues] = useState<TeacherAssessmentFormValues>(() =>
        isEditMode && editingAssessment
            ? toAssessmentFormValues(editingAssessment)
            : createEmptyAssessmentFormValues(
                  offerings.length === 1 ? offerings[0].offeringId : ''
              )
    );
    const [fieldErrors, setFieldErrors] = useState<TeacherAssessmentFieldErrors>({});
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

    const isEditReadOnlyLocked = isEditMode && editingAssessment
        ? !editingAssessment.isMetadataEditable
        : false;

    const isCreateBlockedByOfferings =
        !isEditMode &&
        (isOfferingsBackendUnavailable ||
            (!isOfferingsLoading && !offeringsError && offerings.length === 0));

    const availableStatuses: readonly TeacherAssessmentStatus[] = isEditMode
        ? TEACHER_ASSESSMENT_STATUSES
        : TEACHER_ASSESSMENT_CREATE_STATUSES;

    const handleFieldChange = <K extends keyof TeacherAssessmentFormValues>(
        field: K,
        nextValue: TeacherAssessmentFormValues[K]
    ) => {
        setSubmitError(null);
        setIsBackendUnavailableError(false);
        setValues((prev) => ({ ...prev, [field]: nextValue }));
        setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
    };

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        setSubmitError(null);
        setIsBackendUnavailableError(false);

        if (isEditMode && editingAssessment) {
            if (!editingAssessment.isMetadataEditable) {
                setSubmitError(
                    editingAssessment.lockReason ||
                        'This assessment is locked and cannot be edited.'
                );
                return;
            }

            const validation = validateAssessmentUpdateForm(values, editingAssessment);
            if (!validation.valid) {
                setFieldErrors(validation.errors);
                if (validation.generalError) {
                    setSubmitError(validation.generalError);
                }
                return;
            }

            const result = await onUpdateSubmit(editingAssessment.id, validation.payload);
            if (!result.ok || !result.assessment) {
                if (result.fieldErrors) setFieldErrors(result.fieldErrors);
                setIsBackendUnavailableError(Boolean(result.isBackendUnavailable));
                setSubmitError(result.errorMessage ?? 'Unable to save assessment updates.');
                return;
            }

            onSuccess(result.assessment, 'Assessment updated successfully.');
            return;
        }

        const validation = validateAssessmentCreateForm(values, {
            selectedOffering,
        });
        if (!validation.valid) {
            setFieldErrors(validation.errors);
            return;
        }

        const result = await onCreateSubmit(validation.payload);
        if (!result.ok || !result.assessment) {
            if (result.fieldErrors) setFieldErrors(result.fieldErrors);
            setIsBackendUnavailableError(Boolean(result.isBackendUnavailable));
            setSubmitError(result.errorMessage ?? 'Unable to create assessment.');
            return;
        }

        onSuccess(result.assessment, 'Assessment created successfully.');
    };

    return (
        <AcademicModalShell
            title={isEditMode ? 'Edit Assessment' : 'Create Assessment'}
            subtitle={
                isEditMode && editingAssessment
                    ? `${editingAssessment.courseTitle}${
                          editingAssessment.courseCode ? ` (${editingAssessment.courseCode})` : ''
                      }`
                    : 'Bind an exam, quiz, test, project, or practical to one of your authorized course offerings.'
            }
            isSubmitting={isSubmitting}
            onClose={onClose}
            maxWidthClass="max-w-2xl"
        >
            <form onSubmit={handleSubmit} className="space-y-4">
                {isEditReadOnlyLocked && editingAssessment && (
                    <div
                        role="alert"
                        className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
                    >
                        <p className="font-semibold">Metadata Locked</p>
                        <p className="mt-1">
                            {editingAssessment.lockReason ||
                                'Assessment metadata cannot be modified in its current status or academic period.'}
                        </p>
                    </div>
                )}

                {!isEditMode && isOfferingsBackendUnavailable && (
                    <div
                        role="alert"
                        className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
                    >
                        <p className="font-semibold">Awaiting Assessment Offerings Endpoint</p>
                        <p className="mt-1">
                            {offeringsError ||
                                'GET /lms/assessments/offerings is not yet available on the backend.'}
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
                            No authorized course offerings are assigned to your Teacher account for
                            creating assessments.
                        </div>
                    )}

                {/* Offering Selection / Inherited Academic Context */}
                {isEditMode && editingAssessment ? (
                    <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700">
                        <p className="font-semibold text-gray-900">
                            Course Offering (Immutable after creation)
                        </p>
                        <p className="mt-1">
                            {editingAssessment.courseTitle}
                            {editingAssessment.courseCode
                                ? ` (${editingAssessment.courseCode})`
                                : ''}
                        </p>
                        <p className="mt-0.5 text-gray-600">
                            {editingAssessment.scope
                                ? formatAssessmentContextLabel({
                                      scope: editingAssessment.scope,
                                      programName: editingAssessment.programName,
                                      academicClassName: editingAssessment.academicClassName,
                                      sectionName: editingAssessment.sectionName,
                                      academicYearName: editingAssessment.academicYearName,
                                      termName: editingAssessment.termName,
                                  })
                                : [
                                      editingAssessment.academicYearName,
                                      editingAssessment.termName,
                                  ]
                                      .filter(Boolean)
                                      .join(' • ') || `Offering ID: ${editingAssessment.offeringId}`}
                        </p>
                    </div>
                ) : (
                    <div>
                        <label
                            htmlFor="assessment-offering-select"
                            className="block text-sm font-medium text-gray-800"
                        >
                            Course Offering <span className="text-red-600">*</span>
                        </label>
                        <select
                            id="assessment-offering-select"
                            disabled={
                                isSubmitting ||
                                isOfferingsLoading ||
                                isCreateBlockedByOfferings
                            }
                            value={values.offeringId}
                            onChange={(e) => handleFieldChange('offeringId', e.target.value)}
                            className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                        >
                            <option value="">
                                {isOfferingsLoading
                                    ? 'Loading authorized offerings...'
                                    : 'Select an authorized course offering'}
                            </option>
                            {offerings.map((offering) => (
                                <option key={offering.offeringId} value={offering.offeringId}>
                                    {formatAssessmentOfferingOptionLabel(offering)}
                                </option>
                            ))}
                        </select>
                        {fieldErrors.offeringId && (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.offeringId}</p>
                        )}
                        {selectedOffering && (
                            <p className="mt-1 text-xs text-gray-500">
                                Academic Year &amp; Term inherit from offering:{' '}
                                {[selectedOffering.academicYearName, selectedOffering.termName]
                                    .filter(Boolean)
                                    .join(' / ') || 'Period derived on save'}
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
                        htmlFor="assessment-title-input"
                        className="block text-sm font-medium text-gray-800"
                    >
                        Assessment Title <span className="text-red-600">*</span>
                    </label>
                    <input
                        id="assessment-title-input"
                        type="text"
                        maxLength={TEACHER_PORTAL_LIMITS.TITLE_MAX}
                        disabled={isSubmitting || isEditReadOnlyLocked}
                        value={values.title}
                        onChange={(e) => handleFieldChange('title', e.target.value)}
                        placeholder="e.g. Midterm Written Examination"
                        className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                    />
                    {fieldErrors.title && (
                        <p className="mt-1 text-xs text-red-600">{fieldErrors.title}</p>
                    )}
                </div>

                {/* Kind, Max Score, Scheduled Date, Lifecycle Status */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                        <label
                            htmlFor="assessment-kind-select"
                            className="block text-sm font-medium text-gray-800"
                        >
                            Assessment Type <span className="text-red-600">*</span>
                        </label>
                        <select
                            id="assessment-kind-select"
                            disabled={isSubmitting || isEditReadOnlyLocked}
                            value={values.kind}
                            onChange={(e) =>
                                handleFieldChange('kind', e.target.value as TeacherAssessmentKind)
                            }
                            className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                        >
                            {TEACHER_ASSESSMENT_KINDS.map((kind) => (
                                <option key={kind} value={kind}>
                                    {formatAssessmentKindLabel(kind)}
                                </option>
                            ))}
                        </select>
                        {fieldErrors.kind && (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.kind}</p>
                        )}
                    </div>

                    <div>
                        <label
                            htmlFor="assessment-maxscore-input"
                            className="block text-sm font-medium text-gray-800"
                        >
                            Maximum Score <span className="text-red-600">*</span>
                        </label>
                        <input
                            id="assessment-maxscore-input"
                            type="text"
                            inputMode="decimal"
                            disabled={isSubmitting || isEditReadOnlyLocked}
                            value={values.maxScoreInput}
                            onChange={(e) => handleFieldChange('maxScoreInput', e.target.value)}
                            placeholder="100"
                            className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                        />
                        {fieldErrors.maxScoreInput ? (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.maxScoreInput}</p>
                        ) : (
                            <p className="mt-1 text-xs text-gray-500">
                                Positive number up to {TEACHER_PORTAL_LIMITS.SCORE_MAX} (max 2
                                decimals).
                            </p>
                        )}
                    </div>

                    <div>
                        <label
                            htmlFor="assessment-date-input"
                            className="block text-sm font-medium text-gray-800"
                        >
                            Scheduled Date
                        </label>
                        <input
                            id="assessment-date-input"
                            type="date"
                            disabled={isSubmitting || isEditReadOnlyLocked}
                            value={values.scheduledDate}
                            onChange={(e) => handleFieldChange('scheduledDate', e.target.value)}
                            className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                        />
                        {fieldErrors.scheduledDate && (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.scheduledDate}</p>
                        )}
                    </div>

                    <div>
                        <label
                            htmlFor="assessment-status-select"
                            className="block text-sm font-medium text-gray-800"
                        >
                            Lifecycle Status <span className="text-red-600">*</span>
                        </label>
                        <select
                            id="assessment-status-select"
                            disabled={isSubmitting || isEditReadOnlyLocked}
                            value={values.status}
                            onChange={(e) =>
                                handleFieldChange(
                                    'status',
                                    e.target.value as TeacherAssessmentStatus
                                )
                            }
                            className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                        >
                            {availableStatuses.map((status) => (
                                <option key={status} value={status}>
                                    {formatAssessmentStatusLabel(status)}
                                </option>
                            ))}
                        </select>
                        {fieldErrors.status && (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.status}</p>
                        )}
                    </div>
                </div>

                {isEditMode &&
                    (values.status === 'CLOSED' || values.status === 'CANCELLED') &&
                    values.status !== editingAssessment?.status && (
                        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                            Transitioning this assessment to{' '}
                            <span className="font-semibold">
                                {formatAssessmentStatusLabel(values.status)}
                            </span>{' '}
                            will freeze ordinary scorebook entry.
                        </div>
                    )}

                {/* Description */}
                <div>
                    <label
                        htmlFor="assessment-description-input"
                        className="block text-sm font-medium text-gray-800"
                    >
                        Description / Notes
                    </label>
                    <textarea
                        id="assessment-description-input"
                        rows={3}
                        maxLength={TEACHER_PORTAL_LIMITS.DESCRIPTION_MAX}
                        disabled={isSubmitting || isEditReadOnlyLocked}
                        value={values.description}
                        onChange={(e) => handleFieldChange('description', e.target.value)}
                        placeholder="Optional scope notes or assessment instructions for this class..."
                        className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                    />
                    {fieldErrors.description && (
                        <p className="mt-1 text-xs text-red-600">{fieldErrors.description}</p>
                    )}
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
                                ? 'Backend Assessments Endpoint Unavailable'
                                : 'Unable to Save Assessment'}
                        </p>
                        <p className="mt-1">{submitError}</p>
                    </div>
                )}

                <div className="flex items-center justify-end gap-3 border-t border-gray-200 pt-4">
                    <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={onClose}
                        className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={
                            isSubmitting ||
                            isEditReadOnlyLocked ||
                            (!isEditMode && (isCreateBlockedByOfferings || isSelectedOfferingLocked))
                        }
                        className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {isSubmitting
                            ? isEditMode
                                ? 'Saving...'
                                : 'Creating...'
                            : isEditMode
                              ? 'Save Changes'
                              : 'Create Assessment'}
                    </button>
                </div>
            </form>
        </AcademicModalShell>
    );
};
