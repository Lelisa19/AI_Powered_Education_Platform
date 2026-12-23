import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenantContext } from '../../../app/providers/TenantProvider';
import { useAuth } from '../../../hooks/useAuth';
import type { PaginationMeta } from '../../../types/api.types';
import type { TeacherAttendanceStatus } from '../../teachers/types/teacher-portal.types';
import {
    classifyStudentPortalError,
    deriveStudentPortalIdentityKey,
    toStudentPortalUiError,
    validateStudentAttendanceDateRange,
    type StudentPortalUiError,
} from '../schemas/student-portal-schema';
import {
    isStudentPortalBackendUnavailableError,
    isStudentPortalSecurityOrContractError,
    listMyAttendanceHistory,
    listMyStudentCourses,
} from '../services/student-portal-service';
import type {
    StudentAttendanceOverviewSummary,
    StudentAttendanceRecordSummary,
    StudentEnrolledCourseOffering,
} from '../types/student-portal.types';

interface AttendanceFilterState {
    ownerKey: string | null;
    selectedOfferingId: string;
    selectedStatus: 'ALL' | TeacherAttendanceStatus;
    fromDate: string;
    toDate: string;
    page: number;
}

interface AttendanceState {
    ownerKey: string | null;
    requestKey: string | null;
    items: StudentAttendanceRecordSummary[];
    summary: StudentAttendanceOverviewSummary | null;
    isSummaryComplete: boolean;
    schoolTimezone: string | null;
    pagination?: PaginationMeta;
    error: StudentPortalUiError | null;
}

interface OfferingsFilterState {
    ownerKey: string | null;
    offerings: StudentEnrolledCourseOffering[];
}

function isAbortError(error: unknown): boolean {
    if (error instanceof DOMException && error.name === 'AbortError') return true;
    if (
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        (error as { name?: unknown }).name === 'CanceledError'
    ) {
        return true;
    }
    return false;
}

function sortAttendanceNewestFirst(
    items: readonly StudentAttendanceRecordSummary[]
): StudentAttendanceRecordSummary[] {
    return [...items].sort((a, b) => {
        const dateDiff = b.attendanceDate.localeCompare(a.attendanceDate);
        if (dateDiff !== 0) return dateDiff;
        const recordedDiff = (b.recordedAt ?? '').localeCompare(a.recordedAt ?? '');
        if (recordedDiff !== 0) return recordedDiff;
        return b.id.localeCompare(a.id);
    });
}

