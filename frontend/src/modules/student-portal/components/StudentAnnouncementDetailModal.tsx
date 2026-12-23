import React from 'react';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import { TeacherAnnouncementEditedBadge } from '../../teachers/components/TeacherPortalBadges';
import {
    formatStudentTimestampDisplay,
    type StudentPortalUiError,
} from '../schemas/student-portal-schema';
import type {
    StudentPublishedAnnouncementDetail,
    StudentPublishedAnnouncementSummary,
} from '../types/student-portal.types';

interface StudentAnnouncementDetailModalProps {
    selectedSummary: StudentPublishedAnnouncementSummary;
    detail: StudentPublishedAnnouncementDetail | null;
    isLoading: boolean;
    error: StudentPortalUiError | null;
    onRetry: () => void;
    onClose: () => void;
}

export const StudentAnnouncementDetailModal: React.FC<StudentAnnouncementDetailModalProps> = ({
    selectedSummary,
    detail,
    isLoading,
    error,
    onRetry,
    onClose,
}) => {
    const contextParts = [
        detail?.programName ?? selectedSummary.programName,
        detail?.academicClassName ?? selectedSummary.academicClassName,
        detail?.sectionName ?? selectedSummary.sectionName,
        detail?.academicYearName ?? selectedSummary.academicYearName,
        detail?.termName ?? selectedSummary.termName,
    ].filter((part): part is string => Boolean(part && part.trim().length > 0));

    const headerTitle = detail?.title ?? selectedSummary.title;
    const headerCourseTitle = detail?.courseTitle ?? selectedSummary.courseTitle;
    const headerCourseCode = detail?.courseCode ?? selectedSummary.courseCode;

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
                            Verifying offering access and loading full announcement...
                        </p>
                        <p className="mt-1 text-xs text-gray-500">
                            Published course notices are checked against your active enrollments.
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
                                    onClick={onRetry}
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
                ) : detail ? (
                    <>
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                                Published
                            </span>
                            <TeacherAnnouncementEditedBadge isEdited={detail.isEdited} />
                        </div>

                        <div className="grid grid-cols-1 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs sm:grid-cols-2">
                            <div>
                                <p className="text-gray-500">Course Offering</p>
                                <p className="mt-1 font-semibold text-gray-900">
                                    {detail.courseTitle}
                                    {detail.courseCode ? ` (${detail.courseCode})` : ''}
                                </p>
                                {contextParts.length > 0 && (
                                    <p className="mt-0.5 text-gray-600">{contextParts.join(' · ')}</p>
                                )}
                            </div>

                            <div className="space-y-1">
                                <p className="text-gray-500">Publication Details</p>
                                <p className="font-medium text-gray-900">
                                    Published: {formatStudentTimestampDisplay(detail.publishedAt)}
                                </p>
                                {detail.isEdited && detail.updatedAt && (
                                    <p className="text-amber-800">
                                        Edited: {formatStudentTimestampDisplay(detail.updatedAt)}
                                    </p>
                                )}
                                {detail.publishedByTeacherName && (
                                    <p className="text-gray-600">
                                        Instructor: {detail.publishedByTeacherName}
                                    </p>
                                )}
                            </div>
                        </div>

                        <div className="rounded-lg border border-gray-200 bg-white p-4">
                            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                Announcement Message
                            </h3>
                            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-900">
                                {detail.body}
                            </p>
                        </div>

                        <div className="flex justify-end border-t border-gray-100 pt-3">
                            <button
                                type="button"
                                onClick={onClose}
                                className="rounded-md border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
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
