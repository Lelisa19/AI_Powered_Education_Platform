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
import { getSchoolProfile } from '../../school-admin/services/school-profile-service';
import type { SchoolProfile } from '../../school-admin/types/school-profile.types';
import {
    WEBSITE_CMS_LIMITS,
    areWebsiteCmsFormValuesEqual,
    buildDraftPreviewConfig,
    getFirstSectionWithErrors,
    getSectionErrorCounts,
    getSectionUnsavedChangesMap,
    mapBackendWebsiteValidationErrors,
    SUPPORTED_SOCIAL_PLATFORMS,
    toWebsiteCmsFormValues,
    validateWebsiteCmsForm,
} from '../schemas/website-cms-schema';
import {
    getSchoolWebsiteCmsState,
    isWebsiteCmsBackendUnavailableError,
    publishSchoolWebsite,
    saveSchoolWebsiteDraft,
} from '../services/website-service';
import type {
    FeaturedProgramFieldErrors,
    FeaturedProgramFormItem,
    SchoolWebsiteCmsState,
    SchoolWebsiteConfig,
    SocialPlatformKey,
    WebsiteCmsFormValues,
    WebsiteCmsSectionId,
    WebsiteCmsValidationErrors,
} from '../types/website.types';

export interface WebsiteCmsErrorState {
    message: string;
    isBackendUnavailable: boolean;
}

export interface WebsiteCmsSubmitResult {
    ok: boolean;
    firstErrorSection?: WebsiteCmsSectionId | null;
}

type ScalarWebsiteFormField =
    | 'heroHeadline'
    | 'heroSubtitle'
    | 'heroCtaText'
    | 'heroCtaUrl'
    | 'heroImageUrl'
    | 'aboutHeading'
    | 'aboutDescription'
    | 'aboutMission'
    | 'featuredProgramsHeading';

/**
 * Owner-scoped CMS stream state. `ownerKey` records which verified tenant/user
 * (and permission scope) the stored payload belongs to, so a stale payload can
 * never be surfaced once the active owner changes.
 */
interface ScopedCmsStreamState {
    ownerKey: string | null;
    requestKey: string | null;
    savedState: SchoolWebsiteCmsState | null;
    draftForm: WebsiteCmsFormValues | null;
    validationErrors: WebsiteCmsValidationErrors;
    error: WebsiteCmsErrorState | null;
}

interface ScopedCanonicalProfileState {
    ownerKey: string | null;
    requestKey: string | null;
    profile: SchoolProfile | null;
}

/**
 * Owner-scoped mutation/transient feedback state, kept alongside the stream
 * owner so a mutation result can never leak into another owner's view.
 */
interface ScopedCmsActionState {
    ownerKey: string | null;
    error: WebsiteCmsErrorState | null;
    notice: string | null;
    isSavingDraft: boolean;
    isPublishing: boolean;
}

const EMPTY_VALIDATION_ERRORS: WebsiteCmsValidationErrors = {};

const EMPTY_CMS_STREAM_STATE: ScopedCmsStreamState = {
    ownerKey: null,
    requestKey: null,
    savedState: null,
    draftForm: null,
    validationErrors: EMPTY_VALIDATION_ERRORS,
    error: null,
};

const EMPTY_CANONICAL_PROFILE_STATE: ScopedCanonicalProfileState = {
    ownerKey: null,
    requestKey: null,
    profile: null,
};

const EMPTY_CMS_ACTION_STATE: ScopedCmsActionState = {
    ownerKey: null,
    error: null,
    notice: null,
    isSavingDraft: false,
    isPublishing: false,
};

