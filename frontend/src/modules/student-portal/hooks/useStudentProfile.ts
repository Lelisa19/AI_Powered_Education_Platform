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
    getMyStudentProfile,
    isStudentPortalBackendUnavailableError,
    isStudentPortalSecurityOrContractError,
} from '../services/student-portal-service';
import type {
    StudentPortalAccessEvaluation,
    StudentSelfProfileSummary,
} from '../types/student-portal.types';

export interface UseStudentProfileResult {
    profile: StudentSelfProfileSummary | null;
    isLoading: boolean;
    error: string | null;
    errorKind: StudentPortalErrorKind;
    access: StudentPortalAccessEvaluation;
    schoolName: string | null;
    tenantId: string | null;
    reload: () => void;
}

export function useStudentProfile(): UseStudentProfileResult {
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
        profile: StudentSelfProfileSummary | null;
        error: string | null;
        errorKind: StudentPortalErrorKind;
        settledCycleKey: string;
    }>({
        ownerKey: '',
        profile: null,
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
                const profile = await getMyStudentProfile(cleanTenantId, user, controller.signal);
                if (controller.signal.aborted || versionRef.current !== version) return;
                setState({
                    ownerKey: identityKey,
                    profile,
                    error: null,
                    errorKind: 'NONE',
                    settledCycleKey: activeCycleKey,
                });
            } catch (err: unknown) {
                if (controller.signal.aborted || versionRef.current !== version) return;
                if (err instanceof ApiError && err.isCancellation) return;

                const classified = classifyStudentPortalError(
                    err,
                    'Student profile endpoint (GET /student/profile) is awaiting backend implementation.',
                    formatStudentPortalOperationError(
                        err,
                        'Unable to load your student profile right now.'
                    ),
                    isStudentPortalBackendUnavailableError,
                    isStudentPortalSecurityOrContractError
                );
                setState({
                    ownerKey: identityKey,
                    profile: null,
                    error: classified.message,
                    errorKind: classified.kind,
                    settledCycleKey: activeCycleKey,
                });
            }
        })();

        return () => controller.abort();
    }, [activeCycleKey, cleanTenantId, identityKey, isSessionValid, user]);

    // Never expose previous Student or previous tenant records after account/tenant change.
    const matchesCurrentOwner = Boolean(identityKey) && state.ownerKey === identityKey;

    return {
        profile: matchesCurrentOwner ? state.profile : null,
        isLoading: Boolean(activeCycleKey) && state.settledCycleKey !== activeCycleKey,
        error: matchesCurrentOwner ? state.error : null,
        errorKind: matchesCurrentOwner ? state.errorKind : 'NONE',
        access,
        schoolName: classification === 'SCHOOL' ? schoolName : null,
        tenantId: cleanTenantId,
        reload,
    };
}
