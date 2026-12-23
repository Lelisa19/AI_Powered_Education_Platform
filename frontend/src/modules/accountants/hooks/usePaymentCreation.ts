import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AxiosProgressEvent } from 'axios';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { PERMISSIONS, SCHOOL_ACCOUNTANT_ROUTE_PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { usePermissions } from '../../../hooks/usePermissions';
import { ApiError } from '../../../services/api/api-error';
import {
    isStudentBackendUnavailableError,
    listStudents,
} from '../../students/services/student-management-service';
import type { StudentAccountStatus } from '../../students/types/student-management.types';
import {
    mapBackendFieldValidationErrors,
    validateReceiptFile,
} from '../schemas/accountant-schema';
import {
    createPayment,
    formatFinanceOperationError,
    getStudentBalanceSummary,
    getStudentPaymentHistory,
    isFinanceBackendUnavailableError,
    listStudentBalances,
    uploadPaymentReceipt,
} from '../services/accountant-service';
import type {
    CreatePaymentFieldErrors,
    CreatePaymentFieldName,
    CreatePaymentRequest,
    FeeAssignment,
    PaymentReceipt,
    PaymentRecord,
    PaymentStudentSummary,
    StudentBalanceSummary,
} from '../types/accountant.types';
import {
    deriveFinanceOwnerKey,
    deriveSchoolFinanceIdentity,
    shouldCommitScopedFinanceResponse,
} from '../utils/finance-owner-scope';

export interface SelectablePaymentStudentOption {
    studentId: string;
    student: PaymentStudentSummary;
    balanceSummary: StudentBalanceSummary | null;
    accountStatus?: StudentAccountStatus;
    source: 'finance' | 'directory';
}

export interface UsePaymentCreationOptions {
    isOpen: boolean;
    initialStudent?: StudentBalanceSummary | null;
    preloadedStudents?: readonly StudentBalanceSummary[];
}

export type SubmitPaymentOutcome =
    | { status: 'success'; payment: PaymentRecord }
    | { status: 'partial_receipt_failed'; payment: PaymentRecord }
    | { status: 'failed'; hasFieldErrors: boolean };

const BACKEND_VALIDATION_FIELDS: readonly CreatePaymentFieldName[] = [
    'studentId',
    'feeAssignmentId',
    'amount',
    'paymentMethod',
    'paymentDate',
    'transactionReference',
    'notes',
];

function buildOptionFromBalance(summary: StudentBalanceSummary): SelectablePaymentStudentOption {
    return {
        studentId: summary.studentId,
        student: summary.student ?? {
            id: summary.studentId,
            firstName: 'Student',
            lastName: summary.studentId,
            email: '',
            studentCode: null,
        },
        balanceSummary: summary,
        source: 'finance',
    };
}

interface ScopedSearchQueryState {
    ownerKey: string | null;
    value: string;
}

interface ScopedStudentSearchState {
    ownerKey: string | null;
    requestKey: string | null;
    options: SelectablePaymentStudentOption[];
    error: string | null;
    isBackendUnavailable: boolean;
}

interface ScopedSelectionState {
    ownerKey: string | null;
    previewOwnerKey: string | null;
    studentId: string;
    preview: PaymentStudentSummary | null;
    seededBalance: StudentBalanceSummary | null;
}

interface ScopedStudentBalanceState {
    ownerKey: string | null;
    requestKey: string | null;
    loadedStudentId: string | null;
    balanceSummary: StudentBalanceSummary | null;
    studentProfile: PaymentStudentSummary | null;
    feeAssignments: FeeAssignment[];
    error: string | null;
    isBackendUnavailable: boolean;
}

interface ScopedPaymentSubmissionState {
    ownerKey: string | null;
    isSubmitting: boolean;
    submissionPhase: 'idle' | 'creating_payment' | 'uploading_receipt';
    submitError: string | null;
    isSubmitBackendUnavailable: boolean;
    hasAmbiguousSubmissionError: boolean;
    backendFieldErrors: CreatePaymentFieldErrors;
    createdPayment: PaymentRecord | null;
    returnedBalanceSummary: StudentBalanceSummary | null;
    uploadedReceipt: PaymentReceipt | null;
    receiptUploadError: string | null;
    isReceiptBackendUnavailable: boolean;
    uploadProgressPercent: number | null;
}

const INITIAL_SUBMISSION_STATE: ScopedPaymentSubmissionState = {
    ownerKey: null,
    isSubmitting: false,
    submissionPhase: 'idle',
    submitError: null,
    isSubmitBackendUnavailable: false,
    hasAmbiguousSubmissionError: false,
    backendFieldErrors: {},
    createdPayment: null,
    returnedBalanceSummary: null,
    uploadedReceipt: null,
    receiptUploadError: null,
    isReceiptBackendUnavailable: false,
    uploadProgressPercent: null,
};

export function usePaymentCreation({
    isOpen,
    initialStudent = null,
    preloadedStudents = [],
}: UsePaymentCreationOptions) {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();
    const { hasPermission, hasAllPermissions } = usePermissions();

    const canCreatePayments = hasPermission(PERMISSIONS.PAYMENTS.CREATE);
    const canReadPayments = hasPermission(PERMISSIONS.PAYMENTS.READ);
    const canReadStudents = hasPermission(PERMISSIONS.STUDENTS.READ);
    const canReadBalances = hasAllPermissions([...SCHOOL_ACCOUNTANT_ROUTE_PERMISSIONS.STUDENTS]);

    const identity = useMemo(
        () => deriveSchoolFinanceIdentity(user, tenantId, classification),
        [classification, tenantId, user]
    );
    const isSchoolSession = Boolean(identity);

    const createOwnerKey = deriveFinanceOwnerKey(
        identity,
        canCreatePayments,
        PERMISSIONS.PAYMENTS.CREATE
    );
    const searchScope =
        canCreatePayments && (canReadBalances || canReadStudents)
            ? `search:${canReadBalances ? 'b' : 'x'}:${canReadStudents ? 'd' : 'x'}`
            : '';
    const searchOwnerKey = deriveFinanceOwnerKey(
        identity,
        Boolean(searchScope),
        searchScope
    );
    const balanceOwnerKey = deriveFinanceOwnerKey(
        identity,
        canCreatePayments && canReadBalances,
        `create+${SCHOOL_ACCOUNTANT_ROUTE_PERMISSIONS.STUDENTS.join('+')}`
    );

    const activeSearchOwnerRef = useRef<string | null>(searchOwnerKey);
    const activeBalanceOwnerRef = useRef<string | null>(balanceOwnerKey);
    const activeCreateOwnerRef = useRef<string | null>(createOwnerKey);

    useEffect(() => {
        activeSearchOwnerRef.current = searchOwnerKey;
        return () => {
            searchVersionRef.current += 1;
        };
    }, [searchOwnerKey]);

    useEffect(() => {
        activeBalanceOwnerRef.current = balanceOwnerKey;
        return () => {
            balanceVersionRef.current += 1;
        };
    }, [balanceOwnerKey]);

    useEffect(() => {
        activeCreateOwnerRef.current = createOwnerKey;
        return () => {
            inFlightSubmitOwnerRef.current = null;
        };
    }, [createOwnerKey]);

    // ==================== Student Search State ====================
    const [searchQueryState, setSearchQueryState] = useState<ScopedSearchQueryState>({
        ownerKey: null,
        value: '',
    });
    const [searchReloadCounter, setSearchReloadCounter] = useState(0);
    const [searchState, setSearchState] = useState<ScopedStudentSearchState>({
        ownerKey: null,
        requestKey: null,
        options: [],
        error: null,
        isBackendUnavailable: false,
    });
    const searchVersionRef = useRef(0);

    const searchQuery =
        createOwnerKey && searchQueryState.ownerKey === createOwnerKey
            ? searchQueryState.value
            : '';

    const setSearchQuery = useCallback(
        (nextQuery: string) => {
            if (!createOwnerKey) return;
            setSearchQueryState({
                ownerKey: createOwnerKey,
                value: nextQuery,
            });
        },
        [createOwnerKey]
    );

    const activeSearchRequestKey =
        isOpen && searchOwnerKey
            ? `${searchOwnerKey}|${searchReloadCounter}|${searchQuery.trim()}`
            : null;

    const isSearchingStudents = Boolean(
        activeSearchRequestKey && searchState.requestKey !== activeSearchRequestKey
    );

    useEffect(() => {
        const currentVersion = ++searchVersionRef.current;
        if (!isOpen || !identity || !user || !searchOwnerKey || !activeSearchRequestKey) {
            return;
        }

        const capturedSearchOwner = searchOwnerKey;
        const capturedTenantId = identity.tenantId;
        const abortController = new AbortController();
        const trimmedSearch = searchQuery.trim();

        const timeoutId = window.setTimeout(() => {
            const financePromise = canReadBalances
                ? listStudentBalances(
                      {
                          page: 1,
                          limit: 15,
                          search: trimmedSearch || undefined,
                      },
                      capturedTenantId,
                      user,
                      abortController.signal
                  )
                : Promise.resolve(null);

            const directoryPromise = canReadStudents
                ? listStudents(
                      {
                          page: 1,
                          limit: 15,
                          search: trimmedSearch || undefined,
                      },
                      capturedTenantId,
                      user,
                      abortController.signal
                  )
                : Promise.resolve(null);

            Promise.allSettled([financePromise, directoryPromise]).then(
                ([financeResult, directoryResult]) => {
                    if (
                        !shouldCommitScopedFinanceResponse(
                            activeSearchOwnerRef.current,
                            capturedSearchOwner,
                            searchVersionRef.current,
                            currentVersion,
                            abortController.signal.aborted
                        )
                    ) {
                        return;
                    }

                    const financeCancelled =
                        financeResult.status === 'rejected' &&
                        financeResult.reason instanceof ApiError &&
                        financeResult.reason.isCancellation;
                    const directoryCancelled =
                        directoryResult.status === 'rejected' &&
                        directoryResult.reason instanceof ApiError &&
                        directoryResult.reason.isCancellation;
                    if (financeCancelled || directoryCancelled) return;

                    const mergedMap = new Map<string, SelectablePaymentStudentOption>();

                    if (financeResult.status === 'fulfilled' && financeResult.value) {
                        for (const summary of financeResult.value.items) {
                            mergedMap.set(summary.studentId, buildOptionFromBalance(summary));
                        }
                    }

                    if (directoryResult.status === 'fulfilled' && directoryResult.value) {
                        for (const item of directoryResult.value.items) {
                            if (item.tenantId.trim() !== capturedTenantId) continue;
                            const existing = mergedMap.get(item.id);
                            if (existing) {
                                existing.accountStatus = item.status;
                            } else {
                                mergedMap.set(item.id, {
                                    studentId: item.id,
                                    student: {
                                        id: item.id,
                                        firstName: item.firstName,
                                        lastName: item.lastName,
                                        email: item.email,
                                        studentCode: item.studentCode ?? null,
                                    },
                                    balanceSummary: null,
                                    accountStatus: item.status,
                                    source: 'directory',
                                });
                            }
                        }
                    }

                    const financeFailed = canReadBalances && financeResult.status === 'rejected';
                    const directoryFailed = canReadStudents && directoryResult.status === 'rejected';
                    const allAttemptedFailed =
                        (!canReadBalances || financeFailed) &&
                        (!canReadStudents || directoryFailed);

                    if (allAttemptedFailed) {
                        const firstError =
                            financeResult.status === 'rejected'
                                ? financeResult.reason
                                : directoryResult.status === 'rejected'
                                  ? directoryResult.reason
                                  : null;

                        const backendUnavailable =
                            isFinanceBackendUnavailableError(firstError) ||
                            isStudentBackendUnavailableError(firstError);

                        setSearchState({
                            ownerKey: capturedSearchOwner,
                            requestKey: activeSearchRequestKey,
                            options: [],
                            isBackendUnavailable: backendUnavailable,
                            error: backendUnavailable
                                ? null
                                : formatFinanceOperationError(
                                      firstError,
                                      'Unable to search student records.'
                                  ),
                        });
                    } else {
                        setSearchState({
                            ownerKey: capturedSearchOwner,
                            requestKey: activeSearchRequestKey,
                            options: Array.from(mergedMap.values()),
                            isBackendUnavailable: false,
                            error: null,
                        });
                    }
                }
            );
        }, trimmedSearch === '' ? 0 : 250);

        return () => {
            window.clearTimeout(timeoutId);
            abortController.abort();
        };
    }, [
        isOpen,
        identity,
        user,
        searchOwnerKey,
        activeSearchRequestKey,
        canReadBalances,
        canReadStudents,
        searchQuery,
    ]);

    const isSearchOwned = Boolean(searchOwnerKey) && searchState.ownerKey === searchOwnerKey;
    const studentSearchError = isSearchOwned ? searchState.error : null;
    const isStudentSearchBackendUnavailable = isSearchOwned
        ? searchState.isBackendUnavailable
        : false;

    const studentOptions = useMemo(() => {
        if (!identity || !searchOwnerKey) {
            return [];
        }
        if (isSearchOwned && searchState.options.length > 0) {
            return searchState.options;
        }
        if (!canReadBalances) {
            return [];
        }
        const trimmed = searchQuery.trim().toLowerCase();
        return preloadedStudents
            .filter((item) => {
                if (typeof item.tenantId !== 'string' || item.tenantId.trim() !== identity.tenantId) {
                    return false;
                }
                if (!trimmed) return true;
                const fullName =
                    `${item.student?.firstName ?? ''} ${item.student?.lastName ?? ''}`.toLowerCase();
                const code = (item.student?.studentCode ?? '').toLowerCase();
                const email = (item.student?.email ?? '').toLowerCase();
                return (
                    fullName.includes(trimmed) ||
                    code.includes(trimmed) ||
                    email.includes(trimmed) ||
                    item.studentId.toLowerCase().includes(trimmed)
                );
            })
            .map(buildOptionFromBalance);
    }, [
        identity,
        searchOwnerKey,
        isSearchOwned,
        searchState.options,
        canReadBalances,
        preloadedStudents,
        searchQuery,
    ]);

    const reloadStudentSearch = useCallback(() => {
        setSearchReloadCounter((prev) => prev + 1);
    }, []);

    // ==================== Selected Student Financial Balance Loader ====================
    const validatedInitialStudent = useMemo(() => {
        if (!identity || !createOwnerKey || !initialStudent) {
            return null;
        }
        if (
            typeof initialStudent.tenantId === 'string' &&
            initialStudent.tenantId.trim() !== '' &&
            initialStudent.tenantId.trim() !== identity.tenantId
        ) {
            return null;
        }
        return initialStudent;
    }, [identity, createOwnerKey, initialStudent]);

    const [selectionState, setSelectionState] = useState<ScopedSelectionState>({
        ownerKey: null,
        previewOwnerKey: null,
        studentId: '',
        preview: null,
        seededBalance: null,
    });
    const [balanceState, setBalanceState] = useState<ScopedStudentBalanceState>({
        ownerKey: null,
        requestKey: null,
        loadedStudentId: null,
        balanceSummary: null,
        studentProfile: null,
        feeAssignments: [],
        error: null,
        isBackendUnavailable: false,
    });
    const [balanceReloadCounter, setBalanceReloadCounter] = useState(0);
    const balanceVersionRef = useRef(0);

    const isSelectionOwned = Boolean(createOwnerKey) && selectionState.ownerKey === createOwnerKey;
    const isPreviewOwned =
        Boolean(searchOwnerKey) && selectionState.previewOwnerKey === searchOwnerKey;
    const selectedStudentId = !createOwnerKey
        ? ''
        : isSelectionOwned
          ? selectionState.studentId
          : validatedInitialStudent?.studentId ?? '';
    const selectedStudentPreview = !searchOwnerKey
        ? null
        : isSelectionOwned
          ? isPreviewOwned
              ? selectionState.preview
              : null
          : validatedInitialStudent?.student ?? null;
    const seededBalanceSummary =
        !balanceOwnerKey
            ? null
            : isSelectionOwned
              ? selectionState.seededBalance
              : validatedInitialStudent;

    const activeBalanceRequestKey =
        isOpen && balanceOwnerKey && selectedStudentId
            ? `${balanceOwnerKey}|${selectedStudentId}|${balanceReloadCounter}`
            : null;

    const isLoadingBalance = Boolean(
        activeBalanceRequestKey && balanceState.requestKey !== activeBalanceRequestKey
    );

    useEffect(() => {
        const currentVersion = ++balanceVersionRef.current;
        if (
            !isOpen ||
            !identity ||
            !user ||
            !balanceOwnerKey ||
            !selectedStudentId ||
            !activeBalanceRequestKey
        ) {
            return;
        }

        const capturedBalanceOwner = balanceOwnerKey;
        const capturedTenantId = identity.tenantId;
        const capturedStudentId = selectedStudentId;
        const abortController = new AbortController();

        getStudentPaymentHistory(
            capturedStudentId,
            capturedTenantId,
            user,
            abortController.signal
        )
            .then((history) => {
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeBalanceOwnerRef.current,
                        capturedBalanceOwner,
                        balanceVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }
                setBalanceState({
                    ownerKey: capturedBalanceOwner,
                    requestKey: activeBalanceRequestKey,
                    loadedStudentId: capturedStudentId,
                    balanceSummary: history.balanceSummary,
                    studentProfile: history.student ?? null,
                    feeAssignments: history.feeAssignments,
                    error: null,
                    isBackendUnavailable: false,
                });
            })
            .catch(async (historyErr: unknown) => {
                if (historyErr instanceof ApiError && historyErr.isCancellation) return;
                if (
                    !shouldCommitScopedFinanceResponse(
                        activeBalanceOwnerRef.current,
                        capturedBalanceOwner,
                        balanceVersionRef.current,
                        currentVersion,
                        abortController.signal.aborted
                    )
                ) {
                    return;
                }

                if (isFinanceBackendUnavailableError(historyErr)) {
                    try {
                        const fallbackBalance = await getStudentBalanceSummary(
                            capturedStudentId,
                            capturedTenantId,
                            user,
                            abortController.signal
                        );
                        if (
                            !shouldCommitScopedFinanceResponse(
                                activeBalanceOwnerRef.current,
                                capturedBalanceOwner,
                                balanceVersionRef.current,
                                currentVersion,
                                abortController.signal.aborted
                            )
                        ) {
                            return;
                        }
                        setBalanceState({
                            ownerKey: capturedBalanceOwner,
                            requestKey: activeBalanceRequestKey,
                            loadedStudentId: capturedStudentId,
                            balanceSummary: fallbackBalance,
                            studentProfile: fallbackBalance.student ?? null,
                            feeAssignments: [],
                            error: null,
                            isBackendUnavailable: false,
                        });
                        return;
                    } catch (balanceErr: unknown) {
                        if (balanceErr instanceof ApiError && balanceErr.isCancellation) return;
                        if (
                            !shouldCommitScopedFinanceResponse(
                                activeBalanceOwnerRef.current,
                                capturedBalanceOwner,
                                balanceVersionRef.current,
                                currentVersion,
                                abortController.signal.aborted
                            )
                        ) {
                            return;
                        }

                        const stillUnavailable = isFinanceBackendUnavailableError(balanceErr);
                        setBalanceState({
                            ownerKey: capturedBalanceOwner,
                            requestKey: activeBalanceRequestKey,
                            loadedStudentId: capturedStudentId,
                            balanceSummary: null,
                            studentProfile: null,
                            feeAssignments: [],
                            isBackendUnavailable: stillUnavailable,
                            error: stillUnavailable
                                ? null
                                : formatFinanceOperationError(
                                      balanceErr,
                                      'Failed to load student financial balance.'
                                  ),
                        });
                        return;
                    }
                }

                setBalanceState({
                    ownerKey: capturedBalanceOwner,
                    requestKey: activeBalanceRequestKey,
                    loadedStudentId: capturedStudentId,
                    balanceSummary: null,
                    studentProfile: null,
                    feeAssignments: [],
                    isBackendUnavailable: false,
                    error: formatFinanceOperationError(
                        historyErr,
                        'Failed to load student financial balance.'
                    ),
                });
            });

        return () => {
            abortController.abort();
        };
    }, [
        isOpen,
        identity,
        user,
        balanceOwnerKey,
        selectedStudentId,
        activeBalanceRequestKey,
    ]);

    const selectStudent = useCallback(
        (option: SelectablePaymentStudentOption) => {
            if (!identity || !createOwnerKey) return;
            if (
                option.balanceSummary?.tenantId &&
                option.balanceSummary.tenantId.trim() !== identity.tenantId
            ) {
                return;
            }
            setSelectionState({
                ownerKey: createOwnerKey,
                previewOwnerKey: searchOwnerKey,
                studentId: option.studentId,
                preview: searchOwnerKey ? option.student : null,
                seededBalance: balanceOwnerKey ? option.balanceSummary : null,
            });
            setBalanceState((prev) =>
                prev.ownerKey === balanceOwnerKey
                    ? { ...prev, error: null, isBackendUnavailable: false }
                    : prev
            );
        },
        [identity, createOwnerKey, searchOwnerKey, balanceOwnerKey]
    );

    const clearSelectedStudent = useCallback(() => {
        if (!createOwnerKey) {
            setSelectionState({
                ownerKey: null,
                previewOwnerKey: null,
                studentId: '',
                preview: null,
                seededBalance: null,
            });
            return;
        }
        setSelectionState({
            ownerKey: createOwnerKey,
            previewOwnerKey: searchOwnerKey,
            studentId: '',
            preview: null,
            seededBalance: null,
        });
        setBalanceState({
            ownerKey: balanceOwnerKey,
            requestKey: null,
            loadedStudentId: null,
            balanceSummary: null,
            studentProfile: null,
            feeAssignments: [],
            error: null,
            isBackendUnavailable: false,
        });
    }, [createOwnerKey, searchOwnerKey, balanceOwnerKey]);

    const reloadStudentBalance = useCallback(() => {
        if (!balanceOwnerKey || !selectedStudentId) return;
        setBalanceReloadCounter((prev) => prev + 1);
    }, [balanceOwnerKey, selectedStudentId]);

    const isBalanceOwned =
        Boolean(balanceOwnerKey) && balanceState.ownerKey === balanceOwnerKey;
    const isLoadedStudentMatch =
        isBalanceOwned && balanceState.loadedStudentId === selectedStudentId;

    const activeLoadedBalance = isLoadedStudentMatch ? balanceState.balanceSummary : null;
    const activeLoadedProfile = isLoadedStudentMatch ? balanceState.studentProfile : null;
    const activeFeeAssignments = isLoadedStudentMatch ? balanceState.feeAssignments : [];
    const balanceError = isBalanceOwned ? balanceState.error : null;
    const isBalanceBackendUnavailable = isBalanceOwned
        ? balanceState.isBackendUnavailable
        : false;

    // ==================== Submission & Receipt Upload State ====================
    const [submissionState, setSubmissionState] = useState<ScopedPaymentSubmissionState>(
        INITIAL_SUBMISSION_STATE
    );
    const inFlightSubmitOwnerRef = useRef<string | null>(null);

    const isSubmissionOwned =
        Boolean(createOwnerKey) && submissionState.ownerKey === createOwnerKey;
    const scopedSubmission = isSubmissionOwned ? submissionState : INITIAL_SUBMISSION_STATE;

    const activeBalanceSummary =
        Boolean(balanceOwnerKey) &&
        isSubmissionOwned &&
        scopedSubmission.returnedBalanceSummary &&
        scopedSubmission.returnedBalanceSummary.studentId === selectedStudentId
            ? scopedSubmission.returnedBalanceSummary
            : activeLoadedBalance ??
              (seededBalanceSummary && seededBalanceSummary.studentId === selectedStudentId
                  ? seededBalanceSummary
                  : null);

    const activeStudentSummary = activeLoadedProfile ?? selectedStudentPreview;

    const clearSubmissionErrors = useCallback(() => {
        if (!createOwnerKey) return;
        setSubmissionState((prev) =>
            prev.ownerKey === createOwnerKey
                ? {
                      ...prev,
                      submitError: null,
                      isSubmitBackendUnavailable: false,
                      hasAmbiguousSubmissionError: false,
                      backendFieldErrors: {},
                      receiptUploadError: null,
                      isReceiptBackendUnavailable: false,
                  }
                : prev
        );
    }, [createOwnerKey]);

    const submitPayment = useCallback(
        async (
            payload: CreatePaymentRequest,
            receiptFile: File | null
        ): Promise<SubmitPaymentOutcome> => {
            if (!identity || !user || !createOwnerKey) {
                return { status: 'failed', hasFieldErrors: false };
            }

            if (inFlightSubmitOwnerRef.current === createOwnerKey) {
                return { status: 'failed', hasFieldErrors: false };
            }

            if (
                submissionState.ownerKey === createOwnerKey &&
                submissionState.createdPayment
            ) {
                setSubmissionState((prev) =>
                    prev.ownerKey === createOwnerKey
                        ? {
                              ...prev,
                              submitError:
                                  'A payment record has already been created in this dialog. Retry receipt upload or close to start a new entry.',
                          }
                        : prev
                );
                return { status: 'failed', hasFieldErrors: false };
            }

            if (receiptFile) {
                const fileCheck = validateReceiptFile(receiptFile);
                if (!fileCheck.valid) {
                    setSubmissionState((prev) => ({
                        ...(prev.ownerKey === createOwnerKey
                            ? prev
                            : INITIAL_SUBMISSION_STATE),
                        ownerKey: createOwnerKey,
                        backendFieldErrors: { receiptFile: fileCheck.error },
                    }));
                    return { status: 'failed', hasFieldErrors: true };
                }
            }

            const capturedCreateOwner = createOwnerKey;
            const capturedTenantId = identity.tenantId;
            inFlightSubmitOwnerRef.current = capturedCreateOwner;

            setSubmissionState((prev) => ({
                ...(prev.ownerKey === capturedCreateOwner ? prev : INITIAL_SUBMISSION_STATE),
                ownerKey: capturedCreateOwner,
                isSubmitting: true,
                submissionPhase: 'creating_payment',
                submitError: null,
                isSubmitBackendUnavailable: false,
                hasAmbiguousSubmissionError: false,
                backendFieldErrors: {},
                receiptUploadError: null,
                isReceiptBackendUnavailable: false,
                uploadProgressPercent: null,
            }));

            let createdRecord: PaymentRecord;
            try {
                const response = await createPayment(payload, capturedTenantId, user);
                if (activeCreateOwnerRef.current !== capturedCreateOwner) {
                    if (inFlightSubmitOwnerRef.current === capturedCreateOwner) {
                        inFlightSubmitOwnerRef.current = null;
                    }
                    return { status: 'failed', hasFieldErrors: false };
                }
                createdRecord = response.payment;
                setSubmissionState((prev) =>
                    prev.ownerKey === capturedCreateOwner
                        ? {
                              ...prev,
                              createdPayment: createdRecord,
                              returnedBalanceSummary:
                                  response.balanceSummary ?? prev.returnedBalanceSummary,
                          }
                        : prev
                );
                setBalanceReloadCounter((prev) => prev + 1);
            } catch (err: unknown) {
                const hasFieldErrs =
                    err instanceof ApiError &&
                    Object.keys(
                        mapBackendFieldValidationErrors(
                            err.validationErrors,
                            BACKEND_VALIDATION_FIELDS
                        )
                    ).length > 0;
                if (activeCreateOwnerRef.current === capturedCreateOwner) {
                    const mappedErrors =
                        err instanceof ApiError
                            ? mapBackendFieldValidationErrors(
                                  err.validationErrors,
                                  BACKEND_VALIDATION_FIELDS
                              )
                            : {};
                    const unavailable = isFinanceBackendUnavailableError(err);
                    const isAmbiguousOutcome =
                        err instanceof ApiError &&
                        (err.isNetworkError ||
                            (err.statusCode !== undefined &&
                                err.statusCode >= 500 &&
                                err.statusCode !== 501));

                    setSubmissionState((prev) =>
                        prev.ownerKey === capturedCreateOwner
                            ? {
                                  ...prev,
                                  backendFieldErrors: mappedErrors,
                                  isSubmitBackendUnavailable: unavailable,
                                  hasAmbiguousSubmissionError: isAmbiguousOutcome,
                                  submitError: unavailable
                                      ? 'Payment creation endpoint (POST /finance/payments) is awaiting backend service deployment.'
                                      : formatFinanceOperationError(
                                            err,
                                            'Failed to create payment record.'
                                        ),
                                  isSubmitting: false,
                                  submissionPhase: 'idle',
                              }
                            : prev
                    );
                }
                if (inFlightSubmitOwnerRef.current === capturedCreateOwner) {
                    inFlightSubmitOwnerRef.current = null;
                }
                return { status: 'failed', hasFieldErrors: hasFieldErrs };
            }

            if (!receiptFile) {
                if (inFlightSubmitOwnerRef.current === capturedCreateOwner) {
                    inFlightSubmitOwnerRef.current = null;
                }
                if (activeCreateOwnerRef.current === capturedCreateOwner) {
                    setSubmissionState((prev) =>
                        prev.ownerKey === capturedCreateOwner
                            ? { ...prev, isSubmitting: false, submissionPhase: 'idle' }
                            : prev
                    );
                }
                return { status: 'success', payment: createdRecord };
            }

            if (activeCreateOwnerRef.current === capturedCreateOwner) {
                setSubmissionState((prev) =>
                    prev.ownerKey === capturedCreateOwner
                        ? {
                              ...prev,
                              submissionPhase: 'uploading_receipt',
                              uploadProgressPercent: 0,
                          }
                        : prev
                );
            }

            try {
                const receipt = await uploadPaymentReceipt(
                    createdRecord.id,
                    receiptFile,
                    capturedTenantId,
                    user,
                    (progressEvent: AxiosProgressEvent) => {
                        if (
                            activeCreateOwnerRef.current === capturedCreateOwner &&
                            progressEvent.total &&
                            progressEvent.total > 0
                        ) {
                            const percent = Math.min(
                                100,
                                Math.round((progressEvent.loaded / progressEvent.total) * 100)
                            );
                            setSubmissionState((prev) =>
                                prev.ownerKey === capturedCreateOwner
                                    ? { ...prev, uploadProgressPercent: percent }
                                    : prev
                            );
                        }
                    }
                );
                const mergedPayment: PaymentRecord = {
                    ...createdRecord,
                    receipt,
                };
                if (activeCreateOwnerRef.current === capturedCreateOwner) {
                    setSubmissionState((prev) =>
                        prev.ownerKey === capturedCreateOwner
                            ? {
                                  ...prev,
                                  uploadedReceipt: receipt,
                                  createdPayment: mergedPayment,
                                  uploadProgressPercent: 100,
                                  isSubmitting: false,
                                  submissionPhase: 'idle',
                              }
                            : prev
                    );
                }
                if (inFlightSubmitOwnerRef.current === capturedCreateOwner) {
                    inFlightSubmitOwnerRef.current = null;
                }
                return { status: 'success', payment: mergedPayment };
            } catch (uploadErr: unknown) {
                if (activeCreateOwnerRef.current === capturedCreateOwner) {
                    const unavailable = isFinanceBackendUnavailableError(uploadErr);
                    setSubmissionState((prev) =>
                        prev.ownerKey === capturedCreateOwner
                            ? {
                                  ...prev,
                                  isReceiptBackendUnavailable: unavailable,
                                  receiptUploadError: unavailable
                                      ? 'Receipt upload endpoint (POST /finance/payments/:id/receipt) is awaiting backend service deployment.'
                                      : formatFinanceOperationError(
                                            uploadErr,
                                            'Payment was created, but uploading the receipt evidence failed.'
                                        ),
                                  isSubmitting: false,
                                  submissionPhase: 'idle',
                                  uploadProgressPercent: null,
                              }
                            : prev
                    );
                }
                if (inFlightSubmitOwnerRef.current === capturedCreateOwner) {
                    inFlightSubmitOwnerRef.current = null;
                }
                return { status: 'partial_receipt_failed', payment: createdRecord };
            }
        },
        [identity, user, createOwnerKey, submissionState.ownerKey, submissionState.createdPayment]
    );

    const retryReceiptUpload = useCallback(
        async (receiptFile: File): Promise<boolean> => {
            if (
                !identity ||
                !user ||
                !createOwnerKey ||
                submissionState.ownerKey !== createOwnerKey ||
                !submissionState.createdPayment
            ) {
                return false;
            }

            if (inFlightSubmitOwnerRef.current === createOwnerKey) {
                return false;
            }

            const fileCheck = validateReceiptFile(receiptFile);
            if (!fileCheck.valid) {
                setSubmissionState((prev) =>
                    prev.ownerKey === createOwnerKey
                        ? { ...prev, receiptUploadError: fileCheck.error }
                        : prev
                );
                return false;
            }

            const capturedCreateOwner = createOwnerKey;
            const capturedTenantId = identity.tenantId;
            const targetPaymentId = submissionState.createdPayment.id;
            inFlightSubmitOwnerRef.current = capturedCreateOwner;

            setSubmissionState((prev) =>
                prev.ownerKey === capturedCreateOwner
                    ? {
                          ...prev,
                          isSubmitting: true,
                          submissionPhase: 'uploading_receipt',
                          receiptUploadError: null,
                          isReceiptBackendUnavailable: false,
                          uploadProgressPercent: 0,
                      }
                    : prev
            );

            try {
                const receipt = await uploadPaymentReceipt(
                    targetPaymentId,
                    receiptFile,
                    capturedTenantId,
                    user,
                    (progressEvent: AxiosProgressEvent) => {
                        if (
                            activeCreateOwnerRef.current === capturedCreateOwner &&
                            progressEvent.total &&
                            progressEvent.total > 0
                        ) {
                            const percent = Math.min(
                                100,
                                Math.round((progressEvent.loaded / progressEvent.total) * 100)
                            );
                            setSubmissionState((prev) =>
                                prev.ownerKey === capturedCreateOwner
                                    ? { ...prev, uploadProgressPercent: percent }
                                    : prev
                            );
                        }
                    }
                );
                if (activeCreateOwnerRef.current !== capturedCreateOwner) {
                    return false;
                }
                setSubmissionState((prev) =>
                    prev.ownerKey === capturedCreateOwner
                        ? {
                              ...prev,
                              uploadedReceipt: receipt,
                              createdPayment: prev.createdPayment
                                  ? { ...prev.createdPayment, receipt }
                                  : prev.createdPayment,
                              uploadProgressPercent: 100,
                          }
                        : prev
                );
                return true;
            } catch (uploadErr: unknown) {
                if (activeCreateOwnerRef.current === capturedCreateOwner) {
                    const unavailable = isFinanceBackendUnavailableError(uploadErr);
                    setSubmissionState((prev) =>
                        prev.ownerKey === capturedCreateOwner
                            ? {
                                  ...prev,
                                  isReceiptBackendUnavailable: unavailable,
                                  receiptUploadError: unavailable
                                      ? 'Receipt upload endpoint (POST /finance/payments/:id/receipt) is awaiting backend service deployment.'
                                      : formatFinanceOperationError(
                                            uploadErr,
                                            'Failed to upload receipt file.'
                                        ),
                                  uploadProgressPercent: null,
                              }
                            : prev
                    );
                }
                return false;
            } finally {
                if (inFlightSubmitOwnerRef.current === capturedCreateOwner) {
                    inFlightSubmitOwnerRef.current = null;
                }
                if (activeCreateOwnerRef.current === capturedCreateOwner) {
                    setSubmissionState((prev) =>
                        prev.ownerKey === capturedCreateOwner
                            ? { ...prev, isSubmitting: false, submissionPhase: 'idle' }
                            : prev
                    );
                }
            }
        },
        [identity, user, createOwnerKey, submissionState.ownerKey, submissionState.createdPayment]
    );

    return {
        isSchoolSession,
        canCreatePayments,
        canReadPayments,
        canReadStudents,
        canReadBalances,

        // Student Search
        searchQuery,
        setSearchQuery,
        studentOptions,
        isSearchingStudents,
        studentSearchError,
        isStudentSearchBackendUnavailable,
        reloadStudentSearch,

        // Selected Student & Balance
        selectedStudentId,
        selectedStudentSummary: activeStudentSummary,
        balanceSummary: activeBalanceSummary,
        feeAssignments: activeFeeAssignments,
        isLoadingBalance,
        balanceError,
        isBalanceBackendUnavailable,
        selectStudent,
        clearSelectedStudent,
        reloadStudentBalance,

        // Submission & Receipt Upload
        isSubmitting: scopedSubmission.isSubmitting,
        submissionPhase: scopedSubmission.submissionPhase,
        submitError: scopedSubmission.submitError,
        isSubmitBackendUnavailable: scopedSubmission.isSubmitBackendUnavailable,
        hasAmbiguousSubmissionError: scopedSubmission.hasAmbiguousSubmissionError,
        backendFieldErrors: scopedSubmission.backendFieldErrors,
        createdPayment: scopedSubmission.createdPayment,
        uploadedReceipt: scopedSubmission.uploadedReceipt,
        receiptUploadError: scopedSubmission.receiptUploadError,
        isReceiptBackendUnavailable: scopedSubmission.isReceiptBackendUnavailable,
        uploadProgressPercent: scopedSubmission.uploadProgressPercent,
        clearSubmissionErrors,
        submitPayment,
        retryReceiptUpload,
    };
}
