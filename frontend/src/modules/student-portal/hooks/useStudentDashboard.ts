import { useCallback, useEffect, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useAuth } from '../../../hooks/useAuth';
import { ApiError } from '../../../services/api/api-error';
import {
    classifyStudentPortalError,
    resolveStudentPortalAccess,
    type StudentPortalErrorKind,
} from '../schemas/student-portal-schema';
import {
    formatStudentPortalOperationError,
    getMyStudentDashboard,
    isStudentPortalBackendUnavailableError,
    isStudentPortalSecurityOrContractError,
    listMyStudentCourses,
    listMyStudentEnrollments,
} from '../services/student-portal-service';
import type {
    StudentDashboardOverview,
    StudentEnrolledCourseOffering,
    StudentPortalAccessEvaluation,
    StudentSelfEnrollmentSummary,
} from '../types/student-portal.types';

export interface StudentDashboardAggregateData {
    source: 'DASHBOARD_ENDPOINT' | 'COMPOSITE_FALLBACK';
    schoolName: string | null;
    currentAcademicYearName: string | null;
    currentTermName: string | null;
    activeEnrollmentCount: number | null;
    totalEnrollmentCount: number | null;
    enrolledCourseCount: number | null;
    openAssignmentCount: number | null;
    upcomingAssessmentCount: number | null;
    activePrograms: StudentSelfEnrollmentSummary[] | null;
    recentCourses: StudentEnrolledCourseOffering[] | null;
    allEnrollments: StudentSelfEnrollmentSummary[] | null;
    partialWarning: string | null;
}

export interface UseStudentDashboardResult {
    dashboardData: StudentDashboardAggregateData | null;
    isLoading: boolean;
    error: string | null;
    errorKind: StudentPortalErrorKind;
    access: StudentPortalAccessEvaluation;
    schoolName: string | null;
    reload: () => void;
}

function mapOverviewToAggregate(
    overview: StudentDashboardOverview,
    fallbackSchoolName: string | null
): StudentDashboardAggregateData {
    return {
        source: 'DASHBOARD_ENDPOINT',
        schoolName: overview.schoolName ?? fallbackSchoolName,
        currentAcademicYearName: overview.currentAcademicYearName ?? null,
        currentTermName: overview.currentTermName ?? null,
        activeEnrollmentCount: overview.activeEnrollmentCount ?? null,
        totalEnrollmentCount: overview.totalEnrollmentCount ?? null,
        enrolledCourseCount: overview.enrolledCourseCount ?? null,
        openAssignmentCount: overview.openAssignmentCount ?? null,
        upcomingAssessmentCount: overview.upcomingAssessmentCount ?? null,
        activePrograms: overview.activePrograms ?? null,
        recentCourses: overview.recentCourses ?? null,
        allEnrollments: overview.activePrograms ?? null,
        partialWarning: null,
    };
}

