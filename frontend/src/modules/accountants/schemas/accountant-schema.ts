import type { ValidationErrors } from '../../../services/api/api-error';
import type {
    CreatePaymentFieldErrors,
    CreatePaymentFormValues,
    CreatePaymentRequest,
    FeeAssignment,
    PaymentMethod,
    PaymentRecord,
    PaymentStatus,
    PaymentVerificationDecision,
    PaymentVerificationRequest,
    ReceiptMimeType,
    StudentBalanceSummary,
} from '../types/accountant.types';

export const PAYMENT_METHODS: readonly PaymentMethod[] = [
    'TELEBIRR',
    'CBE_BIRR',
    'PAGUME',
    'CASH',
    'BANK_TRANSFER',
];

export const PAYMENT_STATUSES: readonly PaymentStatus[] = [
    'PENDING_VERIFICATION',
    'VERIFIED',
    'REJECTED',
];

export const PAYMENT_DECISIONS: readonly PaymentVerificationDecision[] = [
    'APPROVE',
    'REJECT',
];

export const FINANCE_LIMITS = {
    AMOUNT_MIN: 0.01,
    AMOUNT_MAX: 10_000_000,
    REFERENCE_MAX: 100,
    DECISION_NOTE_MAX: 500,
    PAYMENT_NOTE_MAX: 500,
    RECEIPT_MAX_BYTES: 10 * 1024 * 1024, // 10 MB
} as const;

export const SUPPORTED_RECEIPT_MIME_TYPES = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
] as const;

export const SUPPORTED_RECEIPT_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.pdf'] as const;

const RECEIPT_EXTENSIONS_BY_MIME: Readonly<Record<ReceiptMimeType, readonly string[]>> = {
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/png': ['.png'],
    'image/webp': ['.webp'],
    'application/pdf': ['.pdf'],
};

export function isSupportedReceiptMimeType(value: unknown): value is ReceiptMimeType {
    if (typeof value !== 'string') return false;
    const normalized = value.toLowerCase().trim();
    return (SUPPORTED_RECEIPT_MIME_TYPES as readonly string[]).includes(normalized);
}

const PAYMENT_METHOD_LABELS: Readonly<Record<PaymentMethod, string>> = {
    TELEBIRR: 'Telebirr',
    CBE_BIRR: 'CBE Birr',
    PAGUME: 'Pagumē',
    CASH: 'Cash (In-Person)',
    BANK_TRANSFER: 'Bank Transfer / Deposit',
};

const PAYMENT_STATUS_LABELS: Readonly<Record<PaymentStatus, string>> = {
    PENDING_VERIFICATION: 'Pending Verification',
    VERIFIED: 'Verified',
    REJECTED: 'Rejected',
};

export function isPaymentMethod(value: unknown): value is PaymentMethod {
    return typeof value === 'string' && PAYMENT_METHODS.includes(value as PaymentMethod);
}

export function isPaymentStatus(value: unknown): value is PaymentStatus {
    return typeof value === 'string' && PAYMENT_STATUSES.includes(value as PaymentStatus);
}

export function isPaymentDecision(value: unknown): value is PaymentVerificationDecision {
    return value === 'APPROVE' || value === 'REJECT';
}

export function formatPaymentMethodLabel(method: PaymentMethod): string {
    return PAYMENT_METHOD_LABELS[method] ?? method;
}

export function formatPaymentStatusLabel(status: PaymentStatus): string {
    return PAYMENT_STATUS_LABELS[status] ?? status;
}

// ==================== Decimal / Minor Units Precision ====================

/**
 * Converts a floating-point currency amount to integer minor units (santim/cents)
 * to avoid IEEE 754 precision issues during arithmetic.
 */
export function toMinorUnits(amount: number): number {
    if (!Number.isFinite(amount)) return 0;
    return Math.round((amount + Number.EPSILON) * 100);
}

/**
 * Converts integer minor units back to a standard decimal currency value.
 */
