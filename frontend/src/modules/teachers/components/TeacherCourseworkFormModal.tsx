import React, { useState } from 'react';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import type { CourseworkSubmitResult } from '../hooks/useTeacherAssignments';
import {
    createEmptyCourseworkFormValues,
    formatTeacherAssignmentContextLabel,
    isAcademicPeriodOpenForInstruction,
    TEACHER_COURSEWORK_STATUSES,
    TEACHER_PORTAL_LIMITS,
    toCourseworkFormValues,
    validateCourseworkCreateForm,
    validateCourseworkUpdateForm,
} from '../schemas/teacher-portal-schema';
import type {
    CreateTeacherCourseworkAssignmentRequest,
    TeacherAssignedCourseRecord,
    TeacherCourseworkAssignmentSummary,
    TeacherCourseworkFieldErrors,
    TeacherCourseworkFormValues,
    UpdateTeacherCourseworkAssignmentRequest,
} from '../types/teacher-portal.types';

interface TeacherCourseworkFormModalProps {
    mode: 'CREATE' | 'EDIT';
    editingAssignment: TeacherCourseworkAssignmentSummary | null;
    teachingAssignments: readonly TeacherAssignedCourseRecord[];
    canReadCourses: boolean;
    isTeachingAssignmentsLoading: boolean;
    teachingAssignmentsError: string | null;
    isTeachingAssignmentsBackendUnavailable: boolean;
    isSubmitting: boolean;
    onCreateSubmit: (
        payload: CreateTeacherCourseworkAssignmentRequest
    ) => Promise<CourseworkSubmitResult>;
    onUpdateSubmit: (
        assignmentId: string,
        payload: UpdateTeacherCourseworkAssignmentRequest
    ) => Promise<CourseworkSubmitResult>;
    onSuccess: (assignment: TeacherCourseworkAssignmentSummary, message: string) => void;
    onClose: () => void;
}

