import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type SetStateAction,
} from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { PERMISSIONS } from '../../../constants/permissions';
import {
    useSchoolStaffDirectory,
    type StaffDirectoryQueryState,
} from '../../school-admin/hooks/useSchoolStaffDirectory';
import type { SchoolStaffAccount } from '../../school-admin/types/school-staff.types';
import { ApiError } from '../../../services/api/api-error';
import type { AuthenticatedUser } from '../../../types/auth';
import {
    deriveSchoolOwnerKey,
    deriveVerifiedSchoolOwnerIdentity,
    shouldCommitScopedOwnerResponse,
} from '../../../utils/school-owner-scope';
import {
    TEACHER_PERMISSION_CATEGORY_GROUPS,
    areTeacherPermissionSetsEqual,
    isTeacherFunctionalPermissionKey,
    partitionAccountPermissionsByTeacherScope,
    sortTeacherFunctionalPermissions,
    validateTeacherFunctionalPermissions,
    type TeacherFunctionalPermissionKey,
    type TeacherPermissionCategory,
} from '../constants/teacher-permissions';
import {
    areTeacherProfileFormsEqual,
    createEmptyTeacherProfileFormValues,
    createTeacherProfileFormValues,
    mapBackendTeacherProfileFieldErrors,
    validateTeacherProfileForm,
} from '../schemas/teacher-profile-schema';
import {
    filterVerifiedTeacherAccounts,
    filterVerifiedTeacherInvitations,
    getTeacherProfile,
    isTeacherBackendUnavailableError,
    updateTeacherFunctionalPermissions,
    updateTeacherProfile,
} from '../services/teacher-management-service';
import type {
    TeacherDirectoryStatusFilter,
    TeacherProfileFieldErrors,
    TeacherProfileFormValues,
    TeacherProfileRecord,
} from '../types/teacher-management.types';

export interface TeacherOperationErrorState {
    message: string;
    isBackendUnavailable: boolean;
}

export interface TeacherDirectoryQueryState {
    accountsPage: number;
    invitationsPage: number;
    limit: number;
    search: string;
    statusFilter: TeacherDirectoryStatusFilter;
}

interface UseTeacherManagementOptions {
    actor: AuthenticatedUser | null;
    expectedTenantId: string | null;
    enabled: boolean;
    canReadTeachers: boolean;
    canUpdateTeacher: boolean;
    canManageTeacherPermissions: boolean;
}

const DEFAULT_TEACHER_DIRECTORY_QUERY: TeacherDirectoryQueryState = {
    accountsPage: 1,
    invitationsPage: 1,
    limit: 10,
    search: '',
    statusFilter: 'ALL',
};

/**
 * Owner-scoped teacher detail state. `ownerKey` records which verified
 * tenant/user (and read-permission scope) the loaded profile belongs to, so a
 * previous owner's detail can never be surfaced once the active owner changes.
 */
interface ScopedTeacherDetailState {
    ownerKey: string | null;
    account: SchoolStaffAccount | null;
    record: TeacherProfileRecord | null;
    profileLoading: boolean;
    hasLoadedProfile: boolean;
    profileError: TeacherOperationErrorState | null;
    formValues: TeacherProfileFormValues;
    savedFormValues: TeacherProfileFormValues;
    fieldErrors: TeacherProfileFieldErrors;
    isSaving: boolean;
    saveError: TeacherOperationErrorState | null;
    saveSuccessMessage: string | null;
    savedTeacherPermissions: TeacherFunctionalPermissionKey[];
    draftTeacherPermissions: TeacherFunctionalPermissionKey[];
    hasExplicitTeacherPermissionScope: boolean;
    isSavingPermissions: boolean;
    permissionsSaveError: TeacherOperationErrorState | null;
    permissionsSaveSuccessMessage: string | null;
}

const EMPTY_TEACHER_DETAIL_STATE: ScopedTeacherDetailState = {
    ownerKey: null,
    account: null,
    record: null,
    profileLoading: false,
    hasLoadedProfile: false,
    profileError: null,
    formValues: createEmptyTeacherProfileFormValues(),
    savedFormValues: createEmptyTeacherProfileFormValues(),
    fieldErrors: {},
    isSaving: false,
    saveError: null,
    saveSuccessMessage: null,
    savedTeacherPermissions: [],
    draftTeacherPermissions: [],
    hasExplicitTeacherPermissionScope: false,
    isSavingPermissions: false,
    permissionsSaveError: null,
    permissionsSaveSuccessMessage: null,
};

