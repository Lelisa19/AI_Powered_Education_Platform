import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type SetStateAction,
} from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import type { AuthenticatedUser } from '../../../types/auth';
import {
    deriveSchoolOwnerKey,
    deriveVerifiedSchoolOwnerIdentity,
    shouldCommitScopedOwnerResponse,
} from '../../../utils/school-owner-scope';
import {
    isAcademicBackendUnavailableError,
    listAcademicYears,
    listClasses,
    listSections,
} from '../../academic/services/academic-structure-service';
import type {
    AcademicClass,
    AcademicSection,
    AcademicYear,
} from '../../academic/types/academic-structure.types';
import {
    buildReorderedProgramCourseIds,
    evaluateCourseDeleteEligibility,
    evaluateProgramDeleteEligibility,
    sortProgramCourses,
} from '../schemas/programs-courses-schema';
import {
    addCourseToProgram,
    createCourse,
    createProgram,
    createTeacherAssignment,
    deleteCourse,
    deleteProgram,
    deleteTeacherAssignment,
    formatCatalogOperationError,
    getCourseById,
    getProgramById,
    isCatalogBackendUnavailableError,
    listCourses,
    listProgramCourses,
    listPrograms,
    listTeacherAssignments,
    removeCourseFromProgram,
    reorderProgramCourses,
    updateCourse,
    updateCourseStatus,
    updateProgram,
    updateProgramCourse,
    updateProgramStatus,
} from '../services/programs-courses-service';
import type {
    AddProgramCourseRequest,
    Course,
    CreateCourseRequest,
    CreateProgramRequest,
    CreateTeacherAssignmentRequest,
    OfferingLifecycleStatus,
    Program,
    ProgramCourse,
    ProgramType,
    StandaloneFilterValue,
    TeacherCourseAssignment,
    UpdateCourseRequest,
    UpdateProgramCourseRequest,
    UpdateProgramRequest,
} from '../types/programs-courses.types';

export interface ProgramsCoursesPermissions {
    canReadPrograms: boolean;
    canCreatePrograms: boolean;
    canUpdatePrograms: boolean;
    canDeletePrograms: boolean;
    canAssignCourses: boolean;
    canAssignProgramTeachers: boolean;
    canReadCourses: boolean;
    canCreateCourses: boolean;
    canUpdateCourses: boolean;
    canDeleteCourses: boolean;
    canAssignStandaloneTeachers: boolean;
    canReadClasses: boolean;
    canReadYears: boolean;
    canReadTerms: boolean;
    canReadSections: boolean;
}

export interface BatchAssignmentOutcome {
    createdCount: number;
    createdTeacherIds: string[];
    failedTeacherErrors: Array<{ teacherId: string; message: string; isConflict: boolean }>;
    errorMessage: string | null;
    isBackendUnavailable: boolean;
}

export interface CatalogFetchError {
    message: string;
    isBackendUnavailable: boolean;
}

export interface CatalogMutationError {
    message: string;
    isBackendUnavailable: boolean;
    error: unknown;
}

export interface ProgramsQueryState {
    page: number;
    limit: number;
    search: string;
    programType: 'ALL' | ProgramType;
    status: 'ALL' | OfferingLifecycleStatus;
}

export interface CoursesQueryState {
    page: number;
    limit: number;
    search: string;
    allowStandalone: StandaloneFilterValue;
    status: 'ALL' | OfferingLifecycleStatus;
}

export type CatalogDetailSubject =
    | { kind: 'program'; record: Program }
    | { kind: 'course'; record: Course };

export type CatalogSubmitOutcome =
    | { ok: true }
    | { ok: false; errorMessage: string; error: unknown };

const DEFAULT_PROGRAMS_QUERY: ProgramsQueryState = {
    page: 1,
    limit: 10,
    search: '',
    programType: 'ALL',
    status: 'ALL',
};

const DEFAULT_COURSES_QUERY: CoursesQueryState = {
    page: 1,
    limit: 10,
    search: '',
    allowStandalone: 'ALL',
    status: 'ALL',
};

interface OwnerScopedQueryState<T> {
    ownerKey: string | null;
    value: T;
}

interface ProgramsStreamState {
    ownerKey: string | null;
    items: Program[];
    pagination: PaginationMeta | null;
    error: CatalogFetchError | null;
    settledKey: string | null;
}

interface CoursesStreamState {
    ownerKey: string | null;
    items: Course[];
    pagination: PaginationMeta | null;
    error: CatalogFetchError | null;
    settledKey: string | null;
}

interface ClassesStreamState {
    ownerKey: string | null;
    items: AcademicClass[];
    error: CatalogFetchError | null;
    settledKey: string | null;
}

interface DetailState {
    ownerKey: string | null;
    subject: CatalogDetailSubject | null;
    returnToProgramOwnerKey: string | null;
    returnToProgram: Program | null;
    isRefreshing: boolean;
    notice: string | null;
}

interface CurriculumStreamState {
    ownerKey: string | null;
    items: ProgramCourse[];
    error: CatalogFetchError | null;
    settledKey: string | null;
}

interface YearsStreamState {
    ownerKey: string | null;
    items: AcademicYear[];
    error: CatalogFetchError | null;
    settledKey: string | null;
}

interface SectionsStreamState {
    ownerKey: string | null;
    items: AcademicSection[];
    error: CatalogFetchError | null;
    settledKey: string | null;
}

interface AssignmentsStreamState {
    ownerKey: string | null;
    items: TeacherCourseAssignment[];
    error: CatalogFetchError | null;
    settledKey: string | null;
}

interface MutationStatusState {
    ownerKey: string | null;
    isMutating: boolean;
    notice: string | null;
    error: CatalogMutationError | null;
}

interface AssignmentMutationState {
    ownerKey: string | null;
    isMutating: boolean;
}

const EMPTY_PROGRAMS_QUERY_STATE: OwnerScopedQueryState<ProgramsQueryState> = {
    ownerKey: null,
    value: DEFAULT_PROGRAMS_QUERY,
};

const EMPTY_COURSES_QUERY_STATE: OwnerScopedQueryState<CoursesQueryState> = {
    ownerKey: null,
    value: DEFAULT_COURSES_QUERY,
};

const EMPTY_PROGRAMS_STREAM_STATE: ProgramsStreamState = {
    ownerKey: null,
    items: [],
    pagination: null,
    error: null,
    settledKey: null,
};

const EMPTY_COURSES_STREAM_STATE: CoursesStreamState = {
    ownerKey: null,
    items: [],
    pagination: null,
    error: null,
    settledKey: null,
};

const EMPTY_CLASSES_STREAM_STATE: ClassesStreamState = {
    ownerKey: null,
    items: [],
    error: null,
    settledKey: null,
};

const EMPTY_DETAIL_STATE: DetailState = {
    ownerKey: null,
    subject: null,
    returnToProgramOwnerKey: null,
    returnToProgram: null,
    isRefreshing: false,
    notice: null,
};

const EMPTY_CURRICULUM_STREAM_STATE: CurriculumStreamState = {
    ownerKey: null,
    items: [],
    error: null,
    settledKey: null,
};

const EMPTY_YEARS_STREAM_STATE: YearsStreamState = {
    ownerKey: null,
    items: [],
    error: null,
    settledKey: null,
};

const EMPTY_SECTIONS_STREAM_STATE: SectionsStreamState = {
    ownerKey: null,
    items: [],
    error: null,
    settledKey: null,
};

const EMPTY_ASSIGNMENTS_STREAM_STATE: AssignmentsStreamState = {
    ownerKey: null,
    items: [],
    error: null,
    settledKey: null,
};

const EMPTY_MUTATION_STATUS_STATE: MutationStatusState = {
    ownerKey: null,
    isMutating: false,
    notice: null,
    error: null,
};

const EMPTY_ASSIGNMENT_MUTATION_STATE: AssignmentMutationState = {
    ownerKey: null,
    isMutating: false,
};

function isAbortOrCancellation(error: unknown, signal?: AbortSignal): boolean {
    if (signal?.aborted) return true;
    if (error instanceof ApiError && error.isCancellation) return true;
    return error instanceof Error && error.name === 'AbortError';
}

function toFetchError(error: unknown, fallbackMessage: string): CatalogFetchError {
    return {
        isBackendUnavailable: isCatalogBackendUnavailableError(error),
        message: formatCatalogOperationError(error, fallbackMessage),
    };
}

function toMutationError(error: unknown, fallbackMessage: string): CatalogMutationError {
    return {
        isBackendUnavailable: isCatalogBackendUnavailableError(error),
        message: formatCatalogOperationError(error, fallbackMessage),
        error,
    };
}

