import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { usePermissions } from '../../../hooks/usePermissions';
import { ApiError } from '../../../services/api/api-error';
import type { PaginationMeta } from '../../../types/api.types';
import {
    type AssessmentScorebookBaselineEntry,
    type AssessmentScorebookDraftEntry,
    computeAssessmentScorebookCounts,
    fromScoreHundredths,
    parseDecimalScoreToHundredths,
    TEACHER_PORTAL_LIMITS,
    toScoreHundredths,
    validateAssessmentScorebookSave,
} from '../schemas/teacher-portal-schema';
import {
    formatTeacherPortalOperationError,
    getMyAssessmentGradebook,
    isTeacherPortalBackendUnavailableError,
    isTeacherPortalSecurityOrContractError,
    listMyAssessmentGradeHistory,
    saveMyAssessmentGrades,
} from '../services/teacher-portal-service';
import type {
    TeacherAssessmentGradebookResponse,
    TeacherAssessmentGradeRevision,
    TeacherAssessmentParticipantGrade,
    TeacherAssessmentScorebookCounts,
    TeacherAssessmentScoreEntryStatus,
    TeacherAssessmentSummary,
} from '../types/teacher-portal.types';
import type { TeacherPortalErrorKind } from './useTeacherDashboard';

export interface ScorebookParticipantRowViewModel {
    participant: TeacherAssessmentParticipantGrade;
    entryStatus: TeacherAssessmentScoreEntryStatus;
    scoreInput: string;
    remarks: string;
    scoreError?: string;
    remarkError?: string;
    isModified: boolean;
}

export interface ScorebookSaveResult {
    ok: boolean;
    gradebook?: TeacherAssessmentGradebookResponse;
    errorMessage?: string;
    isBackendUnavailable?: boolean;
}

interface ScopedGradebookState {
    cycleKey: string;
    gradebook: TeacherAssessmentGradebookResponse | null;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
}

interface ScopedHistoryState {
    cycleKey: string;
    items: TeacherAssessmentGradeRevision[];
    pagination: PaginationMeta | null;
    error: string | null;
    errorKind: TeacherPortalErrorKind;
}

interface ScopedDraftState {
    draftKey: string;
    entriesByStudentId: Record<string, AssessmentScorebookDraftEntry>;
    correctionReason: string;
}

