/**
 * Shared tenant-identity normalization used across authentication, theming,
 * authorization, and owner-scoped hooks.
 *
 * Tenant identifiers originate from URL/domain resolution, authenticated
 * profiles, and API payloads and may carry surrounding whitespace. Comparisons
 * must always be performed on the normalized (trimmed) value and must fail
 * closed for blank identifiers so that an empty/"no tenant" context never
 * compares equal to a real tenant.
 */
export function normalizeTenantId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

export function isNonBlankTenantId(value: unknown): value is string {
    return normalizeTenantId(value) !== '';
}

/**
 * Normalized tenant comparison. Returns `false` when either identifier is blank
 * so that "no tenant" contexts never compare equal to a real tenant.
 */
export function areTenantIdentitiesEqual(a: unknown, b: unknown): boolean {
    const normalizedA = normalizeTenantId(a);
    const normalizedB = normalizeTenantId(b);
    return normalizedA !== '' && normalizedB !== '' && normalizedA === normalizedB;
}
