import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useTheme } from '../../../app/providers/ThemeProvider';
import { useAuth } from '../../../hooks/useAuth';
import { ApiError } from '../../../services/api/api-error';
import {
    deriveSchoolOwnerKey,
    deriveVerifiedSchoolOwnerIdentity,
    shouldCommitScopedOwnerResponse,
} from '../../../utils/school-owner-scope';
import {
    areSchoolProfileFormValuesEqual,
    mapBackendProfileValidationErrors,
    toSchoolBrandingFormValues,
    toSchoolProfileFormValues,
    validateBrandAssetFile,
    validateSchoolBrandingColors,
    validateSchoolProfileForm,
} from '../schemas/school-profile-schema';
import {
    getSchoolBranding,
    getSchoolProfile,
    isSchoolProfileBackendUnavailableError,
    updateSchoolBranding,
    updateSchoolProfile,
    uploadSchoolFavicon,
    uploadSchoolLogo,
} from '../services/school-profile-service';
import type {
    SchoolBrandingFieldErrors,
    SchoolBrandingFormValues,
    SchoolBrandingRecord,
    SchoolProfile,
    SchoolProfileFieldErrors,
    SchoolProfileFormValues,
} from '../types/school-profile.types';

export interface SectionFetchError {
    message: string;
    isBackendUnavailable: boolean;
}

export interface SectionMutationError {
    message: string;
    isBackendUnavailable: boolean;
}

interface ScopedProfileStreamState {
    ownerKey: string | null;
    requestKey: string | null;
    savedProfile: SchoolProfile | null;
    profileForm: SchoolProfileFormValues | null;
    profileFieldErrors: SchoolProfileFieldErrors;
    loadError: SectionFetchError | null;
    isSaving: boolean;
    saveError: SectionMutationError | null;
    saveNotice: string | null;
}

interface ScopedBrandingStreamState {
    ownerKey: string | null;
    requestKey: string | null;
    savedBranding: SchoolBrandingRecord | null;
    brandingForm: SchoolBrandingFormValues | null;
    brandingFieldErrors: SchoolBrandingFieldErrors;
    loadError: SectionFetchError | null;
    isSaving: boolean;
    saveError: SectionMutationError | null;
    saveNotice: string | null;
    pendingLogoFile: File | null;
    pendingLogoPreviewUrl: string | null;
    removeLogoRequested: boolean;
    pendingFaviconFile: File | null;
    pendingFaviconPreviewUrl: string | null;
    removeFaviconRequested: boolean;
}

const EMPTY_PROFILE_FIELD_ERRORS: SchoolProfileFieldErrors = {};
const EMPTY_BRANDING_FIELD_ERRORS: SchoolBrandingFieldErrors = {};

const EMPTY_PROFILE_STREAM_STATE: ScopedProfileStreamState = {
    ownerKey: null,
    requestKey: null,
    savedProfile: null,
    profileForm: null,
    profileFieldErrors: EMPTY_PROFILE_FIELD_ERRORS,
    loadError: null,
    isSaving: false,
    saveError: null,
    saveNotice: null,
};

const EMPTY_BRANDING_STREAM_STATE: ScopedBrandingStreamState = {
    ownerKey: null,
    requestKey: null,
    savedBranding: null,
    brandingForm: null,
    brandingFieldErrors: EMPTY_BRANDING_FIELD_ERRORS,
    loadError: null,
    isSaving: false,
    saveError: null,
    saveNotice: null,
    pendingLogoFile: null,
    pendingLogoPreviewUrl: null,
    removeLogoRequested: false,
    pendingFaviconFile: null,
    pendingFaviconPreviewUrl: null,
    removeFaviconRequested: false,
};

function isAbortOrCancellation(error: unknown, signal: AbortSignal): boolean {
    return (
        signal.aborted ||
        (error instanceof ApiError && error.isCancellation) ||
        (error as { name?: string } | null)?.name === 'AbortError'
    );
}

