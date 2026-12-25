import { afterEach, describe, expect, it } from 'vitest';
import {
    DATABASE_ONBOARDING_STATUSES,
    DATABASE_TO_FRONTEND_ONBOARDING_STATUS,
    FRONTEND_TO_DATABASE_ONBOARDING_STATUS,
    PROPOSED_ONBOARDING_STATUSES,
    type DatabaseOnboardingStatus,
    type ProposedOnboardingStatus,
} from '../modules/onboarding/types/onboarding.types';
import {
    getOnboardingByTenantId,
    isDatabaseOnboardingStatus,
    isProposedOnboardingStatus,
    listOnboardingRecords,
    mapDatabaseOnboardingStatusToFrontend,
    serializeFrontendOnboardingStatusToDatabase,
} from '../modules/onboarding/services/onboarding-service';
import { formatOnboardingStatusLabel } from '../modules/onboarding/utils/onboarding-formatters';
import { getMyStudentProfile } from '../modules/student-portal/services/student-portal-service';
import { isStudentRegistrationSource as isPortalStudentRegistrationSource } from '../modules/student-portal/schemas/student-portal-schema';
import {
    evaluateRegistrationDecisionEligibility,
    evaluateStudentStatusToggleEligibility,
    formatStudentSourceLabel,
    isStudentRegistrationSource,
} from '../modules/students/schemas/student-management-schema';
import {
    createStudent,
    getStudentById,
    listStudents,
    parseStudentRegistrationSource,
} from '../modules/students/services/student-management-service';
import {
    STUDENT_REGISTRATION_SOURCES,
    type StudentRegistrationSource,
} from '../modules/students/types/student-management.types';
import {
    isProposedSupportTicketStatus,
    isSupportMessageAuthorType,
} from '../modules/support/schemas/platform-support-validation';
import {
    getSupportTicketById,
    listSupportTickets,
    updateSupportTicketStatus,
} from '../modules/support/services/platform-support-service';
import {
    PROPOSED_SUPPORT_TICKET_STATUSES,
    SUPPORT_MESSAGE_AUTHOR_TYPES,
} from '../modules/support/types/platform-support.types';
import {
    formatSupportMessageAuthorType,
    formatSupportTicketStatus,
} from '../modules/support/utils/platform-support-formatters';
import { API_ENDPOINTS } from '../services/api/api-endpoints';
import { ApiError } from '../services/api/api-error';
import {
    TEST_TENANT_ALPHA,
    buildTestSchoolUser,
    installApiTestBoundary,
} from './http-test-boundary';

