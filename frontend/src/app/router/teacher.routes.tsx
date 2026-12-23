import { lazy, Suspense } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { SCHOOL_TEACHER_ROUTE_PERMISSIONS } from '../../constants/permissions';
import { PermissionGuard } from './RouteGuards';

const TeacherDashboardPage = lazy(() =>
  import('../../modules/teachers/pages/TeacherDashboardPage').then((m) => ({
    default: m.TeacherDashboardPage,
  }))
);

const TeacherClassesPage = lazy(() =>
  import('../../modules/teachers/pages/TeacherClassesPage').then((m) => ({
    default: m.TeacherClassesPage,
  }))
);

const TeacherAssignmentsPage = lazy(() =>
  import('../../modules/teachers/pages/TeacherAssignmentsPage').then((m) => ({
    default: m.TeacherAssignmentsPage,
  }))
);

const TeacherAttendancePage = lazy(() =>
  import('../../modules/teachers/pages/TeacherAttendancePage').then((m) => ({
    default: m.TeacherAttendancePage,
  }))
);

const TeacherAssessmentsPage = lazy(() =>
  import('../../modules/teachers/pages/TeacherAssessmentsPage').then((m) => ({
    default: m.TeacherAssessmentsPage,
  }))
);

const TeacherAnnouncementsPage = lazy(() =>
  import('../../modules/teachers/pages/TeacherAnnouncementsPage').then((m) => ({
    default: m.TeacherAnnouncementsPage,
  }))
);

function TeacherRouteLoadingFallback() {
  return (
    <div className="flex min-h-[320px] items-center justify-center p-8">
      <div className="flex flex-col items-center gap-3 text-center">
        <div
          className="h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-emerald-600"
          role="status"
          aria-label="Loading teacher workspace"
        />
        <p className="text-sm font-medium text-slate-600">
          Loading teacher workspace...
        </p>
      </div>
    </div>
  );
}

function TeacherNotFoundPage() {
  return (
    <div className="mx-auto max-w-lg px-6 py-16 text-center">
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
        404 — Teacher Route Not Found
      </p>
      <h1 className="mt-2 text-2xl font-bold text-slate-900">
        Workspace Not Found
      </h1>
      <p className="mt-2 text-sm text-slate-600">
        The teacher route you requested does not exist or is not available in this release.
      </p>
      <Link
        to="/teacher"
        className="mt-6 inline-flex items-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
      >
        Return to Teacher Dashboard
      </Link>
    </div>
  );
}

export function TeacherRoutes() {
  return (
    <Suspense fallback={<TeacherRouteLoadingFallback />}>
      <Routes>
        <Route index element={<TeacherDashboardPage />} />

        <Route
          element={
            <PermissionGuard
              permissions={[...SCHOOL_TEACHER_ROUTE_PERMISSIONS.CLASSES]}
              requireAll
            />
          }
        >
          <Route path="classes" element={<TeacherClassesPage />} />
        </Route>

        <Route
          element={
            <PermissionGuard
              permissions={[...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSIGNMENTS]}
              requireAll
            />
          }
        >
          <Route path="assignments" element={<TeacherAssignmentsPage />} />
        </Route>

        <Route
          element={
            <PermissionGuard
              permissions={[...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ATTENDANCE]}
              requireAll
            />
          }
        >
          <Route path="attendance" element={<TeacherAttendancePage />} />
        </Route>

        <Route
          element={
            <PermissionGuard
              permissions={[...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSESSMENTS]}
              requireAll
            />
          }
        >
          <Route path="assessments" element={<TeacherAssessmentsPage />} />
        </Route>

        <Route
          element={
            <PermissionGuard
              permissions={[...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ANNOUNCEMENTS]}
              requireAll
            />
          }
        >
          <Route path="announcements" element={<TeacherAnnouncementsPage />} />
        </Route>

        <Route path="*" element={<TeacherNotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