export function fromMinorUnits(minorUnits: number): number {
    if (!Number.isFinite(minorUnits)) return 0;
    return minorUnits / 100;
}

/**
 * Normalizes and rounds a currency value to 2 decimal places.
 */
export function roundCurrency(amount: number): number {
    return fromMinorUnits(toMinorUnits(amount));
}

// ==================== Balance & Partial Payment Calculations ====================

/**
 * Calculates a student's financial balance according to the strict business rule:
 * Outstanding Balance = Total Assigned Fees - Total Verified Payments.
 *
 * Requirements:
 * 1. Only VERIFIED payments reduce the outstanding balance.
 * 2. PENDING_VERIFICATION and REJECTED payments do NOT reduce the balance.
 * 3. Outstanding balance never drops below zero.
 * 4. Precision uses integer minor units to eliminate floating-point drift.
 */
export function calculateStudentBalance(
    feeAssignments: readonly FeeAssignment[],
    payments: readonly PaymentRecord[],
    currency = 'ETB'
): StudentBalanceSummary {
    let assignedMinor = 0;
    let verifiedMinor = 0;
    let pendingMinor = 0;
    let rejectedMinor = 0;

    let verifiedCount = 0;
    let pendingCount = 0;

    // 1. Sum assigned fee obligations (excluding waived fees)
    for (const fee of feeAssignments) {
        if (fee.status !== 'WAIVED' && Number.isFinite(fee.totalAmount) && fee.totalAmount > 0) {
            assignedMinor += toMinorUnits(fee.totalAmount);
        }
    }

    // 2. Sum payments strictly according to verification status
    for (const p of payments) {
        if (!Number.isFinite(p.amount) || p.amount <= 0) continue;

        const pMinor = toMinorUnits(p.amount);
        if (p.status === 'VERIFIED') {
            verifiedMinor += pMinor;
            verifiedCount += 1;
        } else if (p.status === 'PENDING_VERIFICATION') {
            pendingMinor += pMinor;
            pendingCount += 1;
        } else if (p.status === 'REJECTED') {
            rejectedMinor += pMinor;
        }
    }

    const outstandingMinor = Math.max(0, assignedMinor - verifiedMinor);

    // 3. Resolve nearest upcoming or past due date from unpaid/partially paid fee assignments
    const activeDueDates = feeAssignments
        .filter((fee) => fee.status !== 'PAID' && fee.status !== 'WAIVED' && Boolean(fee.dueDate))
        .map((fee) => fee.dueDate as string)
        .sort();

    const nextDueDate = activeDueDates[0] ?? null;
    const todayIso = new Date().toISOString().split('T')[0];
    const isOverdue = Boolean(nextDueDate && nextDueDate < todayIso && outstandingMinor > 0);

    const studentSummary =
        payments[0]?.student ?? feeAssignments[0]?.student ?? null;

    return {
        studentId: payments[0]?.studentId ?? feeAssignments[0]?.studentId ?? '',
        student: studentSummary,
        currency,
        totalAssignedFees: fromMinorUnits(assignedMinor),
        totalVerifiedPayments: fromMinorUnits(verifiedMinor),
        totalPendingPayments: fromMinorUnits(pendingMinor),
        totalRejectedPayments: fromMinorUnits(rejectedMinor),
        outstandingBalance: fromMinorUnits(outstandingMinor),
        nextDueDate,
        isOverdue,
        feeItemCount: feeAssignments.length,
        verifiedPaymentCount: verifiedCount,
        pendingPaymentCount: pendingCount,
    };
}

/**
 * Validates whether a partial payment is allowed on the specified payment date.
 * Strict business rule:
 * Partial payments are allowed only on or before the applicable due date (`paymentDate <= dueDate`).
 * If the payment date is after the due date, partial payments are blocked.
 */
