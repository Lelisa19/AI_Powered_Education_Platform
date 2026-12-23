import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useAuth } from '../../../hooks/useAuth';
import { ApiError } from '../../../services/api/api-error';
import {
    deriveSchoolOwnerKey,
    deriveVerifiedSchoolOwnerIdentity,
    shouldCommitScopedOwnerResponse,
} from '../../../utils/school-owner-scope';
import {
    listAcademicYears,
    listTermsByAcademicYear,
} from '../../academic/services/academic-structure-service';
import type { AcademicTerm, AcademicYear } from '../../academic/types/academic-structure.types';
import {
    getCategoryDirtyStates,
    getConsequentialSettingsChanges,
    getSettingsCompatibilityWarnings,
    hasAnyDirtySettingsCategory,
    mapBackendSchoolSettingsValidationErrors,
    toSchoolSettingsFormValues,
    validateSchoolSettingsForm,
} from '../schemas/school-settings-schema';
import {
    getSchoolSettings,
    isSchoolSettingsBackendUnavailableError,
    updateSchoolSettings,
} from '../services/school-settings-service';
import type {
    SchoolSettings,
    SchoolSettingsFieldErrors,
    SchoolSettingsFieldName,
    SchoolSettingsFormValues,
} from '../types/school-settings.types';

export interface SchoolSettingsErrorState {
    message: string;
    isBackendUnavailable: boolean;
}

export type SaveSchoolSettingsOutcome =
    | { status: 'saved' }
    | { status: 'validation-error' }
    | { status: 'needs-confirmation'; warnings: string[] }
    | { status: 'failed' }
    | { status: 'blocked' };

/**
 * Owner-scoped settings stream state. `ownerKey` records which verified tenant/user
 * (and permission scope) the stored payload belongs to, so a stale payload can never
 * be surfaced once the active owner changes.
 */
interface ScopedSettingsState {
    ownerKey: string | null;
    requestKey: string | null;
    savedSettings: SchoolSettings | null;
    formValues: SchoolSettingsFormValues | null;
    fieldErrors: SchoolSettingsFieldErrors;
    loadError: SchoolSettingsErrorState | null;
    saveError: SchoolSettingsErrorState | null;
    saveNotice: string | null;
    isSaving: boolean;
}

interface ScopedYearsState {
    ownerKey: string | null;
    requestKey: string | null;
    academicYears: AcademicYear[];
    status: 'idle' | 'loaded' | 'error';
}

interface ScopedTermsState {
    ownerKey: string | null;
    requestKey: string | null;
    terms: AcademicTerm[];
    loadedForYearId: string | null;
}

const EMPTY_SETTINGS_STATE: ScopedSettingsState = {
    ownerKey: null,
    requestKey: null,
    savedSettings: null,
    formValues: null,
    fieldErrors: {},
    loadError: null,
    saveError: null,
    saveNotice: null,
    isSaving: false,
};

const EMPTY_YEARS_STATE: ScopedYearsState = {
    ownerKey: null,
    requestKey: null,
    academicYears: [],
    status: 'idle',
};

const EMPTY_TERMS_STATE: ScopedTermsState = {
    ownerKey: null,
    requestKey: null,
    terms: [],
    loadedForYearId: null,
};

function isAbortOrCancellation(error: unknown, signal: AbortSignal): boolean {
    return (
        signal.aborted ||
        (error instanceof ApiError && error.isCancellation) ||
        (error as { name?: string } | null)?.name === 'AbortError'
    );
}

