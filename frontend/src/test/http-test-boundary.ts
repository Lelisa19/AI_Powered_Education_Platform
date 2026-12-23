import { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { apiClient } from '../services/api/api-client';
import { ALL_PLATFORM_PERMISSIONS, PERMISSIONS } from '../constants/permissions';
import type { PlatformAuthenticatedUser, SchoolAuthenticatedUser, SchoolRole } from '../types/auth';
import type { StudentAccountStatus } from '../modules/students/types/student-management.types';

export interface CapturedHttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  data: unknown;
}

export interface MockHttpReply {
  status: number;
  data?: unknown;
  networkError?: boolean;
  networkMessage?: string;
  delayMs?: number;
}

export type MockHttpHandler = (
  req: CapturedHttpRequest,
  config: InternalAxiosRequestConfig
) => MockHttpReply | Promise<MockHttpReply>;

interface GlobalWithJsdom {
  jsdom?: {
    reconfigure: (options: { url: string }) => void;
  };
}

export const DEFAULT_TEST_ORIGIN_URL = 'http://localhost:3000/';

export function configureTestUrl(url: string): void {
  const jsdomInstance = (globalThis as GlobalWithJsdom).jsdom;
  if (!jsdomInstance) {
    throw new Error('Vitest jsdom instance is unavailable for URL reconfiguration.');
  }
  jsdomInstance.reconfigure({ url });
}

export function resetTestUrl(): void {
  const jsdomInstance = (globalThis as GlobalWithJsdom).jsdom;
  jsdomInstance?.reconfigure({ url: DEFAULT_TEST_ORIGIN_URL });
}

function normalizeCapturedHeaders(headers: unknown): Record<string, string> {
  if (!headers || typeof headers !== 'object') {
    return {};
  }
  const normalized: Record<string, string> = {};
  const record = headers as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'string') {
      normalized[key] = value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      normalized[key] = String(value);
    }
  }
  return normalized;
}

function parseCapturedBody(rawData: unknown): unknown {
  if (typeof rawData === 'string') {
    try {
      return JSON.parse(rawData) as unknown;
    } catch {
      return rawData;
    }
  }
  return rawData;
}

/**
 * Installs a request-capturing Axios transport adapter on `apiClient` without
 * bypassing `applyCommonApiInterceptors` (`X-Requested-Tenant-Domain` injection
 * and `normalizeApiError` response handling remain active).
 */
export function installApiTestBoundary(handler: MockHttpHandler): {
  requests: CapturedHttpRequest[];
  restore: () => void;
} {
  const previousAdapter = apiClient.defaults.adapter;
  const requests: CapturedHttpRequest[] = [];

  const testAdapter: AxiosAdapter = async (config) => {
    const method = (config.method || 'GET').toUpperCase();
    const url = config.url || '';
    const captured: CapturedHttpRequest = {
      method,
      url,
      headers: normalizeCapturedHeaders(config.headers),
      data: parseCapturedBody(config.data),
    };
    requests.push(captured);

    const reply = await handler(captured, config);
    if (reply.delayMs && reply.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, reply.delayMs));
    }

    if (reply.networkError) {
      throw new AxiosError(
        reply.networkMessage || 'Simulated network failure',
        'ERR_NETWORK',
        config,
        {}
      );
    }

    const response: AxiosResponse = {
      data: reply.data,
      status: reply.status,
      statusText: reply.status >= 400 ? 'Error' : 'OK',
      headers: {},
      config,
    };

    if (reply.status >= 400) {
      throw new AxiosError(
        `Request failed with status ${reply.status}`,
        'ERR_BAD_RESPONSE',
        config,
        {},
        response
      );
    }

    return response;
  };

  apiClient.defaults.adapter = testAdapter;

  return {
    requests,
    restore: () => {
      apiClient.defaults.adapter = previousAdapter;
    },
  };
}

export const TEST_TENANT_ALPHA = 'tenant-alpha-test';
export const TEST_TENANT_BETA = 'tenant-beta-test';

export function buildTestPlatformAdminUser(
  overrides: Partial<PlatformAuthenticatedUser> = {}
): PlatformAuthenticatedUser {
  return {
    id: 'test-platform-admin-1',
    email: 'platform.tester@example.test',
    firstName: 'Platform',
    lastName: 'Tester',
    accountType: 'PLATFORM',
    tenantId: null,
    roles: ['PLATFORM_ADMIN'],
    isSuperAdmin: true,
    permissions: [...ALL_PLATFORM_PERMISSIONS],
    ...overrides,
  };
}

export function buildTestSchoolUser(
  role: SchoolRole,
  overrides: Partial<SchoolAuthenticatedUser> = {}
): SchoolAuthenticatedUser {
  const defaultPermissionsByRole: Record<SchoolRole, string[]> = {
    SCHOOL_ADMIN: [
      PERMISSIONS.SCHOOL_PROFILE.READ,
      PERMISSIONS.TEACHERS.READ,
      PERMISSIONS.STUDENTS.READ,
      PERMISSIONS.REPORTS.READ,
      PERMISSIONS.PAYMENTS.READ,
    ],
    SCHOOL_ACCOUNTANT: [
      PERMISSIONS.PAYMENTS.READ,
      PERMISSIONS.PAYMENTS.VERIFY,
      PERMISSIONS.STUDENTS.READ,
      PERMISSIONS.REPORTS.READ,
    ],
    TEACHER: [
      PERMISSIONS.COURSES.READ,
      PERMISSIONS.ASSIGNMENTS.READ,
      PERMISSIONS.ATTENDANCE.READ,
      PERMISSIONS.ASSESSMENTS.READ,
      PERMISSIONS.ANNOUNCEMENTS.READ,
    ],
    STUDENT: [],
  };

  const statusField: { status?: StudentAccountStatus } =
    role === 'STUDENT' ? { status: 'ACTIVE' } : {};

  return {
    id: `test-${role.toLowerCase()}-1`,
    email: `${role.toLowerCase()}.tester@example.test`,
    firstName: role,
    lastName: 'Tester',
    accountType: 'SCHOOL',
    tenantId: TEST_TENANT_ALPHA,
    roles: [role],
    permissions: defaultPermissionsByRole[role],
    ...statusField,
    ...overrides,
  };
}