export function useSchoolProfileAndBranding(
    tenantId: string | null,
    enabled: boolean,
    canUpdateProfile: boolean,
    canUpdateBranding: boolean
) {
    const { user } = useAuth();
    const { classification } = useTenantContext();
    const { applyVerifiedSchoolTheme } = useTheme();

    const identity = useMemo(
        () => deriveVerifiedSchoolOwnerIdentity(user, tenantId, classification),
        [user, tenantId, classification]
    );
    const verifiedTenantId = identity?.tenantId ?? null;

    const profileReadOwnerKey = deriveSchoolOwnerKey(identity, enabled, 'school-profile.read');
    const brandingReadOwnerKey = deriveSchoolOwnerKey(identity, enabled, 'school-branding.read');
    const profileUpdateOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && canUpdateProfile,
        'school-profile.update'
    );
    const brandingUpdateOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && canUpdateBranding,
        'school-branding.update'
    );

    const [reloadCounter, setReloadCounter] = useState(0);

    const [profileState, setProfileState] = useState<ScopedProfileStreamState>(
        EMPTY_PROFILE_STREAM_STATE
    );
    const [brandingState, setBrandingState] = useState<ScopedBrandingStreamState>(
        EMPTY_BRANDING_STREAM_STATE
    );

    const profileVersionRef = useRef(0);
    const brandingVersionRef = useRef(0);
    const activeProfileReadOwnerRef = useRef<string | null>(null);
    const activeBrandingReadOwnerRef = useRef<string | null>(null);
    const activeProfileUpdateOwnerRef = useRef<string | null>(null);
    const activeBrandingUpdateOwnerRef = useRef<string | null>(null);
    const inFlightSaveProfileOwnerRef = useRef<string | null>(null);
    const inFlightSaveBrandingOwnerRef = useRef<string | null>(null);
    const logoObjectUrlRef = useRef<string | null>(null);
    const faviconObjectUrlRef = useRef<string | null>(null);

    const revokeLogoPreviewUrl = useCallback(() => {
        if (logoObjectUrlRef.current) {
            URL.revokeObjectURL(logoObjectUrlRef.current);
            logoObjectUrlRef.current = null;
        }
    }, []);

    const revokeFaviconPreviewUrl = useCallback(() => {
        if (faviconObjectUrlRef.current) {
            URL.revokeObjectURL(faviconObjectUrlRef.current);
            faviconObjectUrlRef.current = null;
        }
    }, []);

    useEffect(() => {
        return () => {
            revokeLogoPreviewUrl();
            revokeFaviconPreviewUrl();
        };
    }, [revokeLogoPreviewUrl, revokeFaviconPreviewUrl]);

    useEffect(() => {
        activeProfileReadOwnerRef.current = profileReadOwnerKey;
        return () => {
            if (activeProfileReadOwnerRef.current === profileReadOwnerKey) {
                activeProfileReadOwnerRef.current = null;
            }
            profileVersionRef.current += 1;
            if (profileReadOwnerKey) {
                if (inFlightSaveProfileOwnerRef.current === profileReadOwnerKey) {
                    inFlightSaveProfileOwnerRef.current = null;
                }
                queueMicrotask(() => {
                    setProfileState((prev) =>
                        prev.ownerKey === profileReadOwnerKey ? EMPTY_PROFILE_STREAM_STATE : prev
                    );
                });
            }
        };
    }, [profileReadOwnerKey]);

    useEffect(() => {
        activeBrandingReadOwnerRef.current = brandingReadOwnerKey;
        return () => {
            if (activeBrandingReadOwnerRef.current === brandingReadOwnerKey) {
                activeBrandingReadOwnerRef.current = null;
            }
            brandingVersionRef.current += 1;
            revokeLogoPreviewUrl();
            revokeFaviconPreviewUrl();
            if (brandingReadOwnerKey) {
                if (inFlightSaveBrandingOwnerRef.current === brandingReadOwnerKey) {
                    inFlightSaveBrandingOwnerRef.current = null;
                }
                queueMicrotask(() => {
                    setBrandingState((prev) =>
                        prev.ownerKey === brandingReadOwnerKey ? EMPTY_BRANDING_STREAM_STATE : prev
                    );
                });
            }
        };
    }, [brandingReadOwnerKey, revokeFaviconPreviewUrl, revokeLogoPreviewUrl]);

    useEffect(() => {
        activeProfileUpdateOwnerRef.current = profileUpdateOwnerKey;
        return () => {
            if (activeProfileUpdateOwnerRef.current === profileUpdateOwnerKey) {
                activeProfileUpdateOwnerRef.current = null;
            }
        };
    }, [profileUpdateOwnerKey]);

    useEffect(() => {
        activeBrandingUpdateOwnerRef.current = brandingUpdateOwnerKey;
        return () => {
            if (activeBrandingUpdateOwnerRef.current === brandingUpdateOwnerKey) {
                activeBrandingUpdateOwnerRef.current = null;
            }
            if (!brandingUpdateOwnerKey) {
                revokeLogoPreviewUrl();
                revokeFaviconPreviewUrl();
            }
        };
    }, [brandingUpdateOwnerKey, revokeFaviconPreviewUrl, revokeLogoPreviewUrl]);

    const profileLoadKey = profileReadOwnerKey ? `${profileReadOwnerKey}:${reloadCounter}` : null;
    const brandingLoadKey = brandingReadOwnerKey ? `${brandingReadOwnerKey}:${reloadCounter}` : null;

    // Stream 1: School Profile (`GET /school/profile`)
    useEffect(() => {
        if (!profileLoadKey || !profileReadOwnerKey || !verifiedTenantId) {
            return;
        }

        const controller = new AbortController();
        const capturedOwner = profileReadOwnerKey;
        const capturedRequest = profileLoadKey;
        const capturedTenantId = verifiedTenantId;
        const currentVersion = ++profileVersionRef.current;

        getSchoolProfile(capturedTenantId, controller.signal)
            .then((response) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeProfileReadOwnerRef.current,
                        capturedOwner,
                        profileVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setProfileState((prev) => ({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    savedProfile: response.profile,
                    profileForm: toSchoolProfileFormValues(response.profile),
                    profileFieldErrors: EMPTY_PROFILE_FIELD_ERRORS,
                    loadError: null,
                    isSaving: prev.ownerKey === capturedOwner ? prev.isSaving : false,
                    saveError: null,
                    saveNotice: prev.ownerKey === capturedOwner ? prev.saveNotice : null,
                }));
                applyVerifiedSchoolTheme(capturedTenantId, {
                    identity: { name: response.profile.identity.name },
                });
            })
            .catch((error: unknown) => {
                if (isAbortOrCancellation(error, controller.signal)) return;
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeProfileReadOwnerRef.current,
                        capturedOwner,
                        profileVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setProfileState((prev) => ({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    savedProfile: null,
                    profileForm: null,
                    profileFieldErrors: EMPTY_PROFILE_FIELD_ERRORS,
                    loadError: {
                        isBackendUnavailable: isSchoolProfileBackendUnavailableError(error),
                        message:
                            error instanceof Error && error.message
                                ? error.message
                                : 'Unable to load school profile.',
                    },
                    isSaving: prev.ownerKey === capturedOwner ? prev.isSaving : false,
                    saveError: prev.ownerKey === capturedOwner ? prev.saveError : null,
                    saveNotice: prev.ownerKey === capturedOwner ? prev.saveNotice : null,
                }));
            });

        return () => {
            controller.abort();
        };
    }, [profileLoadKey, profileReadOwnerKey, verifiedTenantId, applyVerifiedSchoolTheme]);

    // Stream 2: School Branding (`GET /school/branding`) — independent from Profile stream
    useEffect(() => {
        if (!brandingLoadKey || !brandingReadOwnerKey || !verifiedTenantId) {
            return;
        }

        const controller = new AbortController();
        const capturedOwner = brandingReadOwnerKey;
        const capturedRequest = brandingLoadKey;
        const capturedTenantId = verifiedTenantId;
        const currentVersion = ++brandingVersionRef.current;

        getSchoolBranding(capturedTenantId, controller.signal)
            .then((response) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeBrandingReadOwnerRef.current,
                        capturedOwner,
                        brandingVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                revokeLogoPreviewUrl();
                revokeFaviconPreviewUrl();

                setBrandingState((prev) => ({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    savedBranding: response.branding,
                    brandingForm: toSchoolBrandingFormValues(response.branding),
                    brandingFieldErrors: EMPTY_BRANDING_FIELD_ERRORS,
                    loadError: null,
                    isSaving: prev.ownerKey === capturedOwner ? prev.isSaving : false,
                    saveError: null,
                    saveNotice: prev.ownerKey === capturedOwner ? prev.saveNotice : null,
                    pendingLogoFile: null,
                    pendingLogoPreviewUrl: null,
                    removeLogoRequested: false,
                    pendingFaviconFile: null,
                    pendingFaviconPreviewUrl: null,
                    removeFaviconRequested: false,
                }));

                applyVerifiedSchoolTheme(capturedTenantId, {
                    identity: {
                        logoUrl: response.branding.logoUrl ?? undefined,
                        faviconUrl: response.branding.faviconUrl ?? undefined,
                    },
                    branding: response.branding.branding,
                });
            })
            .catch((error: unknown) => {
                if (isAbortOrCancellation(error, controller.signal)) return;
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeBrandingReadOwnerRef.current,
                        capturedOwner,
                        brandingVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setBrandingState((prev) => ({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    savedBranding: null,
                    brandingForm: null,
                    brandingFieldErrors: EMPTY_BRANDING_FIELD_ERRORS,
                    loadError: {
                        isBackendUnavailable: isSchoolProfileBackendUnavailableError(error),
                        message:
                            error instanceof Error && error.message
                                ? error.message
                                : 'Unable to load school branding.',
                    },
                    isSaving: prev.ownerKey === capturedOwner ? prev.isSaving : false,
                    saveError: prev.ownerKey === capturedOwner ? prev.saveError : null,
                    saveNotice: prev.ownerKey === capturedOwner ? prev.saveNotice : null,
                    pendingLogoFile: prev.ownerKey === capturedOwner ? prev.pendingLogoFile : null,
                    pendingLogoPreviewUrl:
                        prev.ownerKey === capturedOwner ? prev.pendingLogoPreviewUrl : null,
                    removeLogoRequested:
                        prev.ownerKey === capturedOwner ? prev.removeLogoRequested : false,
                    pendingFaviconFile:
                        prev.ownerKey === capturedOwner ? prev.pendingFaviconFile : null,
                    pendingFaviconPreviewUrl:
                        prev.ownerKey === capturedOwner ? prev.pendingFaviconPreviewUrl : null,
                    removeFaviconRequested:
                        prev.ownerKey === capturedOwner ? prev.removeFaviconRequested : false,
                }));
            });

        return () => {
            controller.abort();
        };
    }, [
        brandingLoadKey,
        brandingReadOwnerKey,
        verifiedTenantId,
        applyVerifiedSchoolTheme,
        revokeLogoPreviewUrl,
        revokeFaviconPreviewUrl,
    ]);

    const isProfileOwned = Boolean(
        profileReadOwnerKey && profileState.ownerKey === profileReadOwnerKey
    );
    const isBrandingOwned = Boolean(
        brandingReadOwnerKey && brandingState.ownerKey === brandingReadOwnerKey
    );
    const canMutateProfile = isProfileOwned && Boolean(profileUpdateOwnerKey);
    const canMutateBranding = isBrandingOwned && Boolean(brandingUpdateOwnerKey);

    const savedProfile = isProfileOwned ? profileState.savedProfile : null;
    const profileForm = isProfileOwned ? profileState.profileForm : null;
    const profileFieldErrors = canMutateProfile
        ? profileState.profileFieldErrors
        : EMPTY_PROFILE_FIELD_ERRORS;
    const profileLoadError = isProfileOwned ? profileState.loadError : null;
    const isSavingProfile = canMutateProfile ? profileState.isSaving : false;
    const profileSaveError = canMutateProfile ? profileState.saveError : null;
    const profileSaveNotice = canMutateProfile ? profileState.saveNotice : null;

    const savedBranding = isBrandingOwned ? brandingState.savedBranding : null;
    const brandingForm = isBrandingOwned ? brandingState.brandingForm : null;
    const brandingFieldErrors = canMutateBranding
        ? brandingState.brandingFieldErrors
        : EMPTY_BRANDING_FIELD_ERRORS;
    const brandingLoadError = isBrandingOwned ? brandingState.loadError : null;
    const isSavingBranding = canMutateBranding ? brandingState.isSaving : false;
    const brandingSaveError = canMutateBranding ? brandingState.saveError : null;
    const brandingSaveNotice = canMutateBranding ? brandingState.saveNotice : null;
    const pendingLogoFile = canMutateBranding ? brandingState.pendingLogoFile : null;
    const pendingLogoPreviewUrl = canMutateBranding ? brandingState.pendingLogoPreviewUrl : null;
    const removeLogoRequested = canMutateBranding ? brandingState.removeLogoRequested : false;
    const pendingFaviconFile = canMutateBranding ? brandingState.pendingFaviconFile : null;
    const pendingFaviconPreviewUrl = canMutateBranding
        ? brandingState.pendingFaviconPreviewUrl
        : null;
    const removeFaviconRequested = canMutateBranding ? brandingState.removeFaviconRequested : false;

    const isLoadingProfile = Boolean(
        profileLoadKey && !(isProfileOwned && profileState.requestKey === profileLoadKey)
    );
    const isLoadingBranding = Boolean(
        brandingLoadKey && !(isBrandingOwned && brandingState.requestKey === brandingLoadKey)
    );

    const hasUnsavedProfileChanges = Boolean(
        canMutateProfile &&
            savedProfile &&
            profileForm &&
            !areSchoolProfileFormValuesEqual(profileForm, savedProfile)
    );

    const hasUnsavedBrandingChanges = Boolean(
        canMutateBranding &&
            (pendingLogoFile ||
                pendingFaviconFile ||
                removeLogoRequested ||
                removeFaviconRequested ||
                (savedBranding &&
                    brandingForm &&
                    (toSchoolBrandingFormValues(savedBranding).primaryColor !==
                        brandingForm.primaryColor.trim().toUpperCase() ||
                        toSchoolBrandingFormValues(savedBranding).secondaryColor !==
                            brandingForm.secondaryColor.trim().toUpperCase())))
    );

    const updateProfileField = useCallback(
        <K extends keyof SchoolProfileFormValues>(
            field: K,
            value: SchoolProfileFormValues[K]
        ) => {
            if (!profileReadOwnerKey || !profileUpdateOwnerKey) return;
            const capturedOwner = profileReadOwnerKey;
            setProfileState((prev) => {
                if (prev.ownerKey !== capturedOwner) return prev;
                return {
                    ...prev,
                    saveNotice: null,
                    saveError: null,
                    profileForm: prev.profileForm
                        ? { ...prev.profileForm, [field]: value }
                        : prev.profileForm,
                    profileFieldErrors: prev.profileFieldErrors[field]
                        ? { ...prev.profileFieldErrors, [field]: undefined }
                        : prev.profileFieldErrors,
                };
            });
        },
        [profileReadOwnerKey, profileUpdateOwnerKey]
    );

    const cancelProfileChanges = useCallback(() => {
        if (!profileReadOwnerKey) return;
        const capturedOwner = profileReadOwnerKey;
        setProfileState((prev) => {
            if (prev.ownerKey !== capturedOwner || !prev.savedProfile) return prev;
            return {
                ...prev,
                profileForm: toSchoolProfileFormValues(prev.savedProfile),
                profileFieldErrors: EMPTY_PROFILE_FIELD_ERRORS,
                saveError: null,
                saveNotice: null,
            };
        });
    }, [profileReadOwnerKey]);

    const saveProfile = useCallback(async () => {
        if (
            !profileReadOwnerKey ||
            !profileUpdateOwnerKey ||
            !verifiedTenantId ||
            !profileForm ||
            inFlightSaveProfileOwnerRef.current === profileReadOwnerKey ||
            isSavingProfile
        ) {
            return;
        }

        const capturedReadOwner = profileReadOwnerKey;
        const capturedUpdateOwner = profileUpdateOwnerKey;
        const capturedTenantId = verifiedTenantId;
        const capturedVersion = profileVersionRef.current;

        setProfileState((prev) =>
            prev.ownerKey === capturedReadOwner
                ? { ...prev, saveError: null, saveNotice: null }
                : prev
        );

        const validation = validateSchoolProfileForm(profileForm);
        if (!validation.valid) {
            setProfileState((prev) =>
                prev.ownerKey === capturedReadOwner
                    ? { ...prev, profileFieldErrors: validation.fieldErrors }
                    : prev
            );
            return;
        }
        setProfileState((prev) =>
            prev.ownerKey === capturedReadOwner
                ? { ...prev, profileFieldErrors: EMPTY_PROFILE_FIELD_ERRORS }
                : prev
        );

        inFlightSaveProfileOwnerRef.current = capturedReadOwner;
        setProfileState((prev) =>
            prev.ownerKey === capturedReadOwner ? { ...prev, isSaving: true } : prev
        );

        try {
            const response = await updateSchoolProfile(validation.payload, capturedTenantId);
            if (
                !shouldCommitScopedOwnerResponse(
                    activeProfileReadOwnerRef.current,
                    capturedReadOwner,
                    profileVersionRef.current,
                    capturedVersion,
                    false
                ) ||
                activeProfileUpdateOwnerRef.current !== capturedUpdateOwner
            ) {
                return;
            }
            setProfileState((prev) =>
                prev.ownerKey === capturedReadOwner
                    ? {
                          ...prev,
                          savedProfile: response.profile,
                          profileForm: toSchoolProfileFormValues(response.profile),
                          saveNotice:
                              response.message || 'School profile information saved successfully.',
                          saveError: null,
                      }
                    : prev
            );
            applyVerifiedSchoolTheme(capturedTenantId, {
                identity: { name: response.profile.identity.name },
            });
        } catch (error: unknown) {
            if (
                !shouldCommitScopedOwnerResponse(
                    activeProfileReadOwnerRef.current,
                    capturedReadOwner,
                    profileVersionRef.current,
                    capturedVersion,
                    false
                ) ||
                activeProfileUpdateOwnerRef.current !== capturedUpdateOwner
            ) {
                return;
            }
            const unavailable = isSchoolProfileBackendUnavailableError(error);
            setProfileState((prev) => {
                if (prev.ownerKey !== capturedReadOwner) return prev;
                return {
                    ...prev,
                    profileFieldErrors:
                        error instanceof ApiError && error.validationErrors
                            ? mapBackendProfileValidationErrors(error.validationErrors)
                            : prev.profileFieldErrors,
                    saveError: {
                        isBackendUnavailable: unavailable,
                        message: unavailable
                            ? 'School profile save endpoint (PUT /api/school/profile) is pending backend implementation. No changes were saved.'
                            : error instanceof Error && error.message
                              ? error.message
                              : 'Unable to save school profile.',
                    },
                };
            });
        } finally {
            if (inFlightSaveProfileOwnerRef.current === capturedReadOwner) {
                inFlightSaveProfileOwnerRef.current = null;
            }
            setProfileState((prev) =>
                prev.ownerKey === capturedReadOwner ? { ...prev, isSaving: false } : prev
            );
        }
    }, [
        applyVerifiedSchoolTheme,
        isSavingProfile,
        profileForm,
        profileReadOwnerKey,
        profileUpdateOwnerKey,
        verifiedTenantId,
    ]);

    const updateBrandingField = useCallback(
        (field: 'primaryColor' | 'secondaryColor', value: string) => {
            if (!brandingReadOwnerKey || !brandingUpdateOwnerKey) return;
            const capturedOwner = brandingReadOwnerKey;
            setBrandingState((prev) => {
                if (prev.ownerKey !== capturedOwner) return prev;
                return {
                    ...prev,
                    saveNotice: null,
                    saveError: null,
                    brandingForm: prev.brandingForm
                        ? { ...prev.brandingForm, [field]: value }
                        : prev.brandingForm,
                    brandingFieldErrors: prev.brandingFieldErrors[field]
                        ? { ...prev.brandingFieldErrors, [field]: undefined }
                        : prev.brandingFieldErrors,
                };
            });
        },
        [brandingReadOwnerKey, brandingUpdateOwnerKey]
    );

    const selectBrandAssetFile = useCallback(
        (kind: 'logo' | 'favicon', file: File | null) => {
            if (!brandingReadOwnerKey || !brandingUpdateOwnerKey || !file) return;
            const capturedOwner = brandingReadOwnerKey;

            const fileError = validateBrandAssetFile(file, kind);
            if (fileError) {
                setBrandingState((prev) =>
                    prev.ownerKey === capturedOwner
                        ? {
                              ...prev,
                              saveNotice: null,
                              saveError: null,
                              brandingFieldErrors: { ...prev.brandingFieldErrors, [kind]: fileError },
                          }
                        : prev
                );
                return;
            }

            const nextPreviewUrl = URL.createObjectURL(file);

            if (kind === 'logo') {
                revokeLogoPreviewUrl();
                logoObjectUrlRef.current = nextPreviewUrl;
                setBrandingState((prev) => {
                    if (prev.ownerKey !== capturedOwner) return prev;
                    return {
                        ...prev,
                        saveNotice: null,
                        saveError: null,
                        brandingFieldErrors: { ...prev.brandingFieldErrors, logo: undefined },
                        pendingLogoFile: file,
                        pendingLogoPreviewUrl: nextPreviewUrl,
                        removeLogoRequested: false,
                    };
                });
            } else {
                revokeFaviconPreviewUrl();
                faviconObjectUrlRef.current = nextPreviewUrl;
                setBrandingState((prev) => {
                    if (prev.ownerKey !== capturedOwner) return prev;
                    return {
                        ...prev,
                        saveNotice: null,
                        saveError: null,
                        brandingFieldErrors: { ...prev.brandingFieldErrors, favicon: undefined },
                        pendingFaviconFile: file,
                        pendingFaviconPreviewUrl: nextPreviewUrl,
                        removeFaviconRequested: false,
                    };
                });
            }
        },
        [
            brandingReadOwnerKey,
            brandingUpdateOwnerKey,
            revokeFaviconPreviewUrl,
            revokeLogoPreviewUrl,
        ]
    );

    const clearPendingBrandAsset = useCallback(
        (kind: 'logo' | 'favicon') => {
            if (!brandingReadOwnerKey || !brandingUpdateOwnerKey) return;
            const capturedOwner = brandingReadOwnerKey;
            if (kind === 'logo') {
                revokeLogoPreviewUrl();
                setBrandingState((prev) =>
                    prev.ownerKey === capturedOwner
                        ? {
                              ...prev,
                              brandingFieldErrors: { ...prev.brandingFieldErrors, logo: undefined },
                              pendingLogoFile: null,
                              pendingLogoPreviewUrl: null,
                          }
                        : prev
                );
            } else {
                revokeFaviconPreviewUrl();
                setBrandingState((prev) =>
                    prev.ownerKey === capturedOwner
                        ? {
                              ...prev,
                              brandingFieldErrors: {
                                  ...prev.brandingFieldErrors,
                                  favicon: undefined,
                              },
                              pendingFaviconFile: null,
                              pendingFaviconPreviewUrl: null,
                          }
                        : prev
                );
            }
        },
        [
            brandingReadOwnerKey,
            brandingUpdateOwnerKey,
            revokeFaviconPreviewUrl,
            revokeLogoPreviewUrl,
        ]
    );

    const requestRemoveSavedBrandAsset = useCallback(
        (kind: 'logo' | 'favicon', shouldRemove: boolean) => {
            if (!brandingReadOwnerKey || !brandingUpdateOwnerKey) return;
            const capturedOwner = brandingReadOwnerKey;
            if (kind === 'logo') {
                if (shouldRemove) {
                    revokeLogoPreviewUrl();
                }
                setBrandingState((prev) =>
                    prev.ownerKey === capturedOwner
                        ? {
                              ...prev,
                              saveNotice: null,
                              saveError: null,
                              ...(shouldRemove
                                  ? { pendingLogoFile: null, pendingLogoPreviewUrl: null }
                                  : {}),
                              removeLogoRequested: shouldRemove,
                          }
                        : prev
                );
            } else {
                if (shouldRemove) {
                    revokeFaviconPreviewUrl();
                }
                setBrandingState((prev) =>
                    prev.ownerKey === capturedOwner
                        ? {
                              ...prev,
                              saveNotice: null,
                              saveError: null,
                              ...(shouldRemove
                                  ? { pendingFaviconFile: null, pendingFaviconPreviewUrl: null }
                                  : {}),
                              removeFaviconRequested: shouldRemove,
                          }
                        : prev
                );
            }
        },
        [
            brandingReadOwnerKey,
            brandingUpdateOwnerKey,
            revokeFaviconPreviewUrl,
            revokeLogoPreviewUrl,
        ]
    );

    const cancelBrandingChanges = useCallback(() => {
        if (!brandingReadOwnerKey) return;
        const capturedOwner = brandingReadOwnerKey;
        revokeLogoPreviewUrl();
        revokeFaviconPreviewUrl();
        setBrandingState((prev) => {
            if (prev.ownerKey !== capturedOwner || !prev.savedBranding) return prev;
            return {
                ...prev,
                pendingLogoFile: null,
                pendingLogoPreviewUrl: null,
                removeLogoRequested: false,
                pendingFaviconFile: null,
                pendingFaviconPreviewUrl: null,
                removeFaviconRequested: false,
                brandingForm: toSchoolBrandingFormValues(prev.savedBranding),
                brandingFieldErrors: EMPTY_BRANDING_FIELD_ERRORS,
                saveError: null,
                saveNotice: null,
            };
        });
    }, [brandingReadOwnerKey, revokeLogoPreviewUrl, revokeFaviconPreviewUrl]);

    const saveBranding = useCallback(async () => {
        if (
            !brandingReadOwnerKey ||
            !brandingUpdateOwnerKey ||
            !verifiedTenantId ||
            !brandingForm ||
            !savedBranding ||
            inFlightSaveBrandingOwnerRef.current === brandingReadOwnerKey ||
            isSavingBranding
        ) {
            return;
        }

        const capturedReadOwner = brandingReadOwnerKey;
        const capturedUpdateOwner = brandingUpdateOwnerKey;
        const capturedTenantId = verifiedTenantId;
        const capturedVersion = brandingVersionRef.current;

        const isStillSameBrandingOwner = () =>
            shouldCommitScopedOwnerResponse(
                activeBrandingReadOwnerRef.current,
                capturedReadOwner,
                brandingVersionRef.current,
                capturedVersion,
                false
            ) && activeBrandingUpdateOwnerRef.current === capturedUpdateOwner;

        setBrandingState((prev) =>
            prev.ownerKey === capturedReadOwner
                ? { ...prev, saveError: null, saveNotice: null }
                : prev
        );

        const colorValidation = validateSchoolBrandingColors(brandingForm);
        if (!colorValidation.valid) {
            setBrandingState((prev) =>
                prev.ownerKey === capturedReadOwner
                    ? {
                          ...prev,
                          brandingFieldErrors: {
                              ...prev.brandingFieldErrors,
                              ...colorValidation.fieldErrors,
                          },
                      }
                    : prev
            );
            return;
        }
        setBrandingState((prev) =>
            prev.ownerKey === capturedReadOwner
                ? { ...prev, brandingFieldErrors: EMPTY_BRANDING_FIELD_ERRORS }
                : prev
        );

        inFlightSaveBrandingOwnerRef.current = capturedReadOwner;
        setBrandingState((prev) =>
            prev.ownerKey === capturedReadOwner ? { ...prev, isSaving: true } : prev
        );

        let nextLogoUrl: string | null = removeLogoRequested ? null : savedBranding.logoUrl;
        let nextFaviconUrl: string | null = removeFaviconRequested
            ? null
            : savedBranding.faviconUrl;

        try {
            if (pendingLogoFile) {
                const uploadedLogo = await uploadSchoolLogo(pendingLogoFile, capturedTenantId);
                if (!isStillSameBrandingOwner()) {
                    return;
                }
                nextLogoUrl = uploadedLogo.url;
                revokeLogoPreviewUrl();
                setBrandingState((prev) =>
                    prev.ownerKey === capturedReadOwner
                        ? {
                              ...prev,
                              pendingLogoFile: null,
                              pendingLogoPreviewUrl: null,
                              savedBranding: prev.savedBranding
                                  ? { ...prev.savedBranding, logoUrl: uploadedLogo.url }
                                  : prev.savedBranding,
                          }
                        : prev
                );
            }

            if (pendingFaviconFile) {
                const uploadedFavicon = await uploadSchoolFavicon(
                    pendingFaviconFile,
                    capturedTenantId
                );
                if (!isStillSameBrandingOwner()) {
                    return;
                }
                nextFaviconUrl = uploadedFavicon.url;
                revokeFaviconPreviewUrl();
                setBrandingState((prev) =>
                    prev.ownerKey === capturedReadOwner
                        ? {
                              ...prev,
                              pendingFaviconFile: null,
                              pendingFaviconPreviewUrl: null,
                              savedBranding: prev.savedBranding
                                  ? { ...prev.savedBranding, faviconUrl: uploadedFavicon.url }
                                  : prev.savedBranding,
                          }
                        : prev
                );
            }

            const response = await updateSchoolBranding(
                {
                    logoUrl: nextLogoUrl,
                    faviconUrl: nextFaviconUrl,
                    branding: colorValidation.colors,
                },
                capturedTenantId
            );

            if (!isStillSameBrandingOwner()) {
                return;
            }

            setBrandingState((prev) =>
                prev.ownerKey === capturedReadOwner
                    ? {
                          ...prev,
                          savedBranding: response.branding,
                          brandingForm: toSchoolBrandingFormValues(response.branding),
                          removeLogoRequested: false,
                          removeFaviconRequested: false,
                          saveNotice:
                              response.message ||
                              'School visual branding updated and applied cleanly.',
                          saveError: null,
                      }
                    : prev
            );
            applyVerifiedSchoolTheme(capturedTenantId, {
                identity: {
                    logoUrl: response.branding.logoUrl ?? undefined,
                    faviconUrl: response.branding.faviconUrl ?? undefined,
                },
                branding: response.branding.branding,
            });
        } catch (error: unknown) {
            if (!isStillSameBrandingOwner()) {
                return;
            }
            const unavailable = isSchoolProfileBackendUnavailableError(error);
            setBrandingState((prev) =>
                prev.ownerKey === capturedReadOwner
                    ? {
                          ...prev,
                          saveError: {
                              isBackendUnavailable: unavailable,
                              message: unavailable
                                  ? 'Branding upload or save endpoints (/api/school/branding*) are pending backend implementation. Selected assets were not saved.'
                                  : error instanceof Error && error.message
                                    ? error.message
                                    : 'Unable to save school visual branding.',
                          },
                      }
                    : prev
            );
        } finally {
            if (inFlightSaveBrandingOwnerRef.current === capturedReadOwner) {
                inFlightSaveBrandingOwnerRef.current = null;
            }
            setBrandingState((prev) =>
                prev.ownerKey === capturedReadOwner ? { ...prev, isSaving: false } : prev
            );
        }
    }, [
        applyVerifiedSchoolTheme,
        brandingForm,
        brandingReadOwnerKey,
        brandingUpdateOwnerKey,
        isSavingBranding,
        pendingFaviconFile,
        pendingLogoFile,
        removeFaviconRequested,
        removeLogoRequested,
        revokeFaviconPreviewUrl,
        revokeLogoPreviewUrl,
        savedBranding,
        verifiedTenantId,
    ]);

    const reloadAll = useCallback(() => {
        const activeProfileOwner = activeProfileReadOwnerRef.current;
        const activeBrandingOwner = activeBrandingReadOwnerRef.current;
        if (!activeProfileOwner && !activeBrandingOwner) return;
        if (activeProfileOwner) {
            setProfileState((prev) =>
                prev.ownerKey === activeProfileOwner ? { ...prev, saveNotice: null } : prev
            );
        }
        if (activeBrandingOwner) {
            setBrandingState((prev) =>
                prev.ownerKey === activeBrandingOwner ? { ...prev, saveNotice: null } : prev
            );
        }
        setReloadCounter((count) => count + 1);
    }, []);

    return {
        savedProfile,
        profileForm,
        profileFieldErrors,
        isLoadingProfile,
        profileLoadError,
        isSavingProfile,
        profileSaveError,
        profileSaveNotice,
        hasUnsavedProfileChanges,
        updateProfileField,
        cancelProfileChanges,
        saveProfile,
        savedBranding,
        brandingForm,
        brandingFieldErrors,
        isLoadingBranding,
        brandingLoadError,
        isSavingBranding,
        brandingSaveError,
        brandingSaveNotice,
        hasUnsavedBrandingChanges,
        pendingLogoFile,
        pendingLogoPreviewUrl,
        removeLogoRequested,
        pendingFaviconFile,
        pendingFaviconPreviewUrl,
        removeFaviconRequested,
        updateBrandingField,
        selectBrandAssetFile,
        clearPendingBrandAsset,
        requestRemoveSavedBrandAsset,
        cancelBrandingChanges,
        saveBranding,
        reloadAll,
    };
}