export function isPartialPaymentAllowedOnDate(
    paymentDate: string,
    dueDate: string | null | undefined
): boolean {
    if (!dueDate || dueDate.trim() === '') {
        // If no due date is configured, partial payment is allowed
        return true;
    }
    const cleanPaymentDate = paymentDate.trim().split('T')[0];
    const cleanDueDate = dueDate.trim().split('T')[0];

    // Allowed on or before due date (lexicographical YYYY-MM-DD comparison is safe and exact)
    return cleanPaymentDate <= cleanDueDate;
}

// ==================== Form Validation & Decision Logic ====================

export interface PaymentDecisionFieldErrors {
    note?: string;
}

export interface PaymentDecisionValidationResult {
    valid: boolean;
    payload?: PaymentVerificationRequest;
    fieldErrors: PaymentDecisionFieldErrors;
    generalError?: string;
}

/**
 * Validates an Accountant's verification decision (APPROVE or REJECT).
 * Enforces:
 * - Decision must be APPROVE or REJECT.
 * - Payment must be currently PENDING_VERIFICATION (finalized payments cannot be decided again).
 * - REJECT requires a non-empty rejection reason.
 * - APPROVE allows an optional decision note.
 * - Maximum character length on notes.
 */
export function validatePaymentVerificationDecision(options: {
    payment: Pick<PaymentRecord, 'id' | 'status'>;
    decision: PaymentVerificationDecision;
    note?: string | null;
}): PaymentDecisionValidationResult {
    const { payment, decision, note } = options;
    const fieldErrors: PaymentDecisionFieldErrors = {};

    if (!payment || !payment.id) {
        return {
            valid: false,
            fieldErrors,
            generalError: 'Payment record reference is required.',
        };
    }

    if (payment.status !== 'PENDING_VERIFICATION') {
        return {
            valid: false,
            fieldErrors,
            generalError: `This payment has already been finalized as ${formatPaymentStatusLabel(
                payment.status
            )} and cannot be decided again.`,
        };
    }

    if (!isPaymentDecision(decision)) {
        return {
            valid: false,
            fieldErrors,
            generalError: 'Invalid decision: must be APPROVE or REJECT.',
        };
    }

    const cleanNote = note?.trim() ?? '';

    if (decision === 'REJECT') {
        if (!cleanNote) {
            fieldErrors.note = 'A rejection reason is required when rejecting a payment.';
        }
    }

    if (cleanNote.length > FINANCE_LIMITS.DECISION_NOTE_MAX) {
        fieldErrors.note = `Note must be ${FINANCE_LIMITS.DECISION_NOTE_MAX} characters or fewer.`;
    }

    if (Object.keys(fieldErrors).length > 0) {
        return { valid: false, fieldErrors };
    }

    return {
        valid: true,
        payload: {
            paymentId: payment.id,
            decision,
            note: cleanNote === '' ? null : cleanNote,
        },
        fieldErrors: {},
    };
}

/**
 * Validates receipt evidence files for uploads.
 * Enforces size limits, required supported extensions, and strict MIME-to-extension matching.
 */
export function validateReceiptFile(file: File): { valid: true } | { valid: false; error: string } {
    if (!(file instanceof File)) {
        return { valid: false, error: 'A receipt file is required.' };
    }

    if (file.size <= 0) {
        return { valid: false, error: 'The uploaded file is empty.' };
    }

    if (file.size > FINANCE_LIMITS.RECEIPT_MAX_BYTES) {
        const maxMb = Math.round(FINANCE_LIMITS.RECEIPT_MAX_BYTES / (1024 * 1024));
        return {
            valid: false,
            error: `Receipt file exceeds the maximum allowed size of ${maxMb}MB.`,
        };
    }

    const fileNameLower = file.name.trim().toLowerCase();
    const matchedExtension = SUPPORTED_RECEIPT_EXTENSIONS.find((ext) =>
        fileNameLower.endsWith(ext)
    );

    if (!matchedExtension) {
        return {
            valid: false,
            error: 'Unsupported file extension. Receipts must be .jpg, .jpeg, .png, .webp, or .pdf files.',
        };
    }

    const normalizedMime = file.type.toLowerCase().trim();
    if (normalizedMime !== '') {
        if (!isSupportedReceiptMimeType(normalizedMime)) {
            return {
                valid: false,
                error: 'Unsupported file type. Receipts must be JPEG, PNG, WebP, or PDF documents.',
            };
        }

        const expectedExtensions = RECEIPT_EXTENSIONS_BY_MIME[normalizedMime];
        if (!expectedExtensions.includes(matchedExtension)) {
            return {
                valid: false,
                error: 'Receipt file extension does not match its detected file type.',
            };
        }
    }

    return { valid: true };
}