describe('Stage 1.3.1 Enum & Contract Parity (C1-C4)', () => {
    let restoreApi: (() => void) | null = null;

    afterEach(() => {
        restoreApi?.();
        restoreApi = null;
    });

    describe('C1 — SupportTicketStatus (AWAITING_SCHOOL)', () => {
        it('accepts AWAITING_SCHOOL across constants, validators, formatters, and service requests while rejecting obsolete WAITING_ON_SCHOOL', async () => {
            expect(PROPOSED_SUPPORT_TICKET_STATUSES).toEqual([
                'OPEN',
                'IN_PROGRESS',
                'AWAITING_SCHOOL',
                'RESOLVED',
                'CLOSED',
            ]);
            expect(PROPOSED_SUPPORT_TICKET_STATUSES).not.toContain('WAITING_ON_SCHOOL');
            expect(isProposedSupportTicketStatus('AWAITING_SCHOOL')).toBe(true);
            expect(isProposedSupportTicketStatus('WAITING_ON_SCHOOL')).toBe(false);
            expect(formatSupportTicketStatus('AWAITING_SCHOOL')).toBe('Awaiting School');

            const capturedParams: unknown[] = [];
            let mode: 'canonical' | 'obsolete' = 'canonical';

            const boundary = installApiTestBoundary((req, config) => {
                capturedParams.push(config.params);
                const statusValue = mode === 'canonical' ? 'AWAITING_SCHOOL' : 'WAITING_ON_SCHOOL';
                if (
                    req.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKETS ||
                    req.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKET_STATUS('ticket-1')
                ) {
                    const ticketPayload = {
                        id: 'ticket-1',
                        referenceNumber: 'SUP-001',
                        tenantId: TEST_TENANT_ALPHA,
                        subject: 'Domain setup question',
                        category: 'DOMAIN_DNS',
                        priority: 'MEDIUM',
                        status: statusValue,
                        createdAt: '2026-12-23T00:00:00.000Z',
                        updatedAt: '2026-12-23T00:05:00.000Z',
                    };
                    if (req.method === 'GET') {
                        return {
                            status: 200,
                            data: {
                                items: [ticketPayload],
                                pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
                            },
                        };
                    }
                    return { status: 200, data: { ticket: ticketPayload } };
                }
                return { status: 404 };
            });
            restoreApi = boundary.restore;

            const listed = await listSupportTickets({ status: 'AWAITING_SCHOOL' });
            expect(listed.items[0]?.status).toBe('AWAITING_SCHOOL');
            expect(capturedParams[0]).toMatchObject({ status: 'AWAITING_SCHOOL' });

            const updated = await updateSupportTicketStatus({
                ticketId: 'ticket-1',
                status: 'AWAITING_SCHOOL',
            });
            expect(updated.ticket.status).toBe('AWAITING_SCHOOL');

            await expect(
                listSupportTickets({ status: 'WAITING_ON_SCHOOL' as never })
            ).rejects.toMatchObject({ statusCode: 400 });
            await expect(
                updateSupportTicketStatus({
                    ticketId: 'ticket-1',
                    status: 'WAITING_ON_SCHOOL' as never,
                })
            ).rejects.toMatchObject({ statusCode: 400 });

            mode = 'obsolete';
            await expect(listSupportTickets({ page: 1 })).rejects.toMatchObject({
                statusCode: 502,
            });
        });
    });

    describe('C2 — SupportMessageAuthorType (SCHOOL_STAFF)', () => {
        it('accepts SCHOOL_STAFF and rejects obsolete SCHOOL_USER in validators and message parsing', async () => {
            expect(SUPPORT_MESSAGE_AUTHOR_TYPES).toEqual([
                'PLATFORM_ADMIN',
                'SCHOOL_STAFF',
                'SYSTEM',
            ]);
            expect(SUPPORT_MESSAGE_AUTHOR_TYPES).not.toContain('SCHOOL_USER');
            expect(isSupportMessageAuthorType('SCHOOL_STAFF')).toBe(true);
            expect(isSupportMessageAuthorType('PLATFORM_ADMIN')).toBe(true);
            expect(isSupportMessageAuthorType('SYSTEM')).toBe(true);
            expect(isSupportMessageAuthorType('SCHOOL_USER')).toBe(false);
            expect(formatSupportMessageAuthorType('SCHOOL_STAFF')).toBe('School Staff');

            let authorTypeMode: 'SCHOOL_STAFF' | 'SCHOOL_USER' = 'SCHOOL_STAFF';

            const boundary = installApiTestBoundary((req) => {
                if (req.url === API_ENDPOINTS.PLATFORM_SUPPORT.TICKET_BY_ID('ticket-2')) {
                    return {
                        status: 200,
                        data: {
                            ticket: {
                                id: 'ticket-2',
                                referenceNumber: 'SUP-002',
                                tenantId: TEST_TENANT_ALPHA,
                                subject: 'Login assistance',
                                category: 'ACCESS_ACCOUNT',
                                priority: 'HIGH',
                                status: 'OPEN',
                                createdAt: '2026-12-23T00:00:00.000Z',
                                updatedAt: '2026-12-23T00:10:00.000Z',
                                messages: [
                                    {
                                        id: 'msg-1',
                                        ticketId: 'ticket-2',
                                        authorType: authorTypeMode,
                                        authorName: 'Abebe Bekele',
                                        body: 'Primary admin needs reset guidance.',
                                        createdAt: '2026-12-23T00:08:00.000Z',
                                    },
                                ],
                            },
                        },
                    };
                }
                return { status: 404 };
            });
            restoreApi = boundary.restore;

            const detail = await getSupportTicketById('ticket-2');
            expect(detail.ticket.messages?.[0]?.authorType).toBe('SCHOOL_STAFF');

            authorTypeMode = 'SCHOOL_USER';
            await expect(getSupportTicketById('ticket-2')).rejects.toMatchObject({
                statusCode: 502,
            });
        });
    });

    describe('C3 — SchoolOnboardingStatus (5 DB states <-> 5 frontend states)', () => {
        const expectedPairs: ReadonlyArray<
            readonly [DatabaseOnboardingStatus, ProposedOnboardingStatus]
        > = [
            ['NOT_STARTED', 'NOT_STARTED'],
            ['INVITE_PENDING', 'AWAITING_ACTIVATION'],
            ['IN_PROGRESS', 'IN_PROGRESS'],
            ['READY', 'READY_FOR_LAUNCH'],
            ['LAUNCHED', 'LAUNCHED'],
        ];

        it('represents and round-trips all five database and frontend onboarding states without dropping any state', () => {
            expect(DATABASE_ONBOARDING_STATUSES).toEqual([
                'NOT_STARTED',
                'INVITE_PENDING',
                'IN_PROGRESS',
                'READY',
                'LAUNCHED',
            ]);
            expect(PROPOSED_ONBOARDING_STATUSES).toEqual([
                'NOT_STARTED',
                'IN_PROGRESS',
                'AWAITING_ACTIVATION',
                'READY_FOR_LAUNCH',
                'LAUNCHED',
            ]);

            for (const [dbStatus, frontendStatus] of expectedPairs) {
                expect(isDatabaseOnboardingStatus(dbStatus)).toBe(true);
                expect(isProposedOnboardingStatus(frontendStatus)).toBe(true);
                expect(DATABASE_TO_FRONTEND_ONBOARDING_STATUS[dbStatus]).toBe(frontendStatus);
                expect(FRONTEND_TO_DATABASE_ONBOARDING_STATUS[frontendStatus]).toBe(dbStatus);
                expect(mapDatabaseOnboardingStatusToFrontend(dbStatus)).toBe(frontendStatus);
                expect(serializeFrontendOnboardingStatusToDatabase(frontendStatus)).toBe(dbStatus);
                expect(formatOnboardingStatusLabel(frontendStatus)).toBeTruthy();
            }

            expect(isDatabaseOnboardingStatus('AWAITING_ACTIVATION')).toBe(false);
            expect(isDatabaseOnboardingStatus('READY_FOR_LAUNCH')).toBe(false);
            expect(isProposedOnboardingStatus('INVITE_PENDING')).toBe(false);
            expect(isProposedOnboardingStatus('READY')).toBe(false);
        });

        it('maps canonical database payloads to frontend states, serializes filters back to canonical DB states, and rejects invalid or presentation-only wire statuses', async () => {
            let serverStatus: string = 'INVITE_PENDING';
            const recordedQueryParams: Array<Record<string, unknown> | undefined> = [];

            const boundary = installApiTestBoundary((req, config) => {
                if (req.url === API_ENDPOINTS.ONBOARDING.BASE) {
                    recordedQueryParams.push(config.params as Record<string, unknown> | undefined);
                    return {
                        status: 200,
                        data: {
                            items: expectedPairs.map(([dbStatus], index) => ({
                                tenant: {
                                    id: `tenant-${index}`,
                                    name: `School ${index}`,
                                    slug: `school-${index}`,
                                    status: 'ACTIVE',
                                },
                                onboardingStatus: dbStatus,
                                currentStage: 'PRIMARY_ADMIN_INVITATION',
                                isReadyToLaunch: dbStatus === 'READY' || dbStatus === 'LAUNCHED',
                                progress: {
                                    stages: [{ stage: 'SCHOOL_PROVISIONED', status: 'COMPLETED' }],
                                },
                            })),
                            pagination: { page: 1, limit: 20, total: 5, totalPages: 1 },
                        },
                    };
                }

                if (req.url === API_ENDPOINTS.ONBOARDING.BY_TENANT_ID(TEST_TENANT_ALPHA)) {
                    return {
                        status: 200,
                        data: {
                            record: {
                                tenant: {
                                    id: TEST_TENANT_ALPHA,
                                    name: 'Alpha School',
                                    slug: 'alpha-school',
                                    status: 'ACTIVE',
                                },
                                onboardingStatus: serverStatus,
                                currentStage: 'READY_FOR_LAUNCH',
                                isReadyToLaunch: serverStatus === 'READY' || serverStatus === 'LAUNCHED',
                                progress: {
                                    stages: [{ stage: 'SCHOOL_PROVISIONED', status: 'COMPLETED' }],
                                },
                            },
                        },
                    };
                }

                return { status: 404 };
            });
            restoreApi = boundary.restore;

            const listed = await listOnboardingRecords({
                onboardingStatus: 'AWAITING_ACTIVATION',
            });
            expect(recordedQueryParams[0]?.onboardingStatus).toBe('INVITE_PENDING');
            expect(listed.items.map((item) => item.onboardingStatus)).toEqual([
                'NOT_STARTED',
                'AWAITING_ACTIVATION',
                'IN_PROGRESS',
                'READY_FOR_LAUNCH',
                'LAUNCHED',
            ]);

            await listOnboardingRecords({ onboardingStatus: 'READY_FOR_LAUNCH' });
            expect(recordedQueryParams[1]?.onboardingStatus).toBe('READY');

            await listOnboardingRecords({ onboardingStatus: 'LAUNCHED' });
            expect(recordedQueryParams[2]?.onboardingStatus).toBe('LAUNCHED');

            serverStatus = 'READY';
            const readyDetail = await getOnboardingByTenantId(TEST_TENANT_ALPHA);
            expect(readyDetail.record.onboardingStatus).toBe('READY_FOR_LAUNCH');

            serverStatus = 'LAUNCHED';
            const launchedDetail = await getOnboardingByTenantId(TEST_TENANT_ALPHA);
            expect(launchedDetail.record.onboardingStatus).toBe('LAUNCHED');

            serverStatus = 'AWAITING_ACTIVATION';
            await expect(getOnboardingByTenantId(TEST_TENANT_ALPHA)).rejects.toMatchObject({
                statusCode: 502,
            });

            serverStatus = 'UNKNOWN_STATUS';
            await expect(getOnboardingByTenantId(TEST_TENANT_ALPHA)).rejects.toMatchObject({
                statusCode: 502,
            });

            await expect(
                listOnboardingRecords({ onboardingStatus: 'INVITE_PENDING' as never })
            ).rejects.toMatchObject({ statusCode: 400 });
        });
    });

    describe('C4 — StudentRegistrationSource (ADMIN_CREATED | PUBLIC_SELF_REGISTRATION | INVITATION)', () => {
        it('accepts all three canonical registration sources without collapsing and rejects invalid or legacy values', () => {
            expect(STUDENT_REGISTRATION_SOURCES).toEqual([
                'ADMIN_CREATED',
                'PUBLIC_SELF_REGISTRATION',
                'INVITATION',
            ]);

            for (const source of STUDENT_REGISTRATION_SOURCES) {
                expect(isStudentRegistrationSource(source)).toBe(true);
                expect(isPortalStudentRegistrationSource(source)).toBe(true);
                expect(parseStudentRegistrationSource(source)).toBe(source);
                expect(formatStudentSourceLabel(source)).not.toBe(source);
            }

            expect(parseStudentRegistrationSource(undefined)).toBeUndefined();
            expect(parseStudentRegistrationSource(null)).toBeUndefined();

            for (const invalid of [
                'SELF_REGISTRATION',
                'ADMIN_ACTIVATION',
                'UNKNOWN',
                '',
                123,
            ]) {
                expect(isStudentRegistrationSource(invalid)).toBe(false);
                expect(isPortalStudentRegistrationSource(invalid)).toBe(false);
                expect(() => parseStudentRegistrationSource(invalid)).toThrow(ApiError);
            }
        });

        it('preserves distinct sources across student-management and student-portal services without inferring from role or status', async () => {
            const adminActor = buildTestSchoolUser('SCHOOL_ADMIN', {
                permissions: ['students.read', 'students.create', 'students.approve'],
            });
            const studentActor = buildTestSchoolUser('STUDENT', {
                id: 'stu-inv',
                status: 'ACTIVE',
            });

            let createReturnSource: StudentRegistrationSource | 'INVITATION' = 'ADMIN_CREATED';
            let directoryOverrideSource: string | null = null;

            const boundary = installApiTestBoundary((req) => {
                if (req.url === API_ENDPOINTS.SCHOOL_STUDENTS.BASE && req.method === 'GET') {
                    return {
                        status: 200,
                        data: {
                            items: [
                                {
                                    id: 'stu-adm',
                                    tenantId: TEST_TENANT_ALPHA,
                                    email: 'adm@school.test',
                                    firstName: 'A',
                                    lastName: 'AdminCreated',
                                    roles: ['STUDENT'],
                                    status: 'ACTIVE',
                                    registrationSource: directoryOverrideSource ?? 'ADMIN_CREATED',
                                    createdAt: '2026-12-20T00:00:00.000Z',
                                    activatedAt: '2026-12-20T01:00:00.000Z',
                                },
                                {
                                    id: 'stu-self',
                                    tenantId: TEST_TENANT_ALPHA,
                                    email: 'self@school.test',
                                    firstName: 'B',
                                    lastName: 'SelfReg',
                                    roles: ['STUDENT'],
                                    status: 'PENDING_APPROVAL',
                                    registrationSource: 'PUBLIC_SELF_REGISTRATION',
                                    createdAt: '2026-12-20T00:00:00.000Z',
                                    activatedAt: null,
                                },
                                {
                                    id: 'stu-inv',
                                    tenantId: TEST_TENANT_ALPHA,
                                    email: 'inv@school.test',
                                    firstName: 'C',
                                    lastName: 'Invited',
                                    roles: ['STUDENT'],
                                    status: 'ACTIVE',
                                    registrationSource: 'INVITATION',
                                    createdAt: '2026-12-20T00:00:00.000Z',
                                    activatedAt: '2026-12-20T02:00:00.000Z',
                                },
                                {
                                    id: 'stu-omitted',
                                    tenantId: TEST_TENANT_ALPHA,
                                    email: 'omitted@school.test',
                                    firstName: 'D',
                                    lastName: 'NoInference',
                                    roles: ['STUDENT'],
                                    status: 'ACTIVE',
                                    registrationSource: null,
                                    createdAt: '2026-12-20T00:00:00.000Z',
                                    activatedAt: '2026-12-20T03:00:00.000Z',
                                },
                            ],
                            pagination: { page: 1, limit: 20, total: 4, totalPages: 1 },
                        },
                    };
                }

                if (req.url === API_ENDPOINTS.SCHOOL_STUDENTS.BY_ID('stu-inv')) {
                    return {
                        status: 200,
                        data: {
                            student: {
                                id: 'stu-inv',
                                tenantId: TEST_TENANT_ALPHA,
                                email: 'inv@school.test',
                                firstName: 'C',
                                lastName: 'Invited',
                                roles: ['STUDENT'],
                                status: 'ACTIVE',
                                registrationSource: 'INVITATION',
                                createdAt: '2026-12-20T00:00:00.000Z',
                                activatedAt: '2026-12-20T02:00:00.000Z',
                            },
                        },
                    };
                }

                if (req.url === API_ENDPOINTS.SCHOOL_STUDENTS.BASE && req.method === 'POST') {
                    return {
                        status: 201,
                        data: {
                            student: {
                                id: 'stu-new',
                                tenantId: TEST_TENANT_ALPHA,
                                email: 'new@school.test',
                                firstName: 'New',
                                lastName: 'Student',
                                roles: ['STUDENT'],
                                status: 'PENDING_ACTIVATION',
                                registrationSource: createReturnSource,
                                createdAt: '2026-12-23T00:00:00.000Z',
                                activatedAt: null,
                            },
                        },
                    };
                }

                if (req.url === API_ENDPOINTS.STUDENT.PROFILE) {
                    return {
                        status: 200,
                        data: {
                            profile: {
                                id: 'stu-inv',
                                tenantId: TEST_TENANT_ALPHA,
                                firstName: 'C',
                                lastName: 'Invited',
                                email: 'inv@school.test',
                                status: 'ACTIVE',
                                registrationSource: 'INVITATION',
                            },
                        },
                    };
                }

                return { status: 404 };
            });
            restoreApi = boundary.restore;

            const list = await listStudents({ page: 1, limit: 20 }, TEST_TENANT_ALPHA, adminActor);
            expect(list.items.map((item) => item.registrationSource)).toEqual([
                'ADMIN_CREATED',
                'PUBLIC_SELF_REGISTRATION',
                'INVITATION',
                undefined,
            ]);

            const detail = await getStudentById('stu-inv', TEST_TENANT_ALPHA, adminActor);
            expect(detail.registrationSource).toBe('INVITATION');

            const selfProfile = await getMyStudentProfile(TEST_TENANT_ALPHA, studentActor);
            expect(selfProfile.registrationSource).toBe('INVITATION');

            const created = await createStudent(
                {
                    firstName: 'New',
                    lastName: 'Student',
                    email: 'new@school.test',
                    onboardingMode: 'ACTIVATION_LINK',
                },
                TEST_TENANT_ALPHA,
                adminActor
            );
            expect(created.student.registrationSource).toBe('ADMIN_CREATED');

            createReturnSource = 'INVITATION';
            await expect(
                createStudent(
                    {
                        firstName: 'New',
                        lastName: 'Student',
                        email: 'new@school.test',
                        onboardingMode: 'ACTIVATION_LINK',
                    },
                    TEST_TENANT_ALPHA,
                    adminActor
                )
            ).rejects.toMatchObject({ statusCode: 502 });

            directoryOverrideSource = 'ADMIN_ACTIVATION';
            await expect(
                listStudents({ page: 1, limit: 20 }, TEST_TENANT_ALPHA, adminActor)
            ).rejects.toMatchObject({ statusCode: 502 });

            expect(
                evaluateRegistrationDecisionEligibility(
                    {
                        status: 'PENDING_APPROVAL',
                        roles: ['STUDENT'],
                        registrationSource: 'INVITATION',
                    },
                    true
                ).allowed
            ).toBe(false);

            expect(
                evaluateStudentStatusToggleEligibility(
                    {
                        id: 'stu-inv',
                        status: 'SUSPENDED',
                        roles: ['STUDENT'],
                        registrationSource: 'INVITATION',
                        activatedAt: null,
                    },
                    adminActor.id,
                    true
                ).allowed
            ).toBe(false);
        });
    });
});
