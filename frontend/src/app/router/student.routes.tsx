import { lazy, Suspense } from 'react';
import { Link, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useTenantContext } from '../providers/TenantProvider';
import { resolveStudentPortalAccess } from '../../modules/student-portal/schemas/student-portal-schema';

const StudentDashboardPage = lazy(() =>
    import('../../modules/student-portal/pages/StudentDashboardPage').then((m) => ({
        default: m.StudentDashboardPage,
    }))
);

const StudentAccountStatusPage = lazy(() =>
    import('../../modules/student-portal/pages/StudentAccountStatusPage').then((m) => ({
        default: m.StudentAccountStatusPage,
    }))
);

const StudentProfilePage = lazy(() =>
    import('../../modules/student-portal/pages/StudentProfilePage').then((m) => ({
        default: m.StudentProfilePage,
    }))
);

const StudentEnrollmentsPage = lazy(() =>
    import('../../modules/student-portal/pages/StudentEnrollmentsPage').then((m) => ({
        default: m.StudentEnrollmentsPage,
    }))
);

const StudentCoursesPage = lazy(() =>
    import('../../modules/student-portal/pages/StudentCoursesPage').then((m) => ({
        default: m.StudentCoursesPage,
    }))
);

const StudentAnnouncementsPage = lazy(() =>
    import('../../modules/student-portal/pages/StudentAnnouncementsPage').then((m) => ({
        default: m.StudentAnnouncementsPage,
    }))
);

const StudentAssignmentsPage = lazy(() =>
    import('../../modules/student-portal/pages/StudentAssignmentsPage').then((m) => ({
        default: m.StudentAssignmentsPage,
    }))
);

const StudentAssessmentsPage = lazy(() =>
    import('../../modules/student-portal/pages/StudentAssessmentsPage').then((m) => ({
        default: m.StudentAssessmentsPage,
    }))
);

const StudentAttendancePage = lazy(() =>
    import('../../modules/student-portal/pages/StudentAttendancePage').then((m) => ({
        default: m.StudentAttendancePage,
    }))
);

const StudentFinancePage = lazy(() =>
    import('../../modules/student-portal/pages/StudentFinancePage').then((m) => ({
        default: m.StudentFinancePage,
    }))
);

function StudentRouteLoadingFallback() {
    return (
        <div className="flex min-h-[320px] items-center justify-center p-8">
            <div className="flex flex-col items-center gap-3 text-center">
                <div
                    className="h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-blue-600"
                    role="status"
                    aria-label="Loading student workspace"
                />
                <p className="text-sm font-medium text-slate-600">
                    Loading student workspace...
                </p>
            </div>
        </div>
    );
}

function StudentNotFoundPage() {
    return (
        <div className="mx-auto max-w-lg px-6 py-16 text-center">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                404 — Student Route Not Found
            </p>
            <h1 className="mt-2 text-2xl font-bold text-slate-900">
                Workspace Not Found
            </h1>
            <p className="mt-2 text-sm text-slate-600">
                The student route you requested does not exist or is not available in this release.
            </p>
            <Link
                to="/student"
                className="mt-6 inline-flex items-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
                Return to Student Dashboard
            </Link>
        </div>
    );
}

function StudentIndexRoute() {
    const { user } = useAuth();
    const { allowPendingStudentPortalAccess } = useTenantContext();
    const access = resolveStudentPortalAccess(user, allowPendingStudentPortalAccess);

    if (!access.canAccessProtectedResources) {
        return <StudentAccountStatusPage accessEvaluation={access} />;
    }

    return <StudentDashboardPage />;
}

function RequireActiveStudentStatus() {
    const { user } = useAuth();
    const { allowPendingStudentPortalAccess } = useTenantContext();
    const access = resolveStudentPortalAccess(user, allowPendingStudentPortalAccess);

    if (!access.canAccessProtectedResources) {
        return <Navigate to="/student" replace />;
    }

    return <Outlet />;
}

export function StudentRoutes() {
    return (
        <Suspense fallback={<StudentRouteLoadingFallback />}>
            <Routes>
                <Route index element={<StudentIndexRoute />} />

                <Route element={<RequireActiveStudentStatus />}>
                    <Route path="profile" element={<StudentProfilePage />} />
                    <Route path="enrollments" element={<StudentEnrollmentsPage />} />
                    <Route path="courses" element={<StudentCoursesPage />} />
                    <Route path="announcements" element={<StudentAnnouncementsPage />} />
                    <Route path="assignments" element={<StudentAssignmentsPage />} />
                    <Route path="assessments" element={<StudentAssessmentsPage />} />
                    <Route path="attendance" element={<StudentAttendancePage />} />
                    <Route path="finance" element={<StudentFinancePage />} />
                </Route>

                <Route path="*" element={<StudentNotFoundPage />} />
            </Routes>
        </Suspense>
    );
}
