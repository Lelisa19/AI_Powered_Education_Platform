import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    FINANCE_LIMITS,
    PAYMENT_METHODS,
    createEmptyPaymentFormValues,
    formatPaymentMethodLabel,
    fromMinorUnits,
    toMinorUnits,
    validateCreatePaymentInput,
    validateReceiptFile,
} from '../schemas/accountant-schema';
import {
    usePaymentCreation,
    type SelectablePaymentStudentOption,
} from '../hooks/usePaymentCreation';
import type {
    CreatePaymentFieldErrors,
    CreatePaymentRequest,
    FeeAssignment,
    PaymentMethod,
    PaymentRecord,
    StudentBalanceSummary,
} from '../types/accountant.types';
import {
    formatCurrency,
    formatFileSize,
    formatPaymentDate,
    formatStudentDisplayName,
} from '../utils/currency-formatters';
import {
    BalanceStatusBadge,
    PaymentMethodBadge,
    PaymentStatusBadge,
} from './PaymentStatusBadge';

interface PaymentCreationModalProps {
    isOpen: boolean;
    initialStudent?: StudentBalanceSummary | null;
    preloadedStudents?: readonly StudentBalanceSummary[];
    onSuccess?: (payment: PaymentRecord) => void;
    onClose: () => void;
}

interface PaymentCreationDialogProps {
    initialStudent: StudentBalanceSummary | null;
    preloadedStudents: readonly StudentBalanceSummary[];
    onSuccess?: (payment: PaymentRecord) => void;
    onClose: () => void;
}

type ModalStep = 'FORM' | 'REVIEW' | 'RESULT';

function getReferencePlaceholder(method: PaymentMethod): string {
    switch (method) {
        case 'TELEBIRR':
            return 'e.g. TXN-TB-90248102';
        case 'CBE_BIRR':
            return 'e.g. FT26120983412';
        case 'PAGUME':
            return 'e.g. PGM-2026-00412';
        case 'BANK_TRANSFER':
            return 'e.g. Deposit Slip #884120';
        case 'CASH':
            return 'e.g. Cash Receipt #CR-1042 (optional)';
    }
}