/**
 * Helper to map backend validation error records to form fields.
 */
export function mapBackendFieldValidationErrors<T extends string>(
    validationErrors: ValidationErrors | undefined,
    allowedFields: readonly T[]
): Partial<Record<T, string>> {
    const result: Partial<Record<T, string>> = {};
    if (!validationErrors) return result;

    for (const field of allowedFields) {
        const errors = validationErrors[field];
        if (Array.isArray(errors) && errors.length > 0 && typeof errors[0] === 'string') {
            result[field] = errors[0];
        }
    }

    return result;
}

// ==================== Payment Creation Validation ====================

/**
 * Returns today's calendar date (`YYYY-MM-DD`) in the user's local timezone.
 */
export function getLocalTodayIsoDate(): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export function createEmptyPaymentFormValues(studentId = ''): CreatePaymentFormValues {
    return {
        studentId,
        feeAssignmentId: '',
        amount: '',
        paymentMethod: 'BANK_TRANSFER',
        paymentDate: getLocalTodayIsoDate(),
        transactionReference: '',
        notes: '',
    };
}

/**
 * Checks whether a string is a valid calendar date in strict `YYYY-MM-DD` format.
 */
export function isValidPaymentCalendarDate(value: string): boolean {
    const trimmed = value.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) return false;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    if (month < 1 || month > 12 || day < 1 || day > 31) {
        return false;
    }

    const utcDate = new Date(Date.UTC(year, month - 1, day));
    return (
        utcDate.getUTCFullYear() === year &&
        utcDate.getUTCMonth() === month - 1 &&
        utcDate.getUTCDate() === day
    );
}

/**
 * Parses a decimal currency input string directly to integer minor units (santim/cents)
 * without floating-point arithmetic. Rejects negative numbers, scientific notation,
 * and values with more than 2 decimal places.
 */
export function parseDecimalAmountToMinorUnits(
    rawValue: string
): { valid: true; minorUnits: number } | { valid: false; error: string } {
    const compact = rawValue.trim().replace(/,/g, '');
    if (compact === '') {
        return { valid: false, error: 'Payment amount is required.' };
    }

    const match = /^(\d+)(?:\.(\d+))?$/.exec(compact);
    if (!match) {
        return {
            valid: false,
            error: 'Enter a valid positive amount (e.g. 1500 or 1500.50).',
        };
    }

    const wholePart = match[1];
    const fractionPart = match[2] ?? '';
    if (fractionPart.length > 2) {
        return {
            valid: false,
            error: 'Payment amount can have at most 2 decimal places.',
        };
    }

    const paddedFraction = fractionPart.padEnd(2, '0');
    const minorString = `${wholePart}${paddedFraction}`;
    const minorUnits = Number(minorString);

    if (!Number.isSafeInteger(minorUnits)) {
        return {
            valid: false,
            error: 'Payment amount exceeds supported numeric range.',
        };
    }

    const minMinor = toMinorUnits(FINANCE_LIMITS.AMOUNT_MIN);
    const maxMinor = toMinorUnits(FINANCE_LIMITS.AMOUNT_MAX);

    if (minorUnits < minMinor) {
        return {
            valid: false,
            error: `Payment amount must be greater than zero (at least ${FINANCE_LIMITS.AMOUNT_MIN.toFixed(2)}).`,
        };
    }

    if (minorUnits > maxMinor) {
        return {
            valid: false,
            error: `Payment amount cannot exceed ${FINANCE_LIMITS.AMOUNT_MAX.toLocaleString('en-US')}.`,
        };
    }

    return { valid: true, minorUnits };
}

