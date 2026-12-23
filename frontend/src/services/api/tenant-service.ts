// frontend/src/services/api/tenant-service.ts
import { matchesConfiguredDevSchoolDomain } from '../../config/app-config';
import type { SchoolBranding } from '../../types/school.types';

export interface VerifyDomainResponse {
    isValid: boolean;
    tenantId?: string;
    schoolName?: string | null;
    schoolLogoUrl?: string | null;
    schoolFaviconUrl?: string | null;
    branding?: SchoolBranding | null;
    allowsPublicRegistration?: boolean; // NEW: Required backend contract addition
    allowPendingStudentPortalAccess?: boolean;
}

export const DEV_SCHOOL_TENANT_ID = 'dev-school-tenant-001';

export const verifyDomain = async (hostname: string): Promise<VerifyDomainResponse> => {
    if (!hostname || typeof hostname !== 'string') {
        throw new Error("Hostname is required for domain verification.");
    }

    // Strictly development-only resolution for the configured School Admin development domain
    if (import.meta.env.DEV && matchesConfiguredDevSchoolDomain(hostname)) {
        return {
            isValid: true,
            tenantId: DEV_SCHOOL_TENANT_ID,
            schoolName: 'Greenwood Academy (Dev)',
            allowsPublicRegistration: false,
            allowPendingStudentPortalAccess: false,
        };
    }

    // Note: Endpoint not implemented yet.
    throw new Error("Backend domain verification endpoint is not implemented yet.");
};