export function useSchoolWebsiteCms(options: {
    tenantId: string | null;
    enabled: boolean;
    canUpdate: boolean;
    canPublish: boolean;
    canReadSchoolProfile: boolean;
}) {
    const { tenantId, enabled, canUpdate, canPublish, canReadSchoolProfile } = options;
    const { user } = useAuth();
    const {
        classification,
        schoolName: tenantSchoolName,
        schoolLogoUrl,
        schoolFaviconUrl,
        hostname,
    } = useTenantContext();
    const { schoolTheme } = useTheme();

    const identity = useMemo(
        () => deriveVerifiedSchoolOwnerIdentity(user, tenantId, classification),
        [user, tenantId, classification]
    );
    const verifiedTenantId = identity?.tenantId ?? null;

    // Permission-scoped owner keys. A revoked permission (or a tenant/user
    // change) deterministically changes or drops the owner key and hides prior data.
    const cmsOwnerKey = deriveSchoolOwnerKey(identity, enabled, 'website.cms');
    const canonicalProfileOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && canReadSchoolProfile,
        'website.canonical-profile'
    );

    const [reloadCounter, setReloadCounter] = useState(0);
    const [cmsState, setCmsState] = useState<ScopedCmsStreamState>(EMPTY_CMS_STREAM_STATE);
    const [canonicalProfileState, setCanonicalProfileState] =
        useState<ScopedCanonicalProfileState>(EMPTY_CANONICAL_PROFILE_STATE);
    const [actionState, setActionState] = useState<ScopedCmsActionState>(EMPTY_CMS_ACTION_STATE);

    // Independent stream version references — one per stream so a request on one
    // stream never invalidates the other.
    const cmsVersionRef = useRef(0);
    const canonicalProfileVersionRef = useRef(0);
    const activeCmsOwnerRef = useRef<string | null>(cmsOwnerKey);
    const activeCanonicalProfileOwnerRef = useRef<string | null>(canonicalProfileOwnerKey);

    const inFlightActionOwnerRef = useRef<string | null>(null);
    const programIdCounterRef = useRef(0);

    const cmsRequestKey = cmsOwnerKey ? `${cmsOwnerKey}|${reloadCounter}` : null;
    const canonicalProfileRequestKey = canonicalProfileOwnerKey
        ? `${canonicalProfileOwnerKey}|${reloadCounter}`
        : null;

    // Track the active owner key synchronously on the next commit and invalidate
    // any in-flight request for the previous owner when it changes.
    useEffect(() => {
        activeCmsOwnerRef.current = cmsOwnerKey;
        const leavingOwnerKey = cmsOwnerKey;
        return () => {
            if (activeCmsOwnerRef.current === leavingOwnerKey) {
                activeCmsOwnerRef.current = null;
            }
            cmsVersionRef.current += 1;
            if (inFlightActionOwnerRef.current === leavingOwnerKey) {
                inFlightActionOwnerRef.current = null;
            }
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setCmsState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_CMS_STREAM_STATE : prev
                    );
                    setActionState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_CMS_ACTION_STATE : prev
                    );
                });
            }
        };
    }, [cmsOwnerKey]);

    useEffect(() => {
        activeCanonicalProfileOwnerRef.current = canonicalProfileOwnerKey;
        const leavingOwnerKey = canonicalProfileOwnerKey;
        return () => {
            if (activeCanonicalProfileOwnerRef.current === leavingOwnerKey) {
                activeCanonicalProfileOwnerRef.current = null;
            }
            canonicalProfileVersionRef.current += 1;
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setCanonicalProfileState((prev) =>
                        prev.ownerKey === leavingOwnerKey
                            ? EMPTY_CANONICAL_PROFILE_STATE
                            : prev
                    );
                });
            }
        };
    }, [canonicalProfileOwnerKey]);

    // Fetch CMS state (owner-scoped stream)
    useEffect(() => {
        if (!cmsRequestKey || !cmsOwnerKey || !verifiedTenantId) {
            return;
        }

        const controller = new AbortController();
        const capturedOwner = cmsOwnerKey;
        const capturedRequest = cmsRequestKey;
        const currentVersion = ++cmsVersionRef.current;

        getSchoolWebsiteCmsState(verifiedTenantId, controller.signal)
            .then((state) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeCmsOwnerRef.current,
                        capturedOwner,
                        cmsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setCmsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    savedState: state,
                    draftForm: toWebsiteCmsFormValues(state.draft),
                    validationErrors: EMPTY_VALIDATION_ERRORS,
                    error: null,
                });
                setActionState((prev) =>
                    prev.ownerKey === capturedOwner
                        ? { ...prev, error: null }
                        : {
                              ownerKey: capturedOwner,
                              error: null,
                              notice: null,
                              isSavingDraft: false,
                              isPublishing: false,
                          }
                );
            })
            .catch((error: unknown) => {
                // Cancellation (owner change / request key change / unmount) must
                // never be treated as a genuine failure nor clear the currently
                // displayed (valid) state for the active owner.
                if (
                    controller.signal.aborted ||
                    (error instanceof ApiError && error.isCancellation) ||
                    (error as { name?: string })?.name === 'AbortError'
                ) {
                    return;
                }
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeCmsOwnerRef.current,
                        capturedOwner,
                        cmsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }

                setCmsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    savedState: null,
                    draftForm: null,
                    validationErrors: EMPTY_VALIDATION_ERRORS,
                    error: {
                        isBackendUnavailable: isWebsiteCmsBackendUnavailableError(error),
                        message:
                            error instanceof Error && error.message
                                ? error.message
                                : 'Unable to load school website configuration.',
                    },
                });
            });

        return () => {
            controller.abort();
        };
    }, [cmsRequestKey, cmsOwnerKey, verifiedTenantId]);

    // Fetch canonical school profile (independent owner-scoped stream)
    useEffect(() => {
        if (!canonicalProfileRequestKey || !canonicalProfileOwnerKey || !verifiedTenantId) {
            return;
        }

        const controller = new AbortController();
        const capturedOwner = canonicalProfileOwnerKey;
        const capturedRequest = canonicalProfileRequestKey;
        const currentVersion = ++canonicalProfileVersionRef.current;

        getSchoolProfile(verifiedTenantId, controller.signal)
            .then((response) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeCanonicalProfileOwnerRef.current,
                        capturedOwner,
                        canonicalProfileVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setCanonicalProfileState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    profile: response.profile,
                });
            })
            .catch((error: unknown) => {
                // Cancellation must not clear valid current-owner state; only a
                // genuine failure clears the canonical profile.
                if (
                    controller.signal.aborted ||
                    (error instanceof ApiError && error.isCancellation) ||
                    (error as { name?: string })?.name === 'AbortError'
                ) {
                    return;
                }
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeCanonicalProfileOwnerRef.current,
                        capturedOwner,
                        canonicalProfileVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setCanonicalProfileState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    profile: null,
                });
            });

        return () => {
            controller.abort();
        };
    }, [canonicalProfileRequestKey, canonicalProfileOwnerKey, verifiedTenantId]);

    // Synchronous return-value gating: only surface a value that is owned by the
    // active owner key, so no stale render can expose a previous owner's data.
    const isCmsOwned = Boolean(cmsOwnerKey) && cmsState.ownerKey === cmsOwnerKey;
    const isCanonicalProfileOwned =
        Boolean(canonicalProfileOwnerKey) &&
        canonicalProfileState.ownerKey === canonicalProfileOwnerKey;
    const isActionOwned = Boolean(cmsOwnerKey) && actionState.ownerKey === cmsOwnerKey;

    const effectiveSavedState = isCmsOwned ? cmsState.savedState : null;
    const effectiveDraftForm = isCmsOwned ? cmsState.draftForm : null;
    const effectiveValidationErrors = isCmsOwned
        ? cmsState.validationErrors
        : EMPTY_VALIDATION_ERRORS;
    const effectiveCanonicalProfile = isCanonicalProfileOwned
        ? canonicalProfileState.profile
        : null;

    const isLoading =
        Boolean(cmsRequestKey) &&
        !(isCmsOwned && cmsState.requestKey === cmsRequestKey);

    const isSavingDraft = isActionOwned ? actionState.isSavingDraft : false;
    const isPublishing = isActionOwned ? actionState.isPublishing : false;
    const actionError = isActionOwned ? actionState.error : null;
    const actionNotice = isActionOwned ? actionState.notice : null;
    const loadError = isCmsOwned ? cmsState.error : null;

    const hasUnsavedChanges = useMemo(() => {
        if (!effectiveSavedState || !effectiveDraftForm) return false;
        return !areWebsiteCmsFormValuesEqual(effectiveDraftForm, effectiveSavedState.draft);
    }, [effectiveDraftForm, effectiveSavedState]);

    const sectionUnsavedMap = useMemo(
        () => getSectionUnsavedChangesMap(effectiveDraftForm, effectiveSavedState?.draft ?? null),
        [effectiveDraftForm, effectiveSavedState]
    );

    const sectionErrorCounts = useMemo(
        () => getSectionErrorCounts(effectiveValidationErrors),
        [effectiveValidationErrors]
    );

    useEffect(() => {
        if (!hasUnsavedChanges || isSavingDraft || isPublishing) return;

        const handleBeforeUnload = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = '';
        };

        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload);
        };
    }, [hasUnsavedChanges, isSavingDraft, isPublishing]);

    const previewConfig: SchoolWebsiteConfig | null = useMemo(() => {
        if (!effectiveDraftForm) return null;

        const snapshot = effectiveSavedState?.canonicalPreview;
        const resolvedSchoolName =
            effectiveCanonicalProfile?.identity.name ||
            schoolTheme.schoolName ||
            snapshot?.identity?.name ||
            tenantSchoolName ||
            hostname ||
            'Verified School';

        return buildDraftPreviewConfig({
            form: effectiveDraftForm,
            schoolName: resolvedSchoolName,
            logoUrl: schoolTheme.logoUrl ?? snapshot?.identity?.logoUrl ?? schoolLogoUrl,
            faviconUrl:
                schoolTheme.faviconUrl ?? snapshot?.identity?.faviconUrl ?? schoolFaviconUrl,
            primaryColor:
                schoolTheme.primaryColor || snapshot?.branding?.primaryColor || '#1E40AF',
            secondaryColor:
                schoolTheme.secondaryColor || snapshot?.branding?.secondaryColor || '#3B82F6',
            contact: {
                email: effectiveCanonicalProfile?.contact.email ?? snapshot?.contact?.email,
                phone: effectiveCanonicalProfile?.contact.phone ?? snapshot?.contact?.phone,
                address: effectiveCanonicalProfile?.contact.address ?? snapshot?.contact?.address,
                city: effectiveCanonicalProfile?.contact.city ?? snapshot?.contact?.city,
                country: effectiveCanonicalProfile?.contact.country ?? snapshot?.contact?.country,
            },
        });
    }, [
        effectiveDraftForm,
        effectiveSavedState,
        effectiveCanonicalProfile,
        schoolTheme,
        tenantSchoolName,
        schoolLogoUrl,
        schoolFaviconUrl,
        hostname,
    ]);

    const clearTransientFeedback = useCallback(() => {
        setActionState((prev) =>
            activeCmsOwnerRef.current && prev.ownerKey === activeCmsOwnerRef.current
                ? { ...prev, error: null, notice: null }
                : prev
        );
    }, []);

    const updateScalarField = useCallback(
        (field: ScalarWebsiteFormField, value: string) => {
            if (!enabled || !canUpdate || !isCmsOwned) return;
            clearTransientFeedback();
            setCmsState((prev) => {
                if (prev.ownerKey !== cmsOwnerKey) return prev;
                const nextDraft = prev.draftForm
                    ? { ...prev.draftForm, [field]: value }
                    : prev.draftForm;
                const nextErrors = prev.validationErrors[field]
                    ? { ...prev.validationErrors, [field]: undefined }
                    : prev.validationErrors;
                return { ...prev, draftForm: nextDraft, validationErrors: nextErrors };
            });
        },
        [enabled, canUpdate, isCmsOwned, cmsOwnerKey, clearTransientFeedback]
    );

    const addFeaturedProgram = useCallback(() => {
        if (!enabled || !canUpdate || !isCmsOwned) return;
        clearTransientFeedback();

        const nextId = `draft-prog-${Date.now()}-${++programIdCounterRef.current}`;

        setCmsState((prev) => {
            if (prev.ownerKey !== cmsOwnerKey) return prev;
            const baseDraft = prev.draftForm;
            if (
                !baseDraft ||
                baseDraft.featuredPrograms.length >= WEBSITE_CMS_LIMITS.MAX_FEATURED_PROGRAMS
            ) {
                return prev;
            }
            const nextDraft = {
                ...baseDraft,
                featuredPrograms: [
                    ...baseDraft.featuredPrograms,
                    {
                        id: nextId,
                        title: '',
                        description: '',
                        category: '',
                        imageUrl: '',
                    },
                ],
            };
            const nextErrors = prev.validationErrors.featuredProgramsLimit
                ? { ...prev.validationErrors, featuredProgramsLimit: undefined }
                : prev.validationErrors;
            return { ...prev, draftForm: nextDraft, validationErrors: nextErrors };
        });
    }, [enabled, canUpdate, isCmsOwned, cmsOwnerKey, clearTransientFeedback]);

    const updateFeaturedProgramField = useCallback(
        (
            programId: string,
            field: keyof Omit<FeaturedProgramFormItem, 'id'>,
            value: string
        ) => {
            if (!enabled || !canUpdate || !isCmsOwned) return;
            clearTransientFeedback();

            setCmsState((prev) => {
                if (prev.ownerKey !== cmsOwnerKey) return prev;

                const baseDraft = prev.draftForm;
                const nextDraft = baseDraft
                    ? {
                          ...baseDraft,
                          featuredPrograms: baseDraft.featuredPrograms.map((item) =>
                              item.id === programId ? { ...item, [field]: value } : item
                          ),
                      }
                    : baseDraft;

                const currentItemErrors = prev.validationErrors.programItems?.[programId];
                let nextErrors = prev.validationErrors;
                if (
                    currentItemErrors &&
                    currentItemErrors[field as keyof FeaturedProgramFieldErrors]
                ) {
                    nextErrors = {
                        ...prev.validationErrors,
                        programItems: {
                            ...prev.validationErrors.programItems,
                            [programId]: {
                                ...currentItemErrors,
                                [field]: undefined,
                            },
                        },
                    };
                }

                return { ...prev, draftForm: nextDraft, validationErrors: nextErrors };
            });
        },
        [enabled, canUpdate, isCmsOwned, cmsOwnerKey, clearTransientFeedback]
    );

    const moveFeaturedProgram = useCallback(
        (index: number, direction: 'up' | 'down') => {
            if (!enabled || !canUpdate || !isCmsOwned) return;
            clearTransientFeedback();

            setCmsState((prev) => {
                if (prev.ownerKey !== cmsOwnerKey) return prev;
                const baseDraft = prev.draftForm;
                if (!baseDraft) return prev;

                const targetIndex = direction === 'up' ? index - 1 : index + 1;
                if (
                    index < 0 ||
                    index >= baseDraft.featuredPrograms.length ||
                    targetIndex < 0 ||
                    targetIndex >= baseDraft.featuredPrograms.length
                ) {
                    return prev;
                }

                const next = [...baseDraft.featuredPrograms];
                const [moved] = next.splice(index, 1);
                next.splice(targetIndex, 0, moved);

                return {
                    ...prev,
                    draftForm: { ...baseDraft, featuredPrograms: next },
                };
            });
        },
        [enabled, canUpdate, isCmsOwned, cmsOwnerKey, clearTransientFeedback]
    );

    const removeFeaturedProgram = useCallback(
        (programId: string) => {
            if (!enabled || !canUpdate || !isCmsOwned) return;
            clearTransientFeedback();

            setCmsState((prev) => {
                if (prev.ownerKey !== cmsOwnerKey) return prev;

                const baseDraft = prev.draftForm;
                const nextDraft = baseDraft
                    ? {
                          ...baseDraft,
                          featuredPrograms: baseDraft.featuredPrograms.filter(
                              (item) => item.id !== programId
                          ),
                      }
                    : baseDraft;

                let nextErrors = prev.validationErrors;
                if (
                    prev.validationErrors.programItems?.[programId] ||
                    prev.validationErrors.featuredProgramsLimit
                ) {
                    const nextProgramItems = prev.validationErrors.programItems
                        ? { ...prev.validationErrors.programItems }
                        : undefined;
                    if (nextProgramItems) {
                        delete nextProgramItems[programId];
                    }
                    nextErrors = {
                        ...prev.validationErrors,
                        featuredProgramsLimit: undefined,
                        programItems: nextProgramItems,
                    };
                }

                return { ...prev, draftForm: nextDraft, validationErrors: nextErrors };
            });
        },
        [enabled, canUpdate, isCmsOwned, cmsOwnerKey, clearTransientFeedback]
    );

    const addSocialLink = useCallback(() => {
        if (!enabled || !canUpdate || !isCmsOwned) return;
        clearTransientFeedback();

        setCmsState((prev) => {
            if (prev.ownerKey !== cmsOwnerKey) return prev;
            const baseDraft = prev.draftForm;
            if (!baseDraft) return prev;
            const used = new Set(baseDraft.socialLinks.map((item) => item.platform));
            const available = SUPPORTED_SOCIAL_PLATFORMS.find((item) => !used.has(item.key));
            if (!available) return prev;

            return {
                ...prev,
                draftForm: {
                    ...baseDraft,
                    socialLinks: [
                        ...baseDraft.socialLinks,
                        { platform: available.key, url: '' },
                    ],
                },
            };
        });
    }, [enabled, canUpdate, isCmsOwned, cmsOwnerKey, clearTransientFeedback]);

    const changeSocialLinkPlatform = useCallback(
        (currentPlatform: SocialPlatformKey, nextPlatform: SocialPlatformKey) => {
            if (!enabled || !canUpdate || !isCmsOwned || currentPlatform === nextPlatform) return;
            clearTransientFeedback();

            setCmsState((prev) => {
                if (prev.ownerKey !== cmsOwnerKey) return prev;
                const baseDraft = prev.draftForm;
                if (!baseDraft) return prev;
                if (baseDraft.socialLinks.some((item) => item.platform === nextPlatform)) {
                    return prev;
                }

                const nextDraft = {
                    ...baseDraft,
                    socialLinks: baseDraft.socialLinks.map((item) =>
                        item.platform === currentPlatform
                            ? { ...item, platform: nextPlatform }
                            : item
                    ),
                };

                let nextErrors = prev.validationErrors;
                if (prev.validationErrors.socialLinks?.[currentPlatform]) {
                    const nextSocial = { ...prev.validationErrors.socialLinks };
                    nextSocial[nextPlatform] = nextSocial[currentPlatform];
                    delete nextSocial[currentPlatform];
                    nextErrors = { ...prev.validationErrors, socialLinks: nextSocial };
                }

                return { ...prev, draftForm: nextDraft, validationErrors: nextErrors };
            });
        },
        [enabled, canUpdate, isCmsOwned, cmsOwnerKey, clearTransientFeedback]
    );

    const updateSocialLinkUrl = useCallback(
        (platform: SocialPlatformKey, url: string) => {
            if (!enabled || !canUpdate || !isCmsOwned) return;
            clearTransientFeedback();

            setCmsState((prev) => {
                if (prev.ownerKey !== cmsOwnerKey) return prev;
                const baseDraft = prev.draftForm;
                const nextDraft = baseDraft
                    ? {
                          ...baseDraft,
                          socialLinks: baseDraft.socialLinks.map((item) =>
                              item.platform === platform ? { ...item, url } : item
                          ),
                      }
                    : baseDraft;

                let nextErrors = prev.validationErrors;
                if (prev.validationErrors.socialLinks?.[platform]) {
                    const nextSocial = { ...prev.validationErrors.socialLinks };
                    delete nextSocial[platform];
                    nextErrors = { ...prev.validationErrors, socialLinks: nextSocial };
                }

                return { ...prev, draftForm: nextDraft, validationErrors: nextErrors };
            });
        },
        [enabled, canUpdate, isCmsOwned, cmsOwnerKey, clearTransientFeedback]
    );

    const removeSocialLink = useCallback(
        (platform: SocialPlatformKey) => {
            if (!enabled || !canUpdate || !isCmsOwned) return;
            clearTransientFeedback();

            setCmsState((prev) => {
                if (prev.ownerKey !== cmsOwnerKey) return prev;
                const baseDraft = prev.draftForm;
                const nextDraft = baseDraft
                    ? {
                          ...baseDraft,
                          socialLinks: baseDraft.socialLinks.filter(
                              (item) => item.platform !== platform
                          ),
                      }
                    : baseDraft;

                let nextErrors = prev.validationErrors;
                if (prev.validationErrors.socialLinks?.[platform]) {
                    const nextSocial = { ...prev.validationErrors.socialLinks };
                    delete nextSocial[platform];
                    nextErrors = { ...prev.validationErrors, socialLinks: nextSocial };
                }

                return { ...prev, draftForm: nextDraft, validationErrors: nextErrors };
            });
        },
        [enabled, canUpdate, isCmsOwned, cmsOwnerKey, clearTransientFeedback]
    );

    const discardLocalChanges = useCallback(() => {
        if (!enabled || !isCmsOwned || !cmsState.savedState) return;
        setCmsState((prev) => {
            if (prev.ownerKey !== cmsOwnerKey || !prev.savedState) return prev;
            return {
                ...prev,
                draftForm: toWebsiteCmsFormValues(prev.savedState.draft),
                validationErrors: EMPTY_VALIDATION_ERRORS,
            };
        });
        clearTransientFeedback();
    }, [enabled, isCmsOwned, cmsOwnerKey, cmsState.savedState, clearTransientFeedback]);

    const saveDraft = useCallback(async (): Promise<WebsiteCmsSubmitResult> => {
        const form = isCmsOwned ? cmsState.draftForm : null;
        if (
            !enabled ||
            !verifiedTenantId ||
            !canUpdate ||
            !cmsOwnerKey ||
            !form ||
            inFlightActionOwnerRef.current === cmsOwnerKey
        ) {
            return { ok: false };
        }

        const capturedOwner = cmsOwnerKey;
        const capturedTenantId = verifiedTenantId;
        const capturedVersion = cmsVersionRef.current;

        clearTransientFeedback();

        const validation = validateWebsiteCmsForm(form);
        if (!validation.valid) {
            setCmsState((prev) =>
                prev.ownerKey === capturedOwner
                    ? { ...prev, validationErrors: validation.errors }
                    : prev
            );
            return {
                ok: false,
                firstErrorSection: getFirstSectionWithErrors(validation.errors),
            };
        }
        setCmsState((prev) =>
            prev.ownerKey === capturedOwner ? { ...prev, validationErrors: {} } : prev
        );

        inFlightActionOwnerRef.current = capturedOwner;
        setActionState((prev) =>
            prev.ownerKey === capturedOwner
                ? { ...prev, isSavingDraft: true }
                : {
                      ownerKey: capturedOwner,
                      error: null,
                      notice: null,
                      isSavingDraft: true,
                      isPublishing: false,
                  }
        );

        try {
            const response = await saveSchoolWebsiteDraft(validation.payload, capturedTenantId);

            if (
                !shouldCommitScopedOwnerResponse(
                    activeCmsOwnerRef.current,
                    capturedOwner,
                    cmsVersionRef.current,
                    capturedVersion,
                    false
                )
            ) {
                return { ok: false };
            }

            setCmsState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          savedState: response.website,
                          draftForm: toWebsiteCmsFormValues(response.website.draft),
                          error: null,
                      }
                    : prev
            );
            setActionState({
                ownerKey: capturedOwner,
                error: null,
                notice:
                    response.message ||
                    'Website draft saved successfully. Public site visitors will continue seeing previously published content until you publish.',
                isSavingDraft: false,
                isPublishing: false,
            });
            return { ok: true };
        } catch (error: unknown) {
            let mappedErrors: WebsiteCmsValidationErrors = {};
            if (error instanceof ApiError && error.validationErrors) {
                mappedErrors = mapBackendWebsiteValidationErrors(
                    error.validationErrors,
                    form.featuredPrograms.map((item) => item.id)
                );
            }

            if (
                shouldCommitScopedOwnerResponse(
                    activeCmsOwnerRef.current,
                    capturedOwner,
                    cmsVersionRef.current,
                    capturedVersion,
                    false
                )
            ) {
                if (error instanceof ApiError && error.validationErrors) {
                    setCmsState((prev) =>
                        prev.ownerKey === capturedOwner
                            ? { ...prev, validationErrors: mappedErrors }
                            : prev
                    );
                }

                const unavailable = isWebsiteCmsBackendUnavailableError(error);
                setActionState({
                    ownerKey: capturedOwner,
                    error: {
                        isBackendUnavailable: unavailable,
                        message: unavailable
                            ? 'Website draft endpoint (PUT /api/school/website/draft) is pending backend implementation. Your local edits remain preserved in this session.'
                            : error instanceof Error && error.message
                              ? error.message
                              : 'Unable to save website draft.',
                    },
                    notice: null,
                    isSavingDraft: false,
                    isPublishing: false,
                });
            }
            return {
                ok: false,
                firstErrorSection: getFirstSectionWithErrors(mappedErrors),
            };
        } finally {
            if (inFlightActionOwnerRef.current === capturedOwner) {
                inFlightActionOwnerRef.current = null;
            }
            setActionState((prev) =>
                prev.ownerKey === capturedOwner ? { ...prev, isSavingDraft: false } : prev
            );
        }
    }, [
        enabled,
        verifiedTenantId,
        canUpdate,
        cmsOwnerKey,
        isCmsOwned,
        cmsState,
        clearTransientFeedback,
    ]);

    const publishWebsite = useCallback(async (): Promise<WebsiteCmsSubmitResult> => {
        const form = isCmsOwned ? cmsState.draftForm : null;
        if (
            !enabled ||
            !verifiedTenantId ||
            !canPublish ||
            !cmsOwnerKey ||
            !form ||
            inFlightActionOwnerRef.current === cmsOwnerKey
        ) {
            return { ok: false };
        }

        const capturedOwner = cmsOwnerKey;
        const capturedTenantId = verifiedTenantId;
        const capturedVersion = cmsVersionRef.current;

        clearTransientFeedback();

        const validation = validateWebsiteCmsForm(form);
        if (!validation.valid) {
            setCmsState((prev) =>
                prev.ownerKey === capturedOwner
                    ? { ...prev, validationErrors: validation.errors }
                    : prev
            );
            return {
                ok: false,
                firstErrorSection: getFirstSectionWithErrors(validation.errors),
            };
        }
        setCmsState((prev) =>
            prev.ownerKey === capturedOwner ? { ...prev, validationErrors: {} } : prev
        );

        inFlightActionOwnerRef.current = capturedOwner;
        setActionState((prev) =>
            prev.ownerKey === capturedOwner
                ? { ...prev, isPublishing: true }
                : {
                      ownerKey: capturedOwner,
                      error: null,
                      notice: null,
                      isSavingDraft: false,
                      isPublishing: true,
                  }
        );

        try {
            const response = await publishSchoolWebsite(
                capturedTenantId,
                canUpdate ? validation.payload : undefined
            );

            if (
                !shouldCommitScopedOwnerResponse(
                    activeCmsOwnerRef.current,
                    capturedOwner,
                    cmsVersionRef.current,
                    capturedVersion,
                    false
                )
            ) {
                return { ok: false };
            }

            setCmsState((prev) =>
                prev.ownerKey === capturedOwner
                    ? {
                          ...prev,
                          savedState: response.website,
                          draftForm: toWebsiteCmsFormValues(response.website.draft),
                          error: null,
                      }
                    : prev
            );
            setActionState({
                ownerKey: capturedOwner,
                error: null,
                notice:
                    response.message ||
                    'School website published successfully and is now live.',
                isSavingDraft: false,
                isPublishing: false,
            });
            return { ok: true };
        } catch (error: unknown) {
            let mappedErrors: WebsiteCmsValidationErrors = {};
            if (error instanceof ApiError && error.validationErrors) {
                mappedErrors = mapBackendWebsiteValidationErrors(
                    error.validationErrors,
                    form.featuredPrograms.map((item) => item.id)
                );
            }

            if (
                shouldCommitScopedOwnerResponse(
                    activeCmsOwnerRef.current,
                    capturedOwner,
                    cmsVersionRef.current,
                    capturedVersion,
                    false
                )
            ) {
                if (error instanceof ApiError && error.validationErrors) {
                    setCmsState((prev) =>
                        prev.ownerKey === capturedOwner
                            ? { ...prev, validationErrors: mappedErrors }
                            : prev
                    );
                }

                const unavailable = isWebsiteCmsBackendUnavailableError(error);
                setActionState({
                    ownerKey: capturedOwner,
                    error: {
                        isBackendUnavailable: unavailable,
                        message: unavailable
                            ? 'Website publish endpoint (POST /api/school/website/publish) is pending backend implementation. Publication status has not changed, and your local edits remain preserved.'
                            : error instanceof Error && error.message
                              ? error.message
                              : 'Unable to publish school website.',
                    },
                    notice: null,
                    isSavingDraft: false,
                    isPublishing: false,
                });
            }
            return {
                ok: false,
                firstErrorSection: getFirstSectionWithErrors(mappedErrors),
            };
        } finally {
            if (inFlightActionOwnerRef.current === capturedOwner) {
                inFlightActionOwnerRef.current = null;
            }
            setActionState((prev) =>
                prev.ownerKey === capturedOwner ? { ...prev, isPublishing: false } : prev
            );
        }
    }, [
        enabled,
        verifiedTenantId,
        canPublish,
        canUpdate,
        cmsOwnerKey,
        isCmsOwned,
        cmsState,
        clearTransientFeedback,
    ]);

    const reloadAll = useCallback(() => {
        if (!activeCmsOwnerRef.current || !verifiedTenantId) return;
        clearTransientFeedback();
        setReloadCounter((prev) => prev + 1);
    }, [verifiedTenantId, clearTransientFeedback]);

    return {
        savedState: effectiveSavedState,
        draftForm: effectiveDraftForm,
        previewConfig,
        validationErrors: effectiveValidationErrors,
        sectionErrorCounts,
        sectionUnsavedMap,
        hasUnsavedChanges,
        isLoading,
        loadError,
        isSavingDraft,
        isPublishing,
        actionError,
        actionNotice,
        updateScalarField,
        addFeaturedProgram,
        updateFeaturedProgramField,
        moveFeaturedProgram,
        removeFeaturedProgram,
        addSocialLink,
        changeSocialLinkPlatform,
        updateSocialLinkUrl,
        removeSocialLink,
        discardLocalChanges,
        saveDraft,
        publishWebsite,
        reloadAll,
    };
}