interface ScopedTeacherQueryState {
    ownerKey: string | null;
    value: TeacherDirectoryQueryState;
}

const EMPTY_TEACHER_QUERY_STATE: ScopedTeacherQueryState = {
    ownerKey: null,
    value: DEFAULT_TEACHER_DIRECTORY_QUERY,
};

export function useTeacherManagement({
    actor,
    expectedTenantId,
    enabled,
    canReadTeachers,
    canUpdateTeacher,
    canManageTeacherPermissions,
}: UseTeacherManagementOptions) {
    const { classification } = useTenantContext();

    // Verified owner identity derived from the authenticated SCHOOL session and the
    // active tenant. Fails closed (null) on classification mismatch, missing/blank
    // user id, blank tenant id, or tenant/user mismatch.
    const identity = useMemo(
        () => deriveVerifiedSchoolOwnerIdentity(actor, expectedTenantId, classification),
        [actor, expectedTenantId, classification]
    );
    const verifiedTenantId = identity?.tenantId ?? null;

    const directoryEnabled =
        enabled && canReadTeachers && Boolean(verifiedTenantId) && Boolean(identity);

    // Permission-scoped owner keys. A revoked read permission (or a tenant/user
    // change) deterministically drops or changes the key and hides prior data.
    const detailOwnerKey = deriveSchoolOwnerKey(
        identity,
        directoryEnabled,
        PERMISSIONS.TEACHERS.READ
    );
    const permissionsOwnerKey = deriveSchoolOwnerKey(
        identity,
        directoryEnabled && canManageTeacherPermissions,
        PERMISSIONS.TEACHERS.MANAGE_PERMISSIONS
    );

    const [queryState, setQueryState] = useState<ScopedTeacherQueryState>(
        EMPTY_TEACHER_QUERY_STATE
    );

    const query = useMemo(
        () =>
            detailOwnerKey && queryState.ownerKey === detailOwnerKey
                ? queryState.value
                : DEFAULT_TEACHER_DIRECTORY_QUERY,
        [detailOwnerKey, queryState]
    );

    const staffDirectoryQuery = useMemo<StaffDirectoryQueryState>(
        () => ({
            accountsPage: query.accountsPage,
            invitationsPage: query.invitationsPage,
            limit: query.limit,
            search: query.search,
            role: 'TEACHER',
            statusFilter: query.statusFilter,
        }),
        [query]
    );

    const {
        accounts: rawAccounts,
        setAccounts,
        accountsPagination,
        accountsLoading,
        accountsError,
        showAccountsSection,
        invitations: rawInvitations,
        invitationsPagination,
        invitationsLoading,
        invitationsError,
        showInvitationsSection,
        reloadDirectory,
    } = useSchoolStaffDirectory(staffDirectoryQuery, verifiedTenantId, directoryEnabled);

    const teachers = useMemo(
        () => filterVerifiedTeacherAccounts(rawAccounts, verifiedTenantId),
        [rawAccounts, verifiedTenantId]
    );

    const teacherInvitations = useMemo(
        () => filterVerifiedTeacherInvitations(rawInvitations, verifiedTenantId),
        [rawInvitations, verifiedTenantId]
    );

    const excludedNonTeacherCount = Math.max(0, rawAccounts.length - teachers.length);
    const excludedNonTeacherInvitationCount = Math.max(
        0,
        rawInvitations.length - teacherInvitations.length
    );

    const [detailState, setDetailState] = useState<ScopedTeacherDetailState>(
        EMPTY_TEACHER_DETAIL_STATE
    );

    const profileAbortRef = useRef<AbortController | null>(null);
    const activeDetailOwnerRef = useRef<string | null>(detailOwnerKey);
    const activePermissionsOwnerRef = useRef<string | null>(permissionsOwnerKey);
    const detailVersionRef = useRef(0);
    const permissionsVersionRef = useRef(0);
    const inFlightSaveOwnerRef = useRef<string | null>(null);
    const inFlightSavePermissionsOwnerRef = useRef<string | null>(null);
    const userEditedPermissionsDuringLoadRef = useRef(false);

    const setQuery = useCallback((updater: SetStateAction<TeacherDirectoryQueryState>) => {
        const currentOwner = activeDetailOwnerRef.current;
        if (!currentOwner) return;
        setQueryState((prev) => {
            const base =
                prev.ownerKey === currentOwner ? prev.value : DEFAULT_TEACHER_DIRECTORY_QUERY;
            const next = typeof updater === 'function' ? updater(base) : updater;
            return { ownerKey: currentOwner, value: next };
        });
    }, []);

    // Track the active detail owner synchronously on the next commit and invalidate
    // any in-flight profile request / mutation for the previous owner (also on
    // unmount) so a stale response can never commit.
    useEffect(() => {
        activeDetailOwnerRef.current = detailOwnerKey;
        const leavingOwnerKey = detailOwnerKey;
        return () => {
            if (activeDetailOwnerRef.current === leavingOwnerKey) {
                activeDetailOwnerRef.current = null;
            }
            detailVersionRef.current += 1;
            profileAbortRef.current?.abort();
            if (inFlightSaveOwnerRef.current === leavingOwnerKey) {
                inFlightSaveOwnerRef.current = null;
            }
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setDetailState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_TEACHER_DETAIL_STATE : prev
                    );
                    setQueryState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_TEACHER_QUERY_STATE : prev
                    );
                });
            }
        };
    }, [detailOwnerKey]);

    useEffect(() => {
        activePermissionsOwnerRef.current = permissionsOwnerKey;
        const leavingOwnerKey = permissionsOwnerKey;
        return () => {
            if (activePermissionsOwnerRef.current === leavingOwnerKey) {
                activePermissionsOwnerRef.current = null;
            }
            permissionsVersionRef.current += 1;
            if (inFlightSavePermissionsOwnerRef.current === leavingOwnerKey) {
                inFlightSavePermissionsOwnerRef.current = null;
            }
            if (leavingOwnerKey) {
                userEditedPermissionsDuringLoadRef.current = false;
                queueMicrotask(() => {
                    setDetailState((prev) =>
                        prev.ownerKey
                            ? {
                                  ...prev,
                                  draftTeacherPermissions: prev.savedTeacherPermissions,
                                  isSavingPermissions: false,
                                  permissionsSaveError: null,
                                  permissionsSaveSuccessMessage: null,
                              }
                            : prev
                    );
                });
            }
        };
    }, [permissionsOwnerKey]);

    // Synchronous return-value gating: only surface detail/permission state that is
    // owned by the active owner key, so no stale render can expose a previous
    // owner's data (an effect-based clear would leak one stale render).
    const isDetailOwned =
        Boolean(detailOwnerKey) && detailState.ownerKey === detailOwnerKey;
    const isPermissionsOwned = isDetailOwned && Boolean(permissionsOwnerKey);

    const gatedAccount = isDetailOwned ? detailState.account : null;
    const gatedRecord = isDetailOwned ? detailState.record : null;
    const gatedFormValues = isDetailOwned
        ? detailState.formValues
        : EMPTY_TEACHER_DETAIL_STATE.formValues;
    const gatedSavedFormValues = isDetailOwned
        ? detailState.savedFormValues
        : EMPTY_TEACHER_DETAIL_STATE.savedFormValues;
    const gatedFieldErrors = isDetailOwned
        ? detailState.fieldErrors
        : EMPTY_TEACHER_DETAIL_STATE.fieldErrors;
    const gatedHasLoadedProfile = isDetailOwned ? detailState.hasLoadedProfile : false;
    const gatedProfileError = isDetailOwned ? detailState.profileError : null;
    const gatedSavedTeacherPermissions = isPermissionsOwned
        ? detailState.savedTeacherPermissions
        : EMPTY_TEACHER_DETAIL_STATE.savedTeacherPermissions;
    const gatedDraftTeacherPermissions = isPermissionsOwned
        ? detailState.draftTeacherPermissions
        : EMPTY_TEACHER_DETAIL_STATE.draftTeacherPermissions;

    const isProfileDirty = useMemo(
        () =>
            gatedHasLoadedProfile &&
            !areTeacherProfileFormsEqual(gatedFormValues, gatedSavedFormValues),
        [gatedFormValues, gatedHasLoadedProfile, gatedSavedFormValues]
    );

    const isPermissionsDirty = useMemo(
        () =>
            !areTeacherPermissionSetsEqual(
                gatedDraftTeacherPermissions,
                gatedSavedTeacherPermissions
            ),
        [gatedDraftTeacherPermissions, gatedSavedTeacherPermissions]
    );

    const isDirty = isProfileDirty || isPermissionsDirty;

    const preservedNonTeacherPermissions = useMemo(
        () =>
            gatedAccount
                ? partitionAccountPermissionsByTeacherScope(gatedAccount.permissions)
                      .preservedNonTeacherPermissions
                : [],
        [gatedAccount]
    );

    const loadTeacherProfileForAccount = useCallback(
        async (account: SchoolStaffAccount) => {
            const capturedOwner = detailOwnerKey;
            const capturedTenantId = verifiedTenantId;
            if (!capturedOwner || !capturedTenantId) {
                return;
            }

            profileAbortRef.current?.abort();
            const controller = new AbortController();
            profileAbortRef.current = controller;
            const currentVersion = ++detailVersionRef.current;

            const fallbackInitial = createTeacherProfileFormValues(account, null);
            const fallbackPartition = partitionAccountPermissionsByTeacherScope(
                account.permissions
            );

            userEditedPermissionsDuringLoadRef.current = false;

            setDetailState({
                ...EMPTY_TEACHER_DETAIL_STATE,
                ownerKey: capturedOwner,
                account,
                record: { account, profile: {} },
                profileLoading: true,
                formValues: fallbackInitial,
                savedFormValues: fallbackInitial,
                savedTeacherPermissions: fallbackPartition.teacherPermissions,
                draftTeacherPermissions: fallbackPartition.teacherPermissions,
            });

            try {
                const response = await getTeacherProfile(
                    account.id,
                    capturedTenantId,
                    account,
                    controller.signal
                );
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeDetailOwnerRef.current,
                        capturedOwner,
                        detailVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                const nextValues = createTeacherProfileFormValues(
                    response.teacher.account,
                    response.teacher.profile
                );
                const explicitScope = response.teacher.teacherPermissions !== undefined;
                const resolvedTeacherPerms =
                    response.teacher.teacherPermissions ??
                    partitionAccountPermissionsByTeacherScope(response.teacher.account.permissions)
                        .teacherPermissions;

                setDetailState((prev) => {
                    if (prev.ownerKey !== capturedOwner) {
                        return prev;
                    }
                    return {
                        ...prev,
                        account: response.teacher.account,
                        record: response.teacher,
                        formValues: nextValues,
                        savedFormValues: nextValues,
                        savedTeacherPermissions: resolvedTeacherPerms,
                        hasExplicitTeacherPermissionScope: explicitScope,
                        draftTeacherPermissions: userEditedPermissionsDuringLoadRef.current
                            ? prev.draftTeacherPermissions
                            : resolvedTeacherPerms,
                        hasLoadedProfile: true,
                        profileError: null,
                    };
                });
            } catch (error: unknown) {
                if (error instanceof ApiError && error.isCancellation) {
                    return;
                }
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeDetailOwnerRef.current,
                        capturedOwner,
                        detailVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                const unavailable = isTeacherBackendUnavailableError(error);
                setDetailState((prev) => {
                    if (prev.ownerKey !== capturedOwner) {
                        return prev;
                    }
                    return {
                        ...prev,
                        hasLoadedProfile: false,
                        profileError: {
                            message: unavailable
                                ? 'Teacher professional profile endpoint is currently unavailable or pending backend implementation.'
                                : error instanceof Error && error.message
                                  ? error.message
                                  : 'Unable to load teacher professional profile details.',
                            isBackendUnavailable: unavailable,
                        },
                    };
                });
            } finally {
                if (
                    activeDetailOwnerRef.current === capturedOwner &&
                    detailVersionRef.current === currentVersion
                ) {
                    setDetailState((prev) =>
                        prev.ownerKey === capturedOwner
                            ? { ...prev, profileLoading: false }
                            : prev
                    );
                }
            }
        },
        [detailOwnerKey, verifiedTenantId]
    );

    const openTeacherDetail = useCallback(
        (account: SchoolStaffAccount) => {
            if (!detailOwnerKey) return;
            void loadTeacherProfileForAccount(account);
        },
        [detailOwnerKey, loadTeacherProfileForAccount]
    );

    const retryLoadTeacherProfile = useCallback(() => {
        if (!gatedAccount || !detailOwnerKey) return;
        void loadTeacherProfileForAccount(gatedAccount);
    }, [detailOwnerKey, gatedAccount, loadTeacherProfileForAccount]);

    const closeTeacherDetail = useCallback(() => {
        profileAbortRef.current?.abort();
        detailVersionRef.current += 1;
        userEditedPermissionsDuringLoadRef.current = false;
        setDetailState(EMPTY_TEACHER_DETAIL_STATE);
    }, []);

    const updateFormField = useCallback(
        <K extends keyof TeacherProfileFormValues>(
            field: K,
            value: TeacherProfileFormValues[K]
        ) => {
            setDetailState((prev) => {
                const activeOwner = activeDetailOwnerRef.current;
                if (!activeOwner || prev.ownerKey !== activeOwner) {
                    return prev;
                }
                return {
                    ...prev,
                    formValues: { ...prev.formValues, [field]: value },
                    fieldErrors: prev.fieldErrors[field]
                        ? { ...prev.fieldErrors, [field]: undefined }
                        : prev.fieldErrors,
                    saveError: null,
                    saveSuccessMessage: null,
                };
            });
        },
        []
    );

    const resetProfileForm = useCallback(() => {
        setDetailState((prev) => {
            const activeOwner = activeDetailOwnerRef.current;
            if (!activeOwner || prev.ownerKey !== activeOwner) {
                return prev;
            }
            return {
                ...prev,
                formValues: prev.savedFormValues,
                fieldErrors: {},
                saveError: null,
                saveSuccessMessage: null,
            };
        });
    }, []);

    const saveTeacherProfile = useCallback(async (): Promise<boolean> => {
        const capturedOwner = detailOwnerKey;
        const capturedTenantId = verifiedTenantId;
        const capturedVersion = detailVersionRef.current;

        if (!capturedOwner || !isDetailOwned || inFlightSaveOwnerRef.current === capturedOwner) {
            return false;
        }

        if (!capturedTenantId || !gatedAccount) {
            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          saveError: {
                              message:
                                  'A verified school session and selected teacher are required.',
                              isBackendUnavailable: false,
                          },
                      }
                    : prev
            );
            return false;
        }
        if (!canUpdateTeacher) {
            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          saveError: {
                              message:
                                  'Your account lacks teachers.update permission to modify teacher profiles.',
                              isBackendUnavailable: false,
                          },
                      }
                    : prev
            );
            return false;
        }
        if (!gatedHasLoadedProfile || gatedProfileError) {
            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          saveError: {
                              message:
                                  'Teacher professional profile must be loaded from the backend before saving edits.',
                              isBackendUnavailable: Boolean(
                                  gatedProfileError?.isBackendUnavailable
                              ),
                          },
                      }
                    : prev
            );
            return false;
        }

        const validation = validateTeacherProfileForm(gatedFormValues);
        if (!validation.valid) {
            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          fieldErrors: validation.fieldErrors,
                          saveError: {
                              message:
                                  'Please correct the highlighted teacher profile validation errors.',
                              isBackendUnavailable: false,
                          },
                      }
                    : prev
            );
            return false;
        }

        inFlightSaveOwnerRef.current = capturedOwner;
        setDetailState((prev) =>
            prev.ownerKey === capturedOwner
                ? {
                      ...prev,
                      isSaving: true,
                      fieldErrors: {},
                      saveError: null,
                      saveSuccessMessage: null,
                  }
                : prev
        );

        try {
            const response = await updateTeacherProfile(
                gatedAccount.id,
                validation.payload,
                capturedTenantId,
                gatedAccount
            );

            if (
                !shouldCommitScopedOwnerResponse(
                    activeDetailOwnerRef.current,
                    capturedOwner,
                    detailVersionRef.current,
                    capturedVersion,
                    false
                )
            ) {
                return false;
            }

            const nextValues = createTeacherProfileFormValues(
                response.teacher.account,
                response.teacher.profile
            );

            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          record: response.teacher,
                          account: response.teacher.account,
                          formValues: nextValues,
                          savedFormValues: nextValues,
                          saveSuccessMessage:
                              response.message ?? 'Teacher professional profile updated.',
                      }
                    : prev
            );

            setAccounts((prev) =>
                prev.map((item) =>
                    item.id === response.teacher.account.id ? response.teacher.account : item
                )
            );
            return true;
        } catch (error: unknown) {
            if (
                !shouldCommitScopedOwnerResponse(
                    activeDetailOwnerRef.current,
                    capturedOwner,
                    detailVersionRef.current,
                    capturedVersion,
                    false
                )
            ) {
                return false;
            }

            if (error instanceof ApiError && error.validationErrors) {
                setDetailState((prev) =>
                    prev.ownerKey === capturedOwner
                        ? {
                              ...prev,
                              fieldErrors: mapBackendTeacherProfileFieldErrors(
                                  error.validationErrors
                              ),
                          }
                        : prev
                );
            }
            const unavailable = isTeacherBackendUnavailableError(error);
            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          saveError: {
                              message: unavailable
                                  ? 'Teacher profile update endpoint is currently unavailable or pending backend implementation. Changes were not saved.'
                                  : error instanceof Error && error.message
                                    ? error.message
                                    : 'Unable to update teacher professional profile.',
                              isBackendUnavailable: unavailable,
                          },
                      }
                    : prev
            );
            return false;
        } finally {
            if (inFlightSaveOwnerRef.current === capturedOwner) {
                inFlightSaveOwnerRef.current = null;
            }
            setDetailState((prev) =>
                prev.ownerKey === capturedOwner ? { ...prev, isSaving: false } : prev
            );
        }
    }, [
        canUpdateTeacher,
        detailOwnerKey,
        gatedAccount,
        gatedFormValues,
        gatedHasLoadedProfile,
        gatedProfileError,
        isDetailOwned,
        setAccounts,
        verifiedTenantId,
    ]);

    const applyAccountUpdate = useCallback(
        (updatedAccount: SchoolStaffAccount) => {
            const activeOwner = activeDetailOwnerRef.current;
            if (!activeOwner) return;
            setAccounts((prev) =>
                prev.map((item) => (item.id === updatedAccount.id ? updatedAccount : item))
            );
            setDetailState((prev) => {
                if (
                    prev.ownerKey !== activeOwner ||
                    !prev.account ||
                    prev.account.id !== updatedAccount.id
                ) {
                    return prev;
                }
                return {
                    ...prev,
                    account: updatedAccount,
                    record:
                        prev.record && prev.record.account.id === updatedAccount.id
                            ? { ...prev.record, account: updatedAccount }
                            : prev.record,
                };
            });
        },
        [setAccounts]
    );

    const toggleTeacherPermission = useCallback(
        (permission: TeacherFunctionalPermissionKey) => {
            if (
                !directoryEnabled ||
                !canManageTeacherPermissions ||
                !permissionsOwnerKey ||
                !isDetailOwned ||
                inFlightSavePermissionsOwnerRef.current === permissionsOwnerKey ||
                !isTeacherFunctionalPermissionKey(permission)
            ) {
                return;
            }

            const currentDetailOwner = activeDetailOwnerRef.current;
            const currentPermsOwner = activePermissionsOwnerRef.current;
            if (currentDetailOwner !== detailOwnerKey || currentPermsOwner !== permissionsOwnerKey) {
                return;
            }

            userEditedPermissionsDuringLoadRef.current = true;
            setDetailState((prev) => {
                if (!prev.ownerKey || prev.ownerKey !== currentDetailOwner) {
                    return prev;
                }
                return {
                    ...prev,
                    permissionsSaveError: null,
                    permissionsSaveSuccessMessage: null,
                    draftTeacherPermissions: prev.draftTeacherPermissions.includes(permission)
                        ? prev.draftTeacherPermissions.filter((item) => item !== permission)
                        : sortTeacherFunctionalPermissions([
                              ...prev.draftTeacherPermissions,
                              permission,
                          ]),
                };
            });
        },
        [
            canManageTeacherPermissions,
            detailOwnerKey,
            directoryEnabled,
            isDetailOwned,
            permissionsOwnerKey,
        ]
    );

    const setTeacherPermissionCategorySelection = useCallback(
        (category: TeacherPermissionCategory, selected: boolean) => {
            if (
                !directoryEnabled ||
                !canManageTeacherPermissions ||
                !permissionsOwnerKey ||
                !isDetailOwned ||
                inFlightSavePermissionsOwnerRef.current === permissionsOwnerKey
            ) {
                return;
            }

            const currentDetailOwner = activeDetailOwnerRef.current;
            const currentPermsOwner = activePermissionsOwnerRef.current;
            if (currentDetailOwner !== detailOwnerKey || currentPermsOwner !== permissionsOwnerKey) {
                return;
            }

            const group = TEACHER_PERMISSION_CATEGORY_GROUPS.find(
                (item) => item.category === category
            );
            if (!group) return;

            const categoryKeys = group.definitions.map((def) => def.key);
            const categorySet = new Set<string>(categoryKeys);

            userEditedPermissionsDuringLoadRef.current = true;
            setDetailState((prev) => {
                if (!prev.ownerKey || prev.ownerKey !== currentDetailOwner) {
                    return prev;
                }
                const remaining = prev.draftTeacherPermissions.filter(
                    (item) => !categorySet.has(item)
                );
                return {
                    ...prev,
                    permissionsSaveError: null,
                    permissionsSaveSuccessMessage: null,
                    draftTeacherPermissions: selected
                        ? sortTeacherFunctionalPermissions([...remaining, ...categoryKeys])
                        : sortTeacherFunctionalPermissions(remaining),
                };
            });
        },
        [
            canManageTeacherPermissions,
            detailOwnerKey,
            directoryEnabled,
            isDetailOwned,
            permissionsOwnerKey,
        ]
    );

    const resetTeacherPermissions = useCallback(() => {
        setDetailState((prev) => {
            const activeOwner = activeDetailOwnerRef.current;
            if (!activeOwner || prev.ownerKey !== activeOwner || !activePermissionsOwnerRef.current) {
                return prev;
            }
            return {
                ...prev,
                draftTeacherPermissions: prev.savedTeacherPermissions,
                permissionsSaveError: null,
                permissionsSaveSuccessMessage: null,
            };
        });
    }, []);

    const saveTeacherPermissions = useCallback(async (): Promise<boolean> => {
        const capturedOwner = detailOwnerKey;
        const capturedPermsOwner = permissionsOwnerKey;
        const capturedTenantId = verifiedTenantId;
        const capturedVersion = detailVersionRef.current;
        const capturedPermsVersion = permissionsVersionRef.current;

        if (
            !capturedOwner ||
            !isDetailOwned ||
            !capturedPermsOwner ||
            inFlightSavePermissionsOwnerRef.current === capturedPermsOwner
        ) {
            return false;
        }

        if (!capturedTenantId || !gatedAccount || !actor) {
            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          permissionsSaveError: {
                              message:
                                  'A verified school session and selected teacher are required.',
                              isBackendUnavailable: false,
                          },
                      }
                    : prev
            );
            return false;
        }
        if (!canManageTeacherPermissions) {
            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          permissionsSaveError: {
                              message:
                                  'Your account lacks teachers.manage_permissions permission to modify teacher permissions.',
                              isBackendUnavailable: false,
                          },
                      }
                    : prev
            );
            return false;
        }
        if (!isPermissionsDirty) {
            return false;
        }

        const validation = validateTeacherFunctionalPermissions(gatedDraftTeacherPermissions);
        if (!validation.valid) {
            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          permissionsSaveError: {
                              message:
                                  'Security validation failed: Only allowlisted Teacher functional permissions may be saved.',
                              isBackendUnavailable: false,
                          },
                      }
                    : prev
            );
            return false;
        }

        inFlightSavePermissionsOwnerRef.current = capturedPermsOwner;
        setDetailState((prev) =>
            prev.ownerKey === capturedOwner
                ? {
                      ...prev,
                      isSavingPermissions: true,
                      permissionsSaveError: null,
                      permissionsSaveSuccessMessage: null,
                  }
                : prev
        );

        try {
            const response = await updateTeacherFunctionalPermissions({
                teacherId: gatedAccount.id,
                nextTeacherPermissions: validation.keys,
                previousTeacherPermissions: gatedSavedTeacherPermissions,
                expectedTenantId: capturedTenantId,
                fallbackAccount: gatedAccount,
                actor,
            });

            if (
                !shouldCommitScopedOwnerResponse(
                    activeDetailOwnerRef.current,
                    capturedOwner,
                    detailVersionRef.current,
                    capturedVersion,
                    false
                ) ||
                !shouldCommitScopedOwnerResponse(
                    activePermissionsOwnerRef.current,
                    capturedPermsOwner,
                    permissionsVersionRef.current,
                    capturedPermsVersion,
                    false
                )
            ) {
                return false;
            }

            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          savedTeacherPermissions: response.teacherPermissions,
                          draftTeacherPermissions: response.teacherPermissions,
                          hasExplicitTeacherPermissionScope: true,
                          permissionsSaveSuccessMessage:
                              response.message ?? 'Teacher functional permissions updated.',
                      }
                    : prev
            );

            setAccounts((prev) =>
                prev.map((item) => (item.id === response.account.id ? response.account : item))
            );
            return true;
        } catch (error: unknown) {
            if (
                !shouldCommitScopedOwnerResponse(
                    activeDetailOwnerRef.current,
                    capturedOwner,
                    detailVersionRef.current,
                    capturedVersion,
                    false
                ) ||
                !shouldCommitScopedOwnerResponse(
                    activePermissionsOwnerRef.current,
                    capturedPermsOwner,
                    permissionsVersionRef.current,
                    capturedPermsVersion,
                    false
                )
            ) {
                return false;
            }

            const unavailable = isTeacherBackendUnavailableError(error);
            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          permissionsSaveError: {
                              message: unavailable
                                  ? 'Teacher permissions update endpoint is currently unavailable or pending backend implementation. Changes were not saved.'
                                  : error instanceof Error && error.message
                                    ? error.message
                                    : 'Unable to update teacher functional permissions.',
                              isBackendUnavailable: unavailable,
                          },
                      }
                    : prev
            );
            return false;
        } finally {
            if (inFlightSavePermissionsOwnerRef.current === capturedPermsOwner) {
                inFlightSavePermissionsOwnerRef.current = null;
            }
            setDetailState((prev) =>
                prev.ownerKey === capturedOwner
                    ? { ...prev, isSavingPermissions: false }
                    : prev
            );
        }
    }, [
        actor,
        canManageTeacherPermissions,
        detailOwnerKey,
        gatedAccount,
        gatedDraftTeacherPermissions,
        gatedSavedTeacherPermissions,
        isDetailOwned,
        isPermissionsDirty,
        permissionsOwnerKey,
        setAccounts,
        verifiedTenantId,
    ]);

    useEffect(() => {
        if (!gatedAccount || !isDirty) {
            return;
        }

        const handleBeforeUnload = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = '';
        };

        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload);
        };
    }, [gatedAccount, isDirty]);

    return {
        query,
        setQuery,
        teachers,
        accountsPagination,
        accountsLoading,
        accountsError,
        showAccountsSection,
        teacherInvitations,
        invitationsPagination,
        invitationsLoading,
        invitationsError,
        showInvitationsSection,
        excludedNonTeacherCount,
        excludedNonTeacherInvitationCount,
        reloadDirectory,
        selectedAccount: gatedAccount,
        teacherRecord: gatedRecord,
        profileLoading: isDetailOwned ? detailState.profileLoading : false,
        hasLoadedProfile: gatedHasLoadedProfile,
        profileError: gatedProfileError,
        formValues: gatedFormValues,
        fieldErrors: gatedFieldErrors,
        isDirty,
        isProfileDirty,
        isSaving: isDetailOwned ? detailState.isSaving : false,
        saveError: isDetailOwned ? detailState.saveError : null,
        saveSuccessMessage: isDetailOwned ? detailState.saveSuccessMessage : null,
        savedTeacherPermissions: gatedSavedTeacherPermissions,
        draftTeacherPermissions: gatedDraftTeacherPermissions,
        preservedNonTeacherPermissions,
        hasExplicitTeacherPermissionScope: isPermissionsOwned
            ? detailState.hasExplicitTeacherPermissionScope
            : false,
        isPermissionsDirty,
        isSavingPermissions: isPermissionsOwned ? detailState.isSavingPermissions : false,
        permissionsSaveError: isPermissionsOwned ? detailState.permissionsSaveError : null,
        permissionsSaveSuccessMessage: isPermissionsOwned
            ? detailState.permissionsSaveSuccessMessage
            : null,
        openTeacherDetail,
        retryLoadTeacherProfile,
        closeTeacherDetail,
        updateFormField,
        resetProfileForm,
        saveTeacherProfile,
        toggleTeacherPermission,
        setTeacherPermissionCategorySelection,
        resetTeacherPermissions,
        saveTeacherPermissions,
        applyAccountUpdate,
    };
}