export interface ValidateCreatePaymentOptions {
    values: CreatePaymentFormValues;
    balanceSummary?: StudentBalanceSummary | null;
    selectedFeeAssignment?: FeeAssignment | null;
    receiptFile?: File | null;
    requireVerifiedBalance?: boolean;
}

export interface CreatePaymentValidationResult {
    valid: boolean;
    payload?: CreatePaymentRequest;
    amountMinorUnits?: number;
    fieldErrors: CreatePaymentFieldErrors;
    warnings: string[];
    generalError?: string;
}

/**
 * Validates payment creation inputs using integer minor-unit arithmetic and existing
 * financial rules (positive amount, no silent overpayment, optional due-date / partial check,
 * and Step 6.8 receipt validation).
 */
export function validateCreatePaymentInput(
    options: ValidateCreatePaymentOptions
): CreatePaymentValidationResult {
    const {
        values,
        balanceSummary = null,
        selectedFeeAssignment = null,
        receiptFile = null,
        requireVerifiedBalance = true,
    } = options;

    const fieldErrors: CreatePaymentFieldErrors = {};
    const warnings: string[] = [];

    const cleanStudentId = values.studentId.trim();
    if (!cleanStudentId) {
        fieldErrors.studentId = 'Please select an existing student before entering a payment.';
    }

    if (requireVerifiedBalance && cleanStudentId && !balanceSummary) {
        return {
            valid: false,
            fieldErrors,
            warnings,
            generalError:
                'Student financial balance is unavailable. Load an authoritative student balance before submitting a payment.',
        };
    }

    if (balanceSummary && cleanStudentId && balanceSummary.studentId !== cleanStudentId) {
        return {
            valid: false,
            fieldErrors,
            warnings,
            generalError: 'Selected student does not match the loaded balance summary.',
        };
    }

    const amountCheck = parseDecimalAmountToMinorUnits(values.amount);
    if (!amountCheck.valid) {
        fieldErrors.amount = amountCheck.error;
    }

    if (!isPaymentMethod(values.paymentMethod)) {
        fieldErrors.paymentMethod = 'Select a supported payment method.';
    }

    const cleanPaymentDate = values.paymentDate.trim();
    if (!cleanPaymentDate) {
        fieldErrors.paymentDate = 'Payment date is required.';
    } else if (!isValidPaymentCalendarDate(cleanPaymentDate)) {
        fieldErrors.paymentDate = 'Enter a valid calendar date in YYYY-MM-DD format.';
    }

    const cleanFeeAssignmentId = values.feeAssignmentId.trim();
    if (cleanFeeAssignmentId && !selectedFeeAssignment) {
        fieldErrors.feeAssignmentId = 'Selected fee obligation is no longer available.';
    } else if (selectedFeeAssignment) {
        if (cleanStudentId && selectedFeeAssignment.studentId !== cleanStudentId) {
            fieldErrors.feeAssignmentId =
                'Selected fee obligation does not belong to the chosen student.';
        } else if (
            selectedFeeAssignment.status === 'PAID' ||
            selectedFeeAssignment.status === 'WAIVED'
        ) {
            fieldErrors.feeAssignmentId = `Cannot apply a new payment to a fee obligation already marked as ${selectedFeeAssignment.status}.`;
        }
    }

    const cleanReference = values.transactionReference.trim();
    if (cleanReference.length > FINANCE_LIMITS.REFERENCE_MAX) {
        fieldErrors.transactionReference = `Transaction reference must be ${FINANCE_LIMITS.REFERENCE_MAX} characters or fewer.`;
    }

    const cleanNotes = values.notes.trim();
    if (cleanNotes.length > FINANCE_LIMITS.PAYMENT_NOTE_MAX) {
        fieldErrors.notes = `Note must be ${FINANCE_LIMITS.PAYMENT_NOTE_MAX} characters or fewer.`;
    }

    if (receiptFile !== null && receiptFile !== undefined) {
        const receiptCheck = validateReceiptFile(receiptFile);
        if (!receiptCheck.valid) {
            fieldErrors.receiptFile = receiptCheck.error;
        }
    }

    const currency = balanceSummary?.currency || selectedFeeAssignment?.currency || 'ETB';

    if (balanceSummary) {
        const outstandingMinor = toMinorUnits(balanceSummary.outstandingBalance);
        const pendingMinor = toMinorUnits(balanceSummary.totalPendingPayments);

        if (outstandingMinor <= 0) {
            if (!fieldErrors.amount) {
                fieldErrors.amount =
                    'This student has no outstanding balance (0.00). Overpayments are not enabled.';
            }
        } else if (amountCheck.valid) {
            if (amountCheck.minorUnits > outstandingMinor) {
                fieldErrors.amount = `Payment amount exceeds the student's outstanding balance of ${currency} ${fromMinorUnits(
                    outstandingMinor
                ).toFixed(2)}. Overpayments are not enabled.`;
            } else if (pendingMinor > 0 && amountCheck.minorUnits + pendingMinor > outstandingMinor) {
                warnings.push(
                    `This student already has ${currency} ${fromMinorUnits(pendingMinor).toFixed(
                        2
                    )} pending verification. Combined pending and new amounts exceed the current outstanding balance.`
                );
            }
        }
    }

    if (amountCheck.valid && selectedFeeAssignment && !fieldErrors.feeAssignmentId) {
        const feeTotalMinor = toMinorUnits(selectedFeeAssignment.totalAmount);
        if (!fieldErrors.amount && amountCheck.minorUnits > feeTotalMinor) {
            fieldErrors.amount = `Payment amount cannot exceed the selected fee obligation amount (${currency} ${fromMinorUnits(
                feeTotalMinor
            ).toFixed(2)}).`;
        } else if (
            !fieldErrors.amount &&
            selectedFeeAssignment.status === 'UNPAID' &&
            (!balanceSummary || feeTotalMinor <= toMinorUnits(balanceSummary.outstandingBalance)) &&
            amountCheck.minorUnits < feeTotalMinor
        ) {
            if (!selectedFeeAssignment.allowPartialPayments) {
                fieldErrors.amount =
                    'The selected fee obligation requires full payment (partial payments are disabled).';
            } else if (
                cleanPaymentDate &&
                isValidPaymentCalendarDate(cleanPaymentDate) &&
                !isPartialPaymentAllowedOnDate(cleanPaymentDate, selectedFeeAssignment.dueDate)
            ) {
                fieldErrors.amount = `Partial payments for this fee are only allowed on or before the due date (${selectedFeeAssignment.dueDate}). Full payment is required after the due date.`;
            }
        } else if (
            (selectedFeeAssignment.status === 'PARTIALLY_PAID' ||
                selectedFeeAssignment.status === 'OVERDUE') &&
            cleanPaymentDate &&
            isValidPaymentCalendarDate(cleanPaymentDate) &&
            !isPartialPaymentAllowedOnDate(cleanPaymentDate, selectedFeeAssignment.dueDate)
        ) {
            warnings.push(
                `This fee's due date (${selectedFeeAssignment.dueDate}) has passed; final partial-settlement eligibility will be validated by the backend.`
            );
        }
    }

    if (Object.keys(fieldErrors).length > 0 || !amountCheck.valid) {
        return {
            valid: false,
            fieldErrors,
            warnings,
        };
    }

    return {
        valid: true,
        amountMinorUnits: amountCheck.minorUnits,
        fieldErrors: {},
        warnings,
        payload: {
            studentId: cleanStudentId,
            feeAssignmentId: cleanFeeAssignmentId || null,
            amount: fromMinorUnits(amountCheck.minorUnits),
            currency,
            paymentMethod: values.paymentMethod,
            paymentDate: cleanPaymentDate,
            transactionReference: cleanReference || null,
            notes: cleanNotes || null,
        },
    };
}

