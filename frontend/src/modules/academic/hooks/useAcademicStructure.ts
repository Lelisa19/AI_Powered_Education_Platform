import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useAuth } from '../../../hooks/useAuth';
import { ApiError } from '../../../services/api/api-error';
import {
    deriveSchoolOwnerKey,
    deriveVerifiedSchoolOwnerIdentity,
    shouldCommitScopedOwnerResponse,
} from '../../../utils/school-owner-scope';
import {
    compareIsoDates,
    evaluateAcademicYearDeleteEligibility,
    evaluateClassDeleteEligibility,
    evaluateSectionDeleteEligibility,
    evaluateTermDeleteEligibility,
    isCalendarStatusTransitionAllowed,
} from '../schemas/academic-structure-schema';
import {
    createAcademicClass,
    createAcademicSection,
    createAcademicTerm,
    createAcademicYear,
    deleteAcademicClass,
    deleteAcademicSection,
    deleteAcademicTerm,
    deleteAcademicYear,
    isAcademicBackendUnavailableError,
    listAcademicYears,
    listClasses,
    listSections,
    listTermsByAcademicYear,
    updateAcademicClass,
    updateAcademicClassStatus,
    updateAcademicSection,
    updateAcademicSectionStatus,
    updateAcademicTerm,
    updateAcademicTermStatus,
    updateAcademicYear,
    updateAcademicYearStatus,
} from '../services/academic-structure-service';
import type {
    AcademicCalendarStatus,
    AcademicClass,
    AcademicSection,
    AcademicTerm,
    AcademicUnitStatus,
    AcademicYear,
    CreateAcademicClassRequest,
    CreateAcademicSectionRequest,
    CreateAcademicTermRequest,
    CreateAcademicYearRequest,
    UpdateAcademicTermRequest,
    UpdateAcademicYearRequest,
} from '../types/academic-structure.types';

export interface AcademicStructurePermissions {
    canReadYears: boolean;
    canCreateYears: boolean;
    canUpdateYears: boolean;
    canActivateYears: boolean;
    canDeleteYears: boolean;
    canReadTerms: boolean;
    canCreateTerms: boolean;
    canUpdateTerms: boolean;
    canActivateTerms: boolean;
    canDeleteTerms: boolean;
    canReadClasses: boolean;
    canCreateClasses: boolean;
    canUpdateClasses: boolean;
    canDeleteClasses: boolean;
    canReadSections: boolean;
    canCreateSections: boolean;
    canUpdateSections: boolean;
    canDeleteSections: boolean;
}

export interface AcademicFetchError {
    message: string;
    isBackendUnavailable: boolean;
}

export interface AcademicMutationError {
    message: string;
    isBackendUnavailable: boolean;
    error: unknown;
}

/**
 * Owner-scoped stream state. `ownerKey` records which verified tenant/user (and
 * permission scope) the stored payload belongs to, so a stale payload can never be
 * surfaced once the active owner changes.
 */
interface ScopedAcademicCollectionState<TItem> {
    ownerKey: string | null;
    requestKey: string | null;
    items: TItem[];
    error: AcademicFetchError | null;
}

interface ScopedAcademicValueState<TValue> {
    ownerKey: string | null;
    value: TValue;
}

interface ScopedAcademicMutationState {
    ownerKey: string | null;
    isMutating: boolean;
    notice: string | null;
    error: AcademicMutationError | null;
}

const EMPTY_ACADEMIC_MUTATION_STATE: ScopedAcademicMutationState = {
    ownerKey: null,
    isMutating: false,
    notice: null,
    error: null,
};

function toFetchError(error: unknown, fallbackMessage: string): AcademicFetchError {
    return {
        isBackendUnavailable: isAcademicBackendUnavailableError(error),
        message: error instanceof Error && error.message ? error.message : fallbackMessage,
    };
}

function toMutationError(error: unknown, fallbackMessage: string): AcademicMutationError {
    return {
        isBackendUnavailable: isAcademicBackendUnavailableError(error),
        message: error instanceof Error && error.message ? error.message : fallbackMessage,
        error,
    };
}

/**
 * Guards a mutation's post-await state commits so a completed mutation can only
 * update hook state while the captured owner is still the active owner and no
 * newer request version has superseded the captured one.
 */
function canCommitScopedMutation(
    activeOwnerKey: string | null,
    capturedOwnerKey: string | null,
    latestVersion: number,
    capturedVersion: number
): boolean {
    if (!capturedOwnerKey) return false;
    return shouldCommitScopedOwnerResponse(
        activeOwnerKey,
        capturedOwnerKey,
        latestVersion,
        capturedVersion,
        false
    );
}