const PaymentCreationDialog: React.FC<PaymentCreationDialogProps> = ({
    initialStudent,
    preloadedStudents,
    onSuccess,
    onClose,
}) => {
    const {
        isSchoolSession,
        canCreatePayments,
        canReadBalances,
        searchQuery,
        setSearchQuery,
        studentOptions,
        isSearchingStudents,
        studentSearchError,
        isStudentSearchBackendUnavailable,
        reloadStudentSearch,
        selectedStudentId,
        selectedStudentSummary,
        balanceSummary,
        feeAssignments,
        isLoadingBalance,
        balanceError,
        isBalanceBackendUnavailable,
        selectStudent,
        clearSelectedStudent,
        reloadStudentBalance,
        isSubmitting,
        submissionPhase,
        submitError,
        isSubmitBackendUnavailable,
        hasAmbiguousSubmissionError,
        backendFieldErrors,
        createdPayment,
        uploadedReceipt,
        receiptUploadError,
        isReceiptBackendUnavailable,
        uploadProgressPercent,
        clearSubmissionErrors,
        submitPayment,
        retryReceiptUpload,
    } = usePaymentCreation({
        isOpen: true,
        initialStudent,
        preloadedStudents,
    });

    const [step, setStep] = useState<ModalStep>('FORM');
    const [values, setValues] = useState(() =>
        createEmptyPaymentFormValues(initialStudent?.studentId ?? '')
    );
    const [receiptFile, setReceiptFile] = useState<File | null>(null);
    const [receiptClientError, setReceiptClientError] = useState<string | null>(null);
    const [fieldErrors, setFieldErrors] = useState<CreatePaymentFieldErrors>({});
    const [generalError, setGeneralError] = useState<string | null>(null);
    const [reviewedPayload, setReviewedPayload] = useState<CreatePaymentRequest | null>(null);
    const [reviewedWarnings, setReviewedWarnings] = useState<string[]>([]);
    const [ambiguousRetryConfirmed, setAmbiguousRetryConfirmed] = useState(false);

    const closeButtonRef = useRef<HTMLButtonElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const retryFileInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        closeButtonRef.current?.focus();
    }, []);

    const payableFeeAssignments = useMemo<FeeAssignment[]>(
        () => feeAssignments.filter((fee) => fee.status !== 'PAID' && fee.status !== 'WAIVED'),
        [feeAssignments]
    );

    const selectedFeeAssignment = useMemo<FeeAssignment | null>(
        () =>
            payableFeeAssignments.find((fee) => fee.id === values.feeAssignmentId.trim()) ?? null,
        [payableFeeAssignments, values.feeAssignmentId]
    );

    const handleCloseModal = () => {
        if (isSubmitting) return;
        if (createdPayment && onSuccess) {
            onSuccess(createdPayment);
        }
        onClose();
    };

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !isSubmitting) {
                event.preventDefault();
                if (createdPayment && onSuccess) {
                    onSuccess(createdPayment);
                }
                onClose();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isSubmitting, createdPayment, onSuccess, onClose]);

    const mergedFieldErrors: CreatePaymentFieldErrors = {
        ...backendFieldErrors,
        ...fieldErrors,
        ...(receiptClientError ? { receiptFile: receiptClientError } : {}),
    };

    const handleSelectStudentOption = (option: SelectablePaymentStudentOption) => {
        selectStudent(option);
        setValues((prev) => ({
            ...prev,
            studentId: option.studentId,
            feeAssignmentId: '',
        }));
        setFieldErrors((prev) => ({ ...prev, studentId: undefined, feeAssignmentId: undefined, amount: undefined }));
        setGeneralError(null);
        clearSubmissionErrors();
    };

    const handleSwitchStudent = () => {
        clearSelectedStudent();
        setValues((prev) => ({
            ...prev,
            studentId: '',
            feeAssignmentId: '',
        }));
        setFieldErrors({});
        setGeneralError(null);
        clearSubmissionErrors();
    };

    const handleFeeSelectionChange = (feeId: string) => {
        const fee = payableFeeAssignments.find((item) => item.id === feeId) ?? null;
        setValues((prev) => {
            let nextAmount = prev.amount;
            if (fee && !prev.amount.trim() && balanceSummary) {
                const feeMinor = toMinorUnits(fee.totalAmount);
                const outstandingMinor = toMinorUnits(balanceSummary.outstandingBalance);
                const suggestedMinor = Math.min(feeMinor, outstandingMinor);
                if (suggestedMinor > 0) {
                    nextAmount = fromMinorUnits(suggestedMinor).toFixed(2);
                }
            }
            return {
                ...prev,
                feeAssignmentId: feeId,
                amount: nextAmount,
            };
        });
        setFieldErrors((prev) => ({ ...prev, feeAssignmentId: undefined, amount: undefined }));
    };

    const handleFillMaxPayable = () => {
        if (!balanceSummary) return;
        const outstandingMinor = toMinorUnits(balanceSummary.outstandingBalance);
        const targetMinor = selectedFeeAssignment
            ? Math.min(toMinorUnits(selectedFeeAssignment.totalAmount), outstandingMinor)
            : outstandingMinor;
        if (targetMinor <= 0) return;

        setValues((prev) => ({
            ...prev,
            amount: fromMinorUnits(targetMinor).toFixed(2),
        }));
        setFieldErrors((prev) => ({ ...prev, amount: undefined }));
    };

    const handleFileSelection = (event: React.ChangeEvent<HTMLInputElement>) => {
        const picked = event.target.files?.[0] ?? null;
        if (!picked) return;

        setReceiptFile(picked);
        const check = validateReceiptFile(picked);
        if (!check.valid) {
            setReceiptClientError(check.error);
        } else {
            setReceiptClientError(null);
        }
        setFieldErrors((prev) => ({ ...prev, receiptFile: undefined }));
        clearSubmissionErrors();
    };

    const handleClearReceiptFile = () => {
        setReceiptFile(null);
        setReceiptClientError(null);
        setFieldErrors((prev) => ({ ...prev, receiptFile: undefined }));
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
        if (retryFileInputRef.current) {
            retryFileInputRef.current.value = '';
        }
    };

    const handleReviewSubmit = (event: React.FormEvent) => {
        event.preventDefault();
        setGeneralError(null);
        clearSubmissionErrors();

        if (!isSchoolSession || !canCreatePayments) {
            setGeneralError(
                'Forbidden: Recording payments requires an active school session and the payments.create permission.'
            );
            return;
        }

        const validation = validateCreatePaymentInput({
            values: {
                ...values,
                studentId: selectedStudentId,
            },
            balanceSummary,
            selectedFeeAssignment,
            receiptFile,
            requireVerifiedBalance: true,
        });

        if (!validation.valid || !validation.payload) {
            setFieldErrors(validation.fieldErrors);
            setGeneralError(validation.generalError ?? null);
            return;
        }

        setFieldErrors({});
        setReviewedPayload(validation.payload);
        setReviewedWarnings(validation.warnings);
        setAmbiguousRetryConfirmed(false);
        setStep('REVIEW');
    };

    const handleConfirmCreate = async () => {
        if (!reviewedPayload || isSubmitting) return;
        if (hasAmbiguousSubmissionError && !ambiguousRetryConfirmed) return;

        setAmbiguousRetryConfirmed(false);
        const outcome = await submitPayment(reviewedPayload, receiptFile);
        if (outcome.status === 'success' || outcome.status === 'partial_receipt_failed') {
            setStep('RESULT');
        } else if (outcome.status === 'failed' && outcome.hasFieldErrors) {
            setStep('FORM');
        }
    };

    const handleRetryFileChangeAndUpload = async (
        event: React.ChangeEvent<HTMLInputElement>
    ) => {
        const picked = event.target.files?.[0] ?? null;
        if (!picked) return;

        setReceiptFile(picked);
        const check = validateReceiptFile(picked);
        if (!check.valid) {
            setReceiptClientError(check.error);
            return;
        }
        setReceiptClientError(null);
        await retryReceiptUpload(picked);
    };

    const handleRetryExistingReceipt = async () => {
        if (!receiptFile || isSubmitting) return;
        const check = validateReceiptFile(receiptFile);
        if (!check.valid) {
            setReceiptClientError(check.error);
            return;
        }
        setReceiptClientError(null);
        await retryReceiptUpload(receiptFile);
    };

    const outstandingMinor = balanceSummary ? toMinorUnits(balanceSummary.outstandingBalance) : 0;
    const isBalanceReadyForEntry = Boolean(balanceSummary && outstandingMinor > 0);
    const hasBlockedReceiptFile = Boolean(receiptFile && receiptClientError);
    const currencyCode = balanceSummary?.currency || 'ETB';
    const maxFileMb = Math.round(FINANCE_LIMITS.RECEIPT_MAX_BYTES / (1024 * 1024));

    return (
        <div
            className="fixed inset-0 z-50 overflow-y-auto bg-gray-900/60 p-3 sm:p-6 md:p-10"
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-creation-modal-title"
        >
            <div
                className="fixed inset-0"
                aria-hidden="true"
                onClick={isSubmitting ? undefined : handleCloseModal}
            />

            <div className="relative mx-auto flex max-w-3xl flex-col rounded-xl border border-gray-200 bg-white shadow-2xl">
                {/* Modal Header */}
                <div className="flex items-start justify-between border-b border-gray-200 px-6 py-4">
                    <div className="flex items-center gap-3">
                        <span
                            className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-700"
                            aria-hidden="true"
                        >
                            <svg
                                className="h-5 w-5"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                            >
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M12 6v6m0 0v6m0-6h6m-6 0H6"
                                />
                            </svg>
                        </span>
                        <div>
                            <h2
                                id="payment-creation-modal-title"
                                className="text-base font-bold text-gray-900"
                            >
                                Record Student Payment
                            </h2>
                            <p className="text-xs text-gray-500">
                                {step === 'FORM' &&
                                    'Select student, review balance, enter payment details, and attach optional receipt evidence.'}
                                {step === 'REVIEW' &&
                                    'Review all payment details carefully before recording.'}
                                {step === 'RESULT' &&
                                    'Payment submission status and receipt attachment confirmation.'}
                            </p>
                        </div>
                    </div>

                    <button
                        ref={closeButtonRef}
                        type="button"
                        disabled={isSubmitting}
                        onClick={handleCloseModal}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                        aria-label="Close record payment modal"
                    >
                        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M6 18L18 6M6 6l12 12"
                            />
                        </svg>
                    </button>
                </div>

                {/* Permission Fail-Closed Guard */}
                {!isSchoolSession || !canCreatePayments ? (
                    <div className="space-y-4 p-6">
                        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-700">
                            <p className="font-semibold">Access Restricted</p>
                            <p className="mt-1">
                                Recording payment entries requires an active authenticated school
                                session and the <code>payments.create</code> permission.
                            </p>
                        </div>
                        <div className="flex justify-end">
                            <button
                                type="button"
                                onClick={onClose}
                                className="rounded-md border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                ) : (
                    <>
                        {/* Step 1: Payment Entry Form */}
                        {step === 'FORM' && (
                            <form onSubmit={handleReviewSubmit} noValidate>
                                <div className="max-h-[72vh] space-y-5 overflow-y-auto p-6 text-xs">
                                    {/* Section 1: Student Selection & Balance Review */}
                                    <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50/70 p-4">
                                        <div className="flex items-center justify-between">
                                            <h3 className="font-bold text-gray-900">
                                                1. Student & Financial Balance
                                            </h3>
                                            {selectedStudentId && (
                                                <button
                                                    type="button"
                                                    onClick={handleSwitchStudent}
                                                    className="text-[11px] font-medium text-blue-600 hover:underline"
                                                >
                                                    Change Student
                                                </button>
                                            )}
                                        </div>

                                        {!selectedStudentId ? (
                                            <div className="space-y-3">
                                                <div className="flex items-center gap-2">
                                                    <input
                                                        id="payment-student-search"
                                                        type="text"
                                                        value={searchQuery}
                                                        onChange={(e) => setSearchQuery(e.target.value)}
                                                        placeholder="Search existing student by name, code, or email..."
                                                        className="block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-xs shadow-sm placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                                    />
                                                    <button
                                                        type="button"
                                                        onClick={reloadStudentSearch}
                                                        disabled={isSearchingStudents}
                                                        className="rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 disabled:opacity-50"
                                                    >
                                                        {isSearchingStudents ? 'Searching...' : 'Search'}
                                                    </button>
                                                </div>

                                                {isStudentSearchBackendUnavailable && (
                                                    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-800">
                                                        <p className="font-semibold">
                                                            Backend Integration Pending
                                                        </p>
                                                        <p className="mt-0.5">
                                                            Student search endpoints (<code>GET /finance/balances</code> and <code>GET /students</code>) are not yet available on the backend. Select a student from loaded records once available.
                                                        </p>
                                                    </div>
                                                )}

                                                {studentSearchError && (
                                                    <div className="rounded-md border border-red-200 bg-red-50 p-3 text-[11px] text-red-700">
                                                        {studentSearchError}
                                                    </div>
                                                )}

                                                <div className="max-h-48 divide-y divide-gray-200 overflow-y-auto rounded-md border border-gray-200 bg-white">
                                                    {isSearchingStudents ? (
                                                        <div className="p-4 text-center text-gray-500">
                                                            Searching school students...
                                                        </div>
                                                    ) : studentOptions.length === 0 ? (
                                                        <div className="p-4 text-center text-gray-500">
                                                            {searchQuery.trim()
                                                                ? 'No matching students found.'
                                                                : 'No selectable student records loaded yet.'}
                                                        </div>
                                                    ) : (
                                                        studentOptions.map((option) => (
                                                            <button
                                                                key={option.studentId}
                                                                type="button"
                                                                onClick={() =>
                                                                    handleSelectStudentOption(option)
                                                                }
                                                                className="flex w-full items-center justify-between px-3.5 py-2.5 text-left transition-colors hover:bg-blue-50/70 focus:bg-blue-50 focus:outline-none"
                                                            >
                                                                <div>
                                                                    <p className="font-semibold text-gray-900">
                                                                        {formatStudentDisplayName(
                                                                            option.student,
                                                                            option.studentId
                                                                        )}
                                                                    </p>
                                                                    <p className="text-[11px] text-gray-500">
                                                                        {option.student.email ||
                                                                            option.studentId}
                                                                        {option.accountStatus &&
                                                                            ` • Status: ${option.accountStatus}`}
                                                                    </p>
                                                                </div>
                                                                <div className="text-right">
                                                                    {option.balanceSummary ? (
                                                                        <>
                                                                            <p className="font-semibold text-gray-900">
                                                                                {formatCurrency(
                                                                                    option
                                                                                        .balanceSummary
                                                                                        .outstandingBalance,
                                                                                    {
                                                                                        currency:
                                                                                            option
                                                                                                .balanceSummary
                                                                                                .currency ||
                                                                                            'ETB',
                                                                                    }
                                                                                )}
                                                                            </p>
                                                                            <BalanceStatusBadge
                                                                                outstandingBalance={
                                                                                    option
                                                                                        .balanceSummary
                                                                                        .outstandingBalance
                                                                                }
                                                                                isOverdue={
                                                                                    option
                                                                                        .balanceSummary
                                                                                        .isOverdue
                                                                                }
                                                                                className="mt-0.5 text-[10px]"
                                                                            />
                                                                        </>
                                                                    ) : (
                                                                        <span className="text-[11px] text-blue-600 font-medium">
                                                                            Load Balance &rarr;
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </button>
                                                        ))
                                                    )}
                                                </div>

                                                {mergedFieldErrors.studentId && (
                                                    <p className="text-[11px] font-medium text-red-600">
                                                        {mergedFieldErrors.studentId}
                                                    </p>
                                                )}
                                            </div>
                                        ) : (
                                            <div className="space-y-3">
                                                {/* Selected Student Header */}
                                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-gray-200 bg-white px-3.5 py-2.5">
                                                    <div>
                                                        <p className="font-semibold text-gray-900">
                                                            {formatStudentDisplayName(
                                                                selectedStudentSummary,
                                                                selectedStudentId
                                                            )}
                                                        </p>
                                                        <p className="text-[11px] text-gray-500">
                                                            {selectedStudentSummary?.email ||
                                                                `ID: ${selectedStudentId}`}
                                                        </p>
                                                    </div>
                                                    {balanceSummary && (
                                                        <BalanceStatusBadge
                                                            outstandingBalance={
                                                                balanceSummary.outstandingBalance
                                                            }
                                                            isOverdue={balanceSummary.isOverdue}
                                                        />
                                                    )}
                                                </div>

                                                {/* Balance Loading / Permission / Backend State */}
                                                {!canReadBalances && (
                                                    <div className="rounded-md border border-red-200 bg-red-50 p-3 text-[11px] text-red-700">
                                                        Viewing student balances requires both{' '}
                                                        <code>payments.read</code> and{' '}
                                                        <code>students.read</code> permissions.
                                                    </div>
                                                )}

                                                {isLoadingBalance && !balanceSummary && (
                                                    <div className="rounded-md border border-gray-200 bg-white p-3 text-center text-gray-500">
                                                        Loading student financial summary...
                                                    </div>
                                                )}

                                                {isBalanceBackendUnavailable && !balanceSummary && (
                                                    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
                                                        <p className="font-semibold">
                                                            Backend Integration Pending: Student Balance Required
                                                        </p>
                                                        <p className="mt-0.5">
                                                            Unable to verify this student&apos;s balance because <code>GET /finance/students/:id/payments</code> and <code>GET /finance/students/:id/balance</code> are awaiting backend deployment. Submission remains disabled until an authoritative balance can be verified.
                                                        </p>
                                                    </div>
                                                )}

                                                {isBalanceBackendUnavailable && balanceSummary && (
                                                    <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-800">
                                                        Individual ledger endpoint (<code>GET /finance/students/:id/payments</code>) is pending backend deployment. Displaying summary totals from directory records.
                                                    </div>
                                                )}

                                                {balanceError && (
                                                    <div className="flex items-center justify-between rounded-md border border-red-200 bg-red-50 p-3 text-[11px] text-red-700">
                                                        <span>{balanceError}</span>
                                                        <button
                                                            type="button"
                                                            onClick={reloadStudentBalance}
                                                            className="font-semibold underline hover:no-underline"
                                                        >
                                                            Retry
                                                        </button>
                                                    </div>
                                                )}

                                                {/* Financial Summary Cards */}
                                                {balanceSummary && (
                                                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                                                        <div className="rounded-md border border-gray-200 bg-white p-2.5">
                                                            <p className="text-[10px] font-medium text-gray-500">
                                                                Assigned Fees
                                                            </p>
                                                            <p className="mt-0.5 font-bold text-gray-900">
                                                                {formatCurrency(
                                                                    balanceSummary.totalAssignedFees,
                                                                    { currency: currencyCode }
                                                                )}
                                                            </p>
                                                        </div>
                                                        <div className="rounded-md border border-green-200 bg-green-50/50 p-2.5">
                                                            <p className="text-[10px] font-medium text-green-700">
                                                                Verified Paid
                                                            </p>
                                                            <p className="mt-0.5 font-bold text-green-700">
                                                                {formatCurrency(
                                                                    balanceSummary.totalVerifiedPayments,
                                                                    { currency: currencyCode }
                                                                )}
                                                            </p>
                                                        </div>
                                                        <div className="rounded-md border border-amber-200 bg-amber-50/60 p-2.5">
                                                            <p className="text-[10px] font-medium text-amber-800">
                                                                Outstanding Balance
                                                            </p>
                                                            <p className="mt-0.5 font-bold text-amber-900">
                                                                {formatCurrency(
                                                                    balanceSummary.outstandingBalance,
                                                                    { currency: currencyCode }
                                                                )}
                                                            </p>
                                                        </div>
                                                        <div className="rounded-md border border-gray-200 bg-white p-2.5">
                                                            <p className="text-[10px] font-medium text-gray-500">
                                                                Pending Review
                                                            </p>
                                                            <p className="mt-0.5 font-bold text-amber-700">
                                                                {formatCurrency(
                                                                    balanceSummary.totalPendingPayments,
                                                                    { currency: currencyCode }
                                                                )}
                                                            </p>
                                                        </div>
                                                    </div>
                                                )}

                                                {balanceSummary && outstandingMinor <= 0 && (
                                                    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
                                                        This student currently has no outstanding balance (<code>0.00</code>). Overpayments are not enabled by the current school billing policy.
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {/* Section 2: Fee Obligation & Transaction Fields */}
                                    <div className="space-y-4">
                                        <h3 className="font-bold text-gray-900">
                                            2. Payment Transaction Details
                                        </h3>

                                        {payableFeeAssignments.length > 0 && (
                                            <div>
                                                <label
                                                    htmlFor="payment-fee-assignment"
                                                    className="block font-semibold text-gray-700"
                                                >
                                                    Fee Obligation (Optional)
                                                </label>
                                                <select
                                                    id="payment-fee-assignment"
                                                    value={values.feeAssignmentId}
                                                    onChange={(e) =>
                                                        handleFeeSelectionChange(e.target.value)
                                                    }
                                                    disabled={!isBalanceReadyForEntry || isSubmitting}
                                                    className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-xs shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-gray-100"
                                                >
                                                    <option value="">
                                                        General Student Balance Payment (Unlinked)
                                                    </option>
                                                    {payableFeeAssignments.map((fee) => (
                                                        <option key={fee.id} value={fee.id}>
                                                            {fee.title} —{' '}
                                                            {formatCurrency(fee.totalAmount, {
                                                                currency: fee.currency || currencyCode,
                                                            })}{' '}
                                                            (
                                                            {fee.status}
                                                            {fee.dueDate
                                                                ? `, Due ${fee.dueDate}`
                                                                : ''}
                                                            )
                                                        </option>
                                                    ))}
                                                </select>
                                                {selectedFeeAssignment && (
                                                    <p className="mt-1 text-[11px] text-gray-500">
                                                        {selectedFeeAssignment.allowPartialPayments
                                                            ? 'Partial payments allowed on or before due date.'
                                                            : 'Full payment required for this obligation.'}
                                                        {selectedFeeAssignment.dueDate &&
                                                            ` Due date: ${formatPaymentDate(
                                                                selectedFeeAssignment.dueDate
                                                            )}.`}
                                                    </p>
                                                )}
                                                {mergedFieldErrors.feeAssignmentId && (
                                                    <p className="mt-1 text-[11px] font-medium text-red-600">
                                                        {mergedFieldErrors.feeAssignmentId}
                                                    </p>
                                                )}
                                            </div>
                                        )}

                                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                            {/* Amount */}
                                            <div>
                                                <div className="flex items-center justify-between">
                                                    <label
                                                        htmlFor="payment-amount-input"
                                                        className="block font-semibold text-gray-700"
                                                    >
                                                        Amount ({currencyCode}){' '}
                                                        <span className="text-red-600">*</span>
                                                    </label>
                                                    {isBalanceReadyForEntry && (
                                                        <button
                                                            type="button"
                                                            onClick={handleFillMaxPayable}
                                                            className="text-[11px] font-medium text-blue-600 hover:underline"
                                                        >
                                                            Fill Payable Balance
                                                        </button>
                                                    )}
                                                </div>
                                                <input
                                                    id="payment-amount-input"
                                                    type="text"
                                                    inputMode="decimal"
                                                    value={values.amount}
                                                    onChange={(e) => {
                                                        setValues((prev) => ({
                                                            ...prev,
                                                            amount: e.target.value,
                                                        }));
                                                        setFieldErrors((prev) => ({
                                                            ...prev,
                                                            amount: undefined,
                                                        }));
                                                    }}
                                                    placeholder="e.g. 1500.00"
                                                    disabled={!isBalanceReadyForEntry || isSubmitting}
                                                    className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-xs shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-gray-100"
                                                />
                                                {mergedFieldErrors.amount && (
                                                    <p className="mt-1 text-[11px] font-medium text-red-600">
                                                        {mergedFieldErrors.amount}
                                                    </p>
                                                )}
                                            </div>

                                            {/* Payment Method */}
                                            <div>
                                                <label
                                                    htmlFor="payment-method-select"
                                                    className="block font-semibold text-gray-700"
                                                >
                                                    Payment Method{' '}
                                                    <span className="text-red-600">*</span>
                                                </label>
                                                <select
                                                    id="payment-method-select"
                                                    value={values.paymentMethod}
                                                    onChange={(e) => {
                                                        setValues((prev) => ({
                                                            ...prev,
                                                            paymentMethod: e.target
                                                                .value as PaymentMethod,
                                                        }));
                                                        setFieldErrors((prev) => ({
                                                            ...prev,
                                                            paymentMethod: undefined,
                                                        }));
                                                    }}
                                                    disabled={!isBalanceReadyForEntry || isSubmitting}
                                                    className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-xs shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-gray-100"
                                                >
                                                    {PAYMENT_METHODS.map((method) => (
                                                        <option key={method} value={method}>
                                                            {formatPaymentMethodLabel(method)}
                                                        </option>
                                                    ))}
                                                </select>
                                                {mergedFieldErrors.paymentMethod && (
                                                    <p className="mt-1 text-[11px] font-medium text-red-600">
                                                        {mergedFieldErrors.paymentMethod}
                                                    </p>
                                                )}
                                            </div>

                                            {/* Payment Date */}
                                            <div>
                                                <label
                                                    htmlFor="payment-date-input"
                                                    className="block font-semibold text-gray-700"
                                                >
                                                    Payment Date{' '}
                                                    <span className="text-red-600">*</span>
                                                </label>
                                                <input
                                                    id="payment-date-input"
                                                    type="date"
                                                    value={values.paymentDate}
                                                    onChange={(e) => {
                                                        setValues((prev) => ({
                                                            ...prev,
                                                            paymentDate: e.target.value,
                                                        }));
                                                        setFieldErrors((prev) => ({
                                                            ...prev,
                                                            paymentDate: undefined,
                                                        }));
                                                    }}
                                                    disabled={!isBalanceReadyForEntry || isSubmitting}
                                                    className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-xs shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-gray-100"
                                                />
                                                {mergedFieldErrors.paymentDate && (
                                                    <p className="mt-1 text-[11px] font-medium text-red-600">
                                                        {mergedFieldErrors.paymentDate}
                                                    </p>
                                                )}
                                            </div>

                                            {/* Transaction Reference */}
                                            <div>
                                                <label
                                                    htmlFor="payment-reference-input"
                                                    className="block font-semibold text-gray-700"
                                                >
                                                    Transaction / Reference Number (Optional)
                                                </label>
                                                <input
                                                    id="payment-reference-input"
                                                    type="text"
                                                    value={values.transactionReference}
                                                    maxLength={FINANCE_LIMITS.REFERENCE_MAX}
                                                    onChange={(e) => {
                                                        setValues((prev) => ({
                                                            ...prev,
                                                            transactionReference: e.target.value,
                                                        }));
                                                        setFieldErrors((prev) => ({
                                                            ...prev,
                                                            transactionReference: undefined,
                                                        }));
                                                    }}
                                                    placeholder={getReferencePlaceholder(
                                                        values.paymentMethod
                                                    )}
                                                    disabled={!isBalanceReadyForEntry || isSubmitting}
                                                    className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-xs shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-gray-100"
                                                />
                                                {mergedFieldErrors.transactionReference && (
                                                    <p className="mt-1 text-[11px] font-medium text-red-600">
                                                        {mergedFieldErrors.transactionReference}
                                                    </p>
                                                )}
                                            </div>
                                        </div>

                                        {/* Optional Note */}
                                        <div>
                                            <label
                                                htmlFor="payment-notes-input"
                                                className="block font-semibold text-gray-700"
                                            >
                                                Payment Note (Optional)
                                            </label>
                                            <textarea
                                                id="payment-notes-input"
                                                rows={2}
                                                value={values.notes}
                                                maxLength={FINANCE_LIMITS.PAYMENT_NOTE_MAX}
                                                onChange={(e) => {
                                                    setValues((prev) => ({
                                                        ...prev,
                                                        notes: e.target.value,
                                                    }));
                                                    setFieldErrors((prev) => ({
                                                        ...prev,
                                                        notes: undefined,
                                                    }));
                                                }}
                                                placeholder="Optional remarks about payer name, bank branch, or fee installment..."
                                                disabled={!isBalanceReadyForEntry || isSubmitting}
                                                className="mt-1 block w-full rounded-md border border-gray-300 p-2.5 text-xs shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-gray-100"
                                            />
                                            <div className="mt-1 flex justify-between text-[10px] text-gray-400">
                                                <span>
                                                    {mergedFieldErrors.notes && (
                                                        <span className="font-medium text-red-600">
                                                            {mergedFieldErrors.notes}
                                                        </span>
                                                    )}
                                                </span>
                                                <span>
                                                    {values.notes.length}/
                                                    {FINANCE_LIMITS.PAYMENT_NOTE_MAX}
                                                </span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Section 3: Supporting Receipt Evidence Upload */}
                                    <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50/50 p-4">
                                        <div>
                                            <h3 className="font-bold text-gray-900">
                                                3. Supporting Receipt Evidence (Optional)
                                            </h3>
                                            <p className="mt-0.5 text-[11px] text-gray-500">
                                                Accepted formats: JPEG, PNG, WebP, or PDF (max{' '}
                                                {maxFileMb}MB). Selecting a file validates it locally
                                                before upload; evidence is only attached after backend
                                                upload succeeds.
                                            </p>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-3">
                                            <input
                                                ref={fileInputRef}
                                                id="payment-receipt-file-input"
                                                type="file"
                                                accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                                                disabled={!isBalanceReadyForEntry || isSubmitting}
                                                onChange={handleFileSelection}
                                                className="sr-only"
                                            />
                                            <label
                                                htmlFor="payment-receipt-file-input"
                                                className={`inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 ${
                                                    !isBalanceReadyForEntry || isSubmitting
                                                        ? 'cursor-not-allowed opacity-50'
                                                        : 'cursor-pointer'
                                                }`}
                                            >
                                                <svg
                                                    className="h-4 w-4 text-gray-500"
                                                    fill="none"
                                                    viewBox="0 0 24 24"
                                                    stroke="currentColor"
                                                >
                                                    <path
                                                        strokeLinecap="round"
                                                        strokeLinejoin="round"
                                                        strokeWidth={2}
                                                        d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"
                                                    />
                                                </svg>
                                                {receiptFile ? 'Change Receipt File' : 'Select Receipt File'}
                                            </label>

                                            {receiptFile && (
                                                <button
                                                    type="button"
                                                    onClick={handleClearReceiptFile}
                                                    disabled={isSubmitting}
                                                    className="text-[11px] font-medium text-red-600 hover:underline disabled:opacity-50"
                                                >
                                                    Remove File
                                                </button>
                                            )}
                                        </div>

                                        {receiptFile && (
                                            <div
                                                className={`rounded-md border p-3 text-[11px] ${
                                                    mergedFieldErrors.receiptFile
                                                        ? 'border-red-200 bg-red-50 text-red-800'
                                                        : 'border-blue-200 bg-blue-50/60 text-blue-900'
                                                }`}
                                            >
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="truncate font-semibold">
                                                        {receiptFile.name}
                                                    </span>
                                                    <span className="shrink-0 text-[10px]">
                                                        {formatFileSize(receiptFile.size)}
                                                        {receiptFile.type
                                                            ? ` • ${receiptFile.type}`
                                                            : ''}
                                                    </span>
                                                </div>
                                                {mergedFieldErrors.receiptFile ? (
                                                    <p className="mt-1 font-medium text-red-700">
                                                        {mergedFieldErrors.receiptFile}
                                                    </p>
                                                ) : (
                                                    <p className="mt-1 text-blue-800">
                                                        Validated locally. This file will be
                                                        uploaded immediately after the payment record
                                                        is created.
                                                    </p>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {generalError && (
                                        <div
                                            className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700"
                                            role="alert"
                                        >
                                            {generalError}
                                        </div>
                                    )}
                                </div>

                                {/* Form Footer */}
                                <div className="flex items-center justify-between border-t border-gray-200 bg-gray-50 px-6 py-3.5">
                                    <span className="text-[11px] text-gray-500">
                                        Created payments start in{' '}
                                        <span className="font-semibold">PENDING_VERIFICATION</span>
                                    </span>
                                    <div className="flex items-center gap-2.5">
                                        <button
                                            type="button"
                                            disabled={isSubmitting}
                                            onClick={handleCloseModal}
                                            className="rounded-md border border-gray-300 bg-white px-4 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            type="submit"
                                            disabled={
                                                isLoadingBalance ||
                                                !isBalanceReadyForEntry ||
                                                hasBlockedReceiptFile ||
                                                isSubmitting
                                            }
                                            className="inline-flex items-center rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                                        >
                                            Review Payment Details &rarr;
                                        </button>
                                    </div>
                                </div>
                            </form>
                        )}

                        {/* Step 2: Pre-Submission Review */}
                        {step === 'REVIEW' && reviewedPayload && (
                            <div className="space-y-4">
                                <div className="max-h-[72vh] space-y-4 overflow-y-auto p-6 text-xs">
                                    <div className="rounded-lg border border-gray-200 bg-gray-50/75 p-4 space-y-2.5">
                                        <h3 className="font-bold text-gray-900">
                                            Payment Summary Confirmation
                                        </h3>
                                        <div className="flex justify-between">
                                            <span className="text-gray-500">Student</span>
                                            <span className="font-semibold text-gray-900">
                                                {formatStudentDisplayName(
                                                    selectedStudentSummary,
                                                    reviewedPayload.studentId
                                                )}
                                            </span>
                                        </div>
                                        <div className="flex justify-between">
                                            <span className="text-gray-500">Fee Obligation</span>
                                            <span className="font-medium text-gray-800">
                                                {selectedFeeAssignment
                                                    ? selectedFeeAssignment.title
                                                    : 'General Student Balance Payment'}
                                            </span>
                                        </div>
                                        <div className="flex justify-between">
                                            <span className="text-gray-500">Payment Amount</span>
                                            <span className="text-sm font-bold text-gray-900">
                                                {formatCurrency(reviewedPayload.amount, {
                                                    currency: reviewedPayload.currency || currencyCode,
                                                })}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between">
                                            <span className="text-gray-500">Payment Method</span>
                                            <PaymentMethodBadge
                                                method={reviewedPayload.paymentMethod}
                                            />
                                        </div>
                                        <div className="flex justify-between">
                                            <span className="text-gray-500">Payment Date</span>
                                            <span className="font-medium text-gray-800">
                                                {formatPaymentDate(reviewedPayload.paymentDate)}
                                            </span>
                                        </div>
                                        <div className="flex justify-between">
                                            <span className="text-gray-500">
                                                Transaction Reference
                                            </span>
                                            <span className="font-mono text-gray-800">
                                                {reviewedPayload.transactionReference || '—'}
                                            </span>
                                        </div>
                                        {reviewedPayload.notes && (
                                            <div className="border-t border-gray-200 pt-2">
                                                <span className="text-gray-500">Notes</span>
                                                <p className="mt-0.5 text-gray-800">
                                                    {reviewedPayload.notes}
                                                </p>
                                            </div>
                                        )}
                                        <div className="flex justify-between border-t border-gray-200 pt-2">
                                            <span className="text-gray-500">Receipt Evidence</span>
                                            <span className="text-right font-medium text-gray-800">
                                                {receiptFile
                                                    ? `${receiptFile.name} (${formatFileSize(
                                                          receiptFile.size
                                                      )}) — Pending upload`
                                                    : 'No receipt attached'}
                                            </span>
                                        </div>
                                    </div>

                                    {reviewedWarnings.length > 0 && (
                                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900 space-y-1">
                                            <p className="font-semibold">Accounting Advisories</p>
                                            {reviewedWarnings.map((warning) => (
                                                <p key={warning}>{warning}</p>
                                            ))}
                                        </div>
                                    )}

                                    <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3.5 text-[11px] text-blue-900">
                                        <p className="font-semibold">
                                            Accounting & Lifecycle Rules
                                        </p>
                                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-blue-800">
                                            <li>
                                                The payment will be created with initial status{' '}
                                                <strong>PENDING_VERIFICATION</strong> and will not
                                                be marked <strong>VERIFIED</strong> automatically.
                                            </li>
                                            <li>
                                                The student&apos;s current outstanding balance (
                                                {formatCurrency(
                                                    balanceSummary?.outstandingBalance ?? 0,
                                                    { currency: currencyCode }
                                                )}
                                                ) will remain unchanged until verified separately via
                                                Payment Verification.
                                            </li>
                                            <li>
                                                Submitting a payment does not alter academic
                                                enrollment status.
                                            </li>
                                        </ul>
                                    </div>

                                    {isSubmitBackendUnavailable && submitError && (
                                        <div
                                            className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
                                            role="alert"
                                        >
                                            <p className="font-semibold">
                                                Backend Integration Pending
                                            </p>
                                            <p className="mt-0.5">{submitError}</p>
                                        </div>
                                    )}

                                    {!isSubmitBackendUnavailable && submitError && (
                                        <div
                                            className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700"
                                            role="alert"
                                        >
                                            <p className="font-semibold">Submission Error</p>
                                            <p className="mt-0.5">{submitError}</p>
                                        </div>
                                    )}

                                    {hasAmbiguousSubmissionError && (
                                        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-[11px] text-amber-900 space-y-2.5">
                                            <p className="font-semibold">
                                                Duplicate-Payment Safeguard
                                            </p>
                                            <p>
                                                Because the server response was interrupted or failed
                                                unexpectedly and the backend contract does not yet
                                                define an idempotency key, check the student&apos;s
                                                pending balance before retrying so a duplicate payment
                                                is not created.
                                            </p>
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <label className="inline-flex items-center gap-2 font-medium text-amber-950 cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={ambiguousRetryConfirmed}
                                                        onChange={(e) =>
                                                            setAmbiguousRetryConfirmed(
                                                                e.target.checked
                                                            )
                                                        }
                                                        className="rounded border-amber-400 text-blue-600 focus:ring-blue-500"
                                                    />
                                                    I verified this payment was not already recorded
                                                </label>
                                                <button
                                                    type="button"
                                                    onClick={reloadStudentBalance}
                                                    disabled={isLoadingBalance}
                                                    className="rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 shadow-sm hover:bg-amber-100 disabled:opacity-50"
                                                >
                                                    {isLoadingBalance
                                                        ? 'Refreshing...'
                                                        : 'Refresh Student Balance'}
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Review Footer */}
                                <div className="flex items-center justify-between border-t border-gray-200 bg-gray-50 px-6 py-3.5">
                                    <button
                                        type="button"
                                        disabled={isSubmitting}
                                        onClick={() => {
                                            clearSubmissionErrors();
                                            setAmbiguousRetryConfirmed(false);
                                            setStep('FORM');
                                        }}
                                        className="rounded-md border border-gray-300 bg-white px-3.5 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 disabled:opacity-50"
                                    >
                                        &larr; Edit Details
                                    </button>
                                    <button
                                        type="button"
                                        disabled={
                                            isSubmitting ||
                                            (hasAmbiguousSubmissionError &&
                                                !ambiguousRetryConfirmed)
                                        }
                                        onClick={handleConfirmCreate}
                                        className="inline-flex items-center rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        {isSubmitting && (
                                            <svg
                                                className="mr-1.5 h-3.5 w-3.5 animate-spin text-white"
                                                fill="none"
                                                viewBox="0 0 24 24"
                                            >
                                                <circle
                                                    className="opacity-25"
                                                    cx="12"
                                                    cy="12"
                                                    r="10"
                                                    stroke="currentColor"
                                                    strokeWidth="4"
                                                />
                                                <path
                                                    className="opacity-75"
                                                    fill="currentColor"
                                                    d="M4 12a8 8 0 018-8v8H4z"
                                                />
                                            </svg>
                                        )}
                                        {submissionPhase === 'creating_payment'
                                            ? 'Recording Payment...'
                                            : submissionPhase === 'uploading_receipt'
                                              ? `Uploading Receipt${
                                                    uploadProgressPercent !== null
                                                        ? ` (${uploadProgressPercent}%)`
                                                        : ''
                                                }...`
                                              : 'Confirm & Submit Payment'}
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Step 3: Created / Partial Receipt Upload Result */}
                        {step === 'RESULT' && createdPayment && (
                            <div className="space-y-4">
                                <div className="max-h-[72vh] space-y-4 overflow-y-auto p-6 text-xs">
                                    {receiptUploadError ? (
                                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
                                            <p className="font-semibold">
                                                Payment Recorded — Receipt Upload Incomplete
                                            </p>
                                            <p className="mt-1 text-amber-800">
                                                Payment record{' '}
                                                <code className="font-mono font-semibold">
                                                    {createdPayment.id}
                                                </code>{' '}
                                                was created with status{' '}
                                                <strong>PENDING_VERIFICATION</strong>, but the
                                                receipt upload did not complete:{' '}
                                                {receiptUploadError}
                                            </p>
                                            <p className="mt-1 text-[11px] font-medium text-amber-900">
                                                Do not create a duplicate payment entry. You can
                                                retry uploading the receipt for this payment below or
                                                finish without attaching a file now.
                                            </p>
                                        </div>
                                    ) : (
                                        <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-green-900">
                                            <p className="font-semibold">
                                                Payment Recorded Successfully
                                            </p>
                                            <p className="mt-1 text-green-800">
                                                Payment record{' '}
                                                <code className="font-mono font-semibold">
                                                    {createdPayment.id}
                                                </code>{' '}
                                                has been saved in{' '}
                                                <strong>PENDING_VERIFICATION</strong> status. It
                                                will reduce the student&apos;s outstanding balance
                                                once verified in the Verification Queue.
                                            </p>
                                        </div>
                                    )}

                                    <div className="rounded-lg border border-gray-200 bg-gray-50/75 p-4 space-y-2.5">
                                        <div className="flex items-center justify-between">
                                            <span className="text-gray-500">Payment ID</span>
                                            <span className="font-mono font-medium text-gray-900">
                                                {createdPayment.id}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between">
                                            <span className="text-gray-500">Status</span>
                                            <PaymentStatusBadge status={createdPayment.status} />
                                        </div>
                                        <div className="flex items-center justify-between">
                                            <span className="text-gray-500">Amount</span>
                                            <span className="font-bold text-gray-900">
                                                {formatCurrency(createdPayment.amount, {
                                                    currency:
                                                        createdPayment.currency || currencyCode,
                                                })}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between">
                                            <span className="text-gray-500">Method</span>
                                            <PaymentMethodBadge
                                                method={createdPayment.paymentMethod}
                                            />
                                        </div>
                                        <div className="flex items-center justify-between">
                                            <span className="text-gray-500">Payment Date</span>
                                            <span className="text-gray-800">
                                                {formatPaymentDate(createdPayment.paymentDate)}
                                            </span>
                                        </div>
                                        {uploadedReceipt && (
                                            <div className="flex items-center justify-between border-t border-gray-200 pt-2">
                                                <span className="text-gray-500">
                                                    Attached Receipt
                                                </span>
                                                <span className="font-medium text-green-700">
                                                    {uploadedReceipt.fileName} (
                                                    {formatFileSize(uploadedReceipt.fileSizeBytes)})
                                                </span>
                                            </div>
                                        )}
                                    </div>

                                    {receiptUploadError && !uploadedReceipt && (
                                        <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
                                            <p className="font-semibold text-gray-900">
                                                Retry Receipt Attachment
                                            </p>
                                            {isReceiptBackendUnavailable && (
                                                <p className="text-[11px] text-amber-800">
                                                    Backend upload endpoint{' '}
                                                    <code>POST /finance/payments/:id/receipt</code>{' '}
                                                    is pending deployment.
                                                </p>
                                            )}
                                            {receiptClientError && (
                                                <p className="text-[11px] font-medium text-red-600">
                                                    {receiptClientError}
                                                </p>
                                            )}
                                            <div className="flex flex-wrap items-center gap-2.5">
                                                {receiptFile && !receiptClientError && (
                                                    <button
                                                        type="button"
                                                        disabled={isSubmitting}
                                                        onClick={handleRetryExistingReceipt}
                                                        className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
                                                    >
                                                        {isSubmitting
                                                            ? 'Uploading Receipt...'
                                                            : `Retry Upload (${receiptFile.name})`}
                                                    </button>
                                                )}
                                                <input
                                                    ref={retryFileInputRef}
                                                    id="payment-receipt-retry-input"
                                                    type="file"
                                                    accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                                                    disabled={isSubmitting}
                                                    onChange={handleRetryFileChangeAndUpload}
                                                    className="sr-only"
                                                />
                                                <label
                                                    htmlFor="payment-receipt-retry-input"
                                                    className={`rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 ${
                                                        isSubmitting
                                                            ? 'cursor-not-allowed opacity-50'
                                                            : 'cursor-pointer'
                                                    }`}
                                                >
                                                    Choose Another Receipt File
                                                </label>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Result Footer */}
                                <div className="flex justify-end border-t border-gray-200 bg-gray-50 px-6 py-3.5">
                                    <button
                                        type="button"
                                        disabled={isSubmitting}
                                        onClick={handleCloseModal}
                                        className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
                                    >
                                        {receiptUploadError && !uploadedReceipt
                                            ? 'Finish Without Receipt'
                                            : 'Done'}
                                    </button>
                                </div>
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
};

export const PaymentCreationModal: React.FC<PaymentCreationModalProps> = ({
    isOpen,
    initialStudent = null,
    preloadedStudents = [],
    onSuccess,
    onClose,
}) => {
    if (!isOpen) return null;

    return (
        <PaymentCreationDialog
            key={initialStudent?.studentId ?? 'student-search'}
            initialStudent={initialStudent}
            preloadedStudents={preloadedStudents}
            onSuccess={onSuccess}
            onClose={onClose}
        />
    );
};