export function useStudentAttendance(defaultPageSize = 15) {
    const { user } = useAuth();
    const { tenantId, classification } = useTenantContext();

    const identityKey = useMemo(
        () => deriveStudentPortalIdentityKey(user, tenantId, classification),
        [classification, tenantId, user]
    );

    const [filterState, setFilterState] = useState<AttendanceFilterState>({
        ownerKey: null,
        selectedOfferingId: 'ALL',
        selectedStatus: 'ALL',
        fromDate: '',
        toDate: '',
        page: 1,
    });
    const [reloadNonce, setReloadNonce] = useState<number>(0);

    const [attendanceState, setAttendanceState] = useState<AttendanceState>({
        ownerKey: null,
        requestKey: null,
        items: [],
        summary: null,
        isSummaryComplete: false,
        schoolTimezone: null,
        error: null,
    });
    const [offeringsState, setOfferingsState] = useState<OfferingsFilterState>({
        ownerKey: null,
        offerings: [],
    });

    const offeringsVersionRef = useRef<number>(0);
    const listVersionRef = useRef<number>(0);

    const selectedOfferingId =
        filterState.ownerKey === identityKey ? filterState.selectedOfferingId : 'ALL';
    const selectedStatus =
        filterState.ownerKey === identityKey ? filterState.selectedStatus : 'ALL';
    const fromDate = filterState.ownerKey === identityKey ? filterState.fromDate : '';
    const toDate = filterState.ownerKey === identityKey ? filterState.toDate : '';
    const page = filterState.ownerKey === identityKey ? filterState.page : 1;

    const dateRangeError = useMemo(
        () => validateStudentAttendanceDateRange(fromDate, toDate),
        [fromDate, toDate]
    );

    const attendanceRequestKey = useMemo(() => {
        if (!identityKey || !user || dateRangeError) return null;
        return `${identityKey}|${selectedOfferingId}|${selectedStatus}|${fromDate.trim()}|${toDate.trim()}|${page}|${defaultPageSize}|${reloadNonce}`;
    }, [
        identityKey,
        user,
        dateRangeError,
        selectedOfferingId,
        selectedStatus,
        fromDate,
        toDate,
        page,
        defaultPageSize,
        reloadNonce,
    ]);

    useEffect(() => {
        const version = ++offeringsVersionRef.current;
        if (!identityKey || !user) return;

        const controller = new AbortController();
        listMyStudentCourses({}, tenantId, user, controller.signal)
            .then((response) => {
                if (offeringsVersionRef.current !== version || controller.signal.aborted) return;
                setOfferingsState({
                    ownerKey: identityKey,
                    offerings: response.items,
                });
            })
            .catch(() => {
                if (offeringsVersionRef.current !== version || controller.signal.aborted) return;
                setOfferingsState({
                    ownerKey: identityKey,
                    offerings: [],
                });
            });

        return () => controller.abort();
    }, [identityKey, tenantId, user, reloadNonce]);

    useEffect(() => {
        const version = ++listVersionRef.current;
        if (!identityKey || !user || !attendanceRequestKey) return;

        const controller = new AbortController();

        listMyAttendanceHistory(
            {
                ...(selectedOfferingId !== 'ALL' ? { offeringId: selectedOfferingId } : {}),
                ...(selectedStatus !== 'ALL' ? { status: selectedStatus } : {}),
                ...(fromDate.trim() ? { fromDate: fromDate.trim() } : {}),
                ...(toDate.trim() ? { toDate: toDate.trim() } : {}),
                page,
                limit: defaultPageSize,
            },
            tenantId,
            user,
            controller.signal
        )
            .then((response) => {
                if (listVersionRef.current !== version || controller.signal.aborted) return;
                setAttendanceState({
                    ownerKey: identityKey,
                    requestKey: attendanceRequestKey,
                    items: sortAttendanceNewestFirst(response.items),
                    summary: response.summary,
                    isSummaryComplete: response.isSummaryComplete,
                    schoolTimezone: response.schoolTimezone ?? null,
                    pagination: response.pagination,
                    error: null,
                });
            })
            .catch((err: unknown) => {
                if (
                    listVersionRef.current !== version ||
                    controller.signal.aborted ||
                    isAbortError(err)
                ) {
                    return;
                }
                setAttendanceState((prev) => ({
                    ownerKey: identityKey,
                    requestKey: attendanceRequestKey,
                    items: prev.ownerKey === identityKey ? prev.items : [],
                    summary: prev.ownerKey === identityKey ? prev.summary : null,
                    isSummaryComplete:
                        prev.ownerKey === identityKey ? prev.isSummaryComplete : false,
                    schoolTimezone: prev.ownerKey === identityKey ? prev.schoolTimezone : null,
                    pagination: prev.ownerKey === identityKey ? prev.pagination : undefined,
                    error: toStudentPortalUiError(
                        classifyStudentPortalError(
                            err,
                            'Student attendance history endpoint is not implemented on the backend yet.',
                            'Unable to load your attendance history.',
                            isStudentPortalBackendUnavailableError,
                            isStudentPortalSecurityOrContractError
                        )
                    ),
                }));
            });

        return () => controller.abort();
    }, [
        identityKey,
        tenantId,
        user,
        attendanceRequestKey,
        selectedOfferingId,
        selectedStatus,
        fromDate,
        toDate,
        page,
        defaultPageSize,
    ]);

    const handleOfferingChange = useCallback(
        (offeringId: string) => {
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: offeringId || 'ALL',
                selectedStatus: prev.ownerKey === identityKey ? prev.selectedStatus : 'ALL',
                fromDate: prev.ownerKey === identityKey ? prev.fromDate : '',
                toDate: prev.ownerKey === identityKey ? prev.toDate : '',
                page: 1,
            }));
        },
        [identityKey]
    );

    const handleStatusChange = useCallback(
        (status: string) => {
            const normalized: 'ALL' | TeacherAttendanceStatus =
                status === 'PRESENT' ||
                status === 'ABSENT' ||
                status === 'LATE' ||
                status === 'EXCUSED'
                    ? status
                    : 'ALL';
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: prev.ownerKey === identityKey ? prev.selectedOfferingId : 'ALL',
                selectedStatus: normalized,
                fromDate: prev.ownerKey === identityKey ? prev.fromDate : '',
                toDate: prev.ownerKey === identityKey ? prev.toDate : '',
                page: 1,
            }));
        },
        [identityKey]
    );

    const handleFromDateChange = useCallback(
        (value: string) => {
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: prev.ownerKey === identityKey ? prev.selectedOfferingId : 'ALL',
                selectedStatus: prev.ownerKey === identityKey ? prev.selectedStatus : 'ALL',
                fromDate: value,
                toDate: prev.ownerKey === identityKey ? prev.toDate : '',
                page: 1,
            }));
        },
        [identityKey]
    );

    const handleToDateChange = useCallback(
        (value: string) => {
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: prev.ownerKey === identityKey ? prev.selectedOfferingId : 'ALL',
                selectedStatus: prev.ownerKey === identityKey ? prev.selectedStatus : 'ALL',
                fromDate: prev.ownerKey === identityKey ? prev.fromDate : '',
                toDate: value,
                page: 1,
            }));
        },
        [identityKey]
    );

    const setPage = useCallback(
        (nextPage: number) => {
            setFilterState((prev) => ({
                ownerKey: identityKey,
                selectedOfferingId: prev.ownerKey === identityKey ? prev.selectedOfferingId : 'ALL',
                selectedStatus: prev.ownerKey === identityKey ? prev.selectedStatus : 'ALL',
                fromDate: prev.ownerKey === identityKey ? prev.fromDate : '',
                toDate: prev.ownerKey === identityKey ? prev.toDate : '',
                page: Math.max(1, nextPage),
            }));
        },
        [identityKey]
    );

    const resetFilters = useCallback(() => {
        setFilterState({
            ownerKey: identityKey,
            selectedOfferingId: 'ALL',
            selectedStatus: 'ALL',
            fromDate: '',
            toDate: '',
            page: 1,
        });
    }, [identityKey]);

    const retry = useCallback(() => {
        setReloadNonce((n) => n + 1);
    }, []);

    const hasActiveFilters =
        selectedOfferingId !== 'ALL' ||
        selectedStatus !== 'ALL' ||
        Boolean(fromDate.trim()) ||
        Boolean(toDate.trim());

    const isScopedMatch = attendanceState.ownerKey === identityKey;
    const isLoading = Boolean(
        attendanceRequestKey && attendanceState.requestKey !== attendanceRequestKey
    );

    return {
        items: isScopedMatch ? attendanceState.items : [],
        summary: isScopedMatch ? attendanceState.summary : null,
        isSummaryComplete: isScopedMatch ? attendanceState.isSummaryComplete : false,
        schoolTimezone: isScopedMatch ? attendanceState.schoolTimezone : null,
        pagination: isScopedMatch ? attendanceState.pagination : undefined,
        offerings: offeringsState.ownerKey === identityKey ? offeringsState.offerings : [],
        isLoading,
        error: isScopedMatch ? attendanceState.error : null,
        selectedOfferingId,
        setSelectedOfferingId: handleOfferingChange,
        selectedStatus,
        setSelectedStatus: handleStatusChange,
        fromDate,
        setFromDate: handleFromDateChange,
        toDate,
        setToDate: handleToDateChange,
        dateRangeError,
        hasActiveFilters,
        page,
        setPage,
        resetFilters,
        retry,
    };
}
