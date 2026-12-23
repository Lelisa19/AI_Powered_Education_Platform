import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PLATFORM_PERMISSIONS } from '../../../constants/permissions';
import { ApiError } from '../../../services/api/api-error';
import {
    isPlatformRequestCancellation,
    shouldCommitScopedPlatformResponse,
    usePlatformOwnerKey,
    type PlatformOwnerScopeOptions,
} from '../../platform-admin/utils/platform-owner-scope';
import {
    arePlatformSettingsFormValuesEqual,
    mapBackendSettingsValidationErrors,
    toPlatformSettingsFormValues,
    validatePlatformSettingsForm,
} from '../schemas/platform-settings-schema';
import {
    getPlatformSettings,
    isPlatformSettingsBackendUnavailableError,
    updatePlatformSettings,
} from '../services/platform-settings-service';
import type {
    PlatformSettings,
    PlatformSettingsFieldErrors,
    PlatformSettingsFieldName,
    PlatformSettingsFormValues,
} from '../types/platform-settings.types';

export interface PlatformSettingsErrorState {
    message: string;
    isBackendUnavailable: boolean;
}

interface ScopedPlatformSettingsState {
    ownerKey: string | null;
    requestKey: string | null;
    commitVersion: number;
    savedSettings: PlatformSettings | null;
    formValues: PlatformSettingsFormValues | null;
    fieldErrors: PlatformSettingsFieldErrors;
    loadError: PlatformSettingsErrorState | null;
    saveError: PlatformSettingsErrorState | null;
    saveNotice: string | null;
    isSaving: boolean;
}

const EMPTY_FIELD_ERRORS: PlatformSettingsFieldErrors = {};

const EMPTY_SETTINGS_STATE: ScopedPlatformSettingsState = {
    ownerKey: null,
    requestKey: null,
    commitVersion: 0,
    savedSettings: null,
    formValues: null,
    fieldErrors: EMPTY_FIELD_ERRORS,
    loadError: null,
    saveError: null,
    saveNotice: null,
    isSaving: false,
};

const SETTINGS_OWNER_SCOPE: PlatformOwnerScopeOptions = {
    streamName: 'platform-settings',
    requiredPermissions: [PLATFORM_PERMISSIONS.SETTINGS_MANAGE],
};

function clearFieldError(
    prevErrors: PlatformSettingsFieldErrors,
    field: PlatformSettingsFieldName
): PlatformSettingsFieldErrors {
    if (!prevErrors[field]) return prevErrors;
    const next = { ...prevErrors };
    delete next[field];
    return next;
}