function classifyScorebookError(
    err: unknown,
    unavailableMessage: string
): { kind: TeacherPortalErrorKind; message: string } {
    if (isTeacherPortalSecurityOrContractError(err)) {
        return {
            kind: 'SECURITY_OR_CONTRACT',
            message: formatTeacherPortalOperationError(
                err,
                'Scorebook payload failed tenant, ownership, or score contract validation.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 401) {
        return {
            kind: 'AUTH_ERROR',
            message: formatTeacherPortalOperationError(
                err,
                'Your authentication session is no longer valid.'
            ),
        };
    }

    if (err instanceof ApiError && err.statusCode === 403) {
        return {
            kind: 'PERMISSION_DENIED',
            message: formatTeacherPortalOperationError(
                err,
                'Both assessments.read and assessments.grade are required to access this scorebook.'
            ),
        };
    }

    if (isTeacherPortalBackendUnavailableError(err)) {
        return { kind: 'BACKEND_UNAVAILABLE', message: unavailableMessage };
    }

    return {
        kind: 'REQUEST_FAILED',
        message: formatTeacherPortalOperationError(err, 'Unable to load assessment scorebook.'),
    };
}

function formatInitialScoreInput(participant: TeacherAssessmentParticipantGrade): string {
    if (participant.entryStatus !== 'SCORED' || participant.score === null) {
        return '';
    }
    return String(fromScoreHundredths(toScoreHundredths(participant.score)));
}

function buildDraftFromGradebook(
    participants: readonly TeacherAssessmentParticipantGrade[]
): Record<string, AssessmentScorebookDraftEntry> {
    const map: Record<string, AssessmentScorebookDraftEntry> = {};
    for (const p of participants) {
        map[p.studentId] = {
            studentId: p.studentId,
            enrollmentId: p.enrollmentId,
            entryStatus: p.entryStatus,
            scoreInput: formatInitialScoreInput(p),
            remarks: p.remarks ?? '',
        };
    }
    return map;
}

export interface UseAssessmentScorebookOptions {
    assessmentId: string | null;
    isOwnershipVerified: boolean;
    verifiedAssessmentMaxScore?: number | null;
    loadGradebook: boolean;
    loadHistory: boolean;
    onAssessmentUpdated?: (assessment: TeacherAssessmentSummary) => void;
}

export interface UseAssessmentScorebookResult {
    canGradeScorebook: boolean;
    gradebook: TeacherAssessmentGradebookResponse | null;
    isGradebookLoading: boolean;
    gradebookError: string | null;
    gradebookErrorKind: TeacherPortalErrorKind;
    reloadGradebook: () => void;

    rows: ScorebookParticipantRowViewModel[];
    counts: TeacherAssessmentScorebookCounts;
    hasUnsavedChanges: boolean;
    requiresCorrectionReason: boolean;
    correctionReason: string;
    setCorrectionReason: (value: string) => void;
    reasonError: string | null;
    validationError: string | null;
    saveError: string | null;
    saveSuccessMessage: string | null;
    isSaving: boolean;

    setParticipantEntryStatus: (
        studentId: string,
        entryStatus: TeacherAssessmentScoreEntryStatus
    ) => void;
    setParticipantScoreInput: (studentId: string, rawValue: string) => void;
    setParticipantRemarks: (studentId: string, remarks: string) => void;
    resetDraft: () => void;
    submitScorebook: () => Promise<ScorebookSaveResult>;

    // Revision History
    historyItems: TeacherAssessmentGradeRevision[];
    historyPagination: PaginationMeta | null;
    historyPage: number;
    setHistoryPage: (page: number) => void;
    isHistoryLoading: boolean;
    historyError: string | null;
    historyErrorKind: TeacherPortalErrorKind;
    reloadHistory: () => void;
}

export function useAssessmentScorebook(
    options: UseAssessmentScorebookOptions
): UseAssessmentScorebookResult {
    const { user, isAuthenticated } = useAuth();
    const { tenantId, classification } = useTenantContext();
    const { hasAllPermissions, hasRole } = usePermissions();

    const cleanTenantId = tenantId?.trim() || null;
    const cleanAssessmentId = options.assessmentId?.trim() || null;
    const canGradeScorebook = hasAllPermissions([
        PERMISSIONS.ASSESSMENTS.READ,
        PERMISSIONS.ASSESSMENTS.GRADE,
    ]);

    const isSessionEligible = Boolean(
        isAuthenticated &&
            user &&
            user.accountType === 'SCHOOL' &&
            classification === 'SCHOOL' &&
            cleanTenantId &&
            user.tenantId?.trim() === cleanTenantId &&
            hasRole('TEACHER') &&
            canGradeScorebook
    );

    const [gradebookReloadToken, setGradebookReloadToken] = useState(0);
    const [historyReloadToken, setHistoryReloadToken] = useState(0);
    const [historyPage, setHistoryPage] = useState(1);
    const [draftRevision, setDraftRevision] = useState(0);

    const [scopedGradebook, setScopedGradebook] = useState<ScopedGradebookState>({
        cycleKey: '',
        gradebook: null,
        error: null,
        errorKind: 'NONE',
    });
    const [settledGradebookCycleKey, setSettledGradebookCycleKey] = useState('');

    const [scopedHistory, setScopedHistory] = useState<ScopedHistoryState>({
        cycleKey: '',
        items: [],
        pagination: null,
        error: null,
        errorKind: 'NONE',
    });
    const [settledHistoryCycleKey, setSettledHistoryCycleKey] = useState('');

    const [scopedDraft, setScopedDraft] = useState<ScopedDraftState>({
        draftKey: '',
        entriesByStudentId: {},
        correctionReason: '',
    });

    const [studentScoreErrors, setStudentScoreErrors] = useState<Record<string, string>>({});
    const [studentRemarkErrors, setStudentRemarkErrors] = useState<Record<string, string>>({});
    const [reasonError, setReasonError] = useState<string | null>(null);
    const [validationError, setValidationError] = useState<string | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);

    const gradebookVersionRef = useRef(0);
    const historyVersionRef = useRef(0);
    const savingLockRef = useRef(false);
    const onAssessmentUpdatedRef = useRef(options.onAssessmentUpdated);

    useEffect(() => {
        onAssessmentUpdatedRef.current = options.onAssessmentUpdated;
    }, [options.onAssessmentUpdated]);

    const userId = user?.id ?? '';

    const activeGradebookCycleKey =
        isSessionEligible &&
        cleanAssessmentId &&
        options.isOwnershipVerified &&
        options.loadGradebook
            ? `${cleanTenantId ?? ''}::${userId}::${cleanAssessmentId}::${gradebookReloadToken}`
            : '';

    const isVerifiedMaxScoreValid =
        typeof options.verifiedAssessmentMaxScore === 'number' &&
        Number.isFinite(options.verifiedAssessmentMaxScore) &&
        options.verifiedAssessmentMaxScore > 0 &&
        options.verifiedAssessmentMaxScore <= TEACHER_PORTAL_LIMITS.SCORE_MAX;

    const activeHistoryCycleKey =
        isSessionEligible &&
        cleanAssessmentId &&
        options.isOwnershipVerified &&
        isVerifiedMaxScoreValid &&
        options.loadHistory
            ? `${cleanTenantId ?? ''}::${userId}::${cleanAssessmentId}::${options.verifiedAssessmentMaxScore}::${historyPage}::${historyReloadToken}`
            : '';

    // Fetch authoritative scorebook
    useEffect(() => {
        if (
            !activeGradebookCycleKey ||
            !cleanAssessmentId ||
            !isSessionEligible ||
            !cleanTenantId ||
            !user
        ) {
            return;
        }

        const version = ++gradebookVersionRef.current;
        const controller = new AbortController();

        void (async () => {
            try {
                const response = await getMyAssessmentGradebook(
                    cleanAssessmentId,
                    cleanTenantId,
                    user,
                    controller.signal
                );
                if (controller.signal.aborted || gradebookVersionRef.current !== version) return;

                setScopedGradebook({
                    cycleKey: activeGradebookCycleKey,
                    gradebook: response,
                    error: null,
                    errorKind: 'NONE',
                });
                setSettledGradebookCycleKey(activeGradebookCycleKey);
                setDraftRevision((n) => n + 1);
                setStudentScoreErrors({});
                setStudentRemarkErrors({});
                setReasonError(null);
                setValidationError(null);
                setSaveError(null);
                onAssessmentUpdatedRef.current?.(response.assessment);
            } catch (err: unknown) {
                if (controller.signal.aborted || gradebookVersionRef.current !== version) return;

                const classified = classifyScorebookError(
                    err,
                    'Assessment scorebook endpoint (GET /lms/assessments/:id/grades) is awaiting backend implementation.'
                );
                setScopedGradebook({
                    cycleKey: activeGradebookCycleKey,
                    gradebook: null,
                    error: classified.message,
                    errorKind: classified.kind,
                });
                setSettledGradebookCycleKey(activeGradebookCycleKey);
            }
        })();

        return () => {
            controller.abort();
        };
    }, [activeGradebookCycleKey, cleanAssessmentId, cleanTenantId, isSessionEligible, user]);

    // Fetch score revision history
    useEffect(() => {
        if (
            !activeHistoryCycleKey ||
            !cleanAssessmentId ||
            !isSessionEligible ||
            !cleanTenantId ||
            !user
        ) {
            return;
        }

        const version = ++historyVersionRef.current;
        const controller = new AbortController();

        void (async () => {
            try {
                const response = await listMyAssessmentGradeHistory(
                    cleanAssessmentId,
                    { page: historyPage, limit: 20 },
                    cleanTenantId,
                    user,
                    controller.signal
                );
                if (controller.signal.aborted || historyVersionRef.current !== version) return;

                setScopedHistory({
                    cycleKey: activeHistoryCycleKey,
                    items: response.items,
                    pagination: response.pagination ?? null,
                    error: null,
                    errorKind: 'NONE',
                });
                setSettledHistoryCycleKey(activeHistoryCycleKey);
            } catch (err: unknown) {
                if (controller.signal.aborted || historyVersionRef.current !== version) return;

                const classified = classifyScorebookError(
                    err,
                    'Score revision history endpoint (GET /lms/assessments/:id/grade-history) is awaiting backend implementation.'
                );
                setScopedHistory({
                    cycleKey: activeHistoryCycleKey,
                    items: [],
                    pagination: null,
                    error: classified.message,
                    errorKind: classified.kind,
                });
                setSettledHistoryCycleKey(activeHistoryCycleKey);
            }
        })();

        return () => {
            controller.abort();
        };
    }, [activeHistoryCycleKey, cleanAssessmentId, cleanTenantId, historyPage, isSessionEligible, user]);

    const currentGradebook =
        scopedGradebook.cycleKey === activeGradebookCycleKey ? scopedGradebook.gradebook : null;
    const currentDraftKey = currentGradebook
        ? `${activeGradebookCycleKey}::${draftRevision}`
        : '';

    const activeEntriesByStudentId = useMemo(() => {
        if (!currentGradebook) return {};
        if (scopedDraft.draftKey === currentDraftKey) {
            return scopedDraft.entriesByStudentId;
        }
        return buildDraftFromGradebook(currentGradebook.participants);
    }, [currentDraftKey, currentGradebook, scopedDraft]);

    const activeCorrectionReason =
        scopedDraft.draftKey === currentDraftKey ? scopedDraft.correctionReason : '';

    const baselineByStudentId = useMemo(() => {
        const map: Record<string, AssessmentScorebookBaselineEntry> = {};
        if (!currentGradebook) return map;
        for (const p of currentGradebook.participants) {
            map[p.studentId] = {
                entryStatus: p.entryStatus,
                score: p.score,
                remarks: (p.remarks ?? '').trim(),
            };
        }
        return map;
    }, [currentGradebook]);

    const rows: ScorebookParticipantRowViewModel[] = useMemo(() => {
        if (!currentGradebook) return [];
        return currentGradebook.participants.map((participant) => {
            const draft = activeEntriesByStudentId[participant.studentId];
            const entryStatus = draft?.entryStatus ?? participant.entryStatus;
            const scoreInput =
                draft?.scoreInput ?? formatInitialScoreInput(participant);
            const remarks = draft?.remarks ?? (participant.remarks ?? '');
            const baseline = baselineByStudentId[participant.studentId];

            const baseScoreHundredths =
                baseline && baseline.score !== null ? toScoreHundredths(baseline.score) : null;
            let nextScoreIsSame: boolean;
            if (entryStatus !== 'SCORED') {
                nextScoreIsSame = baseScoreHundredths === null;
            } else {
                const decimalCheck = parseDecimalScoreToHundredths(
                    scoreInput,
                    currentGradebook.assessment.maxScore
                );
                nextScoreIsSame =
                    decimalCheck.valid &&
                    baseScoreHundredths !== null &&
                    decimalCheck.hundredths === baseScoreHundredths;
            }

            const isModified =
                !baseline ||
                baseline.entryStatus !== entryStatus ||
                !nextScoreIsSame ||
                baseline.remarks !== remarks.trim();

            return {
                participant,
                entryStatus,
                scoreInput,
                remarks,
                scoreError: studentScoreErrors[participant.studentId],
                remarkError: studentRemarkErrors[participant.studentId],
                isModified,
            };
        });
    }, [
        activeEntriesByStudentId,
        baselineByStudentId,
        currentGradebook,
        studentRemarkErrors,
        studentScoreErrors,
    ]);

    const hasUnsavedChanges = useMemo(() => rows.some((row) => row.isModified), [rows]);

    const requiresCorrectionReason = Boolean(
        currentGradebook?.assessment.resultsPublished ||
            currentGradebook?.assessment.hasResultsEverBeenPublished
    );

    const counts = useMemo(
        () =>
            computeAssessmentScorebookCounts(
                rows.map((row) => ({ entryStatus: row.entryStatus }))
            ),
        [rows]
    );

    const updateDraftEntries = useCallback(
        (
            updater: (
                current: Record<string, AssessmentScorebookDraftEntry>
            ) => Record<string, AssessmentScorebookDraftEntry>
        ) => {
            if (!currentGradebook || !currentDraftKey) return;
            setSaveError(null);
            setSaveSuccessMessage(null);
            setValidationError(null);
            setScopedDraft((prev) => {
                const baseEntries =
                    prev.draftKey === currentDraftKey
                        ? prev.entriesByStudentId
                        : buildDraftFromGradebook(currentGradebook.participants);
                const baseReason = prev.draftKey === currentDraftKey ? prev.correctionReason : '';
                return {
                    draftKey: currentDraftKey,
                    entriesByStudentId: updater(baseEntries),
                    correctionReason: baseReason,
                };
            });
        },
        [currentDraftKey, currentGradebook]
    );

    const setParticipantEntryStatus = useCallback(
        (studentId: string, entryStatus: TeacherAssessmentScoreEntryStatus) => {
            setStudentScoreErrors((prev) => {
                if (!prev[studentId]) return prev;
                const next = { ...prev };
                delete next[studentId];
                return next;
            });
            updateDraftEntries((current) => {
                const existing = current[studentId];
                if (!existing) return current;
                return {
                    ...current,
                    [studentId]: {
                        ...existing,
                        entryStatus,
                        // Clear numeric input immediately when not SCORED so ABSENT/EXEMPT/UNGRADED never emit scores.
                        scoreInput: entryStatus === 'SCORED' ? existing.scoreInput : '',
                    },
                };
            });
        },
        [updateDraftEntries]
    );

    const setParticipantScoreInput = useCallback(
        (studentId: string, rawValue: string) => {
            setStudentScoreErrors((prev) => {
                if (!prev[studentId]) return prev;
                const next = { ...prev };
                delete next[studentId];
                return next;
            });
            updateDraftEntries((current) => {
                const existing = current[studentId];
                if (!existing) return current;
                return {
                    ...current,
                    [studentId]: {
                        ...existing,
                        entryStatus: rawValue.trim() === '' ? existing.entryStatus : 'SCORED',
                        scoreInput: rawValue,
                    },
                };
            });
        },
        [updateDraftEntries]
    );

    const setParticipantRemarks = useCallback(
        (studentId: string, remarks: string) => {
            setStudentRemarkErrors((prev) => {
                if (!prev[studentId]) return prev;
                const next = { ...prev };
                delete next[studentId];
                return next;
            });
            updateDraftEntries((current) => {
                const existing = current[studentId];
                if (!existing) return current;
                return {
                    ...current,
                    [studentId]: {
                        ...existing,
                        remarks,
                    },
                };
            });
        },
        [updateDraftEntries]
    );

    const setCorrectionReason = useCallback(
        (value: string) => {
            if (!currentGradebook || !currentDraftKey) return;
            setReasonError(null);
            setValidationError(null);
            setSaveError(null);
            setScopedDraft((prev) => ({
                draftKey: currentDraftKey,
                entriesByStudentId:
                    prev.draftKey === currentDraftKey
                        ? prev.entriesByStudentId
                        : buildDraftFromGradebook(currentGradebook.participants),
                correctionReason: value,
            }));
        },
        [currentDraftKey, currentGradebook]
    );

    const resetDraft = useCallback(() => {
        if (!currentGradebook) return;
        setStudentScoreErrors({});
        setStudentRemarkErrors({});
        setReasonError(null);
        setValidationError(null);
        setSaveError(null);
        setSaveSuccessMessage(null);
        setDraftRevision((n) => n + 1);
    }, [currentGradebook]);

    const submitScorebook = useCallback(async (): Promise<ScorebookSaveResult> => {
        if (savingLockRef.current) {
            return { ok: false, errorMessage: 'Score save is already in progress.' };
        }
        if (
            !currentGradebook ||
            !cleanAssessmentId ||
            !isSessionEligible ||
            !cleanTenantId ||
            !user
        ) {
            return { ok: false, errorMessage: 'Assessment scorebook session is unavailable.' };
        }

        if (!currentGradebook.assessment.isGradesEditable) {
            const msg =
                currentGradebook.assessment.lockReason ||
                'Grading is locked for this assessment.';
            setSaveError(msg);
            return { ok: false, errorMessage: msg };
        }

        const draftEntries: AssessmentScorebookDraftEntry[] =
            currentGradebook.participants.map(
                (p) =>
                    activeEntriesByStudentId[p.studentId] ?? {
                        studentId: p.studentId,
                        enrollmentId: p.enrollmentId,
                        entryStatus: p.entryStatus,
                        scoreInput: formatInitialScoreInput(p),
                        remarks: p.remarks ?? '',
                    }
            );

        const validation = validateAssessmentScorebookSave({
            isResultsPublished: currentGradebook.assessment.resultsPublished,
            hasResultsEverBeenPublished: currentGradebook.assessment.hasResultsEverBeenPublished,
            maxScore: currentGradebook.assessment.maxScore,
            entries: draftEntries,
            baselineByStudentId,
            correctionReason: activeCorrectionReason,
        });

        if (!validation.valid) {
            setStudentScoreErrors(validation.studentScoreErrors);
            setStudentRemarkErrors(validation.studentRemarkErrors);
            setReasonError(validation.reasonError ?? null);
            setValidationError(validation.generalError);
            return { ok: false, errorMessage: validation.generalError };
        }

        savingLockRef.current = true;
        setIsSaving(true);
        setSaveError(null);
        setSaveSuccessMessage(null);
        setValidationError(null);

        try {
            const updatedGradebook = await saveMyAssessmentGrades(
                cleanAssessmentId,
                validation.payload,
                cleanTenantId,
                user
            );
            setScopedGradebook({
                cycleKey: activeGradebookCycleKey,
                gradebook: updatedGradebook,
                error: null,
                errorKind: 'NONE',
            });
            setDraftRevision((n) => n + 1);
            setStudentScoreErrors({});
            setStudentRemarkErrors({});
            setReasonError(null);
            setSaveSuccessMessage('Scorebook changes saved successfully.');
            setHistoryReloadToken((n) => n + 1);
            onAssessmentUpdatedRef.current?.(updatedGradebook.assessment);
            return { ok: true, gradebook: updatedGradebook };
        } catch (err: unknown) {
            const msg = formatTeacherPortalOperationError(
                err,
                'Unable to save scorebook changes.'
            );
            setSaveError(msg);
            return {
                ok: false,
                isBackendUnavailable: isTeacherPortalBackendUnavailableError(err),
                errorMessage: msg,
            };
        } finally {
            savingLockRef.current = false;
            setIsSaving(false);
        }
    }, [
        activeCorrectionReason,
        activeEntriesByStudentId,
        activeGradebookCycleKey,
        baselineByStudentId,
        cleanAssessmentId,
        cleanTenantId,
        currentGradebook,
        isSessionEligible,
        user,
    ]);

    const reloadGradebook = useCallback(() => {
        setGradebookReloadToken((n) => n + 1);
    }, []);

    const reloadHistory = useCallback(() => {
        setHistoryReloadToken((n) => n + 1);
    }, []);

    return {
        canGradeScorebook,
        gradebook: currentGradebook,
        isGradebookLoading:
            Boolean(activeGradebookCycleKey) &&
            settledGradebookCycleKey !== activeGradebookCycleKey,
        gradebookError:
            scopedGradebook.cycleKey === activeGradebookCycleKey ? scopedGradebook.error : null,
        gradebookErrorKind:
            scopedGradebook.cycleKey === activeGradebookCycleKey
                ? scopedGradebook.errorKind
                : 'NONE',
        reloadGradebook,

        rows,
        counts,
        hasUnsavedChanges,
        requiresCorrectionReason,
        correctionReason: activeCorrectionReason,
        setCorrectionReason,
        reasonError,
        validationError,
        saveError,
        saveSuccessMessage,
        isSaving,

        setParticipantEntryStatus,
        setParticipantScoreInput,
        setParticipantRemarks,
        resetDraft,
        submitScorebook,

        historyItems:
            scopedHistory.cycleKey === activeHistoryCycleKey ? scopedHistory.items : [],
        historyPagination:
            scopedHistory.cycleKey === activeHistoryCycleKey ? scopedHistory.pagination : null,
        historyPage,
        setHistoryPage,
        isHistoryLoading:
            Boolean(activeHistoryCycleKey) && settledHistoryCycleKey !== activeHistoryCycleKey,
        historyError:
            scopedHistory.cycleKey === activeHistoryCycleKey ? scopedHistory.error : null,
        historyErrorKind:
            scopedHistory.cycleKey === activeHistoryCycleKey ? scopedHistory.errorKind : 'NONE',
        reloadHistory,
    };
}