export function useSchoolSettings(options: {
    tenantId: string | null;
    enabled: boolean;
    canUpdate: boolean;
    canReadAcademicYears: boolean;
    canReadTerms: boolean;
}) {
    const { tenantId, enabled, canUpdate, canReadAcademicYears, canReadTerms } = options;

    const { user } = useAuth();
    const { classification } = useTenantContext();

    const [reloadCounter, setReloadCounter] = useState(0);

    const [settingsState, setSettingsState] =
        useState<ScopedSettingsState>(EMPTY_SETTINGS_STATE);
    const [yearsState, setYearsState] = useState<ScopedYearsState>(EMPTY_YEARS_STATE);
    const [termsState, setTermsState] = useState<ScopedTermsState>(EMPTY_TERMS_STATE);

    const settingsVersionRef = useRef(0);
    const yearsVersionRef = useRef(0);
    const termsVersionRef = useRef(0);
    const inFlightSaveOwnerRef = useRef<string | null>(null);

    const identity = useMemo(
        () => deriveVerifiedSchoolOwnerIdentity(user, tenantId, classification),
        [user, tenantId, classification]
    );
    const verifiedTenantId = identity?.tenantId ?? null;

    // Permission-scoped owner keys. `enabled` is the effective read gate for the
    // profile stream; the academic reference streams additionally require their
    // respective read permissions, so a revoked permission (or a tenant/user change)
    // deterministically changes or drops the owner key and hides prior data.
    const settingsOwnerKey = deriveSchoolOwnerKey(identity, enabled, 'settings.profile');
    const yearsOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && canReadAcademicYears,
        'settings.academic-years'
    );
    const termsOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && canReadAcademicYears && canReadTerms,
        'settings.terms'
    );

    const activeSettingsOwnerRef = useRef<string | null>(settingsOwnerKey);
    const activeYearsOwnerRef = useRef<string | null>(yearsOwnerKey);
    const activeTermsOwnerRef = useRef<string | null>(termsOwnerKey);

    const settingsRequestKey = settingsOwnerKey
        ? `${settingsOwnerKey}|${reloadCounter}`
        : null;
    const yearsRequestKey = yearsOwnerKey ? `${yearsOwnerKey}|${reloadCounter}` : null;

    const isSettingsOwned =
        Boolean(settingsOwnerKey) && settingsState.ownerKey === settingsOwnerKey;
    const isYearsOwned = Boolean(yearsOwnerKey) && yearsState.ownerKey === yearsOwnerKey;
    const isTermsOwned = Boolean(termsOwnerKey) && termsState.ownerKey === termsOwnerKey;

    const effectiveSavedSettings = isSettingsOwned ? settingsState.savedSettings : null;
    const effectiveFormValues = isSettingsOwned ? settingsState.formValues : null;

    const targetDefaultYearId = effectiveFormValues?.defaultAcademicYearId.trim() ?? '';

    const termsRequestKey =
        termsOwnerKey && targetDefaultYearId
            ? `${termsOwnerKey}|${reloadCounter}|${targetDefaultYearId}`
            : null;

    // Track the active owner keys synchronously on the next commit and invalidate any
    // in-flight request for the previous owner when it changes.
    useEffect(() => {
        activeSettingsOwnerRef.current = settingsOwnerKey;
        const leavingOwnerKey = settingsOwnerKey;
        return () => {
            if (activeSettingsOwnerRef.current === leavingOwnerKey) {
                activeSettingsOwnerRef.current = null;
            }
            settingsVersionRef.current += 1;
            if (inFlightSaveOwnerRef.current === leavingOwnerKey) {
                inFlightSaveOwnerRef.current = null;
            }
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setSettingsState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_SETTINGS_STATE : prev
                    );
                });
            }
        };
    }, [settingsOwnerKey]);

    useEffect(() => {
        activeYearsOwnerRef.current = yearsOwnerKey;
        const leavingOwnerKey = yearsOwnerKey;
        return () => {
            if (activeYearsOwnerRef.current === leavingOwnerKey) {
                activeYearsOwnerRef.current = null;
            }
            yearsVersionRef.current += 1;
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setYearsState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_YEARS_STATE : prev
                    );
                });
            }
        };
    }, [yearsOwnerKey]);

    useEffect(() => {
        activeTermsOwnerRef.current = termsOwnerKey;
        const leavingOwnerKey = termsOwnerKey;
        return () => {
            if (activeTermsOwnerRef.current === leavingOwnerKey) {
                activeTermsOwnerRef.current = null;
            }
            termsVersionRef.current += 1;
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setTermsState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_TERMS_STATE : prev
                    );
                });
            }
        };
    }, [termsOwnerKey]);

    // Settings stream — independent from the academic reference streams.
    useEffect(() => {
        if (!settingsRequestKey || !settingsOwnerKey || !verifiedTenantId) return;

        const controller = new AbortController();
        const capturedOwner = settingsOwnerKey;
        const capturedRequest = settingsRequestKey;
        const currentVersion = ++settingsVersionRef.current;

        getSchoolSettings(verifiedTenantId, controller.signal)
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeSettingsOwnerRef.current,
                        capturedOwner,
                        settingsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setSettingsState((prev) => {
                    const base = prev.ownerKey === capturedOwner ? prev : EMPTY_SETTINGS_STATE;
                    return {
                        ...base,
                        ownerKey: capturedOwner,
                        requestKey: capturedRequest,
                        savedSettings: res.settings,
                        formValues: toSchoolSettingsFormValues(res.settings),
                        fieldErrors: {},
                        loadError: null,
                        saveError: null,
                    };
                });
            })
            .catch((error: unknown) => {
                if (isAbortOrCancellation(error, controller.signal)) return;
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeSettingsOwnerRef.current,
                        capturedOwner,
                        settingsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setSettingsState((prev) => {
                    const base = prev.ownerKey === capturedOwner ? prev : EMPTY_SETTINGS_STATE;
                    return {
                        ...base,
                        ownerKey: capturedOwner,
                        requestKey: capturedRequest,
                        savedSettings: null,
                        formValues: null,
                        fieldErrors: {},
                        loadError: {
                            isBackendUnavailable: isSchoolSettingsBackendUnavailableError(error),
                            message:
                                error instanceof Error && error.message
                                    ? error.message
                                    : 'Unable to load school settings.',
                        },
                    };
                });
            });

        return () => controller.abort();
    }, [settingsRequestKey, settingsOwnerKey, verifiedTenantId]);

    // Optional reference fetch: Academic Years (strictly only when permitted)
    useEffect(() => {
        if (!yearsRequestKey || !yearsOwnerKey || !verifiedTenantId) return;

        const controller = new AbortController();
        const capturedOwner = yearsOwnerKey;
        const capturedRequest = yearsRequestKey;
        const currentVersion = ++yearsVersionRef.current;

        listAcademicYears(verifiedTenantId, controller.signal)
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeYearsOwnerRef.current,
                        capturedOwner,
                        yearsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setYearsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    academicYears: res.academicYears,
                    status: 'loaded',
                });
            })
            .catch((error: unknown) => {
                if (isAbortOrCancellation(error, controller.signal)) return;
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeYearsOwnerRef.current,
                        capturedOwner,
                        yearsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setYearsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    academicYears: [],
                    status: 'error',
                });
            });

        return () => controller.abort();
    }, [yearsRequestKey, yearsOwnerKey, verifiedTenantId]);

    // Optional reference fetch: Terms for selected Default Academic Year
    useEffect(() => {
        if (!termsRequestKey || !termsOwnerKey || !targetDefaultYearId || !verifiedTenantId) return;

        const controller = new AbortController();
        const capturedOwner = termsOwnerKey;
        const capturedRequest = termsRequestKey;
        const capturedYearId = targetDefaultYearId;
        const currentVersion = ++termsVersionRef.current;

        listTermsByAcademicYear(capturedYearId, verifiedTenantId, controller.signal)
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeTermsOwnerRef.current,
                        capturedOwner,
                        termsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setTermsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    terms: res.terms,
                    loadedForYearId: capturedYearId,
                });
            })
            .catch((error: unknown) => {
                if (isAbortOrCancellation(error, controller.signal)) return;
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeTermsOwnerRef.current,
                        capturedOwner,
                        termsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setTermsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    terms: [],
                    loadedForYearId: null,
                });
            });

        return () => controller.abort();
    }, [termsRequestKey, termsOwnerKey, targetDefaultYearId, verifiedTenantId]);

    const effectiveYearsLoaded = isYearsOwned && yearsState.status === 'loaded';
    const effectiveYears = useMemo(
        () => (effectiveYearsLoaded ? yearsState.academicYears : []),
        [effectiveYearsLoaded, yearsState.academicYears]
    );

    const effectiveTermsLoaded =
        isTermsOwned &&
        Boolean(targetDefaultYearId) &&
        termsState.loadedForYearId === targetDefaultYearId;
    const effectiveTerms = useMemo(
        () => (effectiveTermsLoaded ? termsState.terms : []),
        [effectiveTermsLoaded, termsState.terms]
    );

    const isLoading =
        Boolean(settingsRequestKey) &&
        !(isSettingsOwned && settingsState.requestKey === settingsRequestKey);

    const categoryDirtyMap = useMemo(
        () => getCategoryDirtyStates(effectiveFormValues, effectiveSavedSettings),
        [effectiveFormValues, effectiveSavedSettings]
    );

    const hasUnsavedChanges = useMemo(
        () => hasAnyDirtySettingsCategory(categoryDirtyMap),
        [categoryDirtyMap]
    );

    const compatibilityWarnings = useMemo(() => {
        if (!effectiveSavedSettings) return [];
        return getSettingsCompatibilityWarnings({
            savedSettings: effectiveSavedSettings,
            academicYears: effectiveYears,
            terms: effectiveTerms,
            yearsLoaded: effectiveYearsLoaded,
            termsLoaded: effectiveTermsLoaded,
        });
    }, [
        effectiveSavedSettings,
        effectiveYears,
        effectiveTerms,
        effectiveYearsLoaded,
        effectiveTermsLoaded,
    ]);

    useEffect(() => {
        if (!hasUnsavedChanges || settingsState.isSaving) return;

        const handleBeforeUnload = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = '';
        };

        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [hasUnsavedChanges, settingsState.isSaving]);

    const updateField = useCallback(
        <K extends SchoolSettingsFieldName>(
            field: K,
            value: SchoolSettingsFormValues[K]
        ) => {
            const activeOwner = activeSettingsOwnerRef.current;
            if (!activeOwner || !canUpdate) return;

            setSettingsState((prev) => {
                if (prev.ownerKey !== activeOwner) return prev;

                const nextErrors = { ...prev.fieldErrors };
                if (nextErrors[field]) delete nextErrors[field];
                if (field === 'defaultAcademicYearId' && nextErrors.defaultTermId) {
                    delete nextErrors.defaultTermId;
                }

                if (!prev.formValues) {
                    return { ...prev, saveNotice: null, saveError: null, fieldErrors: nextErrors };
                }

                let nextValues: SchoolSettingsFormValues;
                if (field === 'defaultAcademicYearId') {
                    nextValues = {
                        ...prev.formValues,
                        defaultAcademicYearId: value as string,
                        defaultTermId: '',
                    };
                } else if (field === 'schoolAnnouncementsEnabled' && value === false) {
                    nextValues = {
                        ...prev.formValues,
                        schoolAnnouncementsEnabled: false,
                        notifyStudentsOfAcademicAnnouncements: false,
                    };
                } else {
                    nextValues = { ...prev.formValues, [field]: value };
                }

                return {
                    ...prev,
                    formValues: nextValues,
                    fieldErrors: nextErrors,
                    saveNotice: null,
                    saveError: null,
                };
            });
        },
        [canUpdate]
    );

    const discardUnsavedChanges = useCallback(() => {
        const activeOwner = activeSettingsOwnerRef.current;
        if (!activeOwner) return;

        setSettingsState((prev) => {
            if (prev.ownerKey !== activeOwner || !prev.savedSettings) return prev;
            return {
                ...prev,
                formValues: toSchoolSettingsFormValues(prev.savedSettings),
                fieldErrors: {},
                saveError: null,
                saveNotice: null,
            };
        });
    }, []);

    const saveSettings = useCallback(
        async (saveOptions?: {
            skipConfirmation?: boolean;
        }): Promise<SaveSchoolSettingsOutcome> => {
            const activeOwner = activeSettingsOwnerRef.current;
            if (
                !activeOwner ||
                !enabled ||
                !verifiedTenantId ||
                !canUpdate ||
                !effectiveFormValues ||
                !effectiveSavedSettings ||
                inFlightSaveOwnerRef.current === activeOwner ||
                (isSettingsOwned && settingsState.isSaving)
            ) {
                return { status: 'blocked' };
            }

            const capturedOwner = activeOwner;
            const capturedTenantId = verifiedTenantId;
            const capturedVersion = settingsVersionRef.current;

            setSettingsState((prev) =>
                prev.ownerKey === capturedOwner
                    ? { ...prev, saveNotice: null, saveError: null }
                    : prev
            );

            const selectedYearChangedOrSet =
                effectiveFormValues.defaultAcademicYearId.trim() !==
                (effectiveSavedSettings.academicDefaults.defaultAcademicYearId ?? '');

            const validation = validateSchoolSettingsForm({
                values: effectiveFormValues,
                academicYears: effectiveYears,
                terms: effectiveTerms,
                yearsLoaded: effectiveYearsLoaded,
                termsLoaded: effectiveTermsLoaded,
                selectedYearChangedOrSet,
            });

            if (!validation.valid) {
                setSettingsState((prev) =>
                    prev.ownerKey === capturedOwner
                        ? { ...prev, fieldErrors: validation.fieldErrors }
                        : prev
                );
                return { status: 'validation-error' };
            }
            setSettingsState((prev) =>
                prev.ownerKey === capturedOwner ? { ...prev, fieldErrors: {} } : prev
            );

            const consequentialWarnings = getConsequentialSettingsChanges(
                effectiveFormValues,
                effectiveSavedSettings
            );
            if (consequentialWarnings.length > 0 && !saveOptions?.skipConfirmation) {
                return {
                    status: 'needs-confirmation',
                    warnings: consequentialWarnings,
                };
            }

            inFlightSaveOwnerRef.current = capturedOwner;
            setSettingsState((prev) =>
                prev.ownerKey === capturedOwner ? { ...prev, isSaving: true } : prev
            );

            try {
                const response = await updateSchoolSettings(validation.payload, capturedTenantId);
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeSettingsOwnerRef.current,
                        capturedOwner,
                        settingsVersionRef.current,
                        capturedVersion,
                        false
                    )
                ) {
                    return { status: 'blocked' };
                }
                setSettingsState((prev) => {
                    if (prev.ownerKey !== capturedOwner) return prev;
                    return {
                        ...prev,
                        savedSettings: response.settings,
                        formValues: toSchoolSettingsFormValues(response.settings),
                        fieldErrors: {},
                        saveNotice:
                            response.message ||
                            'School operational settings saved successfully.',
                        saveError: null,
                    };
                });
                return { status: 'saved' };
            } catch (error: unknown) {
                if (
                    shouldCommitScopedOwnerResponse(
                        activeSettingsOwnerRef.current,
                        capturedOwner,
                        settingsVersionRef.current,
                        capturedVersion,
                        false
                    )
                ) {
                    if (error instanceof ApiError && error.validationErrors) {
                        setSettingsState((prev) =>
                            prev.ownerKey === capturedOwner
                                ? {
                                      ...prev,
                                      fieldErrors: mapBackendSchoolSettingsValidationErrors(
                                          error.validationErrors
                                      ),
                                  }
                                : prev
                        );
                    }

                    const unavailable = isSchoolSettingsBackendUnavailableError(error);
                    setSettingsState((prev) =>
                        prev.ownerKey === capturedOwner
                            ? {
                                  ...prev,
                                  saveError: {
                                      isBackendUnavailable: unavailable,
                                      message: unavailable
                                          ? 'School settings save endpoint (PUT /api/school/settings) is pending backend implementation. Your edits remain preserved.'
                                          : error instanceof Error && error.message
                                            ? error.message
                                            : 'Unable to save school settings.',
                                  },
                              }
                            : prev
                    );
                }
                return { status: 'failed' };
            } finally {
                if (inFlightSaveOwnerRef.current === capturedOwner) {
                    inFlightSaveOwnerRef.current = null;
                }
                setSettingsState((prev) =>
                    prev.ownerKey === capturedOwner ? { ...prev, isSaving: false } : prev
                );
            }
        },
        [
            enabled,
            verifiedTenantId,
            canUpdate,
            effectiveFormValues,
            effectiveSavedSettings,
            isSettingsOwned,
            settingsState.isSaving,
            effectiveYears,
            effectiveTerms,
            effectiveYearsLoaded,
            effectiveTermsLoaded,
        ]
    );

    const reloadAll = useCallback(() => {
        const activeOwner = activeSettingsOwnerRef.current;
        if (!activeOwner) return;
        setSettingsState((prev) =>
            prev.ownerKey === activeOwner
                ? { ...prev, saveError: null, saveNotice: null }
                : prev
        );
        setReloadCounter((c) => c + 1);
    }, []);

    return {
        savedSettings: effectiveSavedSettings,
        formValues: effectiveFormValues,
        fieldErrors: isSettingsOwned ? settingsState.fieldErrors : {},
        isLoading,
        loadError: isSettingsOwned ? settingsState.loadError : null,
        isSaving: isSettingsOwned ? settingsState.isSaving : false,
        saveError: isSettingsOwned ? settingsState.saveError : null,
        saveNotice: isSettingsOwned ? settingsState.saveNotice : null,
        hasUnsavedChanges,
        categoryDirtyMap,
        compatibilityWarnings,
        academicYears: effectiveYears,
        yearsLoaded: effectiveYearsLoaded,
        terms: effectiveTerms,
        termsLoaded: effectiveTermsLoaded,
        updateField,
        discardUnsavedChanges,
        saveSettings,
        reloadAll,
    };
}
