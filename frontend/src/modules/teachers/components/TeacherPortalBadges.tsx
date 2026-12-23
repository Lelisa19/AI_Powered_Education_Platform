import React from 'react';
import type { TeacherAssignmentScope } from '../../programs-courses/types/programs-courses.types';
import {
    formatAnnouncementStatusLabel,
    formatAssessmentKindLabel,
    formatAssessmentStatusLabel,
    formatAttendanceStatusLabel,
    formatCourseworkStatusLabel,
    formatScoreEntryStatusLabel,
    formatSubmissionStatusLabel,
    formatTeacherAssignmentScopeLabel,
} from '../schemas/teacher-portal-schema';
import type {
    TeacherAnnouncementStatus,
    TeacherAssessmentKind,
    TeacherAssessmentScoreEntryStatus,
    TeacherAssessmentStatus,
    TeacherAttendanceStatus,
    TeacherCourseworkStatus,
    TeacherSubmissionStatus,
} from '../types/teacher-portal.types';

export const TeacherAssignmentScopeBadge: React.FC<{
    scope: TeacherAssignmentScope;
}> = ({ scope }) => {
    const classes =
        scope === 'PROGRAM_COURSE'
            ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
            : 'border-teal-200 bg-teal-50 text-teal-800';

    return (
        <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${classes}`}
        >
            {formatTeacherAssignmentScopeLabel(scope)}
        </span>
    );
};

export const TeacherInstructorRoleBadge: React.FC<{
    isPrimaryInstructor?: boolean;
}> = ({ isPrimaryInstructor }) => {
    if (isPrimaryInstructor === undefined) {
        return null;
    }

    return (
        <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                isPrimaryInstructor
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-slate-100 text-slate-700'
            }`}
        >
            {isPrimaryInstructor ? 'Primary Instructor' : 'Assigned Instructor'}
        </span>
    );
};

const COURSEWORK_STATUS_CLASSES: Readonly<Record<TeacherCourseworkStatus, string>> = {
    DRAFT: 'border-slate-300 bg-slate-100 text-slate-700',
    PUBLISHED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    CLOSED: 'border-amber-200 bg-amber-50 text-amber-800',
};

export const TeacherCourseworkStatusBadge: React.FC<{
    status: TeacherCourseworkStatus;
}> = ({ status }) => {
    const classes =
        COURSEWORK_STATUS_CLASSES[status] ?? 'border-gray-300 bg-gray-100 text-gray-700';

    return (
        <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${classes}`}
        >
            {formatCourseworkStatusLabel(status)}
        </span>
    );
};

const SUBMISSION_STATUS_CLASSES: Readonly<Record<TeacherSubmissionStatus, string>> = {
    NOT_SUBMITTED: 'border-gray-300 bg-gray-100 text-gray-700',
    SUBMITTED: 'border-blue-200 bg-blue-50 text-blue-800',
    LATE: 'border-amber-200 bg-amber-50 text-amber-800',
    GRADED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    RETURNED: 'border-indigo-200 bg-indigo-50 text-indigo-800',
};

export const TeacherSubmissionStatusBadge: React.FC<{
    status: TeacherSubmissionStatus;
}> = ({ status }) => {
    const classes =
        SUBMISSION_STATUS_CLASSES[status] ?? 'border-gray-300 bg-gray-100 text-gray-700';

    return (
        <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${classes}`}
        >
            {formatSubmissionStatusLabel(status)}
        </span>
    );
};

const ATTENDANCE_STATUS_CLASSES: Readonly<Record<TeacherAttendanceStatus, string>> = {
    PRESENT: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    ABSENT: 'border-rose-200 bg-rose-50 text-rose-800',
    LATE: 'border-amber-200 bg-amber-50 text-amber-800',
    EXCUSED: 'border-blue-200 bg-blue-50 text-blue-800',
};