export function useAcademicStructure(options: {
    tenantId: string | null;
    enabled: boolean;
    permissions: AcademicStructurePermissions;
}) {
    const { tenantId, enabled, permissions } = options;

    const { user } = useAuth();
    const { classification } = useTenantContext();

    const identity = useMemo(
        () => deriveVerifiedSchoolOwnerIdentity(user, tenantId, classification),
        [user, tenantId, classification]
    );
    const verifiedTenantId = identity?.tenantId ?? null;

    // Permission-scoped owner keys — one per independent academic-structure stream.
    // A revoked read permission (or a tenant/user change) deterministically changes
    // or drops the owner key and hides any prior owner's data.
    const yearsOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && permissions.canReadYears,
        'academic.years'
    );
    const termsOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && permissions.canReadTerms,
        'academic.terms'
    );
    const classesOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && permissions.canReadClasses,
        'academic.classes'
    );
    const sectionsOwnerKey = deriveSchoolOwnerKey(
        identity,
        enabled && permissions.canReadSections,
        'academic.sections'
    );
    const mutationPermissionScope = useMemo(
        () =>
            [
                permissions.canCreateYears ? 'years.c' : '',
                permissions.canUpdateYears ? 'years.u' : '',
                permissions.canActivateYears ? 'years.a' : '',
                permissions.canDeleteYears ? 'years.d' : '',
                permissions.canCreateTerms ? 'terms.c' : '',
                permissions.canUpdateTerms ? 'terms.u' : '',
                permissions.canActivateTerms ? 'terms.a' : '',
                permissions.canDeleteTerms ? 'terms.d' : '',
                permissions.canCreateClasses ? 'classes.c' : '',
                permissions.canUpdateClasses ? 'classes.u' : '',
                permissions.canDeleteClasses ? 'classes.d' : '',
                permissions.canCreateSections ? 'sections.c' : '',
                permissions.canUpdateSections ? 'sections.u' : '',
                permissions.canDeleteSections ? 'sections.d' : '',
            ]
                .filter(Boolean)
                .join('|') || 'academic.mutations.none',
        [
            permissions.canActivateTerms,
            permissions.canActivateYears,
            permissions.canCreateClasses,
            permissions.canCreateSections,
            permissions.canCreateTerms,
            permissions.canCreateYears,
            permissions.canDeleteClasses,
            permissions.canDeleteSections,
            permissions.canDeleteTerms,
            permissions.canDeleteYears,
            permissions.canUpdateClasses,
            permissions.canUpdateSections,
            permissions.canUpdateTerms,
            permissions.canUpdateYears,
        ]
    );
    const mutationOwnerKey = useMemo(
        () => deriveSchoolOwnerKey(identity, enabled, mutationPermissionScope),
        [enabled, identity, mutationPermissionScope]
    );

    // Reload counters
    const [yearsReload, setYearsReload] = useState(0);
    const [termsReload, setTermsReload] = useState(0);
    const [classesReload, setClassesReload] = useState(0);
    const [sectionsReload, setSectionsReload] = useState(0);

    // Owner-scoped collection & fetch states
    const [yearsState, setYearsState] = useState<ScopedAcademicCollectionState<AcademicYear>>({
        ownerKey: null,
        requestKey: null,
        items: [],
        error: null,
    });
    const [termsState, setTermsState] = useState<ScopedAcademicCollectionState<AcademicTerm>>({
        ownerKey: null,
        requestKey: null,
        items: [],
        error: null,
    });
    const [classesState, setClassesState] = useState<ScopedAcademicCollectionState<AcademicClass>>({
        ownerKey: null,
        requestKey: null,
        items: [],
        error: null,
    });
    const [sectionsState, setSectionsState] = useState<
        ScopedAcademicCollectionState<AcademicSection>
    >({
        ownerKey: null,
        requestKey: null,
        items: [],
        error: null,
    });

    // Owner-scoped UI selection state
    const [preferredYearState, setPreferredYearState] = useState<
        ScopedAcademicValueState<string | null>
    >({ ownerKey: null, value: null });
    const [sectionClassFilterState, setSectionClassFilterState] = useState<
        ScopedAcademicValueState<string>
    >({ ownerKey: null, value: 'ALL' });

    // Owner-scoped mutation notice / error state
    const [mutationState, setMutationState] = useState<ScopedAcademicMutationState>(
        EMPTY_ACADEMIC_MUTATION_STATE
    );

    const yearsVersionRef = useRef(0);
    const termsVersionRef = useRef(0);
    const classesVersionRef = useRef(0);
    const sectionsVersionRef = useRef(0);
    const mutationVersionRef = useRef(0);
    const activeYearsOwnerRef = useRef<string | null>(yearsOwnerKey);
    const activeTermsOwnerRef = useRef<string | null>(termsOwnerKey);
    const activeClassesOwnerRef = useRef<string | null>(classesOwnerKey);
    const activeSectionsOwnerRef = useRef<string | null>(sectionsOwnerKey);
    const activeMutationOwnerRef = useRef<string | null>(mutationOwnerKey);
    const inFlightMutationOwnerRef = useRef<string | null>(null);

    // Owner-guarded collection setters used by mutations. Each only mutates the
    // stream while it still belongs to the currently active owner, so a mutation
    // result (or any external update) can never write into another owner's state.
    const setYears = useCallback<Dispatch<SetStateAction<AcademicYear[]>>>((updater) => {
        setYearsState((prev) => {
            const activeOwner = activeYearsOwnerRef.current;
            if (!activeOwner || prev.ownerKey !== activeOwner) return prev;
            const nextItems = typeof updater === 'function' ? updater(prev.items) : updater;
            return { ...prev, items: nextItems };
        });
    }, []);

    const setTerms = useCallback<Dispatch<SetStateAction<AcademicTerm[]>>>((updater) => {
        setTermsState((prev) => {
            const activeOwner = activeTermsOwnerRef.current;
            if (!activeOwner || prev.ownerKey !== activeOwner) return prev;
            const nextItems = typeof updater === 'function' ? updater(prev.items) : updater;
            return { ...prev, items: nextItems };
        });
    }, []);

    const setClasses = useCallback<Dispatch<SetStateAction<AcademicClass[]>>>((updater) => {
        setClassesState((prev) => {
            const activeOwner = activeClassesOwnerRef.current;
            if (!activeOwner || prev.ownerKey !== activeOwner) return prev;
            const nextItems = typeof updater === 'function' ? updater(prev.items) : updater;
            return { ...prev, items: nextItems };
        });
    }, []);

    const setSections = useCallback<Dispatch<SetStateAction<AcademicSection[]>>>((updater) => {
        setSectionsState((prev) => {
            const activeOwner = activeSectionsOwnerRef.current;
            if (!activeOwner || prev.ownerKey !== activeOwner) return prev;
            const nextItems = typeof updater === 'function' ? updater(prev.items) : updater;
            return { ...prev, items: nextItems };
        });
    }, []);

    const setPreferredYearId = useCallback<Dispatch<SetStateAction<string | null>>>(
        (updater) => {
            if (!yearsOwnerKey) return;
            setPreferredYearState((prev) => {
                const base = prev.ownerKey === yearsOwnerKey ? prev.value : null;
                const nextValue = typeof updater === 'function' ? updater(base) : updater;
                return { ownerKey: yearsOwnerKey, value: nextValue };
            });
        },
        [yearsOwnerKey]
    );

    const setSectionClassFilter = useCallback<Dispatch<SetStateAction<string>>>(
        (updater) => {
            if (!sectionsOwnerKey) return;
            setSectionClassFilterState((prev) => {
                const base = prev.ownerKey === sectionsOwnerKey ? prev.value : 'ALL';
                const nextValue = typeof updater === 'function' ? updater(base) : updater;
                return { ownerKey: sectionsOwnerKey, value: nextValue };
            });
        },
        [sectionsOwnerKey]
    );

    // Ownership flags — synchronously gate every returned field on the active owner key.
    const isYearsOwned = Boolean(yearsOwnerKey) && yearsState.ownerKey === yearsOwnerKey;
    const isTermsOwned = Boolean(termsOwnerKey) && termsState.ownerKey === termsOwnerKey;
    const isClassesOwned = Boolean(classesOwnerKey) && classesState.ownerKey === classesOwnerKey;
    const isSectionsOwned =
        Boolean(sectionsOwnerKey) && sectionsState.ownerKey === sectionsOwnerKey;

    const preferredYearId =
        yearsOwnerKey && preferredYearState.ownerKey === yearsOwnerKey
            ? preferredYearState.value
            : null;

    const sectionClassFilter =
        sectionsOwnerKey && sectionClassFilterState.ownerKey === sectionsOwnerKey
            ? sectionClassFilterState.value
            : 'ALL';

    const effectiveAcademicYears = useMemo(
        () => (isYearsOwned ? yearsState.items : []),
        [isYearsOwned, yearsState.items]
    );

    const activeAcademicYear = useMemo(
        () => effectiveAcademicYears.find((y) => y.status === 'ACTIVE') ?? null,
        [effectiveAcademicYears]
    );

    const selectedYearId = useMemo(() => {
        if (effectiveAcademicYears.length === 0) return null;
        if (preferredYearId && effectiveAcademicYears.some((y) => y.id === preferredYearId)) {
            return preferredYearId;
        }
        return activeAcademicYear?.id ?? effectiveAcademicYears[0].id;
    }, [effectiveAcademicYears, preferredYearId, activeAcademicYear]);

    const selectedAcademicYear = useMemo(
        () => effectiveAcademicYears.find((y) => y.id === selectedYearId) ?? null,
        [effectiveAcademicYears, selectedYearId]
    );

    const effectiveTerms = useMemo(
        () => (isTermsOwned ? termsState.items : []),
        [isTermsOwned, termsState.items]
    );

    const effectiveClasses = useMemo(() => {
        const list = isClassesOwned ? classesState.items : [];
        return [...list].sort((a, b) =>
            a.displayOrder !== b.displayOrder
                ? a.displayOrder - b.displayOrder
                : a.name.localeCompare(b.name)
        );
    }, [isClassesOwned, classesState.items]);

    const effectiveSectionClassFilter = useMemo(() => {
        if (sectionClassFilter === 'ALL') return 'ALL';
        if (effectiveClasses.some((cls) => cls.id === sectionClassFilter)) {
            return sectionClassFilter;
        }
        return 'ALL';
    }, [effectiveClasses, sectionClassFilter]);

    const effectiveSectionsRaw = useMemo(
        () => (isSectionsOwned ? sectionsState.items : []),
        [isSectionsOwned, sectionsState.items]
    );

    const effectiveSections = useMemo(
        () => [...effectiveSectionsRaw].sort((a, b) => a.name.localeCompare(b.name)),
        [effectiveSectionsRaw]
    );

    const sortedAcademicYears = useMemo(
        () =>
            [...effectiveAcademicYears].sort((a, b) => {
                if (a.status === 'ACTIVE' && b.status !== 'ACTIVE') return -1;
                if (a.status !== 'ACTIVE' && b.status === 'ACTIVE') return 1;
                return compareIsoDates(b.startDate, a.startDate);
            }),
        [effectiveAcademicYears]
    );

    const sortedTerms = useMemo(() => {
        if (!isTermsOwned || !selectedYearId) return [];
        return [...effectiveTerms]
            .filter((t) => t.academicYearId === selectedYearId)
            .sort((a, b) => compareIsoDates(a.startDate, b.startDate));
    }, [isTermsOwned, selectedYearId, effectiveTerms]);

    // Per-stream request keys — each encodes its owner key plus the query inputs that
    // affect that stream, so a request key change is a deterministic re-fetch.
    const yearsRequestKey = yearsOwnerKey ? `${yearsOwnerKey}|${yearsReload}` : null;
    const termsRequestKey =
        termsOwnerKey && selectedYearId
            ? `${termsOwnerKey}|${selectedYearId}|${termsReload}`
            : null;
    const classesRequestKey = classesOwnerKey ? `${classesOwnerKey}|${classesReload}` : null;
    const sectionsRequestKey = sectionsOwnerKey
        ? `${sectionsOwnerKey}|${effectiveSectionClassFilter}|${sectionsReload}`
        : null;

    // Track each stream's active owner key on the next commit and invalidate any
    // in-flight request for the previous owner when it changes.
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
                        prev.ownerKey === leavingOwnerKey
                            ? { ownerKey: null, requestKey: null, items: [], error: null }
                            : prev
                    );
                    setPreferredYearState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? { ownerKey: null, value: null } : prev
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
                        prev.ownerKey === leavingOwnerKey
                            ? { ownerKey: null, requestKey: null, items: [], error: null }
                            : prev
                    );
                });
            }
        };
    }, [termsOwnerKey]);

    useEffect(() => {
        activeClassesOwnerRef.current = classesOwnerKey;
        const leavingOwnerKey = classesOwnerKey;
        return () => {
            if (activeClassesOwnerRef.current === leavingOwnerKey) {
                activeClassesOwnerRef.current = null;
            }
            classesVersionRef.current += 1;
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setClassesState((prev) =>
                        prev.ownerKey === leavingOwnerKey
                            ? { ownerKey: null, requestKey: null, items: [], error: null }
                            : prev
                    );
                });
            }
        };
    }, [classesOwnerKey]);

    useEffect(() => {
        activeSectionsOwnerRef.current = sectionsOwnerKey;
        const leavingOwnerKey = sectionsOwnerKey;
        return () => {
            if (activeSectionsOwnerRef.current === leavingOwnerKey) {
                activeSectionsOwnerRef.current = null;
            }
            sectionsVersionRef.current += 1;
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setSectionsState((prev) =>
                        prev.ownerKey === leavingOwnerKey
                            ? { ownerKey: null, requestKey: null, items: [], error: null }
                            : prev
                    );
                    setSectionClassFilterState((prev) =>
                        prev.ownerKey === leavingOwnerKey
                            ? { ownerKey: null, value: 'ALL' }
                            : prev
                    );
                });
            }
        };
    }, [sectionsOwnerKey]);

    useEffect(() => {
        activeMutationOwnerRef.current = mutationOwnerKey;
        const leavingOwnerKey = mutationOwnerKey;
        return () => {
            if (activeMutationOwnerRef.current === leavingOwnerKey) {
                activeMutationOwnerRef.current = null;
            }
            mutationVersionRef.current += 1;
            if (inFlightMutationOwnerRef.current === leavingOwnerKey) {
                inFlightMutationOwnerRef.current = null;
            }
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setMutationState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_ACADEMIC_MUTATION_STATE : prev
                    );
                });
            }
        };
    }, [mutationOwnerKey]);

    // Fetch Academic Years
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
                    items: res.academicYears,
                    error: null,
                });
            })
            .catch((error: unknown) => {
                if (
                    controller.signal.aborted ||
                    (error instanceof ApiError && error.isCancellation) ||
                    (error as { name?: string })?.name === 'AbortError'
                ) {
                    return;
                }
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
                    items: [],
                    error: toFetchError(error, 'Unable to load academic years.'),
                });
            });

        return () => controller.abort();
    }, [yearsRequestKey, yearsOwnerKey, verifiedTenantId]);

    // Fetch Terms for selected Academic Year
    useEffect(() => {
        if (!termsRequestKey || !termsOwnerKey || !verifiedTenantId || !selectedYearId) return;

        const controller = new AbortController();
        const capturedOwner = termsOwnerKey;
        const capturedRequest = termsRequestKey;
        const currentVersion = ++termsVersionRef.current;

        listTermsByAcademicYear(selectedYearId, verifiedTenantId, controller.signal)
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
                    items: res.terms,
                    error: null,
                });
            })
            .catch((error: unknown) => {
                if (
                    controller.signal.aborted ||
                    (error instanceof ApiError && error.isCancellation) ||
                    (error as { name?: string })?.name === 'AbortError'
                ) {
                    return;
                }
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
                    items: [],
                    error: toFetchError(error, 'Unable to load academic terms.'),
                });
            });

        return () => controller.abort();
    }, [termsRequestKey, termsOwnerKey, verifiedTenantId, selectedYearId]);

    // Fetch Classes
    useEffect(() => {
        if (!classesRequestKey || !classesOwnerKey || !verifiedTenantId) return;

        const controller = new AbortController();
        const capturedOwner = classesOwnerKey;
        const capturedRequest = classesRequestKey;
        const currentVersion = ++classesVersionRef.current;

        listClasses(verifiedTenantId, controller.signal)
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeClassesOwnerRef.current,
                        capturedOwner,
                        classesVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setClassesState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    items: res.classes,
                    error: null,
                });
            })
            .catch((error: unknown) => {
                if (
                    controller.signal.aborted ||
                    (error instanceof ApiError && error.isCancellation) ||
                    (error as { name?: string })?.name === 'AbortError'
                ) {
                    return;
                }
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeClassesOwnerRef.current,
                        capturedOwner,
                        classesVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setClassesState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    items: [],
                    error: toFetchError(error, 'Unable to load classes and grade levels.'),
                });
            });

        return () => controller.abort();
    }, [classesRequestKey, classesOwnerKey, verifiedTenantId]);

    // Fetch Sections
    useEffect(() => {
        if (!sectionsRequestKey || !sectionsOwnerKey || !verifiedTenantId) return;

        const controller = new AbortController();
        const capturedOwner = sectionsOwnerKey;
        const capturedRequest = sectionsRequestKey;
        const currentVersion = ++sectionsVersionRef.current;

        listSections({
            classId: effectiveSectionClassFilter === 'ALL' ? null : effectiveSectionClassFilter,
            expectedTenantId: verifiedTenantId,
            signal: controller.signal,
        })
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeSectionsOwnerRef.current,
                        capturedOwner,
                        sectionsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setSectionsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    items: res.sections,
                    error: null,
                });
            })
            .catch((error: unknown) => {
                if (
                    controller.signal.aborted ||
                    (error instanceof ApiError && error.isCancellation) ||
                    (error as { name?: string })?.name === 'AbortError'
                ) {
                    return;
                }
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeSectionsOwnerRef.current,
                        capturedOwner,
                        sectionsVersionRef.current,
                        currentVersion,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setSectionsState({
                    ownerKey: capturedOwner,
                    requestKey: capturedRequest,
                    items: [],
                    error: toFetchError(error, 'Unable to load class sections.'),
                });
            });

        return () => controller.abort();
    }, [sectionsRequestKey, sectionsOwnerKey, verifiedTenantId, effectiveSectionClassFilter]);

    const isLoadingYears =
        Boolean(yearsRequestKey) && !(isYearsOwned && yearsState.requestKey === yearsRequestKey);
    const isLoadingTerms =
        Boolean(termsRequestKey) && !(isTermsOwned && termsState.requestKey === termsRequestKey);
    const isLoadingClasses =
        Boolean(classesRequestKey) &&
        !(isClassesOwned && classesState.requestKey === classesRequestKey);
    const isLoadingSections =
        Boolean(sectionsRequestKey) &&
        !(isSectionsOwned && sectionsState.requestKey === sectionsRequestKey);

    const clearFeedback = useCallback(() => {
        const currentOwner = activeMutationOwnerRef.current;
        if (!currentOwner) {
            setMutationState(EMPTY_ACADEMIC_MUTATION_STATE);
            return;
        }
        setMutationState((prev) =>
            prev.ownerKey === currentOwner ? { ...prev, notice: null, error: null } : prev
        );
    }, []);

    // Helper ensuring no two academic years remain marked ACTIVE simultaneously in client state
    const reconcileActiveYearList = useCallback(
        (updated: AcademicYear, previousActive?: AcademicYear | null) => {
            setYears((prev) => {
                const withoutUpdated = prev.filter((item) => item.id !== updated.id);
                const normalized = withoutUpdated.map((item) => {
                    if (previousActive && item.id === previousActive.id) {
                        return previousActive;
                    }
                    if (updated.status === 'ACTIVE' && item.status === 'ACTIVE') {
                        return { ...item, status: 'COMPLETED' as const };
                    }
                    return item;
                });
                return [...normalized, updated];
            });
        },
        [setYears]
    );

    // Reload triggers
    const reloadYears = useCallback(() => setYearsReload((c) => c + 1), []);
    const reloadTerms = useCallback(() => setTermsReload((c) => c + 1), []);
    const reloadClasses = useCallback(() => setClassesReload((c) => c + 1), []);
    const reloadSections = useCallback(() => setSectionsReload((c) => c + 1), []);
    const reloadAll = useCallback(() => {
        clearFeedback();
        setYearsReload((c) => c + 1);
        setTermsReload((c) => c + 1);
        setClassesReload((c) => c + 1);
        setSectionsReload((c) => c + 1);
    }, [clearFeedback]);

    // ---------- Academic Year Mutations ----------

    const saveNewAcademicYear = useCallback(
        async (request: CreateAcademicYearRequest): Promise<{ ok: boolean; error?: AcademicMutationError }> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canCreateYears ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return { ok: false };
            }
            if (request.status === 'ACTIVE' && !permissions.canActivateYears) {
                return {
                    ok: false,
                    error: toMutationError(
                        new ApiError('Activating an academic year requires academic_years.activate.', 403),
                        'Permission denied.'
                    ),
                };
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = yearsOwnerKey;
            const capturedVersion = yearsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await createAcademicYear(request, verifiedTenantId);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return { ok: false };
                }
                if (
                    canCommitScopedMutation(
                        activeYearsOwnerRef.current,
                        capturedOwner,
                        yearsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    reconcileActiveYearList(res.academicYear, res.previousActiveAcademicYear);
                    setPreferredYearId(res.academicYear.id);
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice:
                        res.message || `Academic year "${res.academicYear.name}" created successfully.`,
                    error: null,
                });
                return { ok: true };
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to create academic year.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return { ok: false, error: formatted };
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [
            mutationOwnerKey,
            verifiedTenantId,
            permissions.canCreateYears,
            permissions.canActivateYears,
            reconcileActiveYearList,
            setPreferredYearId,
            yearsOwnerKey,
        ]
    );

    const saveEditedAcademicYear = useCallback(
        async (
            yearId: string,
            request: UpdateAcademicYearRequest
        ): Promise<{ ok: boolean; error?: AcademicMutationError }> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canUpdateYears ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return { ok: false };
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = yearsOwnerKey;
            const capturedVersion = yearsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await updateAcademicYear(yearId, request, verifiedTenantId);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return { ok: false };
                }
                if (
                    canCommitScopedMutation(
                        activeYearsOwnerRef.current,
                        capturedOwner,
                        yearsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    reconcileActiveYearList(res.academicYear);
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice:
                        res.message || `Academic year "${res.academicYear.name}" updated successfully.`,
                    error: null,
                });
                return { ok: true };
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to update academic year.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return { ok: false, error: formatted };
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [
            mutationOwnerKey,
            verifiedTenantId,
            permissions.canUpdateYears,
            reconcileActiveYearList,
            yearsOwnerKey,
        ]
    );

    const changeAcademicYearStatus = useCallback(
        async (year: AcademicYear, nextStatus: AcademicCalendarStatus): Promise<boolean> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canActivateYears ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return false;
            }
            if (!isCalendarStatusTransitionAllowed(year.status, nextStatus)) {
                setMutationState({
                    ownerKey: mutationOwnerKey,
                    isMutating: false,
                    notice: null,
                    error: toMutationError(
                        new ApiError(`Invalid status transition from ${year.status} to ${nextStatus}.`, 400),
                        'Invalid transition.'
                    ),
                });
                return false;
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = yearsOwnerKey;
            const capturedVersion = yearsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await updateAcademicYearStatus(year.id, nextStatus, verifiedTenantId);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return false;
                }
                if (
                    canCommitScopedMutation(
                        activeYearsOwnerRef.current,
                        capturedOwner,
                        yearsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    reconcileActiveYearList(res.academicYear, res.previousActiveAcademicYear);
                    reloadYears();
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice:
                        res.message || `Academic year "${res.academicYear.name}" marked as ${nextStatus}.`,
                    error: null,
                });
                return true;
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to change academic year status.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return false;
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [
            mutationOwnerKey,
            verifiedTenantId,
            permissions.canActivateYears,
            reconcileActiveYearList,
            reloadYears,
            yearsOwnerKey,
        ]
    );

    const removeAcademicYear = useCallback(
        async (year: AcademicYear): Promise<boolean> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return false;
            }
            const check = evaluateAcademicYearDeleteEligibility({
                year,
                loadedTerms: effectiveTerms,
                canDeletePermission: permissions.canDeleteYears,
            });
            if (!check.allowed) {
                if (check.reason) {
                    setMutationState({
                        ownerKey: mutationOwnerKey,
                        isMutating: false,
                        notice: null,
                        error: toMutationError(new ApiError(check.reason, 400), check.reason),
                    });
                }
                return false;
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = yearsOwnerKey;
            const capturedVersion = yearsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await deleteAcademicYear(year.id);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return false;
                }
                if (
                    canCommitScopedMutation(
                        activeYearsOwnerRef.current,
                        capturedOwner,
                        yearsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setYears((prev) => prev.filter((item) => item.id !== year.id));
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice: res.message || `Academic year "${year.name}" deleted.`,
                    error: null,
                });
                return true;
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to delete academic year.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return false;
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [
            mutationOwnerKey,
            verifiedTenantId,
            permissions.canDeleteYears,
            effectiveTerms,
            setYears,
            yearsOwnerKey,
        ]
    );

    // ---------- Term Mutations ----------

    const saveNewTerm = useCallback(
        async (request: CreateAcademicTermRequest): Promise<{ ok: boolean; error?: AcademicMutationError }> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canCreateTerms ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return { ok: false };
            }
            if (request.status === 'ACTIVE' && !permissions.canActivateTerms) {
                return {
                    ok: false,
                    error: toMutationError(
                        new ApiError('Activating a term requires terms.activate.', 403),
                        'Permission denied.'
                    ),
                };
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = termsOwnerKey;
            const capturedVersion = termsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await createAcademicTerm(request, verifiedTenantId);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return { ok: false };
                }
                if (
                    canCommitScopedMutation(
                        activeTermsOwnerRef.current,
                        capturedOwner,
                        termsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setTerms((prev) => [...prev, res.term]);
                    setPreferredYearId(res.term.academicYearId);
                    reloadYears();
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice: res.message || `Term "${res.term.name}" created successfully.`,
                    error: null,
                });
                return { ok: true };
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to create term.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return { ok: false, error: formatted };
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [
            mutationOwnerKey,
            verifiedTenantId,
            permissions.canCreateTerms,
            permissions.canActivateTerms,
            reloadYears,
            setTerms,
            setPreferredYearId,
            termsOwnerKey,
        ]
    );

    const saveEditedTerm = useCallback(
        async (
            termId: string,
            request: UpdateAcademicTermRequest
        ): Promise<{ ok: boolean; error?: AcademicMutationError }> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canUpdateTerms ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return { ok: false };
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = termsOwnerKey;
            const capturedVersion = termsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await updateAcademicTerm(termId, request, verifiedTenantId);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return { ok: false };
                }
                if (
                    canCommitScopedMutation(
                        activeTermsOwnerRef.current,
                        capturedOwner,
                        termsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setTerms((prev) => prev.map((item) => (item.id === termId ? res.term : item)));
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice: res.message || `Term "${res.term.name}" updated successfully.`,
                    error: null,
                });
                return { ok: true };
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to update term.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return { ok: false, error: formatted };
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [mutationOwnerKey, verifiedTenantId, permissions.canUpdateTerms, setTerms, termsOwnerKey]
    );

    const changeTermStatus = useCallback(
        async (term: AcademicTerm, nextStatus: AcademicCalendarStatus): Promise<boolean> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canActivateTerms ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return false;
            }
            if (!isCalendarStatusTransitionAllowed(term.status, nextStatus)) {
                return false;
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = termsOwnerKey;
            const capturedVersion = termsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await updateAcademicTermStatus(term.id, nextStatus, verifiedTenantId);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return false;
                }
                if (
                    canCommitScopedMutation(
                        activeTermsOwnerRef.current,
                        capturedOwner,
                        termsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setTerms((prev) => prev.map((item) => (item.id === term.id ? res.term : item)));
                    reloadTerms();
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice: res.message || `Term "${res.term.name}" marked as ${nextStatus}.`,
                    error: null,
                });
                return true;
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to change term status.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return false;
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [
            mutationOwnerKey,
            verifiedTenantId,
            permissions.canActivateTerms,
            reloadTerms,
            setTerms,
            termsOwnerKey,
        ]
    );

    const removeTerm = useCallback(
        async (term: AcademicTerm): Promise<boolean> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return false;
            }
            const check = evaluateTermDeleteEligibility({
                term,
                canDeletePermission: permissions.canDeleteTerms,
            });
            if (!check.allowed) {
                if (check.reason) {
                    setMutationState({
                        ownerKey: mutationOwnerKey,
                        isMutating: false,
                        notice: null,
                        error: toMutationError(new ApiError(check.reason, 400), check.reason),
                    });
                }
                return false;
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = termsOwnerKey;
            const capturedVersion = termsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await deleteAcademicTerm(term.id);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return false;
                }
                if (
                    canCommitScopedMutation(
                        activeTermsOwnerRef.current,
                        capturedOwner,
                        termsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setTerms((prev) => prev.filter((item) => item.id !== term.id));
                    reloadYears();
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice: res.message || `Term "${term.name}" deleted.`,
                    error: null,
                });
                return true;
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to delete term.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return false;
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [mutationOwnerKey, verifiedTenantId, permissions.canDeleteTerms, reloadYears, setTerms, termsOwnerKey]
    );

    // ---------- Class Mutations ----------

    const saveNewClass = useCallback(
        async (request: CreateAcademicClassRequest): Promise<{ ok: boolean; error?: AcademicMutationError }> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canCreateClasses ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return { ok: false };
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = classesOwnerKey;
            const capturedVersion = classesVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await createAcademicClass(request, verifiedTenantId);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return { ok: false };
                }
                if (
                    canCommitScopedMutation(
                        activeClassesOwnerRef.current,
                        capturedOwner,
                        classesVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setClasses((prev) => [...prev, res.academicClass]);
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice:
                        res.message || `Class / level "${res.academicClass.name}" created successfully.`,
                    error: null,
                });
                return { ok: true };
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to create class.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return { ok: false, error: formatted };
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [mutationOwnerKey, verifiedTenantId, permissions.canCreateClasses, setClasses, classesOwnerKey]
    );

    const saveEditedClass = useCallback(
        async (
            classId: string,
            request: CreateAcademicClassRequest
        ): Promise<{ ok: boolean; error?: AcademicMutationError }> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canUpdateClasses ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return { ok: false };
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = classesOwnerKey;
            const capturedVersion = classesVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await updateAcademicClass(classId, request, verifiedTenantId);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return { ok: false };
                }
                if (
                    canCommitScopedMutation(
                        activeClassesOwnerRef.current,
                        capturedOwner,
                        classesVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setClasses((prev) =>
                        prev.map((item) => (item.id === classId ? res.academicClass : item))
                    );
                    reloadSections();
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice:
                        res.message || `Class / level "${res.academicClass.name}" updated successfully.`,
                    error: null,
                });
                return { ok: true };
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to update class.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return { ok: false, error: formatted };
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [
            mutationOwnerKey,
            verifiedTenantId,
            permissions.canUpdateClasses,
            reloadSections,
            setClasses,
            classesOwnerKey,
        ]
    );

    const changeClassStatus = useCallback(
        async (academicClass: AcademicClass, nextStatus: AcademicUnitStatus): Promise<boolean> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canUpdateClasses ||
                academicClass.status === nextStatus ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return false;
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = classesOwnerKey;
            const capturedVersion = classesVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await updateAcademicClassStatus(
                    academicClass.id,
                    nextStatus,
                    verifiedTenantId
                );
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return false;
                }
                if (
                    canCommitScopedMutation(
                        activeClassesOwnerRef.current,
                        capturedOwner,
                        classesVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setClasses((prev) =>
                        prev.map((item) => (item.id === academicClass.id ? res.academicClass : item))
                    );
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice: res.message || `Class "${res.academicClass.name}" marked as ${nextStatus}.`,
                    error: null,
                });
                return true;
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to change class status.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return false;
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [mutationOwnerKey, verifiedTenantId, permissions.canUpdateClasses, setClasses, classesOwnerKey]
    );

    const removeClass = useCallback(
        async (academicClass: AcademicClass): Promise<boolean> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return false;
            }
            const check = evaluateClassDeleteEligibility({
                academicClass,
                loadedSections: effectiveSectionsRaw,
                canDeletePermission: permissions.canDeleteClasses,
            });
            if (!check.allowed) {
                if (check.reason) {
                    setMutationState({
                        ownerKey: mutationOwnerKey,
                        isMutating: false,
                        notice: null,
                        error: toMutationError(new ApiError(check.reason, 400), check.reason),
                    });
                }
                return false;
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = classesOwnerKey;
            const capturedVersion = classesVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await deleteAcademicClass(academicClass.id);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return false;
                }
                if (
                    canCommitScopedMutation(
                        activeClassesOwnerRef.current,
                        capturedOwner,
                        classesVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setClasses((prev) => prev.filter((item) => item.id !== academicClass.id));
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice: res.message || `Class "${academicClass.name}" deleted.`,
                    error: null,
                });
                return true;
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to delete class.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return false;
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [
            mutationOwnerKey,
            verifiedTenantId,
            permissions.canDeleteClasses,
            effectiveSectionsRaw,
            setClasses,
            classesOwnerKey,
        ]
    );

    // ---------- Section Mutations ----------

    const saveNewSection = useCallback(
        async (request: CreateAcademicSectionRequest): Promise<{ ok: boolean; error?: AcademicMutationError }> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canCreateSections ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return { ok: false };
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = sectionsOwnerKey;
            const capturedVersion = sectionsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await createAcademicSection(request, verifiedTenantId);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return { ok: false };
                }
                if (
                    canCommitScopedMutation(
                        activeSectionsOwnerRef.current,
                        capturedOwner,
                        sectionsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setSections((prev) => [...prev, res.section]);
                    reloadClasses();
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice: res.message || `Section "${res.section.name}" created successfully.`,
                    error: null,
                });
                return { ok: true };
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to create section.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return { ok: false, error: formatted };
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [
            mutationOwnerKey,
            verifiedTenantId,
            permissions.canCreateSections,
            reloadClasses,
            setSections,
            sectionsOwnerKey,
        ]
    );

    const saveEditedSection = useCallback(
        async (
            sectionId: string,
            request: CreateAcademicSectionRequest
        ): Promise<{ ok: boolean; error?: AcademicMutationError }> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canUpdateSections ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return { ok: false };
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = sectionsOwnerKey;
            const capturedVersion = sectionsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await updateAcademicSection(sectionId, request, verifiedTenantId);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return { ok: false };
                }
                if (
                    canCommitScopedMutation(
                        activeSectionsOwnerRef.current,
                        capturedOwner,
                        sectionsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setSections((prev) =>
                        prev.map((item) => (item.id === sectionId ? res.section : item))
                    );
                    reloadClasses();
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice: res.message || `Section "${res.section.name}" updated successfully.`,
                    error: null,
                });
                return { ok: true };
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to update section.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return { ok: false, error: formatted };
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [
            mutationOwnerKey,
            verifiedTenantId,
            permissions.canUpdateSections,
            reloadClasses,
            setSections,
            sectionsOwnerKey,
        ]
    );

    const changeSectionStatus = useCallback(
        async (section: AcademicSection, nextStatus: AcademicUnitStatus): Promise<boolean> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                !permissions.canUpdateSections ||
                section.status === nextStatus ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return false;
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = sectionsOwnerKey;
            const capturedVersion = sectionsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await updateAcademicSectionStatus(
                    section.id,
                    nextStatus,
                    verifiedTenantId
                );
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return false;
                }
                if (
                    canCommitScopedMutation(
                        activeSectionsOwnerRef.current,
                        capturedOwner,
                        sectionsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setSections((prev) =>
                        prev.map((item) => (item.id === section.id ? res.section : item))
                    );
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice: res.message || `Section "${res.section.name}" marked as ${nextStatus}.`,
                    error: null,
                });
                return true;
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to change section status.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return false;
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [mutationOwnerKey, verifiedTenantId, permissions.canUpdateSections, setSections, sectionsOwnerKey]
    );

    const removeSection = useCallback(
        async (section: AcademicSection): Promise<boolean> => {
            if (
                !mutationOwnerKey ||
                !verifiedTenantId ||
                inFlightMutationOwnerRef.current === mutationOwnerKey
            ) {
                return false;
            }
            const check = evaluateSectionDeleteEligibility({
                section,
                canDeletePermission: permissions.canDeleteSections,
            });
            if (!check.allowed) {
                if (check.reason) {
                    setMutationState({
                        ownerKey: mutationOwnerKey,
                        isMutating: false,
                        notice: null,
                        error: toMutationError(new ApiError(check.reason, 400), check.reason),
                    });
                }
                return false;
            }

            const capturedMutationOwner = mutationOwnerKey;
            const capturedMutationVersion = mutationVersionRef.current;
            const capturedOwner = sectionsOwnerKey;
            const capturedVersion = sectionsVersionRef.current;

            inFlightMutationOwnerRef.current = capturedMutationOwner;
            setMutationState({
                ownerKey: capturedMutationOwner,
                isMutating: true,
                notice: null,
                error: null,
            });
            try {
                const res = await deleteAcademicSection(section.id);
                if (
                    !canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    return false;
                }
                if (
                    canCommitScopedMutation(
                        activeSectionsOwnerRef.current,
                        capturedOwner,
                        sectionsVersionRef.current,
                        capturedVersion
                    )
                ) {
                    setSections((prev) => prev.filter((item) => item.id !== section.id));
                    reloadClasses();
                }
                setMutationState({
                    ownerKey: capturedMutationOwner,
                    isMutating: false,
                    notice: res.message || `Section "${section.name}" deleted.`,
                    error: null,
                });
                return true;
            } catch (err: unknown) {
                const formatted = toMutationError(err, 'Unable to delete section.');
                if (
                    canCommitScopedMutation(
                        activeMutationOwnerRef.current,
                        capturedMutationOwner,
                        mutationVersionRef.current,
                        capturedMutationVersion
                    )
                ) {
                    setMutationState({
                        ownerKey: capturedMutationOwner,
                        isMutating: false,
                        notice: null,
                        error: formatted,
                    });
                }
                return false;
            } finally {
                if (inFlightMutationOwnerRef.current === capturedMutationOwner) {
                    inFlightMutationOwnerRef.current = null;
                }
                if (activeMutationOwnerRef.current === capturedMutationOwner) {
                    setMutationState((prev) =>
                        prev.ownerKey === capturedMutationOwner
                            ? { ...prev, isMutating: false }
                            : prev
                    );
                }
            }
        },
        [
            mutationOwnerKey,
            verifiedTenantId,
            permissions.canDeleteSections,
            reloadClasses,
            setSections,
            sectionsOwnerKey,
        ]
    );

    const isMutationOwned = Boolean(
        mutationOwnerKey && mutationState.ownerKey === mutationOwnerKey
    );

    return {
        academicYears: sortedAcademicYears,
        activeAcademicYear,
        selectedYearId,
        selectedAcademicYear,
        setSelectedYearId: setPreferredYearId,
        isLoadingYears,
        yearsError: isYearsOwned ? yearsState.error : null,
        reloadYears,

        terms: sortedTerms,
        isLoadingTerms,
        termsError: isTermsOwned ? termsState.error : null,
        reloadTerms,

        classes: effectiveClasses,
        isLoadingClasses,
        classesError: isClassesOwned ? classesState.error : null,
        reloadClasses,

        sections: effectiveSections,
        sectionClassFilter: effectiveSectionClassFilter,
        setSectionClassFilter,
        isLoadingSections,
        sectionsError: isSectionsOwned ? sectionsState.error : null,
        reloadSections,

        isMutating: isMutationOwned ? mutationState.isMutating : false,
        mutationNotice: isMutationOwned ? mutationState.notice : null,
        mutationError: isMutationOwned ? mutationState.error : null,
        clearFeedback,

        saveNewAcademicYear,
        saveEditedAcademicYear,
        changeAcademicYearStatus,
        removeAcademicYear,

        saveNewTerm,
        saveEditedTerm,
        changeTermStatus,
        removeTerm,

        saveNewClass,
        saveEditedClass,
        changeClassStatus,
        removeClass,

        saveNewSection,
        saveEditedSection,
        changeSectionStatus,
        removeSection,

        reloadAll,
    };
}
