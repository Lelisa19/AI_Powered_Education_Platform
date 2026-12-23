import React, { useEffect, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { usePermissions } from '../../../hooks/usePermissions';
import { ApiError } from '../../../services/api/api-error';
import { isSupportedReceiptMimeType } from '../schemas/accountant-schema';
import {
    formatFinanceOperationError,
    getPaymentReceipt,
    isFinanceBackendUnavailableError,
} from '../services/accountant-service';
import type { PaymentRecord, ReceiptMimeType } from '../types/accountant.types';
import { PaymentMethodBadge, PaymentStatusBadge } from './PaymentStatusBadge';
import {
    formatCurrencyETB,
    formatFileSize,
    formatPaymentDate,
    formatPaymentDateTime,
    formatReviewerDisplayName,
    formatStudentDisplayName,
} from '../utils/currency-formatters';

interface PaymentReceiptViewerModalProps {
    payment: PaymentRecord;
    isOpen: boolean;
    onClose: () => void;
}

interface PaymentReceiptViewerDialogProps {
    payment: PaymentRecord;
    onClose: () => void;
}

interface ReceiptRetrievalState {
    requestKey: string;
    previewUrl: string | null;
    mimeType: ReceiptMimeType | null;
    fileName: string | null;
    expiresAt: string | null;
    isObjectUrl: boolean;
    error: string | null;
    isBackendUnavailable: boolean;
}

function sanitizeDownloadFileName(rawName: string): string {
    const cleaned = rawName.replace(/[/\\?%*:|"<>]/g, '_').trim();
    return cleaned || 'payment-receipt';
}

const PaymentReceiptViewerDialog: React.FC<PaymentReceiptViewerDialogProps> = ({
    payment,
    onClose,
}) => {
    const { user } = useAuth();
    const { tenantId } = useTenantContext();
    const { hasPermission } = usePermissions();
    const closeButtonRef = useRef<HTMLButtonElement>(null);

    const canReadPayments = hasPermission(PERMISSIONS.PAYMENTS.READ);
    const receipt = payment.receipt ?? null;

    const [retryCount, setRetryCount] = useState(0);
    const [settledState, setSettledState] = useState<ReceiptRetrievalState | null>(null);
    const [previewLoadError, setPreviewLoadError] = useState<string | null>(null);

    const requestKey =
        receipt && canReadPayments
            ? `${payment.id}:${receipt.id}:${tenantId ?? ''}:${user?.id ?? ''}:${retryCount}`
            : 'disabled';
    const isLoading = Boolean(receipt && canReadPayments) && settledState?.requestKey !== requestKey;

    useEffect(() => {
        closeButtonRef.current?.focus();

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose]);

    useEffect(() => {
        if (!receipt || !canReadPayments) {
            return;
        }

        let isActive = true;
        let createdObjectUrl: string | null = null;
        const controller = new AbortController();

        getPaymentReceipt(payment, tenantId, user, controller.signal)
            .then((result) => {
                if (!isActive) return;

                if (result.kind === 'blob') {
                    createdObjectUrl = URL.createObjectURL(result.blob);
                }

                const resolvedUrl = result.kind === 'blob' ? createdObjectUrl : result.url;

                setPreviewLoadError(null);
                setSettledState({
                    requestKey,
                    previewUrl: resolvedUrl,
                    mimeType: result.mimeType,
                    fileName: result.fileName,
                    expiresAt: result.kind === 'signed-url' ? (result.expiresAt ?? null) : null,
                    isObjectUrl: result.kind === 'blob',
                    error: null,
                    isBackendUnavailable: false,
                });
            })
            .catch((err: unknown) => {
                if (!isActive || (err instanceof ApiError && err.isCancellation)) {
                    return;
                }

                const isSecurityOrExpiredError =
                    err instanceof ApiError &&
                    (err.statusCode === 410 ||
                        /security violation|mismatch|unsupported|unsafe|expired|malformed/i.test(
                            err.message
                        ));

                const isUnavailable =
                    !isSecurityOrExpiredError && isFinanceBackendUnavailableError(err);

                setSettledState({
                    requestKey,
                    previewUrl: null,
                    mimeType: null,
                    fileName: null,
                    expiresAt: null,
                    isObjectUrl: false,
                    error: isUnavailable
                        ? null
                        : formatFinanceOperationError(
                              err,
                              'Unable to retrieve payment receipt preview.'
                          ),
                    isBackendUnavailable: isUnavailable,
                });
            });

        return () => {
            isActive = false;
            controller.abort();
            if (createdObjectUrl) {
                URL.revokeObjectURL(createdObjectUrl);
                createdObjectUrl = null;
            }
        };
    }, [payment, receipt, tenantId, user, canReadPayments, requestKey]);

    const handleRetry = () => {
        setPreviewLoadError(null);
        setRetryCount((prev) => prev + 1);
    };

    const activeState = settledState?.requestKey === requestKey ? settledState : null;
    const effectiveMimeType =
        activeState?.mimeType && isSupportedReceiptMimeType(activeState.mimeType)
            ? activeState.mimeType
            : null;
    const isReceiptPdf = (receipt?.mimeType || '').toLowerCase().trim() === 'application/pdf';
    const previewUrl =
        activeState?.previewUrl && effectiveMimeType && !previewLoadError
            ? activeState.previewUrl
            : null;
    const isImage = Boolean(previewUrl && effectiveMimeType?.startsWith('image/'));
    const isPdf = Boolean(previewUrl && effectiveMimeType === 'application/pdf');
    const safeFileName = sanitizeDownloadFileName(
        activeState?.fileName || receipt?.fileName || 'payment-receipt'
    );

    return (
        <div
            className="fixed inset-0 z-50 overflow-y-auto bg-gray-900/60 p-4 sm:p-6 md:p-12"
            role="dialog"
            aria-modal="true"
            aria-labelledby="receipt-viewer-modal-title"
        >
            <div className="fixed inset-0" aria-hidden="true" onClick={onClose} />

            <div className="relative mx-auto max-w-2xl rounded-xl border border-gray-200 bg-white shadow-2xl">
                {/* Header */}
                <div className="flex items-start justify-between border-b border-gray-200 px-6 py-4">
                    <div>
                        <div className="flex items-center gap-2.5">
                            <h2 id="receipt-viewer-modal-title" className="text-lg font-bold text-gray-900">
                                Payment Details & Evidence
                            </h2>
                            <PaymentStatusBadge status={payment.status} />
                        </div>
                        <p className="mt-1 font-mono text-xs text-gray-500">
                            Reference: {payment.transactionReference || payment.id}
                        </p>
                    </div>
                    <button
                        ref={closeButtonRef}
                        type="button"
                        onClick={onClose}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        aria-label="Close receipt details modal"
                    >
                        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                {/* Body Content */}
                <div className="max-h-[75vh] space-y-5 overflow-y-auto p-6">
                    {/* Financial Transaction Metadata Grid */}
                    <div className="grid grid-cols-2 gap-4 rounded-lg bg-gray-50 p-4 text-xs sm:grid-cols-4">
                        <div>
                            <span className="text-gray-500">Student</span>
                            <p className="mt-1 font-medium text-gray-900">
                                {formatStudentDisplayName(payment.student, payment.studentId)}
                            </p>
                        </div>
                        <div>
                            <span className="text-gray-500">Amount</span>
                            <p className="mt-1 font-semibold text-gray-900">
                                {formatCurrencyETB(payment.amount)}
                            </p>
                        </div>
                        <div>
                            <span className="text-gray-500">Method</span>
                            <div className="mt-1">
                                <PaymentMethodBadge method={payment.paymentMethod} />
                            </div>
                        </div>
                        <div>
                            <span className="text-gray-500">Payment Date</span>
                            <p className="mt-1 font-medium text-gray-900">
                                {formatPaymentDate(payment.paymentDate)}
                            </p>
                        </div>
                    </div>

                    {/* Receipt Evidence Attachment Section */}
                    <div>
                        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
                            Receipt Evidence
                        </h3>

                        {!receipt ? (
                            <div className="rounded-lg border border-dashed border-gray-300 p-8 text-center">
                                <p className="text-sm font-medium text-gray-600">No Receipt Attachment Available</p>
                                <p className="mt-1 text-xs text-gray-500">
                                    This payment was entered without an uploaded deposit slip or receipt evidence file.
                                </p>
                            </div>
                        ) : (
                            <div className="space-y-4">
                                {/* Attachment Metadata Bar */}
                                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white p-3.5 text-xs">
                                    <div className="flex items-center gap-2.5">
                                        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                                            {isReceiptPdf ? (
                                                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                                </svg>
                                            ) : (
                                                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                                </svg>
                                            )}
                                        </span>
                                        <div>
                                            <p className="font-semibold text-gray-900">{receipt.fileName}</p>
                                            <p className="text-[11px] text-gray-500">
                                                {formatFileSize(receipt.fileSizeBytes)} &bull; {receipt.mimeType}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="text-right text-[11px] text-gray-500">
                                        <p>Uploaded {formatPaymentDateTime(receipt.uploadedAt)}</p>
                                        {activeState?.expiresAt && (
                                            <p className="text-[10px] text-gray-400">
                                                Link expires {formatPaymentDateTime(activeState.expiresAt)}
                                            </p>
                                        )}
                                    </div>
                                </div>

                                {/* Preview Area */}
                                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                                    {!canReadPayments ? (
                                        <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-center">
                                            <p className="text-xs font-semibold text-red-800">
                                                Access Restricted
                                            </p>
                                            <p className="mt-1 text-[11px] text-red-700">
                                                Retrieving private payment receipts requires the{' '}
                                                <code className="font-mono font-semibold">payments.read</code>{' '}
                                                permission.
                                            </p>
                                        </div>
                                    ) : isLoading ? (
                                        <div
                                            className="flex flex-col items-center justify-center py-10 text-center"
                                            role="status"
                                            aria-live="polite"
                                        >
                                            <div className="mb-3 h-7 w-7 animate-spin rounded-full border-4 border-blue-600 border-t-transparent" />
                                            <p className="text-xs font-medium text-gray-600">
                                                Retrieving authorized receipt preview...
                                            </p>
                                        </div>
                                    ) : activeState?.isBackendUnavailable ? (
                                        <div className="rounded-lg border border-dashed border-amber-200 bg-amber-50/70 p-6 text-center">
                                            <div className="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                                                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                </svg>
                                            </div>
                                            <p className="text-xs font-semibold text-amber-900">
                                                Receipt Delivery Pending Backend Integration
                                            </p>
                                            <p className="mt-1 font-mono text-[11px] text-amber-800">
                                                Receipt ID: {receipt.id}
                                            </p>
                                            <p className="mx-auto mt-2 max-w-sm text-[11px] text-amber-800">
                                                Private receipt previews are fetched securely from{' '}
                                                <code className="font-mono">GET /finance/payments/:id/receipt</code>{' '}
                                                once the backend receipt endpoint is active.
                                            </p>
                                        </div>
                                    ) : activeState?.error || previewLoadError ? (
                                        <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-center">
                                            <p className="text-xs font-semibold text-red-900">
                                                Unable to Display Receipt Preview
                                            </p>
                                            <p className="mt-1 text-[11px] text-red-700">
                                                {previewLoadError ?? activeState?.error}
                                            </p>
                                            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                                                <button
                                                    type="button"
                                                    onClick={handleRetry}
                                                    className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-[11px] font-medium text-red-800 shadow-sm hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-500"
                                                >
                                                    Request Fresh Receipt
                                                </button>
                                            </div>
                                        </div>
                                    ) : isImage && previewUrl ? (
                                        <div className="space-y-3">
                                            <div className="flex justify-center overflow-hidden rounded bg-white p-2">
                                                <img
                                                    src={previewUrl}
                                                    alt={safeFileName}
                                                    onError={() =>
                                                        setPreviewLoadError(
                                                            'The receipt image could not be loaded (the temporary link may have expired).'
                                                        )
                                                    }
                                                    className="max-h-96 w-auto object-contain"
                                                />
                                            </div>
                                            <div className="flex flex-wrap items-center justify-end gap-2">
                                                <a
                                                    href={previewUrl}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="rounded border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                                                >
                                                    Open in New Tab
                                                </a>
                                                <a
                                                    href={previewUrl}
                                                    download={safeFileName}
                                                    className="rounded border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                                                >
                                                    Download Receipt
                                                </a>
                                            </div>
                                        </div>
                                    ) : isPdf && previewUrl ? (
                                        <div className="space-y-3">
                                            <div className="h-80 w-full overflow-hidden rounded border bg-white">
                                                <iframe
                                                    src={previewUrl}
                                                    title={safeFileName}
                                                    className="h-full w-full"
                                                />
                                            </div>
                                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-500">
                                                <span>
                                                    If the PDF preview does not display inline, use the options to open or download.
                                                </span>
                                                <div className="flex items-center gap-2">
                                                    <a
                                                        href={previewUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="rounded border border-gray-300 bg-white px-2.5 py-1 font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                                                    >
                                                        Open PDF
                                                    </a>
                                                    <a
                                                        href={previewUrl}
                                                        download={safeFileName}
                                                        className="rounded border border-gray-300 bg-white px-2.5 py-1 font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                                                    >
                                                        Download PDF
                                                    </a>
                                                </div>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="rounded-lg border border-dashed border-gray-300 bg-white p-6 text-center">
                                            <p className="text-xs font-semibold text-gray-800">
                                                Receipt Preview Unavailable
                                            </p>
                                            <p className="mt-1 text-[11px] text-gray-500">
                                                Only verified JPEG, PNG, WebP, and PDF receipts can be previewed.
                                            </p>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Verification Audit Trail (If Reviewed) */}
                    {payment.verification && (
                        <div className="rounded-lg border border-gray-200 bg-white p-4">
                            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
                                Review Audit Record
                            </h3>
                            <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                                <div>
                                    <span className="text-gray-500">Reviewed By</span>
                                    <p className="mt-0.5 font-medium text-gray-900">
                                        {formatReviewerDisplayName(payment.verification.reviewedBy)}
                                    </p>
                                </div>
                                <div>
                                    <span className="text-gray-500">Reviewed At</span>
                                    <p className="mt-0.5 font-medium text-gray-900">
                                        {formatPaymentDateTime(payment.verification.reviewedAt)}
                                    </p>
                                </div>
                                {payment.verification.decisionNote && (
                                    <div className="sm:col-span-2">
                                        <span className="text-gray-500">Decision Note</span>
                                        <p className="mt-0.5 text-gray-800">
                                            {payment.verification.decisionNote}
                                        </p>
                                    </div>
                                )}
                                {payment.verification.rejectionReason && (
                                    <div className="sm:col-span-2 rounded bg-red-50 p-2.5">
                                        <span className="font-semibold text-red-800">Rejection Reason</span>
                                        <p className="mt-0.5 text-red-700">
                                            {payment.verification.rejectionReason}
                                        </p>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="flex justify-end border-t border-gray-200 bg-gray-50 px-6 py-3.5">
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded-md border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
};

export const PaymentReceiptViewerModal: React.FC<PaymentReceiptViewerModalProps> = ({
    payment,
    isOpen,
    onClose,
}) => {
    if (!isOpen) return null;

    return (
        <PaymentReceiptViewerDialog
            key={`${payment.id}:${payment.receipt?.id ?? 'none'}`}
            payment={payment}
            onClose={onClose}
        />
    );
};

