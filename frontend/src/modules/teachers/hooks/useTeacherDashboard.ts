import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { SCHOOL_TEACHER_ROUTE_PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { usePermissions } from '../../../hooks/usePermissions';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import {
    formatTeacherPortalOperationError,
    isTeacherPortalBackendUnavailableError,
    isTeacherPortalSecurityOrContractError,
    listMyTeachingAssignments,
} from '../services/teacher-portal-service';
import type { TeacherAssignedCourseRecord } from '../types/teacher-portal.types';
import {
    deriveTeacherOwnerKey,
    deriveTeacherPortalSession,
    shouldCommitScopedTeacherResponse,
} from '../utils/teacher-owner-scope';

export type TeacherPortalErrorKind =
    | 'NONE'
    | 'BACKEND_UNAVAILABLE'
    | 'PERMISSION_DENIED'
    | 'AUTH_ERROR'
    | 'SECURITY_OR_CONTRACT'
    | 'REQUEST_FAILED';

export interface TeacherDashboardState {
    assignments: TeacherAssignedCourseRecord[];
    assignmentsPagination: PaginationMeta | null;
    isLoading: boolean;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
    authOrTenantError: string | null;

    // Verified school & role context
    isSchoolSessionValid: boolean;
    schoolName: string | null;
    tenantId: string | null;
    hostname: string;

    // Permission flags synchronized with SCHOOL_TEACHER_ROUTE_PERMISSIONS
    canViewClasses: boolean;
    canViewStudentRoster: boolean;
    canViewAssignments: boolean;
    canViewAttendance: boolean;
    canViewAssessments: boolean;
    canViewAnnouncements: boolean;
    hasAnyWorkspacePermission: boolean;
    hasZeroPermissions: boolean;

    reload: () => void;
}

const DASHBOARD_ASSIGNMENTS_PREVIEW_LIMIT = 20;

interface ScopedTeacherDashboardState {
    ownerKey: string | null;
    requestKey: string | null;
    assignments: TeacherAssignedCourseRecord[];
    pagination: PaginationMeta | null;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
}

export function useTeacherDashboard(): TeacherDashboardState {
    const { user, isAuthenticated } = useAuth();
    const { tenantId, schoolName, hostname, classification } = useTenantContext();
    const { hasAllPermissions, hasRole } = usePermissions();

    const isTeacherRole = hasRole('TEACHER');
    const canViewClasses = hasAllPermissions([...SCHOOL_TEACHER_ROUTE_PERMISSIONS.CLASSES]);
    const canViewStudentRoster = hasAllPermissions([
        ...SCHOOL_TEACHER_ROUTE_PERMISSIONS.CLASSES_ROSTER,
    ]);
    const canViewAssignments = hasAllPermissions([
        ...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSIGNMENTS,
    ]);
    const canViewAttendance = hasAllPermissions([
        ...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ATTENDANCE,
    ]);
    const canViewAssessments = hasAllPermissions([
        ...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ASSESSMENTS,
    ]);
    const canViewAnnouncements = hasAllPermissions([
        ...SCHOOL_TEACHER_ROUTE_PERMISSIONS.ANNOUNCEMENTS,
    ]);

    const hasAnyWorkspacePermission =
        canViewClasses ||
        canViewAssignments ||
        canViewAttendance ||
        canViewAssessments ||
        canViewAnnouncements;

    const session = useMemo(
        () =>
            deriveTeacherPortalSession(
                user,
                tenantId,
                classification,
                isTeacherRole,
                isAuthenticated,
                {
                    mismatchedTenant:
                        'Tenant validation failed: Your authenticated session does not belong to the active school.',
                    missingTenant:
                        'Active school tenant context could not be verified for this domain.',
                }
            ),
        [classification, isAuthenticated, isTeacherRole, tenantId, user]
    );
    const { identity, isSchoolSessionValid, authOrTenantError } = session;

    const hasZeroPermissions = Boolean(
        identity && user && Array.isArray(user.permissions) && user.permissions.length === 0
    );

    const ownerKey = deriveTeacherOwnerKey(
        identity,
        canViewClasses,
        SCHOOL_TEACHER_ROUTE_PERMISSIONS.CLASSES.join('+')
    );

    const [dashboardState, setDashboardState] = useState<ScopedTeacherDashboardState>({
        ownerKey: null,
        requestKey: null,
        assignments: [],
        pagination: null,
        error: null,
        errorKind: 'NONE',
    });
    const [reloadCounter, setReloadCounter] = useState<number>(0);

    const activeOwnerRef = useRef<string | null>(ownerKey);
    const requestVersionRef = useRef<number>(0);

    const requestKey = ownerKey ? `${ownerKey}|${reloadCounter}` : null;
    const isLoading = Boolean(requestKey && dashboardState.requestKey !== requestKey);

    const reload = useCallback(() => {
        if (!ownerKey) return;
        setReloadCounter((prev) => prev + 1);
    }, [ownerKey]);

    useEffect(() => {
        activeOwnerRef.current = ownerKey;
        return () => {
            requestVersionRef.current += 1;
        };
    }, [ownerKey]);

    useEffect(() => {
        const currentVersion = ++requestVersionRef.current;
        if (!identity || !user || !ownerKey || !requestKey) {
            return;
        }

        const capturedOwner = ownerKey;
        const abortController = new AbortController();

        listMyTeachingAssignments(
            { page: 1, limit: DASHBOARD_ASSIGNMENTS_PREVIEW_LIMIT },
            identity.tenantId,
            user,
            abortController.signal
        )
            .then((response) => {
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeOwnerRef.current,
                        capturedOwner,
                        requestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setDashboardState({
                    ownerKey: capturedOwner,
                    requestKey,
                    assignments: response.items,
                    pagination: response.pagination ?? null,
                    error: null,
                    errorKind: 'NONE',
                });
            })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.isCancellation) return;
                if (
                    !shouldCommitScopedTeacherResponse(
                        activeOwnerRef.current,
                        capturedOwner,
                        requestVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                let nextKind: TeacherPortalErrorKind = 'REQUEST_FAILED';
                let nextError = formatTeacherPortalOperationError(
                    err,
                    'Unable to load your assigned classes right now.'
                );

                if (isTeacherPortalSecurityOrContractError(err)) {
                    nextKind = 'SECURITY_OR_CONTRACT';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Teaching assignment response failed tenant or teacher ownership validation.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 401) {
                    nextKind = 'AUTH_ERROR';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'Your school authentication session could not be verified.'
                    );
                } else if (err instanceof ApiError && err.statusCode === 403) {
                    nextKind = 'PERMISSION_DENIED';
                    nextError = formatTeacherPortalOperationError(
                        err,
                        'You do not have permission to view assigned courses.'
                    );
                } else if (isTeacherPortalBackendUnavailableError(err)) {
                    nextKind = 'BACKEND_UNAVAILABLE';
                    nextError =
                        'Teaching assignments endpoint (GET /teacher/assignments) is awaiting backend implementation.';
                }

                setDashboardState({
                    ownerKey: capturedOwner,
                    requestKey,
                    assignments: [],
                    pagination: null,
                    error: nextError,
                    errorKind: nextKind,
                });
            });

        return () => {
            abortController.abort();
        };
    }, [identity, user, ownerKey, requestKey]);

    const isOwned = Boolean(ownerKey) && dashboardState.ownerKey === ownerKey;

    return {
        assignments: isOwned ? dashboardState.assignments : [],
        assignmentsPagination: isOwned ? dashboardState.pagination : null,
        isLoading,
        error: isOwned ? dashboardState.error : null,
        errorKind: isOwned ? dashboardState.errorKind : 'NONE',
        authOrTenantError,
        isSchoolSessionValid,
        schoolName: isSchoolSessionValid ? (schoolName ?? null) : null,
        tenantId: identity ? identity.tenantId : null,
        hostname,
        canViewClasses,
        canViewStudentRoster,
        canViewAssignments,
        canViewAttendance,
        canViewAssessments,
        canViewAnnouncements,
        hasAnyWorkspacePermission,
        hasZeroPermissions,
        reload,
    };
}