export function useProgramsAndCourses(options: {
    actor: AuthenticatedUser | null;
    tenantId: string | null;
    enabled: boolean;
    permissions: ProgramsCoursesPermissions;
}) {
    const { actor, tenantId, enabled, permissions } = options;
    const { classification } = useTenantContext();

    const identity = useMemo(
        () => deriveVerifiedSchoolOwnerIdentity(actor, tenantId, classification),
        [actor, classification, tenantId]
    );
    const verifiedTenantId = identity?.tenantId ?? null;
    const sessionOwnerKey = useMemo(
        () => deriveSchoolOwnerKey(identity, enabled, 'catalog.session'),
        [enabled, identity]
    );
    const programsOwnerKey = useMemo(
        () =>
            deriveSchoolOwnerKey(
                identity,
                enabled && permissions.canReadPrograms,
                'programs.read'
            ),
        [enabled, identity, permissions.canReadPrograms]
    );
    const coursesOwnerKey = useMemo(
        () =>
            deriveSchoolOwnerKey(
                identity,
                enabled && permissions.canReadCourses,
                'courses.read'
            ),
        [enabled, identity, permissions.canReadCourses]
    );
    const shouldFetchClasses =
        enabled &&
        Boolean(verifiedTenantId) &&
        permissions.canReadClasses &&
        (permissions.canReadPrograms ||
            permissions.canCreatePrograms ||
            permissions.canUpdatePrograms);
    const classesOwnerKey = useMemo(
        () =>
            deriveSchoolOwnerKey(
                identity,
                shouldFetchClasses,
                `classes.read:${permissions.canReadPrograms ? 'r' : ''}${permissions.canCreatePrograms ? 'c' : ''}${permissions.canUpdatePrograms ? 'u' : ''}`
            ),
        [
            identity,
            permissions.canCreatePrograms,
            permissions.canReadPrograms,
            permissions.canUpdatePrograms,
            shouldFetchClasses,
        ]
    );
    const curriculumOwnerKey = useMemo(
        () =>
            deriveSchoolOwnerKey(
                identity,
                enabled && permissions.canReadPrograms,
                'programs.curriculum.read'
            ),
        [enabled, identity, permissions.canReadPrograms]
    );
    const shouldFetchYears =
        enabled &&
        Boolean(verifiedTenantId) &&
        permissions.canReadYears &&
        (permissions.canAssignProgramTeachers || permissions.canAssignStandaloneTeachers);
    const yearsOwnerKey = useMemo(
        () =>
            deriveSchoolOwnerKey(
                identity,
                shouldFetchYears,
                `academic_years.read:${permissions.canAssignProgramTeachers ? 'p' : ''}${permissions.canAssignStandaloneTeachers ? 's' : ''}`
            ),
        [
            identity,
            permissions.canAssignProgramTeachers,
            permissions.canAssignStandaloneTeachers,
            shouldFetchYears,
        ]
    );
    const sectionsOwnerKey = useMemo(
        () =>
            deriveSchoolOwnerKey(
                identity,
                enabled && permissions.canReadSections && permissions.canAssignProgramTeachers,
                'sections.read'
            ),
        [enabled, identity, permissions.canAssignProgramTeachers, permissions.canReadSections]
    );
    const canViewProgramAssignments =
        permissions.canReadPrograms || permissions.canAssignProgramTeachers;
    const programAssignmentsOwnerKey = useMemo(
        () =>
            deriveSchoolOwnerKey(
                identity,
                enabled && canViewProgramAssignments,
                `programs.assignments.read:${permissions.canReadPrograms ? 'r' : ''}${permissions.canAssignProgramTeachers ? 'a' : ''}`
            ),
        [
            canViewProgramAssignments,
            enabled,
            identity,
            permissions.canAssignProgramTeachers,
            permissions.canReadPrograms,
        ]
    );
    const canViewStandaloneAssignments =
        permissions.canReadCourses || permissions.canAssignStandaloneTeachers;
    const standaloneAssignmentsOwnerKey = useMemo(
        () =>
            deriveSchoolOwnerKey(
                identity,
                enabled && canViewStandaloneAssignments,
                `courses.assignments.read:${permissions.canReadCourses ? 'r' : ''}${permissions.canAssignStandaloneTeachers ? 'a' : ''}`
            ),
        [
            canViewStandaloneAssignments,
            enabled,
            identity,
            permissions.canAssignStandaloneTeachers,
            permissions.canReadCourses,
        ]
    );
    const catalogMutationScope = useMemo(
        () =>
            [
                permissions.canCreatePrograms ? 'programs.create' : '',
                permissions.canUpdatePrograms ? 'programs.update' : '',
                permissions.canDeletePrograms ? 'programs.delete' : '',
                permissions.canCreateCourses ? 'courses.create' : '',
                permissions.canUpdateCourses ? 'courses.update' : '',
                permissions.canDeleteCourses ? 'courses.delete' : '',
            ]
                .filter(Boolean)
                .join('|') || 'catalog.mutations.none',
        [
            permissions.canCreateCourses,
            permissions.canCreatePrograms,
            permissions.canDeleteCourses,
            permissions.canDeletePrograms,
            permissions.canUpdateCourses,
            permissions.canUpdatePrograms,
        ]
    );
    const catalogMutationOwnerKey = useMemo(
        () => deriveSchoolOwnerKey(identity, enabled, catalogMutationScope),
        [catalogMutationScope, enabled, identity]
    );
    const curriculumMutationOwnerKey = useMemo(
        () =>
            deriveSchoolOwnerKey(
                identity,
                enabled && permissions.canAssignCourses,
                'programs.assign_courses'
            ),
        [enabled, identity, permissions.canAssignCourses]
    );
    const programAssignMutationOwnerKey = useMemo(
        () =>
            deriveSchoolOwnerKey(
                identity,
                enabled && permissions.canAssignProgramTeachers,
                'programs.assign_teachers'
            ),
        [enabled, identity, permissions.canAssignProgramTeachers]
    );
    const standaloneAssignMutationOwnerKey = useMemo(
        () =>
            deriveSchoolOwnerKey(
                identity,
                enabled && permissions.canAssignStandaloneTeachers,
                'courses.assign_teachers'
            ),
        [enabled, identity, permissions.canAssignStandaloneTeachers]
    );

    const [programsQueryState, setProgramsQueryState] = useState<
        OwnerScopedQueryState<ProgramsQueryState>
    >(EMPTY_PROGRAMS_QUERY_STATE);
    const [coursesQueryState, setCoursesQueryState] = useState<
        OwnerScopedQueryState<CoursesQueryState>
    >(EMPTY_COURSES_QUERY_STATE);

    const [programsReload, setProgramsReload] = useState(0);
    const [coursesReload, setCoursesReload] = useState(0);
    const [classesReload, setClassesReload] = useState(0);

    const [programsState, setProgramsState] = useState<ProgramsStreamState>(
        EMPTY_PROGRAMS_STREAM_STATE
    );
    const [coursesState, setCoursesState] = useState<CoursesStreamState>(
        EMPTY_COURSES_STREAM_STATE
    );
    const [classesState, setClassesState] = useState<ClassesStreamState>(
        EMPTY_CLASSES_STREAM_STATE
    );

    const [detailState, setDetailState] = useState<DetailState>(EMPTY_DETAIL_STATE);

    const [curriculumReload, setCurriculumReload] = useState(0);
    const [curriculumState, setCurriculumState] = useState<CurriculumStreamState>(
        EMPTY_CURRICULUM_STREAM_STATE
    );
    const [curriculumMutationState, setCurriculumMutationState] = useState<MutationStatusState>(
        EMPTY_MUTATION_STATUS_STATE
    );
    const [catalogMutationState, setCatalogMutationState] = useState<MutationStatusState>(
        EMPTY_MUTATION_STATUS_STATE
    );

    // Step 5.9.3: Academic lookups & Teacher Assignment state
    const [yearsReload, setYearsReload] = useState(0);
    const [yearsState, setYearsState] = useState<YearsStreamState>(EMPTY_YEARS_STREAM_STATE);

    const [sectionsReload, setSectionsReload] = useState(0);
    const [sectionsState, setSectionsState] = useState<SectionsStreamState>(
        EMPTY_SECTIONS_STREAM_STATE
    );

    const [programAssignmentsReload, setProgramAssignmentsReload] = useState(0);
    const [programAssignmentsState, setProgramAssignmentsState] =
        useState<AssignmentsStreamState>(EMPTY_ASSIGNMENTS_STREAM_STATE);

    const [standaloneAssignmentsReload, setStandaloneAssignmentsReload] = useState(0);
    const [standaloneAssignmentsState, setStandaloneAssignmentsState] =
        useState<AssignmentsStreamState>(EMPTY_ASSIGNMENTS_STREAM_STATE);

    const [assignmentMutationState, setAssignmentMutationState] =
        useState<AssignmentMutationState>(EMPTY_ASSIGNMENT_MUTATION_STATE);

    const activeSessionOwnerRef = useRef<string | null>(sessionOwnerKey);
    const activeProgramsOwnerRef = useRef<string | null>(programsOwnerKey);
    const activeCoursesOwnerRef = useRef<string | null>(coursesOwnerKey);
    const activeClassesOwnerRef = useRef<string | null>(classesOwnerKey);
    const activeCurriculumOwnerRef = useRef<string | null>(curriculumOwnerKey);
    const activeYearsOwnerRef = useRef<string | null>(yearsOwnerKey);
    const activeSectionsOwnerRef = useRef<string | null>(sectionsOwnerKey);
    const activeProgramAssignmentsOwnerRef = useRef<string | null>(programAssignmentsOwnerKey);
    const activeStandaloneAssignmentsOwnerRef = useRef<string | null>(
        standaloneAssignmentsOwnerKey
    );
    const activeCatalogMutationOwnerRef = useRef<string | null>(catalogMutationOwnerKey);
    const activeCurriculumMutationOwnerRef = useRef<string | null>(curriculumMutationOwnerKey);
    const activeProgramAssignMutationOwnerRef = useRef<string | null>(
        programAssignMutationOwnerKey
    );
    const activeStandaloneAssignMutationOwnerRef = useRef<string | null>(
        standaloneAssignMutationOwnerKey
    );

    const programsVersionRef = useRef(0);
    const coursesVersionRef = useRef(0);
    const classesVersionRef = useRef(0);
    const curriculumVersionRef = useRef(0);
    const yearsVersionRef = useRef(0);
    const sectionsVersionRef = useRef(0);
    const programAssignmentsVersionRef = useRef(0);
    const standaloneAssignmentsVersionRef = useRef(0);
    const detailAbortRef = useRef<AbortController | null>(null);
    const detailKindRef = useRef<'program' | 'course' | null>(null);
    const detailSeqRef = useRef(0);
    const inFlightCatalogMutationOwnerRef = useRef<string | null>(null);
    const inFlightCurriculumMutationOwnerRef = useRef<string | null>(null);
    const inFlightAssignmentMutationOwnerRef = useRef<string | null>(null);

    const programsQuery = useMemo(
        () =>
            programsOwnerKey && programsQueryState.ownerKey === programsOwnerKey
                ? programsQueryState.value
                : DEFAULT_PROGRAMS_QUERY,
        [programsOwnerKey, programsQueryState]
    );
    const coursesQuery = useMemo(
        () =>
            coursesOwnerKey && coursesQueryState.ownerKey === coursesOwnerKey
                ? coursesQueryState.value
                : DEFAULT_COURSES_QUERY,
        [coursesOwnerKey, coursesQueryState]
    );

    const setProgramsQuery = useCallback((updater: SetStateAction<ProgramsQueryState>) => {
        const currentOwner = activeProgramsOwnerRef.current;
        if (!currentOwner) return;
        setProgramsQueryState((prev) => {
            const base =
                prev.ownerKey === currentOwner ? prev.value : DEFAULT_PROGRAMS_QUERY;
            const next = typeof updater === 'function' ? updater(base) : updater;
            return { ownerKey: currentOwner, value: next };
        });
    }, []);

    const setCoursesQuery = useCallback((updater: SetStateAction<CoursesQueryState>) => {
        const currentOwner = activeCoursesOwnerRef.current;
        if (!currentOwner) return;
        setCoursesQueryState((prev) => {
            const base =
                prev.ownerKey === currentOwner ? prev.value : DEFAULT_COURSES_QUERY;
            const next = typeof updater === 'function' ? updater(base) : updater;
            return { ownerKey: currentOwner, value: next };
        });
    }, []);

    useEffect(() => {
        activeSessionOwnerRef.current = sessionOwnerKey;
        const leavingOwnerKey = sessionOwnerKey;
        return () => {
            if (activeSessionOwnerRef.current === leavingOwnerKey) {
                activeSessionOwnerRef.current = null;
            }
            detailAbortRef.current?.abort();
            detailKindRef.current = null;
            detailSeqRef.current += 1;
        };
    }, [sessionOwnerKey]);

    useEffect(() => {
        activeProgramsOwnerRef.current = programsOwnerKey;
        const leavingOwnerKey = programsOwnerKey;
        return () => {
            if (activeProgramsOwnerRef.current === leavingOwnerKey) {
                activeProgramsOwnerRef.current = null;
            }
            programsVersionRef.current += 1;
            if (detailKindRef.current === 'program') {
                detailAbortRef.current?.abort();
                detailKindRef.current = null;
                detailSeqRef.current += 1;
            }
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setProgramsState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_PROGRAMS_STREAM_STATE : prev
                    );
                    setProgramsQueryState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_PROGRAMS_QUERY_STATE : prev
                    );
                    setDetailState((prev) => {
                        if (prev.subject?.kind === 'program' && prev.ownerKey === leavingOwnerKey) {
                            return EMPTY_DETAIL_STATE;
                        }
                        if (prev.returnToProgramOwnerKey === leavingOwnerKey) {
                            return { ...prev, returnToProgramOwnerKey: null, returnToProgram: null };
                        }
                        return prev;
                    });
                });
            }
        };
    }, [programsOwnerKey]);

    useEffect(() => {
        activeCoursesOwnerRef.current = coursesOwnerKey;
        const leavingOwnerKey = coursesOwnerKey;
        return () => {
            if (activeCoursesOwnerRef.current === leavingOwnerKey) {
                activeCoursesOwnerRef.current = null;
            }
            coursesVersionRef.current += 1;
            if (detailKindRef.current === 'course') {
                detailAbortRef.current?.abort();
                detailKindRef.current = null;
                detailSeqRef.current += 1;
            }
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setCoursesState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_COURSES_STREAM_STATE : prev
                    );
                    setCoursesQueryState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_COURSES_QUERY_STATE : prev
                    );
                    setDetailState((prev) =>
                        prev.subject?.kind === 'course' && prev.ownerKey === leavingOwnerKey
                            ? EMPTY_DETAIL_STATE
                            : prev
                    );
                });
            }
        };
    }, [coursesOwnerKey]);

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
                        prev.ownerKey === leavingOwnerKey ? EMPTY_CLASSES_STREAM_STATE : prev
                    );
                });
            }
        };
    }, [classesOwnerKey]);

    useEffect(() => {
        activeCurriculumOwnerRef.current = curriculumOwnerKey;
        const leavingOwnerKey = curriculumOwnerKey;
        return () => {
            if (activeCurriculumOwnerRef.current === leavingOwnerKey) {
                activeCurriculumOwnerRef.current = null;
            }
            curriculumVersionRef.current += 1;
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setCurriculumState((prev) =>
                        prev.ownerKey === leavingOwnerKey
                            ? EMPTY_CURRICULUM_STREAM_STATE
                            : prev
                    );
                });
            }
        };
    }, [curriculumOwnerKey]);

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
                        prev.ownerKey === leavingOwnerKey ? EMPTY_YEARS_STREAM_STATE : prev
                    );
                });
            }
        };
    }, [yearsOwnerKey]);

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
                        prev.ownerKey === leavingOwnerKey ? EMPTY_SECTIONS_STREAM_STATE : prev
                    );
                });
            }
        };
    }, [sectionsOwnerKey]);

    useEffect(() => {
        activeProgramAssignmentsOwnerRef.current = programAssignmentsOwnerKey;
        const leavingOwnerKey = programAssignmentsOwnerKey;
        return () => {
            if (activeProgramAssignmentsOwnerRef.current === leavingOwnerKey) {
                activeProgramAssignmentsOwnerRef.current = null;
            }
            programAssignmentsVersionRef.current += 1;
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setProgramAssignmentsState((prev) =>
                        prev.ownerKey === leavingOwnerKey
                            ? EMPTY_ASSIGNMENTS_STREAM_STATE
                            : prev
                    );
                });
            }
        };
    }, [programAssignmentsOwnerKey]);

    useEffect(() => {
        activeStandaloneAssignmentsOwnerRef.current = standaloneAssignmentsOwnerKey;
        const leavingOwnerKey = standaloneAssignmentsOwnerKey;
        return () => {
            if (activeStandaloneAssignmentsOwnerRef.current === leavingOwnerKey) {
                activeStandaloneAssignmentsOwnerRef.current = null;
            }
            standaloneAssignmentsVersionRef.current += 1;
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setStandaloneAssignmentsState((prev) =>
                        prev.ownerKey === leavingOwnerKey
                            ? EMPTY_ASSIGNMENTS_STREAM_STATE
                            : prev
                    );
                });
            }
        };
    }, [standaloneAssignmentsOwnerKey]);

    useEffect(() => {
        activeCatalogMutationOwnerRef.current = catalogMutationOwnerKey;
        const leavingOwnerKey = catalogMutationOwnerKey;
        return () => {
            if (activeCatalogMutationOwnerRef.current === leavingOwnerKey) {
                activeCatalogMutationOwnerRef.current = null;
            }
            if (inFlightCatalogMutationOwnerRef.current === leavingOwnerKey) {
                inFlightCatalogMutationOwnerRef.current = null;
            }
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setCatalogMutationState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_MUTATION_STATUS_STATE : prev
                    );
                });
            }
        };
    }, [catalogMutationOwnerKey]);

    useEffect(() => {
        activeCurriculumMutationOwnerRef.current = curriculumMutationOwnerKey;
        const leavingOwnerKey = curriculumMutationOwnerKey;
        return () => {
            if (activeCurriculumMutationOwnerRef.current === leavingOwnerKey) {
                activeCurriculumMutationOwnerRef.current = null;
            }
            if (inFlightCurriculumMutationOwnerRef.current === leavingOwnerKey) {
                inFlightCurriculumMutationOwnerRef.current = null;
            }
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setCurriculumMutationState((prev) =>
                        prev.ownerKey === leavingOwnerKey ? EMPTY_MUTATION_STATUS_STATE : prev
                    );
                });
            }
        };
    }, [curriculumMutationOwnerKey]);

    useEffect(() => {
        activeProgramAssignMutationOwnerRef.current = programAssignMutationOwnerKey;
        const leavingOwnerKey = programAssignMutationOwnerKey;
        return () => {
            if (activeProgramAssignMutationOwnerRef.current === leavingOwnerKey) {
                activeProgramAssignMutationOwnerRef.current = null;
            }
            if (inFlightAssignmentMutationOwnerRef.current === leavingOwnerKey) {
                inFlightAssignmentMutationOwnerRef.current = null;
            }
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setAssignmentMutationState((prev) =>
                        prev.ownerKey === leavingOwnerKey
                            ? EMPTY_ASSIGNMENT_MUTATION_STATE
                            : prev
                    );
                });
            }
        };
    }, [programAssignMutationOwnerKey]);

    useEffect(() => {
        activeStandaloneAssignMutationOwnerRef.current = standaloneAssignMutationOwnerKey;
        const leavingOwnerKey = standaloneAssignMutationOwnerKey;
        return () => {
            if (activeStandaloneAssignMutationOwnerRef.current === leavingOwnerKey) {
                activeStandaloneAssignMutationOwnerRef.current = null;
            }
            if (inFlightAssignmentMutationOwnerRef.current === leavingOwnerKey) {
                inFlightAssignmentMutationOwnerRef.current = null;
            }
            if (leavingOwnerKey) {
                queueMicrotask(() => {
                    setAssignmentMutationState((prev) =>
                        prev.ownerKey === leavingOwnerKey
                            ? EMPTY_ASSIGNMENT_MUTATION_STATE
                            : prev
                    );
                });
            }
        };
    }, [standaloneAssignMutationOwnerKey]);

    // Fetch Programs Directory
    const programsLoadKey =
        programsOwnerKey && verifiedTenantId && actor
            ? JSON.stringify({
                  scope: 'programs',
                  ownerKey: programsOwnerKey,
                  reload: programsReload,
                  page: programsQuery.page,
                  limit: programsQuery.limit,
                  search: programsQuery.search.trim(),
                  programType: programsQuery.programType,
                  status: programsQuery.status,
              })
            : null;

    useEffect(() => {
        if (!programsLoadKey || !programsOwnerKey || !verifiedTenantId || !actor) return;

        const controller = new AbortController();
        const version = ++programsVersionRef.current;
        const capturedOwner = programsOwnerKey;

        listPrograms(
            {
                page: programsQuery.page,
                limit: programsQuery.limit,
                ...(programsQuery.search.trim() !== ''
                    ? { search: programsQuery.search.trim() }
                    : {}),
                ...(programsQuery.programType !== 'ALL'
                    ? { programType: programsQuery.programType }
                    : {}),
                ...(programsQuery.status !== 'ALL' ? { status: programsQuery.status } : {}),
            },
            verifiedTenantId,
            actor,
            controller.signal
        )
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeProgramsOwnerRef.current,
                        capturedOwner,
                        programsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setProgramsState({
                    ownerKey: capturedOwner,
                    items: res.items,
                    pagination: res.pagination,
                    error: null,
                    settledKey: programsLoadKey,
                });
            })
            .catch((error: unknown) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeProgramsOwnerRef.current,
                        capturedOwner,
                        programsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                if (isAbortOrCancellation(error, controller.signal)) return;
                setProgramsState({
                    ownerKey: capturedOwner,
                    items: [],
                    pagination: null,
                    error: toFetchError(error, 'Unable to load school programs.'),
                    settledKey: programsLoadKey,
                });
            });

        return () => controller.abort();
    }, [actor, programsLoadKey, programsOwnerKey, programsQuery, verifiedTenantId]);

    // Fetch Courses Catalog
    const coursesLoadKey =
        coursesOwnerKey && verifiedTenantId && actor
            ? JSON.stringify({
                  scope: 'courses',
                  ownerKey: coursesOwnerKey,
                  reload: coursesReload,
                  page: coursesQuery.page,
                  limit: coursesQuery.limit,
                  search: coursesQuery.search.trim(),
                  allowStandalone: coursesQuery.allowStandalone,
                  status: coursesQuery.status,
              })
            : null;

    useEffect(() => {
        if (!coursesLoadKey || !coursesOwnerKey || !verifiedTenantId || !actor) return;

        const controller = new AbortController();
        const version = ++coursesVersionRef.current;
        const capturedOwner = coursesOwnerKey;

        listCourses(
            {
                page: coursesQuery.page,
                limit: coursesQuery.limit,
                ...(coursesQuery.search.trim() !== ''
                    ? { search: coursesQuery.search.trim() }
                    : {}),
                ...(coursesQuery.allowStandalone === 'STANDALONE_ONLY'
                    ? { allowStandalone: true }
                    : coursesQuery.allowStandalone === 'PROGRAM_ONLY'
                      ? { allowStandalone: false }
                      : {}),
                ...(coursesQuery.status !== 'ALL' ? { status: coursesQuery.status } : {}),
            },
            verifiedTenantId,
            actor,
            controller.signal
        )
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeCoursesOwnerRef.current,
                        capturedOwner,
                        coursesVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setCoursesState({
                    ownerKey: capturedOwner,
                    items: res.items,
                    pagination: res.pagination,
                    error: null,
                    settledKey: coursesLoadKey,
                });
            })
            .catch((error: unknown) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeCoursesOwnerRef.current,
                        capturedOwner,
                        coursesVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                if (isAbortOrCancellation(error, controller.signal)) return;
                setCoursesState({
                    ownerKey: capturedOwner,
                    items: [],
                    pagination: null,
                    error: toFetchError(error, 'Unable to load school courses.'),
                    settledKey: coursesLoadKey,
                });
            });

        return () => controller.abort();
    }, [actor, coursesLoadKey, coursesOwnerKey, coursesQuery, verifiedTenantId]);

    // Fetch Academic Classes from Step 5.6 (only when classes.read is present and needed for Programs)
    const classesLoadKey =
        classesOwnerKey && verifiedTenantId ? `${classesOwnerKey}:${classesReload}` : null;

    useEffect(() => {
        if (!classesLoadKey || !classesOwnerKey || !verifiedTenantId) return;

        const controller = new AbortController();
        const version = ++classesVersionRef.current;
        const capturedOwner = classesOwnerKey;

        listClasses(verifiedTenantId, controller.signal)
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeClassesOwnerRef.current,
                        capturedOwner,
                        classesVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setClassesState({
                    ownerKey: capturedOwner,
                    items: res.classes,
                    error: null,
                    settledKey: classesLoadKey,
                });
            })
            .catch((error: unknown) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeClassesOwnerRef.current,
                        capturedOwner,
                        classesVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                if (isAbortOrCancellation(error, controller.signal)) return;
                setClassesState({
                    ownerKey: capturedOwner,
                    items: [],
                    error: {
                        isBackendUnavailable: isAcademicBackendUnavailableError(error),
                        message:
                            error instanceof Error && error.message
                                ? error.message
                                : 'Unable to load Academic Classes.',
                    },
                    settledKey: classesLoadKey,
                });
            });

        return () => controller.abort();
    }, [classesLoadKey, classesOwnerKey, verifiedTenantId]);

    const isProgramsOwned = Boolean(
        programsOwnerKey && programsState.ownerKey === programsOwnerKey
    );
    const isCoursesOwned = Boolean(coursesOwnerKey && coursesState.ownerKey === coursesOwnerKey);
    const isClassesOwned = Boolean(classesOwnerKey && classesState.ownerKey === classesOwnerKey);

    const effectivePrograms = useMemo(
        () => (isProgramsOwned ? programsState.items : []),
        [isProgramsOwned, programsState.items]
    );
    const effectiveProgramsPagination = useMemo(
        () => (isProgramsOwned ? programsState.pagination : null),
        [isProgramsOwned, programsState.pagination]
    );
    const effectiveProgramsError = useMemo(
        () => (isProgramsOwned ? programsState.error : null),
        [isProgramsOwned, programsState.error]
    );

    const effectiveCourses = useMemo(
        () => (isCoursesOwned ? coursesState.items : []),
        [coursesState.items, isCoursesOwned]
    );
    const effectiveCoursesPagination = useMemo(
        () => (isCoursesOwned ? coursesState.pagination : null),
        [coursesState.pagination, isCoursesOwned]
    );
    const effectiveCoursesError = useMemo(
        () => (isCoursesOwned ? coursesState.error : null),
        [coursesState.error, isCoursesOwned]
    );

    const effectiveClasses = useMemo(
        () => (isClassesOwned ? classesState.items : []),
        [classesState.items, isClassesOwned]
    );
    const effectiveClassesError = useMemo(
        () => (isClassesOwned ? classesState.error : null),
        [classesState.error, isClassesOwned]
    );

    const isLoadingPrograms = Boolean(
        programsLoadKey && (!isProgramsOwned || programsState.settledKey !== programsLoadKey)
    );
    const isLoadingCourses = Boolean(
        coursesLoadKey && (!isCoursesOwned || coursesState.settledKey !== coursesLoadKey)
    );
    const isLoadingClasses = Boolean(
        classesLoadKey && (!isClassesOwned || classesState.settledKey !== classesLoadKey)
    );
    const classesLoadedSuccessfully = Boolean(
        classesLoadKey &&
            isClassesOwned &&
            classesState.settledKey === classesLoadKey &&
            !classesState.error
    );

    const reloadPrograms = useCallback(() => {
        if (!activeProgramsOwnerRef.current) return;
        setProgramsReload((c) => c + 1);
    }, []);
    const reloadCourses = useCallback(() => {
        if (!activeCoursesOwnerRef.current) return;
        setCoursesReload((c) => c + 1);
    }, []);
    const reloadClasses = useCallback(() => {
        if (!activeClassesOwnerRef.current) return;
        setClassesReload((c) => c + 1);
    }, []);
    const reloadAll = useCallback(() => {
        if (activeProgramsOwnerRef.current) {
            setProgramsReload((c) => c + 1);
        }
        if (activeCoursesOwnerRef.current) {
            setCoursesReload((c) => c + 1);
        }
        if (activeClassesOwnerRef.current) {
            setClassesReload((c) => c + 1);
        }
    }, []);

    const detailSubject = useMemo(() => {
        if (!detailState.subject || !detailState.ownerKey) return null;
        if (detailState.subject.kind === 'program') {
            return programsOwnerKey && detailState.ownerKey === programsOwnerKey
                ? detailState.subject
                : null;
        }
        return coursesOwnerKey && detailState.ownerKey === coursesOwnerKey
            ? detailState.subject
            : null;
    }, [coursesOwnerKey, detailState.ownerKey, detailState.subject, programsOwnerKey]);

    const returnToProgram = useMemo(
        () =>
            detailSubject &&
            programsOwnerKey &&
            detailState.returnToProgramOwnerKey === programsOwnerKey
                ? detailState.returnToProgram
                : null,
        [
            detailState.returnToProgram,
            detailState.returnToProgramOwnerKey,
            detailSubject,
            programsOwnerKey,
        ]
    );

    const isDetailRefreshing = detailSubject ? detailState.isRefreshing : false;
    const detailNotice = detailSubject ? detailState.notice : null;

    // Fetch Program Curriculum Courses when viewing a Program
    const activeDetailProgramId =
        detailSubject?.kind === 'program' ? detailSubject.record.id : null;
    const curriculumLoadKey =
        curriculumOwnerKey && verifiedTenantId && actor && activeDetailProgramId
            ? `${curriculumOwnerKey}:${activeDetailProgramId}:${curriculumReload}`
            : null;

    useEffect(() => {
        if (
            !curriculumLoadKey ||
            !curriculumOwnerKey ||
            !verifiedTenantId ||
            !actor ||
            !activeDetailProgramId
        ) {
            return;
        }

        const controller = new AbortController();
        const version = ++curriculumVersionRef.current;
        const capturedOwner = curriculumOwnerKey;

        listProgramCourses(activeDetailProgramId, verifiedTenantId, actor, controller.signal)
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeCurriculumOwnerRef.current,
                        capturedOwner,
                        curriculumVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setCurriculumState({
                    ownerKey: capturedOwner,
                    items: res.items,
                    error: null,
                    settledKey: curriculumLoadKey,
                });
            })
            .catch((error: unknown) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeCurriculumOwnerRef.current,
                        capturedOwner,
                        curriculumVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                if (isAbortOrCancellation(error, controller.signal)) return;
                setCurriculumState({
                    ownerKey: capturedOwner,
                    items: [],
                    error: toFetchError(error, 'Unable to load courses linked to this program.'),
                    settledKey: curriculumLoadKey,
                });
            });

        return () => controller.abort();
    }, [activeDetailProgramId, actor, curriculumLoadKey, curriculumOwnerKey, verifiedTenantId]);

    const isCurriculumOwned = Boolean(
        activeDetailProgramId &&
            curriculumOwnerKey &&
            curriculumState.ownerKey === curriculumOwnerKey
    );
    const effectiveProgramCourses = useMemo(
        () => (isCurriculumOwned ? curriculumState.items : []),
        [curriculumState.items, isCurriculumOwned]
    );
    const effectiveCurriculumError = useMemo(
        () => (isCurriculumOwned ? curriculumState.error : null),
        [curriculumState.error, isCurriculumOwned]
    );
    const isLoadingCurriculum = Boolean(
        curriculumLoadKey && (!isCurriculumOwned || curriculumState.settledKey !== curriculumLoadKey)
    );

    const reloadProgramCurriculum = useCallback(() => {
        if (!activeCurriculumOwnerRef.current) return;
        setCurriculumReload((c) => c + 1);
    }, []);

    // Fetch Academic Years from Step 5.6 (strictly gated on academic_years.read + teacher assignment access)
    const yearsLoadKey =
        yearsOwnerKey && verifiedTenantId ? `${yearsOwnerKey}:${yearsReload}` : null;

    useEffect(() => {
        if (!yearsLoadKey || !yearsOwnerKey || !verifiedTenantId) return;

        const controller = new AbortController();
        const version = ++yearsVersionRef.current;
        const capturedOwner = yearsOwnerKey;

        listAcademicYears(verifiedTenantId, controller.signal)
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeYearsOwnerRef.current,
                        capturedOwner,
                        yearsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setYearsState({
                    ownerKey: capturedOwner,
                    items: res.academicYears,
                    error: null,
                    settledKey: yearsLoadKey,
                });
            })
            .catch((error: unknown) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeYearsOwnerRef.current,
                        capturedOwner,
                        yearsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                if (isAbortOrCancellation(error, controller.signal)) return;
                setYearsState({
                    ownerKey: capturedOwner,
                    items: [],
                    error: toFetchError(error, 'Unable to load academic years.'),
                    settledKey: yearsLoadKey,
                });
            });

        return () => controller.abort();
    }, [verifiedTenantId, yearsLoadKey, yearsOwnerKey]);

    const isYearsOwned = Boolean(yearsOwnerKey && yearsState.ownerKey === yearsOwnerKey);
    const effectiveAcademicYears = useMemo(
        () => (isYearsOwned ? yearsState.items : []),
        [isYearsOwned, yearsState.items]
    );
    const effectiveYearsError = useMemo(
        () => (isYearsOwned ? yearsState.error : null),
        [isYearsOwned, yearsState.error]
    );
    const isLoadingYears = Boolean(
        yearsLoadKey && (!isYearsOwned || yearsState.settledKey !== yearsLoadKey)
    );
    const reloadAcademicYears = useCallback(() => {
        if (!activeYearsOwnerRef.current) return;
        setYearsReload((c) => c + 1);
    }, []);

    // Fetch Grade Sections for the active GRADE_BASED Program (strictly gated on sections.read)
    const activeGradeProgramClassId =
        detailSubject?.kind === 'program' && detailSubject.record.programType === 'GRADE_BASED'
            ? detailSubject.record.academicClassId ?? null
            : null;
    const sectionsLoadKey =
        sectionsOwnerKey && verifiedTenantId && activeGradeProgramClassId
            ? `${sectionsOwnerKey}:${activeGradeProgramClassId}:${sectionsReload}`
            : null;

    useEffect(() => {
        if (
            !sectionsLoadKey ||
            !sectionsOwnerKey ||
            !verifiedTenantId ||
            !activeGradeProgramClassId
        ) {
            return;
        }

        const controller = new AbortController();
        const version = ++sectionsVersionRef.current;
        const capturedOwner = sectionsOwnerKey;

        listSections({
            classId: activeGradeProgramClassId,
            expectedTenantId: verifiedTenantId,
            signal: controller.signal,
        })
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeSectionsOwnerRef.current,
                        capturedOwner,
                        sectionsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setSectionsState({
                    ownerKey: capturedOwner,
                    items: res.sections,
                    error: null,
                    settledKey: sectionsLoadKey,
                });
            })
            .catch((error: unknown) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeSectionsOwnerRef.current,
                        capturedOwner,
                        sectionsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                if (isAbortOrCancellation(error, controller.signal)) return;
                setSectionsState({
                    ownerKey: capturedOwner,
                    items: [],
                    error: toFetchError(error, 'Unable to load academic sections.'),
                    settledKey: sectionsLoadKey,
                });
            });

        return () => controller.abort();
    }, [activeGradeProgramClassId, sectionsLoadKey, sectionsOwnerKey, verifiedTenantId]);

    const isSectionsOwned = Boolean(
        activeGradeProgramClassId &&
            sectionsOwnerKey &&
            sectionsState.ownerKey === sectionsOwnerKey
    );
    const effectiveProgramSections = useMemo(
        () =>
            isSectionsOwned && activeGradeProgramClassId
                ? sectionsState.items.filter((s) => s.classId === activeGradeProgramClassId)
                : [],
        [activeGradeProgramClassId, isSectionsOwned, sectionsState.items]
    );
    const effectiveSectionsError = useMemo(
        () => (isSectionsOwned ? sectionsState.error : null),
        [isSectionsOwned, sectionsState.error]
    );
    const isLoadingSections = Boolean(
        sectionsLoadKey && (!isSectionsOwned || sectionsState.settledKey !== sectionsLoadKey)
    );
    const reloadProgramSections = useCallback(() => {
        if (!activeSectionsOwnerRef.current) return;
        setSectionsReload((c) => c + 1);
    }, []);

    // Fetch Program-scoped Teacher Assignments when inspecting a Program
    const programAssignmentsLoadKey =
        programAssignmentsOwnerKey && verifiedTenantId && actor && activeDetailProgramId
            ? `${programAssignmentsOwnerKey}:${activeDetailProgramId}:${programAssignmentsReload}`
            : null;

    useEffect(() => {
        if (
            !programAssignmentsLoadKey ||
            !programAssignmentsOwnerKey ||
            !verifiedTenantId ||
            !actor ||
            !activeDetailProgramId
        ) {
            return;
        }

        const controller = new AbortController();
        const version = ++programAssignmentsVersionRef.current;
        const capturedOwner = programAssignmentsOwnerKey;

        listTeacherAssignments(
            {
                scope: 'PROGRAM_COURSE',
                programId: activeDetailProgramId,
            },
            verifiedTenantId,
            actor,
            controller.signal
        )
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeProgramAssignmentsOwnerRef.current,
                        capturedOwner,
                        programAssignmentsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setProgramAssignmentsState({
                    ownerKey: capturedOwner,
                    items: res.items,
                    error: null,
                    settledKey: programAssignmentsLoadKey,
                });
            })
            .catch((error: unknown) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeProgramAssignmentsOwnerRef.current,
                        capturedOwner,
                        programAssignmentsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                if (isAbortOrCancellation(error, controller.signal)) return;
                setProgramAssignmentsState({
                    ownerKey: capturedOwner,
                    items: [],
                    error: toFetchError(error, 'Unable to load program teacher assignments.'),
                    settledKey: programAssignmentsLoadKey,
                });
            });

        return () => controller.abort();
    }, [
        activeDetailProgramId,
        actor,
        programAssignmentsLoadKey,
        programAssignmentsOwnerKey,
        verifiedTenantId,
    ]);

    const isProgramAssignmentsOwned = Boolean(
        activeDetailProgramId &&
            programAssignmentsOwnerKey &&
            programAssignmentsState.ownerKey === programAssignmentsOwnerKey
    );
    const effectiveProgramAssignments = useMemo(
        () => (isProgramAssignmentsOwned ? programAssignmentsState.items : []),
        [isProgramAssignmentsOwned, programAssignmentsState.items]
    );
    const effectiveProgramAssignmentsError = useMemo(
        () => (isProgramAssignmentsOwned ? programAssignmentsState.error : null),
        [isProgramAssignmentsOwned, programAssignmentsState.error]
    );
    const isLoadingProgramAssignments = Boolean(
        programAssignmentsLoadKey &&
            (!isProgramAssignmentsOwned ||
                programAssignmentsState.settledKey !== programAssignmentsLoadKey)
    );
    const reloadProgramAssignments = useCallback(() => {
        if (!activeProgramAssignmentsOwnerRef.current) return;
        setProgramAssignmentsReload((c) => c + 1);
    }, []);

    // Fetch Standalone Course Teacher Assignments ONLY when viewing an eligible standalone Course
    const activeDetailStandaloneCourseId =
        detailSubject?.kind === 'course' && detailSubject.record.allowStandalone
            ? detailSubject.record.id
            : null;
    const standaloneAssignmentsLoadKey =
        standaloneAssignmentsOwnerKey &&
        verifiedTenantId &&
        actor &&
        activeDetailStandaloneCourseId
            ? `${standaloneAssignmentsOwnerKey}:${activeDetailStandaloneCourseId}:${standaloneAssignmentsReload}`
            : null;

    useEffect(() => {
        if (
            !standaloneAssignmentsLoadKey ||
            !standaloneAssignmentsOwnerKey ||
            !verifiedTenantId ||
            !actor ||
            !activeDetailStandaloneCourseId
        ) {
            return;
        }

        const controller = new AbortController();
        const version = ++standaloneAssignmentsVersionRef.current;
        const capturedOwner = standaloneAssignmentsOwnerKey;

        listTeacherAssignments(
            {
                scope: 'STANDALONE_COURSE',
                courseId: activeDetailStandaloneCourseId,
            },
            verifiedTenantId,
            actor,
            controller.signal
        )
            .then((res) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeStandaloneAssignmentsOwnerRef.current,
                        capturedOwner,
                        standaloneAssignmentsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                setStandaloneAssignmentsState({
                    ownerKey: capturedOwner,
                    items: res.items,
                    error: null,
                    settledKey: standaloneAssignmentsLoadKey,
                });
            })
            .catch((error: unknown) => {
                if (
                    !shouldCommitScopedOwnerResponse(
                        activeStandaloneAssignmentsOwnerRef.current,
                        capturedOwner,
                        standaloneAssignmentsVersionRef.current,
                        version,
                        controller.signal.aborted
                    )
                ) {
                    return;
                }
                if (isAbortOrCancellation(error, controller.signal)) return;
                setStandaloneAssignmentsState({
                    ownerKey: capturedOwner,
                    items: [],
                    error: toFetchError(
                        error,
                        'Unable to load standalone course teacher assignments.'
                    ),
                    settledKey: standaloneAssignmentsLoadKey,
                });
            });

        return () => controller.abort();
    }, [
        activeDetailStandaloneCourseId,
        actor,
        standaloneAssignmentsLoadKey,
        standaloneAssignmentsOwnerKey,
        verifiedTenantId,
    ]);

    const isStandaloneAssignmentsOwned = Boolean(
        activeDetailStandaloneCourseId &&
            standaloneAssignmentsOwnerKey &&
            standaloneAssignmentsState.ownerKey === standaloneAssignmentsOwnerKey
    );
    const effectiveStandaloneAssignments = useMemo(
        () => (isStandaloneAssignmentsOwned ? standaloneAssignmentsState.items : []),
        [isStandaloneAssignmentsOwned, standaloneAssignmentsState.items]
    );
    const effectiveStandaloneAssignmentsError = useMemo(
        () => (isStandaloneAssignmentsOwned ? standaloneAssignmentsState.error : null),
        [isStandaloneAssignmentsOwned, standaloneAssignmentsState.error]
    );
    const isLoadingStandaloneAssignments = Boolean(
        standaloneAssignmentsLoadKey &&
            (!isStandaloneAssignmentsOwned ||
                standaloneAssignmentsState.settledKey !== standaloneAssignmentsLoadKey)
    );
    const reloadStandaloneAssignments = useCallback(() => {
        if (!activeStandaloneAssignmentsOwnerRef.current) return;
        setStandaloneAssignmentsReload((c) => c + 1);
    }, []);

    // Detail inspection
    const openProgramDetails = useCallback(
        (program: Program) => {
            if (!programsOwnerKey || !verifiedTenantId || !actor) return;

            detailAbortRef.current?.abort();
            const controller = new AbortController();
            detailAbortRef.current = controller;
            detailKindRef.current = 'program';
            const seq = ++detailSeqRef.current;
            const capturedOwner = programsOwnerKey;

            setDetailState({
                ownerKey: capturedOwner,
                subject: { kind: 'program', record: program },
                returnToProgramOwnerKey: null,
                returnToProgram: null,
                isRefreshing: true,
                notice: null,
            });
            if (activeCurriculumMutationOwnerRef.current === curriculumMutationOwnerKey) {
                setCurriculumMutationState((prev) =>
                    prev.ownerKey === curriculumMutationOwnerKey
                        ? { ...prev, notice: null, error: null }
                        : prev
                );
            }

            getProgramById(program.id, verifiedTenantId, actor, controller.signal)
                .then((fresh) => {
                    if (
                        !shouldCommitScopedOwnerResponse(
                            activeProgramsOwnerRef.current,
                            capturedOwner,
                            detailSeqRef.current,
                            seq,
                            controller.signal.aborted
                        )
                    ) {
                        return;
                    }
                    setDetailState((prev) =>
                        prev.ownerKey === capturedOwner
                            ? {
                                  ...prev,
                                  subject: { kind: 'program', record: fresh },
                                  isRefreshing: false,
                                  notice: null,
                              }
                            : prev
                    );
                })
                .catch((error: unknown) => {
                    if (
                        !shouldCommitScopedOwnerResponse(
                            activeProgramsOwnerRef.current,
                            capturedOwner,
                            detailSeqRef.current,
                            seq,
                            controller.signal.aborted
                        )
                    ) {
                        return;
                    }
                    if (isAbortOrCancellation(error, controller.signal)) return;
                    setDetailState((prev) =>
                        prev.ownerKey === capturedOwner
                            ? {
                                  ...prev,
                                  isRefreshing: false,
                                  notice: isCatalogBackendUnavailableError(error)
                                      ? 'Showing directory summary record because detail endpoint (GET /api/academic/programs/:id) is pending backend implementation.'
                                      : formatCatalogOperationError(
                                            error,
                                            'Unable to refresh program details.'
                                        ),
                              }
                            : prev
                    );
                });
        },
        [actor, curriculumMutationOwnerKey, programsOwnerKey, verifiedTenantId]
    );

    const openCourseDetails = useCallback(
        (course: Course) => {
            if (!coursesOwnerKey || !verifiedTenantId || !actor) return;

            detailAbortRef.current?.abort();
            const controller = new AbortController();
            detailAbortRef.current = controller;
            detailKindRef.current = 'course';
            const seq = ++detailSeqRef.current;
            const capturedOwner = coursesOwnerKey;

            setDetailState({
                ownerKey: capturedOwner,
                subject: { kind: 'course', record: course },
                returnToProgramOwnerKey: null,
                returnToProgram: null,
                isRefreshing: true,
                notice: null,
            });

            getCourseById(course.id, verifiedTenantId, actor, controller.signal)
                .then((fresh) => {
                    if (
                        !shouldCommitScopedOwnerResponse(
                            activeCoursesOwnerRef.current,
                            capturedOwner,
                            detailSeqRef.current,
                            seq,
                            controller.signal.aborted
                        )
                    ) {
                        return;
                    }
                    setDetailState((prev) =>
                        prev.ownerKey === capturedOwner
                            ? {
                                  ...prev,
                                  subject: { kind: 'course', record: fresh },
                                  isRefreshing: false,
                                  notice: null,
                              }
                            : prev
                    );
                })
                .catch((error: unknown) => {
                    if (
                        !shouldCommitScopedOwnerResponse(
                            activeCoursesOwnerRef.current,
                            capturedOwner,
                            detailSeqRef.current,
                            seq,
                            controller.signal.aborted
                        )
                    ) {
                        return;
                    }
                    if (isAbortOrCancellation(error, controller.signal)) return;
                    setDetailState((prev) =>
                        prev.ownerKey === capturedOwner
                            ? {
                                  ...prev,
                                  isRefreshing: false,
                                  notice: isCatalogBackendUnavailableError(error)
                                      ? 'Showing catalog summary record because detail endpoint (GET /api/academic/courses/:id) is pending backend implementation.'
                                      : formatCatalogOperationError(
                                            error,
                                            'Unable to refresh course details.'
                                        ),
                              }
                            : prev
                    );
                });
        },
        [actor, coursesOwnerKey, verifiedTenantId]
    );

    const openCourseFromProgram = useCallback(
        (programCourse: ProgramCourse, parentProgram: Program) => {
            if (!coursesOwnerKey || !verifiedTenantId || !actor) return;

            detailAbortRef.current?.abort();
            const controller = new AbortController();
            detailAbortRef.current = controller;
            detailKindRef.current = 'course';
            const seq = ++detailSeqRef.current;
            const capturedOwner = coursesOwnerKey;
            const capturedReturnProgramOwner = activeProgramsOwnerRef.current;

            const fallbackCourse: Course = {
                id: programCourse.courseId,
                tenantId: programCourse.tenantId,
                title: programCourse.courseTitle,
                code: programCourse.courseCode ?? undefined,
                allowStandalone: programCourse.allowStandalone ?? false,
                status: programCourse.courseStatus ?? 'ACTIVE',
            };

            setDetailState({
                ownerKey: capturedOwner,
                subject: { kind: 'course', record: fallbackCourse },
                returnToProgramOwnerKey: capturedReturnProgramOwner,
                returnToProgram: capturedReturnProgramOwner ? parentProgram : null,
                isRefreshing: true,
                notice: null,
            });

            getCourseById(programCourse.courseId, verifiedTenantId, actor, controller.signal)
                .then((fresh) => {
                    if (
                        !shouldCommitScopedOwnerResponse(
                            activeCoursesOwnerRef.current,
                            capturedOwner,
                            detailSeqRef.current,
                            seq,
                            controller.signal.aborted
                        )
                    ) {
                        return;
                    }
                    setDetailState((prev) =>
                        prev.ownerKey === capturedOwner
                            ? {
                                  ...prev,
                                  subject: { kind: 'course', record: fresh },
                                  isRefreshing: false,
                                  notice: null,
                              }
                            : prev
                    );
                })
                .catch((error: unknown) => {
                    if (
                        !shouldCommitScopedOwnerResponse(
                            activeCoursesOwnerRef.current,
                            capturedOwner,
                            detailSeqRef.current,
                            seq,
                            controller.signal.aborted
                        )
                    ) {
                        return;
                    }
                    if (isAbortOrCancellation(error, controller.signal)) return;
                    setDetailState((prev) =>
                        prev.ownerKey === capturedOwner
                            ? {
                                  ...prev,
                                  isRefreshing: false,
                                  notice: isCatalogBackendUnavailableError(error)
                                      ? 'Showing linked curriculum course summary because GET /api/academic/courses/:id is pending backend implementation.'
                                      : formatCatalogOperationError(
                                            error,
                                            'Unable to load full course details.'
                                        ),
                              }
                            : prev
                    );
                });
        },
        [actor, coursesOwnerKey, verifiedTenantId]
    );

    const handleReturnToParentProgram = useCallback(() => {
        if (!returnToProgram) return;
        openProgramDetails(returnToProgram);
    }, [openProgramDetails, returnToProgram]);

    const closeDetails = useCallback(() => {
        detailAbortRef.current?.abort();
        detailKindRef.current = null;
        detailSeqRef.current += 1;
        setDetailState(EMPTY_DETAIL_STATE);
        setCurriculumState(EMPTY_CURRICULUM_STREAM_STATE);
        setCurriculumMutationState((prev) =>
            prev.ownerKey === activeCurriculumMutationOwnerRef.current
                ? { ...prev, notice: null, error: null }
                : prev
        );
        setProgramAssignmentsState(EMPTY_ASSIGNMENTS_STREAM_STATE);
        setStandaloneAssignmentsState(EMPTY_ASSIGNMENTS_STREAM_STATE);
    }, []);

    useEffect(() => {
        return () => {
            detailAbortRef.current?.abort();
        };
    }, []);

    // Safe Mutation Runner
    const runCatalogMutation = useCallback(
        async (
            hasPerm: boolean,
            permissionName: string,
            task: (scopedTenantId: string, capturedOwner: string) => Promise<string>
        ): Promise<CatalogSubmitOutcome> => {
            if (!catalogMutationOwnerKey || !verifiedTenantId || !actor) {
                const msg = 'Verified school session is required.';
                if (activeCatalogMutationOwnerRef.current === catalogMutationOwnerKey) {
                    setCatalogMutationState({
                        ownerKey: catalogMutationOwnerKey,
                        isMutating: false,
                        notice: null,
                        error: { message: msg, isBackendUnavailable: false, error: null },
                    });
                }
                return { ok: false, errorMessage: msg, error: null };
            }
            const capturedOwner = catalogMutationOwnerKey;
            const capturedTenantId = verifiedTenantId;
            if (!hasPerm) {
                const msg = `Access Denied: Requires ${permissionName} permission.`;
                setCatalogMutationState({
                    ownerKey: capturedOwner,
                    isMutating: false,
                    notice: null,
                    error: { message: msg, isBackendUnavailable: false, error: null },
                });
                return { ok: false, errorMessage: msg, error: null };
            }
            if (inFlightCatalogMutationOwnerRef.current === capturedOwner) {
                const msg = 'Another catalog operation is already in progress.';
                return { ok: false, errorMessage: msg, error: null };
            }

            inFlightCatalogMutationOwnerRef.current = capturedOwner;
            setCatalogMutationState({
                ownerKey: capturedOwner,
                isMutating: true,
                notice: null,
                error: null,
            });

            try {
                const successMessage = await task(capturedTenantId, capturedOwner);
                if (activeCatalogMutationOwnerRef.current !== capturedOwner) {
                    const msg = 'Verified school session changed before operation completed.';
                    return { ok: false, errorMessage: msg, error: null };
                }
                setCatalogMutationState({
                    ownerKey: capturedOwner,
                    isMutating: false,
                    notice: successMessage,
                    error: null,
                });
                return { ok: true };
            } catch (error: unknown) {
                const mapped = toMutationError(error, 'Catalog operation failed.');
                if (activeCatalogMutationOwnerRef.current === capturedOwner) {
                    setCatalogMutationState({
                        ownerKey: capturedOwner,
                        isMutating: false,
                        notice: null,
                        error: mapped,
                    });
                }
                return { ok: false, errorMessage: mapped.message, error };
            } finally {
                if (inFlightCatalogMutationOwnerRef.current === capturedOwner) {
                    inFlightCatalogMutationOwnerRef.current = null;
                }
                if (activeCatalogMutationOwnerRef.current === capturedOwner) {
                    setCatalogMutationState((prev) =>
                        prev.ownerKey === capturedOwner ? { ...prev, isMutating: false } : prev
                    );
                }
            }
        },
        [actor, catalogMutationOwnerKey, verifiedTenantId]
    );

    // Program Mutations
    const saveNewProgram = useCallback(
        (payload: CreateProgramRequest) =>
            runCatalogMutation(
                permissions.canCreatePrograms,
                'programs.create',
                async (scopedTenantId, capturedOwner) => {
                    const res = await createProgram(payload, scopedTenantId, actor);
                    if (activeCatalogMutationOwnerRef.current !== capturedOwner) {
                        return '';
                    }
                    reloadPrograms();
                    return res.message ?? `Program "${res.program.name}" created.`;
                }
            ),
        [actor, permissions.canCreatePrograms, reloadPrograms, runCatalogMutation]
    );

    const saveEditedProgram = useCallback(
        (programId: string, payload: UpdateProgramRequest) =>
            runCatalogMutation(
                permissions.canUpdatePrograms,
                'programs.update',
                async (scopedTenantId, capturedOwner) => {
                    const res = await updateProgram(programId, payload, scopedTenantId, actor);
                    if (activeCatalogMutationOwnerRef.current !== capturedOwner) {
                        return '';
                    }
                    const currentProgramsOwner = activeProgramsOwnerRef.current;
                    if (currentProgramsOwner) {
                        setDetailState((prev) =>
                            prev.ownerKey === currentProgramsOwner &&
                            prev.subject?.kind === 'program' &&
                            prev.subject.record.id === res.program.id
                                ? { ...prev, subject: { kind: 'program', record: res.program } }
                                : prev
                        );
                    }
                    reloadPrograms();
                    return res.message ?? `Program "${res.program.name}" updated.`;
                }
            ),
        [actor, permissions.canUpdatePrograms, reloadPrograms, runCatalogMutation]
    );

    const changeProgramStatus = useCallback(
        (program: Program, nextStatus: OfferingLifecycleStatus) =>
            runCatalogMutation(
                permissions.canUpdatePrograms,
                'programs.update',
                async (scopedTenantId, capturedOwner) => {
                    const res = await updateProgramStatus(
                        program.id,
                        nextStatus,
                        scopedTenantId,
                        actor
                    );
                    if (activeCatalogMutationOwnerRef.current !== capturedOwner) {
                        return '';
                    }
                    const currentProgramsOwner = activeProgramsOwnerRef.current;
                    if (currentProgramsOwner) {
                        setDetailState((prev) =>
                            prev.ownerKey === currentProgramsOwner &&
                            prev.subject?.kind === 'program' &&
                            prev.subject.record.id === res.program.id
                                ? { ...prev, subject: { kind: 'program', record: res.program } }
                                : prev
                        );
                    }
                    reloadPrograms();
                    return (
                        res.message ??
                        `Program "${res.program.name}" status changed to ${nextStatus}.`
                    );
                }
            ),
        [actor, permissions.canUpdatePrograms, reloadPrograms, runCatalogMutation]
    );

    const removeProgram = useCallback(
        async (program: Program): Promise<boolean> => {
            const check = evaluateProgramDeleteEligibility({
                program,
                canDeletePermission: permissions.canDeletePrograms,
            });
            if (!check.allowed) {
                if (catalogMutationOwnerKey && activeCatalogMutationOwnerRef.current === catalogMutationOwnerKey) {
                    setCatalogMutationState({
                        ownerKey: catalogMutationOwnerKey,
                        isMutating: false,
                        notice: null,
                        error: {
                            message: check.reason || 'Program cannot be deleted.',
                            isBackendUnavailable: false,
                            error: null,
                        },
                    });
                }
                return false;
            }
            const outcome = await runCatalogMutation(
                permissions.canDeletePrograms,
                'programs.delete',
                async (scopedTenantId, capturedOwner) => {
                    const res = await deleteProgram(program.id, scopedTenantId, actor);
                    if (activeCatalogMutationOwnerRef.current !== capturedOwner) {
                        return '';
                    }
                    const currentProgramsOwner = activeProgramsOwnerRef.current;
                    if (currentProgramsOwner) {
                        setDetailState((prev) =>
                            prev.ownerKey === currentProgramsOwner &&
                            prev.subject?.kind === 'program' &&
                            prev.subject.record.id === program.id
                                ? EMPTY_DETAIL_STATE
                                : prev
                        );
                    }
                    reloadPrograms();
                    return res.message ?? `Program "${program.name}" deleted.`;
                }
            );
            return outcome.ok;
        },
        [
            actor,
            catalogMutationOwnerKey,
            permissions.canDeletePrograms,
            reloadPrograms,
            runCatalogMutation,
        ]
    );

    // Course Mutations
    const saveNewCourse = useCallback(
        (payload: CreateCourseRequest) =>
            runCatalogMutation(
                permissions.canCreateCourses,
                'courses.create',
                async (scopedTenantId, capturedOwner) => {
                    const res = await createCourse(payload, scopedTenantId, actor);
                    if (activeCatalogMutationOwnerRef.current !== capturedOwner) {
                        return '';
                    }
                    reloadCourses();
                    return res.message ?? `Course "${res.course.title}" created.`;
                }
            ),
        [actor, permissions.canCreateCourses, reloadCourses, runCatalogMutation]
    );

    const saveEditedCourse = useCallback(
        (courseId: string, payload: UpdateCourseRequest) =>
            runCatalogMutation(
                permissions.canUpdateCourses,
                'courses.update',
                async (scopedTenantId, capturedOwner) => {
                    const res = await updateCourse(courseId, payload, scopedTenantId, actor);
                    if (activeCatalogMutationOwnerRef.current !== capturedOwner) {
                        return '';
                    }
                    const currentCoursesOwner = activeCoursesOwnerRef.current;
                    if (currentCoursesOwner) {
                        setDetailState((prev) =>
                            prev.ownerKey === currentCoursesOwner &&
                            prev.subject?.kind === 'course' &&
                            prev.subject.record.id === res.course.id
                                ? { ...prev, subject: { kind: 'course', record: res.course } }
                                : prev
                        );
                    }
                    reloadCourses();
                    return res.message ?? `Course "${res.course.title}" updated.`;
                }
            ),
        [actor, permissions.canUpdateCourses, reloadCourses, runCatalogMutation]
    );

    const changeCourseStatus = useCallback(
        (course: Course, nextStatus: OfferingLifecycleStatus) =>
            runCatalogMutation(
                permissions.canUpdateCourses,
                'courses.update',
                async (scopedTenantId, capturedOwner) => {
                    const res = await updateCourseStatus(
                        course.id,
                        nextStatus,
                        scopedTenantId,
                        actor
                    );
                    if (activeCatalogMutationOwnerRef.current !== capturedOwner) {
                        return '';
                    }
                    const currentCoursesOwner = activeCoursesOwnerRef.current;
                    if (currentCoursesOwner) {
                        setDetailState((prev) =>
                            prev.ownerKey === currentCoursesOwner &&
                            prev.subject?.kind === 'course' &&
                            prev.subject.record.id === res.course.id
                                ? { ...prev, subject: { kind: 'course', record: res.course } }
                                : prev
                        );
                    }
                    reloadCourses();
                    return (
                        res.message ??
                        `Course "${res.course.title}" status changed to ${nextStatus}.`
                    );
                }
            ),
        [actor, permissions.canUpdateCourses, reloadCourses, runCatalogMutation]
    );

    const removeCourse = useCallback(
        async (course: Course): Promise<boolean> => {
            const check = evaluateCourseDeleteEligibility({
                course,
                canDeletePermission: permissions.canDeleteCourses,
            });
            if (!check.allowed) {
                if (catalogMutationOwnerKey && activeCatalogMutationOwnerRef.current === catalogMutationOwnerKey) {
                    setCatalogMutationState({
                        ownerKey: catalogMutationOwnerKey,
                        isMutating: false,
                        notice: null,
                        error: {
                            message: check.reason || 'Course cannot be deleted.',
                            isBackendUnavailable: false,
                            error: null,
                        },
                    });
                }
                return false;
            }
            const outcome = await runCatalogMutation(
                permissions.canDeleteCourses,
                'courses.delete',
                async (scopedTenantId, capturedOwner) => {
                    const res = await deleteCourse(course.id, scopedTenantId, actor);
                    if (activeCatalogMutationOwnerRef.current !== capturedOwner) {
                        return '';
                    }
                    const currentCoursesOwner = activeCoursesOwnerRef.current;
                    if (currentCoursesOwner) {
                        setDetailState((prev) =>
                            prev.ownerKey === currentCoursesOwner &&
                            prev.subject?.kind === 'course' &&
                            prev.subject.record.id === course.id
                                ? EMPTY_DETAIL_STATE
                                : prev
                        );
                    }
                    reloadCourses();
                    return res.message ?? `Course "${course.title}" deleted.`;
                }
            );
            return outcome.ok;
        },
        [
            actor,
            catalogMutationOwnerKey,
            permissions.canDeleteCourses,
            reloadCourses,
            runCatalogMutation,
        ]
    );

    // Program Curriculum Mutations
    const runCurriculumMutation = useCallback(
        async (
            task: (scopedTenantId: string, capturedOwner: string) => Promise<string>
        ): Promise<CatalogSubmitOutcome> => {
            if (!sessionOwnerKey || !verifiedTenantId || !actor) {
                const msg = 'Verified school session is required.';
                return { ok: false, errorMessage: msg, error: null };
            }
            if (!curriculumMutationOwnerKey || !permissions.canAssignCourses) {
                const msg = 'Access Denied: Requires programs.assign_courses permission.';
                return { ok: false, errorMessage: msg, error: null };
            }
            const capturedOwner = curriculumMutationOwnerKey;
            const capturedTenantId = verifiedTenantId;
            if (inFlightCurriculumMutationOwnerRef.current === capturedOwner) {
                const msg = 'Another curriculum change is currently saving. Please wait.';
                return { ok: false, errorMessage: msg, error: null };
            }

            inFlightCurriculumMutationOwnerRef.current = capturedOwner;
            setCurriculumMutationState({
                ownerKey: capturedOwner,
                isMutating: true,
                notice: null,
                error: null,
            });

            try {
                const message = await task(capturedTenantId, capturedOwner);
                if (activeCurriculumMutationOwnerRef.current !== capturedOwner) {
                    const msg = 'Verified school session changed before operation completed.';
                    return { ok: false, errorMessage: msg, error: null };
                }
                setCurriculumMutationState({
                    ownerKey: capturedOwner,
                    isMutating: false,
                    notice: message,
                    error: null,
                });
                return { ok: true };
            } catch (error: unknown) {
                const mapped = toMutationError(error, 'Unable to update program curriculum.');
                if (activeCurriculumMutationOwnerRef.current === capturedOwner) {
                    setCurriculumMutationState({
                        ownerKey: capturedOwner,
                        isMutating: false,
                        notice: null,
                        error: mapped,
                    });
                }
                return { ok: false, errorMessage: mapped.message, error };
            } finally {
                if (inFlightCurriculumMutationOwnerRef.current === capturedOwner) {
                    inFlightCurriculumMutationOwnerRef.current = null;
                }
                if (activeCurriculumMutationOwnerRef.current === capturedOwner) {
                    setCurriculumMutationState((prev) =>
                        prev.ownerKey === capturedOwner ? { ...prev, isMutating: false } : prev
                    );
                }
            }
        },
        [
            actor,
            curriculumMutationOwnerKey,
            permissions.canAssignCourses,
            sessionOwnerKey,
            verifiedTenantId,
        ]
    );

    const addProgramCourse = useCallback(
        (programId: string, payload: AddProgramCourseRequest) =>
            runCurriculumMutation(async (scopedTenantId, capturedOwner) => {
                const capturedCurrOwner = activeCurriculumOwnerRef.current;
                const res = await addCourseToProgram(programId, payload, scopedTenantId, actor);
                if (activeCurriculumMutationOwnerRef.current !== capturedOwner) {
                    return '';
                }
                if (capturedCurrOwner && activeCurriculumOwnerRef.current === capturedCurrOwner) {
                    setCurriculumState((prev) =>
                        prev.ownerKey === capturedCurrOwner
                            ? { ...prev, items: sortProgramCourses([...prev.items, res.programCourse]) }
                            : prev
                    );
                }
                reloadPrograms();
                return (
                    res.message ??
                    `Added "${res.programCourse.courseTitle}" to program curriculum.`
                );
            }),
        [actor, reloadPrograms, runCurriculumMutation]
    );

    const editProgramCourse = useCallback(
        (programId: string, programCourseId: string, payload: UpdateProgramCourseRequest) =>
            runCurriculumMutation(async (scopedTenantId, capturedOwner) => {
                const capturedCurrOwner = activeCurriculumOwnerRef.current;
                const res = await updateProgramCourse(
                    programId,
                    programCourseId,
                    payload,
                    scopedTenantId,
                    actor
                );
                if (activeCurriculumMutationOwnerRef.current !== capturedOwner) {
                    return '';
                }
                if (capturedCurrOwner && activeCurriculumOwnerRef.current === capturedCurrOwner) {
                    setCurriculumState((prev) =>
                        prev.ownerKey === capturedCurrOwner
                            ? {
                                  ...prev,
                                  items: sortProgramCourses(
                                      prev.items.map((item) =>
                                          item.id === res.programCourse.id ? res.programCourse : item
                                      )
                                  ),
                              }
                            : prev
                    );
                }
                return (
                    res.message ??
                    `Updated curriculum settings for "${res.programCourse.courseTitle}".`
                );
            }),
        [actor, runCurriculumMutation]
    );

    const reorderProgramCourse = useCallback(
        (programId: string, programCourseId: string, direction: 'up' | 'down') =>
            runCurriculumMutation(async (scopedTenantId, capturedOwner) => {
                const capturedCurrOwner = activeCurriculumOwnerRef.current;
                const nextOrderIds = buildReorderedProgramCourseIds(
                    effectiveProgramCourses,
                    programCourseId,
                    direction
                );
                if (!nextOrderIds) {
                    throw new Error('Course cannot be moved further in that direction.');
                }
                const res = await reorderProgramCourses(
                    programId,
                    nextOrderIds,
                    scopedTenantId,
                    actor
                );
                if (activeCurriculumMutationOwnerRef.current !== capturedOwner) {
                    return '';
                }
                if (capturedCurrOwner && activeCurriculumOwnerRef.current === capturedCurrOwner) {
                    setCurriculumState((prev) =>
                        prev.ownerKey === capturedCurrOwner ? { ...prev, items: res.items } : prev
                    );
                }
                return res.message ?? 'Program curriculum order updated.';
            }),
        [actor, effectiveProgramCourses, runCurriculumMutation]
    );

    const detachProgramCourse = useCallback(
        async (programId: string, programCourse: ProgramCourse): Promise<boolean> => {
            const outcome = await runCurriculumMutation(
                async (scopedTenantId, capturedOwner) => {
                    const capturedCurrOwner = activeCurriculumOwnerRef.current;
                    const capturedProgAssignOwner = activeProgramAssignmentsOwnerRef.current;
                    const res = await removeCourseFromProgram(
                        programId,
                        programCourse.id,
                        scopedTenantId,
                        actor
                    );
                    if (activeCurriculumMutationOwnerRef.current !== capturedOwner) {
                        return '';
                    }
                    if (capturedCurrOwner && activeCurriculumOwnerRef.current === capturedCurrOwner) {
                        setCurriculumState((prev) =>
                            prev.ownerKey === capturedCurrOwner
                                ? {
                                      ...prev,
                                      items: prev.items.filter(
                                          (item) => item.id !== programCourse.id
                                      ),
                                  }
                                : prev
                        );
                    }
                    if (
                        capturedProgAssignOwner &&
                        activeProgramAssignmentsOwnerRef.current === capturedProgAssignOwner
                    ) {
                        setProgramAssignmentsState((prev) =>
                            prev.ownerKey === capturedProgAssignOwner
                                ? {
                                      ...prev,
                                      items: prev.items.filter(
                                          (item) => item.programCourseId !== programCourse.id
                                      ),
                                  }
                                : prev
                        );
                    }
                    reloadPrograms();
                    return (
                        res.message ??
                        `Removed "${programCourse.courseTitle}" from this program. The reusable course remains in the Course catalog.`
                    );
                }
            );
            return outcome.ok;
        },
        [actor, reloadPrograms, runCurriculumMutation]
    );

    // Teacher Assignment Mutations (Step 5.9.3)
    const assignTeachersBatch = useCallback(
        async (
            requests: CreateTeacherAssignmentRequest[],
            context: {
                program?: Program | null;
                course: Pick<Course, 'id' | 'allowStandalone'>;
            }
        ): Promise<BatchAssignmentOutcome> => {
            if (requests.length === 0) {
                return {
                    createdCount: 0,
                    createdTeacherIds: [],
                    failedTeacherErrors: [],
                    errorMessage: 'Select at least one teacher to assign.',
                    isBackendUnavailable: false,
                };
            }

            const firstScope = requests[0].scope;
            const hasScopePermission =
                firstScope === 'PROGRAM_COURSE'
                    ? permissions.canAssignProgramTeachers
                    : permissions.canAssignStandaloneTeachers;
            const targetMutOwnerKey =
                firstScope === 'PROGRAM_COURSE'
                    ? programAssignMutationOwnerKey
                    : standaloneAssignMutationOwnerKey;
            const activeTargetMutOwnerRef =
                firstScope === 'PROGRAM_COURSE'
                    ? activeProgramAssignMutationOwnerRef
                    : activeStandaloneAssignMutationOwnerRef;

            if (!sessionOwnerKey || !verifiedTenantId || !actor) {
                return {
                    createdCount: 0,
                    createdTeacherIds: [],
                    failedTeacherErrors: [],
                    errorMessage: 'Verified school session is required.',
                    isBackendUnavailable: false,
                };
            }
            if (!hasScopePermission || !targetMutOwnerKey) {
                return {
                    createdCount: 0,
                    createdTeacherIds: [],
                    failedTeacherErrors: [],
                    errorMessage:
                        firstScope === 'PROGRAM_COURSE'
                            ? 'Access Denied: Requires programs.assign_teachers permission.'
                            : 'Access Denied: Requires courses.assign_teachers permission.',
                    isBackendUnavailable: false,
                };
            }
            const capturedOwner = targetMutOwnerKey;
            const capturedTenantId = verifiedTenantId;
            if (inFlightAssignmentMutationOwnerRef.current === capturedOwner) {
                return {
                    createdCount: 0,
                    createdTeacherIds: [],
                    failedTeacherErrors: [],
                    errorMessage: 'Another teacher assignment update is in progress. Please wait.',
                    isBackendUnavailable: false,
                };
            }

            const capturedProgAssignOwner = activeProgramAssignmentsOwnerRef.current;
            const capturedStandaloneAssignOwner = activeStandaloneAssignmentsOwnerRef.current;

            inFlightAssignmentMutationOwnerRef.current = capturedOwner;
            setAssignmentMutationState({ ownerKey: capturedOwner, isMutating: true });

            const createdTeacherIds: string[] = [];
            const createdRecords: TeacherCourseAssignment[] = [];
            const failedTeacherErrors: Array<{
                teacherId: string;
                message: string;
                isConflict: boolean;
            }> = [];
            let sawConflict = false;
            let sawUnavailable = false;
            let ownerChangedMidFlight = false;

            try {
                for (const request of requests) {
                    if (activeTargetMutOwnerRef.current !== capturedOwner) {
                        ownerChangedMidFlight = true;
                        break;
                    }
                    try {
                        const res = await createTeacherAssignment(
                            request,
                            capturedTenantId,
                            actor,
                            context
                        );
                        if (activeTargetMutOwnerRef.current !== capturedOwner) {
                            ownerChangedMidFlight = true;
                            break;
                        }
                        createdTeacherIds.push(request.teacherId);
                        createdRecords.push(res.assignment);
                    } catch (error: unknown) {
                        if (activeTargetMutOwnerRef.current !== capturedOwner) {
                            ownerChangedMidFlight = true;
                            break;
                        }
                        const isConflict =
                            error instanceof ApiError && error.statusCode === 409;
                        const isUnavailable = isCatalogBackendUnavailableError(error);
                        if (isConflict) sawConflict = true;
                        if (isUnavailable) sawUnavailable = true;
                        failedTeacherErrors.push({
                            teacherId: request.teacherId,
                            message: isUnavailable
                                ? 'Teacher assignment endpoint is pending backend implementation. Selection preserved.'
                                : formatCatalogOperationError(
                                      error,
                                      'Unable to assign teacher.'
                                  ),
                            isConflict,
                        });
                    }
                }

                if (ownerChangedMidFlight || activeTargetMutOwnerRef.current !== capturedOwner) {
                    return {
                        createdCount: 0,
                        createdTeacherIds: [],
                        failedTeacherErrors: [],
                        errorMessage: 'Verified school session changed before assignment finished.',
                        isBackendUnavailable: false,
                    };
                }

                if (createdRecords.length > 0) {
                    if (firstScope === 'PROGRAM_COURSE') {
                        if (
                            capturedProgAssignOwner &&
                            activeProgramAssignmentsOwnerRef.current === capturedProgAssignOwner
                        ) {
                            setProgramAssignmentsState((prev) =>
                                prev.ownerKey === capturedProgAssignOwner
                                    ? { ...prev, items: [...prev.items, ...createdRecords] }
                                    : prev
                            );
                        }
                        reloadProgramCurriculum();
                        reloadPrograms();
                    } else {
                        if (
                            capturedStandaloneAssignOwner &&
                            activeStandaloneAssignmentsOwnerRef.current ===
                                capturedStandaloneAssignOwner
                        ) {
                            setStandaloneAssignmentsState((prev) =>
                                prev.ownerKey === capturedStandaloneAssignOwner
                                    ? { ...prev, items: [...prev.items, ...createdRecords] }
                                    : prev
                            );
                        }
                        reloadCourses();
                    }
                }

                if (createdRecords.length > 0 || sawConflict) {
                    if (firstScope === 'PROGRAM_COURSE') {
                        reloadProgramAssignments();
                    } else {
                        reloadStandaloneAssignments();
                    }
                }

                return {
                    createdCount: createdRecords.length,
                    createdTeacherIds,
                    failedTeacherErrors,
                    errorMessage:
                        failedTeacherErrors.length > 0
                            ? failedTeacherErrors[0].message
                            : null,
                    isBackendUnavailable: sawUnavailable,
                };
            } finally {
                if (inFlightAssignmentMutationOwnerRef.current === capturedOwner) {
                    inFlightAssignmentMutationOwnerRef.current = null;
                }
                if (activeTargetMutOwnerRef.current === capturedOwner) {
                    setAssignmentMutationState((prev) =>
                        prev.ownerKey === capturedOwner ? { ...prev, isMutating: false } : prev
                    );
                }
            }
        },
        [
            actor,
            permissions.canAssignProgramTeachers,
            permissions.canAssignStandaloneTeachers,
            programAssignMutationOwnerKey,
            reloadCourses,
            reloadProgramAssignments,
            reloadProgramCurriculum,
            reloadPrograms,
            reloadStandaloneAssignments,
            sessionOwnerKey,
            standaloneAssignMutationOwnerKey,
            verifiedTenantId,
        ]
    );

    const removeTeacherAssignment = useCallback(
        async (assignment: TeacherCourseAssignment): Promise<CatalogSubmitOutcome> => {
            const hasScopePermission =
                assignment.scope === 'PROGRAM_COURSE'
                    ? permissions.canAssignProgramTeachers
                    : permissions.canAssignStandaloneTeachers;
            const targetMutOwnerKey =
                assignment.scope === 'PROGRAM_COURSE'
                    ? programAssignMutationOwnerKey
                    : standaloneAssignMutationOwnerKey;
            const activeTargetMutOwnerRef =
                assignment.scope === 'PROGRAM_COURSE'
                    ? activeProgramAssignMutationOwnerRef
                    : activeStandaloneAssignMutationOwnerRef;

            if (!sessionOwnerKey || !verifiedTenantId || !actor || !hasScopePermission || !targetMutOwnerKey) {
                const msg =
                    assignment.scope === 'PROGRAM_COURSE'
                        ? 'Access Denied: Requires programs.assign_teachers permission.'
                        : 'Access Denied: Requires courses.assign_teachers permission.';
                if (
                    curriculumMutationOwnerKey &&
                    activeCurriculumMutationOwnerRef.current === curriculumMutationOwnerKey
                ) {
                    setCurriculumMutationState((prev) => ({
                        ownerKey: curriculumMutationOwnerKey,
                        isMutating: prev.isMutating,
                        notice: null,
                        error: {
                            message: msg,
                            isBackendUnavailable: false,
                            error: null,
                        },
                    }));
                }
                return { ok: false, errorMessage: msg, error: null };
            }
            const capturedOwner = targetMutOwnerKey;
            const capturedTenantId = verifiedTenantId;
            if (inFlightAssignmentMutationOwnerRef.current === capturedOwner) {
                return {
                    ok: false,
                    errorMessage: 'Another teacher assignment update is in progress. Please wait.',
                    error: null,
                };
            }

            const capturedProgAssignOwner = activeProgramAssignmentsOwnerRef.current;
            const capturedStandaloneAssignOwner = activeStandaloneAssignmentsOwnerRef.current;
            const capturedCurrMutOwner = activeCurriculumMutationOwnerRef.current;
            const capturedCatalogMutOwner = activeCatalogMutationOwnerRef.current;

            inFlightAssignmentMutationOwnerRef.current = capturedOwner;
            setAssignmentMutationState({ ownerKey: capturedOwner, isMutating: true });
            if (capturedCurrMutOwner) {
                setCurriculumMutationState((prev) =>
                    prev.ownerKey === capturedCurrMutOwner
                        ? { ...prev, notice: null, error: null }
                        : prev
                );
            }

            try {
                const res = await deleteTeacherAssignment(
                    assignment.id,
                    assignment.scope,
                    capturedTenantId,
                    actor
                );
                if (activeTargetMutOwnerRef.current !== capturedOwner) {
                    const msg = 'Verified school session changed before operation completed.';
                    return { ok: false, errorMessage: msg, error: null };
                }
                if (assignment.scope === 'PROGRAM_COURSE') {
                    if (
                        capturedProgAssignOwner &&
                        activeProgramAssignmentsOwnerRef.current === capturedProgAssignOwner
                    ) {
                        setProgramAssignmentsState((prev) =>
                            prev.ownerKey === capturedProgAssignOwner
                                ? {
                                      ...prev,
                                      items: prev.items.filter(
                                          (item) => item.id !== assignment.id
                                      ),
                                  }
                                : prev
                        );
                    }
                    reloadProgramAssignments();
                    reloadProgramCurriculum();
                    if (
                        capturedCurrMutOwner &&
                        activeCurriculumMutationOwnerRef.current === capturedCurrMutOwner
                    ) {
                        setCurriculumMutationState((prev) => ({
                            ownerKey: capturedCurrMutOwner,
                            isMutating: prev.isMutating,
                            notice:
                                res.message ??
                                `Removed ${assignment.teacherName} from "${assignment.courseTitle}".`,
                            error: null,
                        }));
                    }
                } else {
                    if (
                        capturedStandaloneAssignOwner &&
                        activeStandaloneAssignmentsOwnerRef.current ===
                            capturedStandaloneAssignOwner
                    ) {
                        setStandaloneAssignmentsState((prev) =>
                            prev.ownerKey === capturedStandaloneAssignOwner
                                ? {
                                      ...prev,
                                      items: prev.items.filter(
                                          (item) => item.id !== assignment.id
                                      ),
                                  }
                                : prev
                        );
                    }
                    reloadStandaloneAssignments();
                    reloadCourses();
                    if (
                        capturedCatalogMutOwner &&
                        activeCatalogMutationOwnerRef.current === capturedCatalogMutOwner
                    ) {
                        setCatalogMutationState((prev) => ({
                            ownerKey: capturedCatalogMutOwner,
                            isMutating: prev.isMutating,
                            notice:
                                res.message ??
                                `Removed ${assignment.teacherName} from standalone course "${assignment.courseTitle}".`,
                            error: null,
                        }));
                    }
                }
                return { ok: true };
            } catch (error: unknown) {
                const mapped = toMutationError(error, 'Unable to remove teacher assignment.');
                if (activeTargetMutOwnerRef.current === capturedOwner) {
                    if (
                        capturedCurrMutOwner &&
                        activeCurriculumMutationOwnerRef.current === capturedCurrMutOwner
                    ) {
                        setCurriculumMutationState((prev) => ({
                            ownerKey: capturedCurrMutOwner,
                            isMutating: prev.isMutating,
                            notice: null,
                            error: mapped,
                        }));
                    }
                    if (
                        assignment.scope === 'STANDALONE_COURSE' &&
                        capturedCatalogMutOwner &&
                        activeCatalogMutationOwnerRef.current === capturedCatalogMutOwner
                    ) {
                        setCatalogMutationState((prev) => ({
                            ownerKey: capturedCatalogMutOwner,
                            isMutating: prev.isMutating,
                            notice: null,
                            error: mapped,
                        }));
                    }
                }
                return { ok: false, errorMessage: mapped.message, error };
            } finally {
                if (inFlightAssignmentMutationOwnerRef.current === capturedOwner) {
                    inFlightAssignmentMutationOwnerRef.current = null;
                }
                if (activeTargetMutOwnerRef.current === capturedOwner) {
                    setAssignmentMutationState((prev) =>
                        prev.ownerKey === capturedOwner ? { ...prev, isMutating: false } : prev
                    );
                }
            }
        },
        [
            actor,
            curriculumMutationOwnerKey,
            permissions.canAssignProgramTeachers,
            permissions.canAssignStandaloneTeachers,
            programAssignMutationOwnerKey,
            reloadCourses,
            reloadProgramAssignments,
            reloadProgramCurriculum,
            reloadStandaloneAssignments,
            sessionOwnerKey,
            standaloneAssignMutationOwnerKey,
            verifiedTenantId,
        ]
    );

    const isCatalogMutationOwned = Boolean(
        catalogMutationOwnerKey && catalogMutationState.ownerKey === catalogMutationOwnerKey
    );
    const isCurriculumMutationOwned = Boolean(
        curriculumMutationOwnerKey &&
            curriculumMutationState.ownerKey === curriculumMutationOwnerKey
    );
    const isAssignmentMutationOwned = Boolean(
        (programAssignMutationOwnerKey &&
            assignmentMutationState.ownerKey === programAssignMutationOwnerKey) ||
            (standaloneAssignMutationOwnerKey &&
                assignmentMutationState.ownerKey === standaloneAssignMutationOwnerKey)
    );

    return {
        programsQuery,
        setProgramsQuery,
        programs: effectivePrograms,
        programsPagination: effectiveProgramsPagination,
        isLoadingPrograms,
        programsError: effectiveProgramsError,
        reloadPrograms,

        coursesQuery,
        setCoursesQuery,
        courses: effectiveCourses,
        coursesPagination: effectiveCoursesPagination,
        isLoadingCourses,
        coursesError: effectiveCoursesError,
        reloadCourses,

        classes: effectiveClasses,
        isLoadingClasses,
        classesError: effectiveClassesError,
        classesLoadedSuccessfully,
        reloadClasses,

        detailSubject,
        returnToProgram,
        isDetailRefreshing,
        detailNotice,
        openProgramDetails,
        openCourseDetails,
        openCourseFromProgram,
        handleReturnToParentProgram,
        closeDetails,

        programCourses: effectiveProgramCourses,
        isLoadingCurriculum,
        curriculumError: effectiveCurriculumError,
        isCurriculumMutating: isCurriculumMutationOwned
            ? curriculumMutationState.isMutating
            : false,
        curriculumMutationNotice: isCurriculumMutationOwned
            ? curriculumMutationState.notice
            : null,
        curriculumMutationError: isCurriculumMutationOwned
            ? curriculumMutationState.error
            : null,
        reloadProgramCurriculum,
        addProgramCourse,
        editProgramCourse,
        reorderProgramCourse,
        detachProgramCourse,

        academicYears: effectiveAcademicYears,
        isLoadingYears,
        yearsError: effectiveYearsError,
        reloadAcademicYears,

        programSections: effectiveProgramSections,
        isLoadingSections,
        sectionsError: effectiveSectionsError,
        reloadProgramSections,

        programAssignments: effectiveProgramAssignments,
        isLoadingProgramAssignments,
        programAssignmentsError: effectiveProgramAssignmentsError,
        reloadProgramAssignments,

        standaloneAssignments: effectiveStandaloneAssignments,
        isLoadingStandaloneAssignments,
        standaloneAssignmentsError: effectiveStandaloneAssignmentsError,
        reloadStandaloneAssignments,

        isAssignmentMutating: isAssignmentMutationOwned
            ? assignmentMutationState.isMutating
            : false,
        assignTeachersBatch,
        removeTeacherAssignment,

        isMutating: isCatalogMutationOwned ? catalogMutationState.isMutating : false,
        mutationNotice: isCatalogMutationOwned ? catalogMutationState.notice : null,
        mutationError: isCatalogMutationOwned ? catalogMutationState.error : null,
        saveNewProgram,
        saveEditedProgram,
        changeProgramStatus,
        removeProgram,
        saveNewCourse,
        saveEditedCourse,
        changeCourseStatus,
        removeCourse,
        reloadAll,
    };
}