export const TeacherCourseworkFormModal: React.FC<TeacherCourseworkFormModalProps> = ({
    mode,
    editingAssignment,
    teachingAssignments,
    canReadCourses,
    isTeachingAssignmentsLoading,
    teachingAssignmentsError,
    isTeachingAssignmentsBackendUnavailable,
    isSubmitting,
    onCreateSubmit,
    onUpdateSubmit,
    onSuccess,
    onClose,
}) => {
    const isEditMode = mode === 'EDIT' && editingAssignment !== null;

    const [values, setValues] = useState<TeacherCourseworkFormValues>(() =>
        isEditMode && editingAssignment
            ? toCourseworkFormValues(editingAssignment)
            : createEmptyCourseworkFormValues(
                  teachingAssignments.length === 1 ? teachingAssignments[0].id : ''
              )
    );
    const [fieldErrors, setFieldErrors] = useState<TeacherCourseworkFieldErrors>({});
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [isBackendUnavailableError, setIsBackendUnavailableError] = useState<boolean>(false);

    const selectedTeachingAssignment =
        teachingAssignments.find((item) => item.id === values.teacherAssignmentId) ?? null;

    const isSelectedPeriodClosed = selectedTeachingAssignment
        ? !isAcademicPeriodOpenForInstruction(
              selectedTeachingAssignment.academicYearStatus,
              selectedTeachingAssignment.termStatus
          )
        : false;

    const handleFieldChange = <K extends keyof TeacherCourseworkFormValues>(
        field: K,
        nextValue: TeacherCourseworkFormValues[K]
    ) => {
        setSubmitError(null);
        setIsBackendUnavailableError(false);
        setValues((prev) => ({ ...prev, [field]: nextValue }));
        setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
    };

    const isCreateBlockedByMissingCourses =
        !isEditMode &&
        (!canReadCourses ||
            isTeachingAssignmentsBackendUnavailable ||
            (!isTeachingAssignmentsLoading &&
                !teachingAssignmentsError &&
                teachingAssignments.length === 0));

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (isSubmitting || isCreateBlockedByMissingCourses) return;

        setSubmitError(null);
        setIsBackendUnavailableError(false);

        if (isEditMode && editingAssignment) {
            const validation = validateCourseworkUpdateForm(values);
            if (!validation.valid) {
                setFieldErrors(validation.errors);
                return;
            }

            setFieldErrors({});
            const result = await onUpdateSubmit(editingAssignment.id, validation.payload);
            if (result.ok && result.assignment) {
                onSuccess(
                    result.assignment,
                    `Assignment "${result.assignment.title}" updated successfully.`
                );
                return;
            }

            if (result.fieldErrors) {
                setFieldErrors(result.fieldErrors);
            }
            setIsBackendUnavailableError(Boolean(result.isBackendUnavailable));
            setSubmitError(result.errorMessage ?? 'Unable to save assignment changes.');
            return;
        }

        const validation = validateCourseworkCreateForm(values);
        if (!validation.valid) {
            setFieldErrors(validation.errors);
            return;
        }

        setFieldErrors({});
        const result = await onCreateSubmit(validation.payload);
        if (result.ok && result.assignment) {
            onSuccess(
                result.assignment,
                `Assignment "${result.assignment.title}" created successfully.`
            );
            return;
        }

        if (result.fieldErrors) {
            setFieldErrors(result.fieldErrors);
        }
        setIsBackendUnavailableError(Boolean(result.isBackendUnavailable));
        setSubmitError(result.errorMessage ?? 'Unable to create assignment.');
    };

    const statusOptions = isEditMode
        ? TEACHER_COURSEWORK_STATUSES
        : (['DRAFT', 'PUBLISHED'] as const);

    return (
        <AcademicModalShell
            title={isEditMode ? 'Edit Coursework Assignment' : 'Create Coursework Assignment'}
            subtitle={
                isEditMode && editingAssignment
                    ? `Course: ${editingAssignment.courseTitle}`
                    : 'Assign coursework to one of your verified teaching assignments.'
            }
            isSubmitting={isSubmitting}
            onClose={onClose}
            maxWidthClass="max-w-xl"
        >
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                {/* Target Teaching Assignment Selector (Create) vs Read-Only Scope Banner (Edit) */}
                {isEditMode && editingAssignment ? (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                        <p className="font-semibold text-slate-900">
                            Assigned Class / Course Scope (Locked)
                        </p>
                        <p className="mt-1 text-slate-700">
                            {editingAssignment.courseTitle} &bull; Teaching Assignment ID:{' '}
                            <code className="font-mono text-[11px] text-slate-600">
                                {editingAssignment.teacherAssignmentId}
                            </code>
                        </p>
                        <p className="mt-1 text-[11px] text-slate-500">
                            Tenant, instructor ownership, and course scope remain fixed when
                            editing an existing assignment.
                        </p>
                    </div>
                ) : !canReadCourses ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                        <p className="font-semibold text-amber-800">
                            Course Scope Access Required (`courses.read`)
                        </p>
                        <p className="mt-1 text-amber-800">
                            To create an assignment safely under one of your assigned courses or
                            classes, your account also needs{' '}
                            <code className="font-mono font-semibold">courses.read</code> permission
                            so your teaching assignments can be loaded from the backend.
                        </p>
                    </div>
                ) : isTeachingAssignmentsBackendUnavailable ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                        <p className="font-semibold text-amber-800">
                            Teaching Assignments Endpoint Pending Backend Integration
                        </p>
                        <p className="mt-1 text-amber-800">
                            {teachingAssignmentsError ||
                                'Your assigned courses cannot be loaded because GET /teacher/assignments is not yet available on the backend.'}
                        </p>
                    </div>
                ) : teachingAssignmentsError ? (
                    <div
                        role="alert"
                        className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-800"
                    >
                        <p className="font-semibold">Unable to Load Teaching Assignments</p>
                        <p className="mt-1">{teachingAssignmentsError}</p>
                    </div>
                ) : !isTeachingAssignmentsLoading && teachingAssignments.length === 0 ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                        <p className="font-semibold text-amber-800">
                            No Assigned Courses Found
                        </p>
                        <p className="mt-1 text-amber-800">
                            You must have at least one active course or class teaching assignment
                            before creating a coursework assignment.
                        </p>
                    </div>
                ) : (
                    <div>
                        <label
                            htmlFor="coursework-teaching-assignment"
                            className="block text-xs font-semibold text-gray-700"
                        >
                            Target Class / Course <span className="text-red-600">*</span>
                        </label>
                        <select
                            id="coursework-teaching-assignment"
                            value={values.teacherAssignmentId}
                            disabled={isSubmitting || isTeachingAssignmentsLoading}
                            onChange={(e) =>
                                handleFieldChange('teacherAssignmentId', e.target.value)
                            }
                            aria-invalid={Boolean(fieldErrors.teacherAssignmentId)}
                            className={`mt-1 block w-full rounded-md border px-3 py-2 text-xs shadow-sm focus:outline-none focus:ring-1 ${
                                fieldErrors.teacherAssignmentId
                                    ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                    : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500'
                            }`}
                        >
                            <option value="">
                                {isTeachingAssignmentsLoading
                                    ? 'Loading your assigned courses...'
                                    : 'Select an assigned course or section...'}
                            </option>
                            {teachingAssignments.map((item) => (
                                <option key={item.id} value={item.id}>
                                    {item.courseTitle}
                                    {item.courseCode ? ` (${item.courseCode})` : ''} &mdash;{' '}
                                    {formatTeacherAssignmentContextLabel(item)}
                                </option>
                            ))}
                        </select>
                        {fieldErrors.teacherAssignmentId && (
                            <p className="mt-1 text-xs text-red-600">
                                {fieldErrors.teacherAssignmentId}
                            </p>
                        )}
                        {isSelectedPeriodClosed && (
                            <p className="mt-1.5 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                                Note: The selected academic year or term is marked Completed or
                                Archived; backend policy may restrict changes.
                            </p>
                        )}
                    </div>
                )}

                {isEditMode &&
                    editingAssignment &&
                    typeof editingAssignment.gradedCount === 'number' &&
                    editingAssignment.gradedCount > 0 && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                            Notice: {editingAssignment.gradedCount} submission(s) already have
                            recorded grades on the backend. Exercise care when changing title, due
                            date, or maximum points.
                        </div>
                    )}

                {/* Title */}
                <div>
                    <label
                        htmlFor="coursework-title"
                        className="block text-xs font-semibold text-gray-700"
                    >
                        Assignment Title <span className="text-red-600">*</span>
                    </label>
                    <input
                        id="coursework-title"
                        type="text"
                        maxLength={TEACHER_PORTAL_LIMITS.TITLE_MAX}
                        value={values.title}
                        disabled={isSubmitting}
                        onChange={(e) => handleFieldChange('title', e.target.value)}
                        placeholder="e.g. Week 3 Algebra Problem Set"
                        aria-invalid={Boolean(fieldErrors.title)}
                        className={`mt-1 block w-full rounded-md border px-3 py-2 text-xs shadow-sm focus:outline-none focus:ring-1 ${
                            fieldErrors.title
                                ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500'
                        }`}
                    />
                    {fieldErrors.title && (
                        <p className="mt-1 text-xs text-red-600">{fieldErrors.title}</p>
                    )}
                </div>

                {/* Status, Due Date, Max Points */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                        <label
                            htmlFor="coursework-status"
                            className="block text-xs font-semibold text-gray-700"
                        >
                            Status <span className="text-red-600">*</span>
                        </label>
                        <select
                            id="coursework-status"
                            value={values.status}
                            disabled={isSubmitting}
                            onChange={(e) =>
                                handleFieldChange(
                                    'status',
                                    e.target.value as TeacherCourseworkFormValues['status']
                                )
                            }
                            aria-invalid={Boolean(fieldErrors.status)}
                            className={`mt-1 block w-full rounded-md border px-3 py-2 text-xs shadow-sm focus:outline-none focus:ring-1 ${
                                fieldErrors.status
                                    ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                    : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500'
                            }`}
                        >
                            {statusOptions.map((statusOption) => (
                                <option key={statusOption} value={statusOption}>
                                    {statusOption === 'DRAFT'
                                        ? 'Draft'
                                        : statusOption === 'PUBLISHED'
                                          ? 'Published'
                                          : 'Closed'}
                                </option>
                            ))}
                        </select>
                        {fieldErrors.status && (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.status}</p>
                        )}
                    </div>

                    <div>
                        <label
                            htmlFor="coursework-due-at"
                            className="block text-xs font-semibold text-gray-700"
                        >
                            Due Date &amp; Time
                        </label>
                        <input
                            id="coursework-due-at"
                            type="datetime-local"
                            value={values.dueDateLocal}
                            disabled={isSubmitting}
                            onChange={(e) => handleFieldChange('dueDateLocal', e.target.value)}
                            aria-invalid={Boolean(fieldErrors.dueDateLocal)}
                            className={`mt-1 block w-full rounded-md border px-3 py-2 text-xs shadow-sm focus:outline-none focus:ring-1 ${
                                fieldErrors.dueDateLocal
                                    ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                    : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500'
                            }`}
                        />
                        {fieldErrors.dueDateLocal && (
                            <p className="mt-1 text-xs text-red-600">
                                {fieldErrors.dueDateLocal}
                            </p>
                        )}
                    </div>

                    <div>
                        <label
                            htmlFor="coursework-max-score"
                            className="block text-xs font-semibold text-gray-700"
                        >
                            Max Points
                        </label>
                        <input
                            id="coursework-max-score"
                            type="text"
                            inputMode="decimal"
                            value={values.maxScore}
                            disabled={isSubmitting}
                            onChange={(e) => handleFieldChange('maxScore', e.target.value)}
                            placeholder="e.g. 100"
                            aria-invalid={Boolean(fieldErrors.maxScore)}
                            className={`mt-1 block w-full rounded-md border px-3 py-2 text-xs shadow-sm focus:outline-none focus:ring-1 ${
                                fieldErrors.maxScore
                                    ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                    : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500'
                            }`}
                        />
                        {fieldErrors.maxScore && (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.maxScore}</p>
                        )}
                    </div>
                </div>

                {/* Instructions */}
                <div>
                    <label
                        htmlFor="coursework-description"
                        className="block text-xs font-semibold text-gray-700"
                    >
                        Instructions / Description
                    </label>
                    <textarea
                        id="coursework-description"
                        rows={4}
                        maxLength={TEACHER_PORTAL_LIMITS.DESCRIPTION_MAX}
                        value={values.description}
                        disabled={isSubmitting}
                        onChange={(e) => handleFieldChange('description', e.target.value)}
                        placeholder="Provide clear instructions and deliverables for students..."
                        aria-invalid={Boolean(fieldErrors.description)}
                        className={`mt-1 block w-full rounded-md border px-3 py-2 text-xs shadow-sm focus:outline-none focus:ring-1 ${
                            fieldErrors.description
                                ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500'
                        }`}
                    />
                    <div className="mt-1 flex items-center justify-between text-[11px] text-gray-400">
                        <span>
                            {fieldErrors.description ? (
                                <span className="text-red-600">{fieldErrors.description}</span>
                            ) : (
                                'Optional instructions visible to assigned students'
                            )}
                        </span>
                        <span>
                            {values.description.length}/{TEACHER_PORTAL_LIMITS.DESCRIPTION_MAX}
                        </span>
                    </div>
                </div>

                {/* API / Backend Pending Feedback */}
                {submitError && (
                    <div
                        role="alert"
                        className={`rounded-lg border p-3.5 text-xs ${
                            isBackendUnavailableError
                                ? 'border-amber-200 bg-amber-50 text-amber-900'
                                : 'border-red-200 bg-red-50 text-red-800'
                        }`}
                    >
                        <p className="font-semibold">
                            {isBackendUnavailableError
                                ? 'Backend Integration Pending'
                                : 'Unable to Save Assignment'}
                        </p>
                        <p className="mt-1">{submitError}</p>
                    </div>
                )}

                <div className="flex items-center justify-end gap-2 border-t border-gray-200 pt-4">
                    <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={onClose}
                        className="rounded-md border border-gray-300 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 disabled:opacity-50"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={isSubmitting || isCreateBlockedByMissingCourses}
                        className="inline-flex items-center rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {isSubmitting
                            ? isEditMode
                                ? 'Saving Changes...'
                                : 'Creating Assignment...'
                            : isEditMode
                              ? 'Save Changes'
                              : 'Create Assignment'}
                    </button>
                </div>
            </form>
        </AcademicModalShell>
    );
};
