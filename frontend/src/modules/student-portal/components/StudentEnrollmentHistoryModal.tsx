import React from 'react';
import { AcademicModalShell } from '../../academic/components/AcademicConfirmDialog';
import { EnrollmentStatusBadge, EnrollmentTypeBadge } from '../../enrollment/components/EnrollmentBadges';
import {
    formatStaffDateTime,
    formatStudentEnrollmentContextLabel,
} from '../schemas/student-portal-schema';
import type {
    StudentSelfEnrollmentHistoryResponse,
    StudentSelfEnrollmentSummary,
} from '../types/student-portal.types';

interface StudentEnrollmentHistoryModalProps {
    enrollment: StudentSelfEnrollmentSummary;
    historyDetail: StudentSelfEnrollmentHistoryResponse | null;
    isLoading: boolean;
    error: string | null;
    onRetry: () => void;
    onClose: () => void;
}

export const StudentEnrollmentHistoryModal: React.FC<StudentEnrollmentHistoryModalProps> = ({
    enrollment,
    historyDetail,
    isLoading,
    error,
    onRetry,
    onClose,
}) => {
    const titleLabel =
        enrollment.programName || enrollment.courseTitle || `Enrollment ${enrollment.id}`;
    const contextLabel = formatStudentEnrollmentContextLabel(enrollment);

    return (
        <AcademicModalShell
            title="Section Transfer History"
            subtitle={contextLabel ? `${titleLabel} • ${contextLabel}` : titleLabel}
            isSubmitting={isLoading}
            onClose={onClose}
            maxWidthClass="max-w-2xl"
        >
            <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                        <EnrollmentTypeBadge type={enrollment.enrollmentType} />
                        <EnrollmentStatusBadge status={enrollment.status} />
                    </div>
                    <span className="font-mono text-[11px] text-gray-500">
                        Enrollment ID: {enrollment.id}
                    </span>
                </div>

                {isLoading ? (
                    <div role="status" className="space-y-2 py-4">
                        <div className="h-4 w-1/2 animate-pulse rounded bg-gray-200" />
                        <div className="h-16 animate-pulse rounded bg-gray-100" />
                    </div>
                ) : error ? (
                    <div
                        role="alert"
                        className="rounded-md border border-red-200 bg-red-50 p-4 text-xs text-red-900"
                    >
                        <p className="font-semibold">Unable to Load Section Transfer History</p>
                        <p className="mt-1">{error}</p>
                        <button
                            type="button"
                            onClick={onRetry}
                            className="mt-3 rounded border border-gray-300 bg-white px-3 py-1 font-medium text-gray-800 hover:bg-gray-50"
                        >
                            Retry
                        </button>
                    </div>
                ) : !historyDetail || historyDetail.sectionTransfers.length === 0 ? (
                    <div className="rounded-md border border-dashed border-gray-300 bg-gray-50 p-6 text-center text-xs text-gray-600">
                        No section transfers have been recorded on this enrollment. Section placement
                        remains unchanged while preserving the same enrollment record.
                    </div>
                ) : (
                    <div className="space-y-2.5">
                        <p className="text-xs font-medium text-gray-600">
                            Recorded Section Transfers ({historyDetail.sectionTransfers.length})
                        </p>
                        <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
                            {historyDetail.sectionTransfers.map((transfer) => (
                                <li
                                    key={transfer.id}
                                    className="flex flex-col justify-between gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center"
                                >
                                    <div>
                                        <p className="font-semibold text-gray-900">
                                            {transfer.fromSectionName
                                                ? `${transfer.fromSectionName} → ${transfer.toSectionName}`
                                                : `Assigned to ${transfer.toSectionName}`}
                                        </p>
                                    </div>
                                    <span className="text-gray-500">
                                        {formatStaffDateTime(transfer.transferredAt)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                <div className="flex justify-end border-t border-gray-200 pt-3">
                    <button
                        type="button"
                        disabled={isLoading}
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
