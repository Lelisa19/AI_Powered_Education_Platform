import React from 'react';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import { AcademicCalendarStatusBadge } from '../../academic/components/AcademicStatusBadge';
import {
    EnrollmentStatusBadge,
    EnrollmentTypeBadge,
} from '../../enrollment/components/EnrollmentBadges';
import {
    OfferingLifecycleBadge,
    ProgramTypeBadge,
} from '../../programs-courses/components/CatalogBadgesAndPagination';
import { TeacherAssignmentScopeBadge } from '../../teachers/components/TeacherPortalBadges';
import type { StudentPortalErrorKind } from '../schemas/student-portal-schema';
import type { StudentEnrolledCourseOffering } from '../types/student-portal.types';

interface StudentCourseDetailModalProps {
    offeringId: string;
    courseDetail: StudentEnrolledCourseOffering | null;
    isDetailLoading: boolean;
    isDetailVerified: boolean;
    detailError: string | null;
    detailErrorKind: StudentPortalErrorKind;
    onRetry: () => void;
    onClose: () => void;
}

export const StudentCourseDetailModal: React.FC<StudentCourseDetailModalProps> = ({
    offeringId,
    courseDetail,
    isDetailLoading,
    isDetailVerified,
    detailError,
    detailErrorKind,
    onRetry,
    onClose,
}) => {
    const verified = isDetailVerified ? courseDetail : null;

    return (
        <AcademicModalShell
            title={verified?.courseTitle ?? 'Enrolled Course Offering'}
            subtitle={
                verified?.courseCode
                    ? `Course Code: ${verified.courseCode}`
                    : `Offering ID: ${offeringId}`
            }
            isSubmitting={isDetailLoading}
            onClose={onClose}
            maxWidthClass="max-w-2xl"
        >
            <div className="space-y-4">
                {isDetailLoading ? (
                    <div role="status" className="space-y-3 py-4">
                        <div className="h-5 w-1/2 animate-pulse rounded bg-gray-200" />
                        <div className="h-24 animate-pulse rounded bg-gray-100" />
                    </div>
                ) : !verified ? (
                    <div
                        role="alert"
                        className={`rounded-md border p-4 text-xs ${
                            detailErrorKind === 'BACKEND_UNAVAILABLE'
                                ? 'border-amber-300 bg-amber-50 text-amber-950'
                                : 'border-red-200 bg-red-50 text-red-900'
                        }`}
                    >
                        <p className="font-semibold">
                            {detailErrorKind === 'BACKEND_UNAVAILABLE'
                                ? 'Awaiting Backend Course Detail Endpoint'
                                : 'Course Offering Ownership Verification Failed'}
                        </p>
                        <p className="mt-1">
                            {detailError ??
                                'Unable to verify active enrollment ownership for this course offering.'}
                        </p>
                        <button
                            type="button"
                            onClick={onRetry}
                            className="mt-3 rounded border border-gray-300 bg-white px-3 py-1 font-medium text-gray-800 hover:bg-gray-50"
                        >
                            Retry Verification
                        </button>
                    </div>
                ) : (
                    <>
                        <div className="flex flex-wrap items-center gap-2">
                            <TeacherAssignmentScopeBadge scope={verified.scope} />
                            {verified.programType && (
                                <ProgramTypeBadge programType={verified.programType} />
                            )}
                            <EnrollmentTypeBadge type={verified.enrollmentType} />
                            <EnrollmentStatusBadge status={verified.enrollmentStatus} />
                            {verified.courseStatus && (
                                <OfferingLifecycleBadge status={verified.courseStatus} />
                            )}
                        </div>

                        {verified.courseDescription && (
                            <div className="rounded-lg border border-gray-200 bg-white p-4">
                                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                    Course Overview
                                </h3>
                                <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-800">
                                    {verified.courseDescription}
                                </p>
                            </div>
                        )}

                        <div className="grid grid-cols-1 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs sm:grid-cols-2">
                            <div>
                                <p className="text-gray-500">Program / Placement</p>
                                <p className="mt-1 font-semibold text-gray-900">
                                    {verified.programName || 'Standalone Course'}
                                </p>
                                {(verified.academicClassName || verified.sectionName) && (
                                    <p className="mt-0.5 text-gray-600">
                                        {[verified.academicClassName, verified.sectionName]
                                            .filter(Boolean)
                                            .join(' • ')}
                                    </p>
                                )}
                            </div>

                            <div>
                                <p className="text-gray-500">Academic Period</p>
                                <div className="mt-1 flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-gray-900">
                                        {[verified.academicYearName, verified.termName]
                                            .filter(Boolean)
                                            .join(' • ') || 'Not specified'}
                                    </span>
                                    {verified.academicYearStatus && (
                                        <AcademicCalendarStatusBadge
                                            status={verified.academicYearStatus}
                                        />
                                    )}
                                </div>
                            </div>

                            <div>
                                <p className="text-gray-500">Canonical Offering ID</p>
                                <p className="mt-1 font-mono text-gray-800">
                                    {verified.offeringId}
                                </p>
                            </div>

                            <div>
                                <p className="text-gray-500">Associated Enrollment ID</p>
                                <p className="mt-1 font-mono text-gray-800">
                                    {verified.enrollmentId}
                                </p>
                            </div>

                            {verified.instructorNames && verified.instructorNames.length > 0 && (
                                <div className="sm:col-span-2">
                                    <p className="text-gray-500">Assigned Instructor(s)</p>
                                    <p className="mt-1 font-medium text-gray-900">
                                        {verified.instructorNames.join(', ')}
                                    </p>
                                </div>
                            )}
                        </div>
                    </>
                )}

                <div className="flex justify-end border-t border-gray-200 pt-3">
                    <button
                        type="button"
                        disabled={isDetailLoading}
                        onClick={onClose}
                        className="rounded-md border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                        Close
                    </button>
                </div>
            </div>
        </AcademicModalShell>
    );
};