export function useStudentDashboard(): UseStudentDashboardResult {
    const { user } = useAuth();
    const { tenantId, schoolName, classification, allowPendingStudentPortalAccess } =
        useTenantContext();

    const cleanTenantId = classification === 'SCHOOL' ? tenantId?.trim() || null : null;
    const access = resolveStudentPortalAccess(user, allowPendingStudentPortalAccess);
    const isSessionValid =
        access.canAccessProtectedResources &&
        Boolean(cleanTenantId) &&
        user?.accountType === 'SCHOOL' &&
        user.tenantId.trim() === cleanTenantId;

    const identityKey = isSessionValid && user ? `${cleanTenantId}::${user.id.trim()}` : '';
    const [reloadToken, setReloadToken] = useState(0);
    const activeCycleKey = identityKey ? `${identityKey}::${reloadToken}` : '';

    const [state, setState] = useState<{
        ownerKey: string;
        data: StudentDashboardAggregateData | null;
        error: string | null;
        errorKind: StudentPortalErrorKind;
        settledCycleKey: string;
    }>({
        ownerKey: '',
        data: null,
        error: null,
        errorKind: 'NONE',
        settledCycleKey: '',
    });

    const versionRef = useRef(0);

    const reload = useCallback(() => {
        if (!isSessionValid) return;
        setReloadToken((n) => n + 1);
    }, [isSessionValid]);

    useEffect(() => {
        if (!activeCycleKey || !isSessionValid || !cleanTenantId || !user) {
            return;
        }

        const version = ++versionRef.current;
        const controller = new AbortController();

        void (async () => {
            try {
                // Step 1: Prefer dedicated dashboard aggregate endpoint cleanly.
                const overview = await getMyStudentDashboard(
                    cleanTenantId,
                    user,
                    controller.signal
                );
                if (controller.signal.aborted || versionRef.current !== version) return;

                setState({
                    ownerKey: identityKey,
                    data: mapOverviewToAggregate(overview, schoolName),
                    error: null,
                    errorKind: 'NONE',
                    settledCycleKey: activeCycleKey,
                });
            } catch (primaryErr: unknown) {
                if (controller.signal.aborted || versionRef.current !== version) return;
                if (primaryErr instanceof ApiError && primaryErr.isCancellation) return;

                // Only fall back to individual services when `/student/dashboard` is unavailable (e.g. 404/501).
                if (!isStudentPortalBackendUnavailableError(primaryErr)) {
                    const classified = classifyStudentPortalError(
                        primaryErr,
                        'Student dashboard endpoint (GET /student/dashboard) is awaiting backend implementation.',
                        formatStudentPortalOperationError(
                            primaryErr,
                            'Unable to load your student dashboard right now.'
                        ),
                        isStudentPortalBackendUnavailableError,
                        isStudentPortalSecurityOrContractError
                    );
                    setState({
                        ownerKey: identityKey,
                        data: null,
                        error: classified.message,
                        errorKind: classified.kind,
                        settledCycleKey: activeCycleKey,
                    });
                    return;
                }

                // Fallback: load authoritative enrollments first; avoid fabricating zeros on failure.
                try {
                    const enrollmentsRes = await listMyStudentEnrollments(
                        { page: 1, limit: 50 },
                        cleanTenantId,
                        user,
                        controller.signal
                    );
                    if (controller.signal.aborted || versionRef.current !== version) return;

                    const activePrograms = enrollmentsRes.items.filter(
                        (item) => item.status === 'ACTIVE'
                    );
                    const totalEnrollmentCount =
                        enrollmentsRes.pagination?.total ?? enrollmentsRes.items.length;
                    const activeEnrollmentCount = activePrograms.length;
                    const primaryActive =
                        activePrograms.find((item) => item.academicYearName || item.termName) ??
                        activePrograms[0];

                    let enrolledCourseCount: number | null =
                        activeEnrollmentCount === 0 ? 0 : null;
                    let recentCourses: StudentEnrolledCourseOffering[] | null =
                        activeEnrollmentCount === 0 ? [] : null;
                    let partialWarning: string | null = null;

                    if (activeEnrollmentCount > 0) {
                        try {
                            const coursesRes = await listMyStudentCourses(
                                { page: 1, limit: 12 },
                                cleanTenantId,
                                user,
                                controller.signal
                            );
                            if (controller.signal.aborted || versionRef.current !== version) return;

                            enrolledCourseCount =
                                coursesRes.pagination?.total ?? coursesRes.items.length;
                            recentCourses = coursesRes.items.slice(0, 6);
                        } catch (coursesErr: unknown) {
                            if (
                                controller.signal.aborted ||
                                versionRef.current !== version
                            ) {
                                return;
                            }
                            if (coursesErr instanceof ApiError && coursesErr.isCancellation) {
                                return;
                            }
                            // Leave enrolledCourseCount & recentCourses null — never substitute fake zero.
                            partialWarning = formatStudentPortalOperationError(
                                coursesErr,
                                'Course summary could not be loaded while /student/courses is unavailable.'
                            );
                        }
                    }

                    setState({
                        ownerKey: identityKey,
                        data: {
                            source: 'COMPOSITE_FALLBACK',
                            schoolName,
                            currentAcademicYearName: primaryActive?.academicYearName ?? null,
                            currentTermName: primaryActive?.termName ?? null,
                            activeEnrollmentCount,
                            totalEnrollmentCount,
                            enrolledCourseCount,
                            openAssignmentCount: null,
                            upcomingAssessmentCount: null,
                            activePrograms,
                            recentCourses,
                            allEnrollments: enrollmentsRes.items,
                            partialWarning,
                        },
                        error: null,
                        errorKind: 'NONE',
                        settledCycleKey: activeCycleKey,
                    });
                } catch (fallbackErr: unknown) {
                    if (controller.signal.aborted || versionRef.current !== version) return;
                    if (fallbackErr instanceof ApiError && fallbackErr.isCancellation) return;

                    const classified = classifyStudentPortalError(
                        fallbackErr,
                        'Student dashboard endpoints (GET /student/dashboard, GET /student/enrollments) are awaiting backend implementation.',
                        formatStudentPortalOperationError(
                            fallbackErr,
                            'Unable to load student overview right now.'
                        ),
                        isStudentPortalBackendUnavailableError,
                        isStudentPortalSecurityOrContractError
                    );
                    setState({
                        ownerKey: identityKey,
                        data: null,
                        error: classified.message,
                        errorKind: classified.kind,
                        settledCycleKey: activeCycleKey,
                    });
                }
            }
        })();

        return () => controller.abort();
    }, [activeCycleKey, cleanTenantId, identityKey, isSessionValid, schoolName, user]);

    const matchesOwner = Boolean(identityKey) && state.ownerKey === identityKey;

    return {
        dashboardData: matchesOwner ? state.data : null,
        isLoading: Boolean(activeCycleKey) && state.settledCycleKey !== activeCycleKey,
        error: matchesOwner ? state.error : null,
        errorKind: matchesOwner ? state.errorKind : 'NONE',
        access,
        schoolName: classification === 'SCHOOL' ? schoolName : null,
        reload,
    };
}