export const TeacherAttendanceStatusBadge: React.FC<{
    status: TeacherAttendanceStatus;
}> = ({ status }) => {
    const classes =
        ATTENDANCE_STATUS_CLASSES[status] ?? 'border-gray-300 bg-gray-100 text-gray-700';

    return (
        <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${classes}`}
        >
            {formatAttendanceStatusLabel(status)}
        </span>
    );
};

const ASSESSMENT_KIND_CLASSES: Readonly<Record<TeacherAssessmentKind, string>> = {
    QUIZ: 'border-sky-200 bg-sky-50 text-sky-800',
    EXAM: 'border-purple-200 bg-purple-50 text-purple-800',
    TEST: 'border-indigo-200 bg-indigo-50 text-indigo-800',
    PROJECT: 'border-teal-200 bg-teal-50 text-teal-800',
    PRACTICAL: 'border-cyan-200 bg-cyan-50 text-cyan-800',
};

export const TeacherAssessmentKindBadge: React.FC<{
    kind: TeacherAssessmentKind;
}> = ({ kind }) => {
    const classes =
        ASSESSMENT_KIND_CLASSES[kind] ?? 'border-gray-300 bg-gray-100 text-gray-700';

    return (
        <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${classes}`}
        >
            {formatAssessmentKindLabel(kind)}
        </span>
    );
};

const ASSESSMENT_STATUS_CLASSES: Readonly<Record<TeacherAssessmentStatus, string>> = {
    DRAFT: 'border-slate-300 bg-slate-100 text-slate-700',
    PUBLISHED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    CLOSED: 'border-amber-200 bg-amber-50 text-amber-800',
    CANCELLED: 'border-rose-200 bg-rose-50 text-rose-800',
};

export const TeacherAssessmentStatusBadge: React.FC<{
    status: TeacherAssessmentStatus;
}> = ({ status }) => {
    const classes =
        ASSESSMENT_STATUS_CLASSES[status] ?? 'border-gray-300 bg-gray-100 text-gray-700';

    return (
        <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${classes}`}
        >
            {formatAssessmentStatusLabel(status)}
        </span>
    );
};

export const TeacherResultsPublishedBadge: React.FC<{
    published: boolean;
}> = ({ published }) => (
    <span
        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
            published
                ? 'border-blue-200 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-slate-50 text-slate-600'
        }`}
    >
        {published ? 'Results Published' : 'Results Hidden'}
    </span>
);

const SCORE_ENTRY_STATUS_CLASSES: Readonly<Record<TeacherAssessmentScoreEntryStatus, string>> = {
    UNGRADED: 'border-slate-300 bg-slate-100 text-slate-700',
    SCORED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    ABSENT: 'border-rose-200 bg-rose-50 text-rose-800',
    EXEMPT: 'border-indigo-200 bg-indigo-50 text-indigo-800',
};

export const TeacherScoreEntryStatusBadge: React.FC<{
    entryStatus: TeacherAssessmentScoreEntryStatus;
}> = ({ entryStatus }) => {
    const classes =
        SCORE_ENTRY_STATUS_CLASSES[entryStatus] ?? 'border-gray-300 bg-gray-100 text-gray-700';

    return (
        <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${classes}`}
        >
            {formatScoreEntryStatusLabel(entryStatus)}
        </span>
    );
};

const ANNOUNCEMENT_STATUS_CLASSES: Readonly<Record<TeacherAnnouncementStatus, string>> = {
    DRAFT: 'border-slate-300 bg-slate-100 text-slate-700',
    PUBLISHED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    ARCHIVED: 'border-amber-200 bg-amber-50 text-amber-800',
};

export const TeacherAnnouncementStatusBadge: React.FC<{
    status: TeacherAnnouncementStatus;
}> = ({ status }) => {
    const classes =
        ANNOUNCEMENT_STATUS_CLASSES[status] ?? 'border-gray-300 bg-gray-100 text-gray-700';

    return (
        <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${classes}`}
        >
            {formatAnnouncementStatusLabel(status)}
        </span>
    );
};

export const TeacherAnnouncementEditedBadge: React.FC<{
    isEdited: boolean;
}> = ({ isEdited }) => {
    if (!isEdited) return null;

    return (
        <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800">
            Edited
        </span>
    );
};