export function usePlatformSettings(enabled: boolean) {
    const derivedOwnerKey = usePlatformOwnerKey(SETTINGS_OWNER_SCOPE);
    const effectiveOwnerKey = enabled ? derivedOwnerKey : null;

    const [reloadCounter, setReloadCounter] = useState(0);
    const [state, setState] = useState<ScopedPlatformSettingsState>(EMPTY_SETTINGS_STATE);

    const activeOwnerRef = useRef<string | null>(effectiveOwnerKey);
    const loadVersionRef = useRef(0);
    const saveVersionRef = useRef(0);
    const inFlightSaveOwnerRef = useRef<string | null>(null);
    const isMountedRef = useRef(true);

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    const requestKey = effectiveOwnerKey ? `${effectiveOwnerKey}::${reloadCounter}` : null;

    useEffect(() => {
        activeOwnerRef.current = effectiveOwnerKey;
        const leavingOwnerKey = effectiveOwnerKey;

        return () => {
            const leavingVersion = loadVersionRef.current;
            if (activeOwnerRef.current === leavingOwnerKey) {
                activeOwnerRef.current = null;
            }
            loadVersionRef.current += 1;
            saveVersionRef.current += 1;
            if (inFlightSaveOwnerRef.current === leavingOwnerKey) {
                inFlightSaveOwnerRef.current = null;
            }

            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    if (!isMountedRef.current) return;
                    setState((prev) =>
                        prev.ownerKey === leavingOwnerKey && prev.commitVersion <= leavingVersion
                            ? EMPTY_SETTINGS_STATE
                            : prev
                    );
                });
            }
        };
    }, [effectiveOwnerKey]);

    useEffect(() => {
        if (!requestKey || !effectiveOwnerKey) return;

        const controller = new AbortController();
        const capturedOwnerKey = effectiveOwnerKey;
        const capturedRequestKey = requestKey;
        const capturedVersion = ++loadVersionRef.current;

        getPlatformSettings(controller.signal)
            .then((response) => {
                if (
                    !shouldCommitScopedPlatformResponse(
                        activeOwnerRef.current,
                        capturedOwnerKey,
                        loadVersionRef.current,
                        capturedVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setState((prev) => ({
                    ownerKey: capturedOwnerKey,
                    requestKey: capturedRequestKey,
                    commitVersion: capturedVersion,
                    savedSettings: response.settings,
                    formValues: toPlatformSettingsFormValues(response.settings),
                    fieldErrors: EMPTY_FIELD_ERRORS,
                    loadError: null,
                    saveError: null,
                    saveNotice: null,
                    isSaving: prev.ownerKey === capturedOwnerKey ? prev.isSaving : false,
                }));
            })
            .catch((err: unknown) => {
                if (isPlatformRequestCancellation(err, controller.signal)) {
                    if (
                        !controller.signal.aborted &&
                        shouldCommitScopedPlatformResponse(
                            activeOwnerRef.current,
                            capturedOwnerKey,
                            loadVersionRef.current,
                            capturedVersion,
                            false
                        )
                    ) {
                        setState((prev) =>
                            prev.ownerKey === capturedOwnerKey
                                ? { ...prev, requestKey: capturedRequestKey }
                                : {
                                      ...EMPTY_SETTINGS_STATE,
                                      ownerKey: capturedOwnerKey,
                                      requestKey: capturedRequestKey,
                                      commitVersion: capturedVersion,
                                  }
                        );
                    }
                    return;
                }

                if (
                    !shouldCommitScopedPlatformResponse(
                        activeOwnerRef.current,
                        capturedOwnerKey,
                        loadVersionRef.current,
                        capturedVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setState({
                    ownerKey: capturedOwnerKey,
                    requestKey: capturedRequestKey,
                    commitVersion: capturedVersion,
                    savedSettings: null,
                    formValues: null,
                    fieldErrors: EMPTY_FIELD_ERRORS,
                    loadError: {
                        isBackendUnavailable: isPlatformSettingsBackendUnavailableError(err),
                        message:
                            err instanceof Error && err.message
                                ? err.message
                                : 'Unable to load platform settings.',
                    },
                    saveError: null,
                    saveNotice: null,
                    isSaving: false,
                });
            });

        return () => {
            controller.abort();
        };
    }, [requestKey, effectiveOwnerKey]);

    const isOwned = Boolean(effectiveOwnerKey && state.ownerKey === effectiveOwnerKey);
    const effectiveSavedSettings = isOwned ? state.savedSettings : null;
    const effectiveFormValues = isOwned ? state.formValues : null;
    const effectiveFieldErrors = isOwned ? state.fieldErrors : EMPTY_FIELD_ERRORS;
    const effectiveIsSaving = isOwned ? state.isSaving : false;
    const effectiveLoadError = isOwned ? state.loadError : null;
    const effectiveSaveError = isOwned ? state.saveError : null;
    const effectiveSaveNotice = isOwned ? state.saveNotice : null;
    const isLoading =
        Boolean(requestKey) && !(isOwned && state.requestKey === requestKey);

    const hasUnsavedChanges = useMemo(() => {
        if (!effectiveSavedSettings || !effectiveFormValues) return false;
        return !arePlatformSettingsFormValuesEqual(effectiveFormValues, effectiveSavedSettings);
    }, [effectiveFormValues, effectiveSavedSettings]);

    useEffect(() => {
        if (!hasUnsavedChanges || effectiveIsSaving) return;

        const handleBeforeUnload = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = '';
        };

        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload);
        };
    }, [hasUnsavedChanges, effectiveIsSaving]);

    const updateField = useCallback(
        <K extends PlatformSettingsFieldName>(
            field: K,
            value: PlatformSettingsFormValues[K]
        ) => {
            const capturedOwnerKey = effectiveOwnerKey;
            if (!capturedOwnerKey || activeOwnerRef.current !== capturedOwnerKey) {
                return;
            }

            setState((prev) => {
                if (prev.ownerKey !== capturedOwnerKey || !prev.formValues) {
                    return prev;
                }
                return {
                    ...prev,
                    formValues: { ...prev.formValues, [field]: value },
                    fieldErrors: clearFieldError(prev.fieldErrors, field),
                    saveError: null,
                    saveNotice: null,
                };
            });
        },
        [effectiveOwnerKey]
    );

    const cancelChanges = useCallback(() => {
        const capturedOwnerKey = effectiveOwnerKey;
        if (
            !capturedOwnerKey ||
            activeOwnerRef.current !== capturedOwnerKey ||
            inFlightSaveOwnerRef.current === capturedOwnerKey
        ) {
            return;
        }

        setState((prev) => {
            if (prev.ownerKey !== capturedOwnerKey || !prev.savedSettings) {
                return prev;
            }
            return {
                ...prev,
                formValues: toPlatformSettingsFormValues(prev.savedSettings),
                fieldErrors: EMPTY_FIELD_ERRORS,
                saveError: null,
                saveNotice: null,
            };
        });
    }, [effectiveOwnerKey]);

    const reloadSettings = useCallback(() => {
        const capturedOwnerKey = effectiveOwnerKey;
        if (
            !capturedOwnerKey ||
            activeOwnerRef.current !== capturedOwnerKey ||
            inFlightSaveOwnerRef.current === capturedOwnerKey
        ) {
            return;
        }

        setState((prev) =>
            prev.ownerKey === capturedOwnerKey
                ? { ...prev, loadError: null, saveError: null, saveNotice: null }
                : prev
        );
        setReloadCounter((prev) => prev + 1);
    }, [effectiveOwnerKey]);

    const saveSettings = useCallback(async () => {
        const capturedOwnerKey = effectiveOwnerKey;
        if (
            !capturedOwnerKey ||
            activeOwnerRef.current !== capturedOwnerKey ||
            !effectiveFormValues ||
            !effectiveSavedSettings ||
            isLoading ||
            inFlightSaveOwnerRef.current === capturedOwnerKey
        ) {
            return;
        }

        const validation = validatePlatformSettingsForm(effectiveFormValues);
        if (!validation.valid) {
            setState((prev) =>
                prev.ownerKey === capturedOwnerKey
                    ? {
                          ...prev,
                          fieldErrors: validation.fieldErrors,
                          saveError: {
                              isBackendUnavailable: false,
                              message:
                                  'Please correct the highlighted validation errors before saving.',
                          },
                          saveNotice: null,
                      }
                    : prev
            );
            return;
        }

        const capturedSaveVersion = ++saveVersionRef.current;
        inFlightSaveOwnerRef.current = capturedOwnerKey;
        setState((prev) =>
            prev.ownerKey === capturedOwnerKey
                ? {
                      ...prev,
                      isSaving: true,
                      fieldErrors: EMPTY_FIELD_ERRORS,
                      saveError: null,
                      saveNotice: null,
                  }
                : prev
        );

        try {
            const response = await updatePlatformSettings(validation.payload);
            if (
                activeOwnerRef.current !== capturedOwnerKey ||
                saveVersionRef.current !== capturedSaveVersion
            ) {
                return;
            }

            setState((prev) =>
                prev.ownerKey === capturedOwnerKey
                    ? {
                          ...prev,
                          savedSettings: response.settings,
                          formValues: toPlatformSettingsFormValues(response.settings),
                          fieldErrors: EMPTY_FIELD_ERRORS,
                          saveNotice:
                              response.message || 'Platform settings saved successfully.',
                      }
                    : prev
            );
        } catch (err: unknown) {
            if (
                activeOwnerRef.current !== capturedOwnerKey ||
                saveVersionRef.current !== capturedSaveVersion
            ) {
                return;
            }

            const mappedErrors =
                err instanceof ApiError && err.validationErrors
                    ? mapBackendSettingsValidationErrors(err.validationErrors)
                    : {};

            setState((prev) =>
                prev.ownerKey === capturedOwnerKey
                    ? {
                          ...prev,
                          ...(Object.keys(mappedErrors).length > 0
                              ? { fieldErrors: mappedErrors }
                              : {}),
                          saveError: {
                              isBackendUnavailable: isPlatformSettingsBackendUnavailableError(err),
                              message: isPlatformSettingsBackendUnavailableError(err)
                                  ? 'Platform settings could not be saved because PUT /api/platform/settings is unavailable or pending backend implementation. Your edits remain intact below.'
                                  : err instanceof Error && err.message
                                    ? err.message
                                    : 'Unable to save platform settings.',
                          },
                      }
                    : prev
            );
        } finally {
            if (inFlightSaveOwnerRef.current === capturedOwnerKey) {
                inFlightSaveOwnerRef.current = null;
            }
            if (
                isMountedRef.current &&
                activeOwnerRef.current === capturedOwnerKey &&
                saveVersionRef.current === capturedSaveVersion
            ) {
                setState((prev) =>
                    prev.ownerKey === capturedOwnerKey ? { ...prev, isSaving: false } : prev
                );
            }
        }
    }, [effectiveFormValues, effectiveOwnerKey, effectiveSavedSettings, isLoading]);

    return {
        savedSettings: effectiveSavedSettings,
        formValues: effectiveFormValues,
        fieldErrors: effectiveFieldErrors,
        isLoading,
        loadError: effectiveLoadError,
        isSaving: effectiveIsSaving,
        saveError: effectiveSaveError,
        saveNotice: effectiveSaveNotice,
        hasUnsavedChanges,
        updateField,
        cancelChanges,
        reloadSettings,
        saveSettings,
    };
}
