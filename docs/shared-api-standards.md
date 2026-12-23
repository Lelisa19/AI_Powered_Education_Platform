# Shared API Standards Specification

**Document ID**: `Step-8.6B / Doc-1`  
**Purpose**: Define the authoritative, cross-role REST API protocol, transport, envelope, error, pagination, temporal, monetary, concurrency, idempotency, and file-handling standards for the multi-tenant AI-Powered Educational Management & Learning Platform prior to backend and Prisma implementation.  
**Scope**: All REST API interactions consumed by the React/TypeScript frontend (`PLATFORM_ADMIN`, `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, `STUDENT`, and public unauthenticated school registration/invitation/website routes) and served by the planned Node.js/Express/TypeScript/PostgreSQL/Prisma backend.  
**Revision Status**: Draft for Step 8.6B Architectural Review (`2026-12-19`). Backend implementation stubs remain empty (`0` bytes).

---

## 1. Source Files Inspected

- `frontend/src/config/env.ts`
- `frontend/src/config/app-config.ts`
- `frontend/src/services/api/api-client.ts`
- `frontend/src/services/api/api-error.ts`
- `frontend/src/services/api/api-endpoints.ts`
- `frontend/src/services/api/upload-client.ts`
- `frontend/src/services/api/tenant-service.ts`
- `frontend/src/services/auth-service.ts`
- `frontend/src/types/api.types.ts`
- `frontend/src/types/auth.ts`
- `frontend/src/types/tenant.types.ts`
- `frontend/src/types/school.types.ts`
- `frontend/src/constants/permissions.ts`
- `frontend/src/utils/tenant-identity.ts`
- `frontend/src/modules/accountants/schemas/accountant-schema.ts`
- `frontend/src/modules/accountants/services/accountant-service.ts`
- `frontend/src/modules/student-portal/schemas/student-portal-schema.ts`
- `frontend/src/modules/student-portal/services/student-portal-service.ts`
- `frontend/src/modules/teachers/schemas/teacher-portal-schema.ts`
- `frontend/src/modules/teachers/services/teacher-portal-service.ts`
- `README.md`

---

## 2. Approved Decisions & Unresolved Assumptions Incorporated

| Area | Status | Rule Applied in This Document |
| :--- | :--- | :--- |
| **A. Offering Identity** | Approved & Locked | Canonical `offeringId` across LMS coursework, attendance, assessments, announcements, and student courses; `teacherAssignmentId` is instructor-assignment metadata only. |
| **B. Finance Minor Units** | Approved & Locked | Integer minor units (`*Minor`) + explicit ISO-4217 `currency` code; zero floating-point major amounts in API payloads; PostgreSQL `BIGINT` strategy defined; overpayment/advance credit preserved as unresolved. |
| **C. Payment Permission Split** | Approved & Locked | `payments.create` independent from `payments.read`; dedicated minimal student/fee lookup for create-authorized cashiers. |
| **D. Pagination Envelope** | Approved & Locked | `{ items: T[], pagination: { page, limit, total, totalPages } }` only (`totalPages = 1` when `total === 0`); no competing `data` list wrapper. |
| **E. Server-Derived Tenant & RLS** | Approved & Locked | `X-Requested-Tenant-Domain` is an untrusted routing hint; server resolves & enforces tenant identity + PostgreSQL `ENABLE`/`FORCE ROW LEVEL SECURITY`. |
| **F. Period & Enrollment Lifecycles** | Approved & Locked | `PLANNED` permits LMS drafts only; `ACTIVE` required for publishing, attendance, and student submissions; completed student enrollments retain read-only historical learning access. |
| **Auth Transport** | **Unresolved** | Frontend sends JSON requests via Axios with no client `Authorization` token attachment (implying `HttpOnly` session cookies or proxy-injected auth), and `README.md` marks auth transport `"To be finalized during implementation"`. |
| **Overpayment / Future Currencies** | **Unresolved** | Existing schemas reject overpayments and hardcode exponent `2` (`ETB`); multi-currency exponents (`0`/`3` decimals) and advance credit remain unresolved product decisions. |

---

## 3. URL, Base Path & Versioning Conventions

### 3.1 Existing Baseline vs. Canonical Target
- **Existing Frontend Baseline**: `env.API_BASE_URL` defaults to `http://localhost:5000/api` (`frontend/src/config/env.ts`). Route constants in `frontend/src/services/api/api-endpoints.ts` use unversioned prefixes directly under `/api`:
  - `/auth/*`, `/public/*`, `/tenants/*`, `/domains/*`, `/onboarding/*`
  - `/platform/*` (`PLATFORM_ADMIN`)
  - `/school/*` (`SCHOOL_ADMIN` tenant management)
  - `/academic/*` (academic calendar, classes, sections, programs, courses, offerings, instructor assignments)
  - `/finance/*` (accountant & school admin read-only oversight)
  - `/teacher/*` & `/lms/*` (instructor teaching & LMS operations)
  - `/student/*` (self-scoped student portal)
  - `/notifications/*` (reserved school notifications)
- **Canonical Versioning Strategy**:
  1. Treat current `/api/*` as **Contract v1**. When breaking changes are introduced post-v1 launch, support explicit URI versioning via `/api/v2/*` (configured via `VITE_API_BASE_URL`) or explicit `X-API-Version` deprecation headers without breaking in-flight v1 clients.
  2. Do **not** mix `/api/v1` and `/api` inconsistently within v1 unless `VITE_API_BASE_URL` points to `.../api/v1`. Every path in `cross-role-endpoint-contracts.md` uses the path relative to `API_BASE_URL` (e.g., `/finance/payments`).

### 3.2 Resource Naming & Parameter Conventions
- Plural kebab-case nouns for resource collections: `/academic-years`, `/fee-assignments`, `/audit-logs`, `/program-change-requests`.
- Action sub-resources for explicit state transitions requiring audit reasons or complex validation: `/status`, `/verification`, `/publish`, `/archive`, `/publish-results`, `/section-transfer`, `/decision`, `/resend`, `/revoke`.
- Path parameters must be URL-encoded (`encodeURIComponent`) and validated server-side as non-blank canonical identifiers (UUID strings preferred) before hitting database queries. Invalid path ID formats return `400` or `404` fail-closed.

---

## 4. HTTP Method Conventions

| Method | Semantics | Rules |
| :--- | :--- | :--- |
| `GET` | Safe, idempotent read | Never mutates state; obeys query pagination/filtering; never trusts query `tenantId` for school-scoped authorization. |
| `POST` | Create resource or invoke non-idempotent state action | Used for entity creation (`201 Created` or `200 OK`), verification decisions, invites/resends/revokes, workflow approvals, and multipart receipt/brand uploads. Must support `Idempotency-Key` on payment & student submission creation. |
| `PUT` | Full replacement of resource or singleton config | Used for School Profile, Branding, Settings, Platform Settings, Website Draft, Academic entity edits, Course/Program edits, Program course reorder, Assessment Gradebook snapshot save, and Teacher Functional Permissions replacement. |
| `PATCH` | Partial update or targeted lifecycle transition | Used for status updates, coursework/assessment/announcement partial metadata edits, attendance corrections, and admin restriction updates. Immutable ownership fields (`tenantId`, `offeringId`, `studentId`) are rejected/ignored. |
| `DELETE` | Permanent deletion of eligible unreferenced/draft entities | Restricted to unused Academic entities, unused Catalog entities, Course-Program unlink, Teacher/Instructor unassignment, Draft assessments, and Draft announcements. Never deletes active financial, audit, attendance, or submitted student records. |

---

## 5. Request & Response Envelope Conventions

### 5.1 Canonical List Envelope (`PaginatedResponse<T>`)
Per Approved Decision D and `frontend/src/types/api.types.ts`:

```json
{
  "items": [
    { "id": "rec_01", "...": "..." }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 42,
    "totalPages": 3
  }
}
```

- **Prohibited Competing Envelopes**: Backend endpoints MUST NOT introduce a competing generic `{ data: T[], pagination }` wrapper, MUST NOT omit `pagination` on paginated endpoints, and MUST NOT return domain-specific aliases (`payments`, `records`, `assignments`, `balances`) without migrating clients or preserving exact `items` alignment.
- **Unpaginated Reference Lists**: Small bounded administrative lookups explicitly modeled without pagination (e.g., `GET /academic/academic-years`, `GET /lms/*/offerings` when unpaginated—or paginated if converted to bounded context) MUST still return an object envelope (`{ items: [...] }`) rather than bare JSON arrays unless explicitly documented for v1 compatibility.

### 5.2 Single-Resource & Mutation Envelopes
Existing frontend services unwrap primary named properties (e.g., `{ tenant }`, `{ payment, balanceSummary, message }`, `{ assignment, message }`, `{ enrollment, transfer, message }`) with fallback to root object or `{ data }` during transition. New v1 backend responses MUST consistently return:

```json
{
  "payment": { "id": "pay_01", "...": "..." },
  "balanceSummary": { "...": "..." },
  "message": "Payment recorded with status PENDING_VERIFICATION."
}
```

- Avoid wrapping single objects in generic `{ data: { ... } }` envelopes on new/implemented controllers; use explicit resource property names matching the endpoint contract (`message?: string` optional for UX toast/banner context).

---

## 6. Error & Validation Error Contract (`ApiErrorDTO`)

Inspecting `frontend/src/services/api/api-error.ts` confirms the frontend expects HTTP error bodies (`4xx`/`5xx`) with:

- `message: string` (required non-empty human-readable message; fallback `error?: string` checked by parser).
- `errors?: Record<string, string[]>` (preferred; `validationErrors` also accepted by frontend parser).
- Recommended canonical `code: string` machine-readable error code for structured debugging and test assertions.

```json
{
  "code": "VALIDATION_ERROR",
  "message": "One or more fields failed validation.",
  "errors": {
    "amountMinor": ["Payment amount exceeds the student's outstanding balance."],
    "paymentDate": ["Enter a valid calendar date in YYYY-MM-DD format."]
  },
  "requestId": "req_01J...",
  "timestamp": "2026-12-19T14:00:00.000Z"
}
```

### Standard HTTP Status Semantics
| Status | Usage |
| :--- | :--- |
| `400 Bad Request` | Malformed JSON, missing/invalid path/query format, schema/field validation errors (`errors` map), malformed `Idempotency-Key`. |
| `401 Unauthorized` | Missing, expired, revoked, or malformed authentication session; cross-tenant login rejection where policy avoids tenant enumeration (or `403`). |
| `403 Forbidden` | Authenticated actor lacks role/permission, lacks offering membership / enrollment ownership, is non-`ACTIVE` Student/Staff, or attempts cross-tenant access / domain mismatch. |
| `404 Not Found` | Resource ID does not exist within the actor's RLS tenant scope (preferred over leaking cross-tenant existence). |
| `409 Conflict` | Lifecycle state violation (closed academic period, terminal enrollment, already verified payment, graded submission lock, duplicate slug/code/active grade enrollment, `Idempotency-Key` payload mismatch). |
| `413 Payload Too Large` | Uploaded file exceeds limit (`10 MB` receipt, `2 MB` logo, `512 KB` favicon). |
| `415 Unsupported Media Type` | Disallowed MIME type or magic-byte mismatch on multipart upload. |
| `422 Unprocessable Entity` | Business-rule rejection on syntactically valid payload (normalized into `ApiError` identically to `400`). |
| `500` / `503` | Unexpected failure or unavailable downstream service (must sanitize internal stack traces, SQL errors, connection strings, and storage paths). |

---

## 7. Authentication & Tenant Context Derivation

### 7.1 Authentication Expectations & Unresolved Transport
- **Confirmed Frontend Assumptions**:
  - `apiClient` (`axios.create`) uses `baseURL: env.API_BASE_URL`, `timeout: 15000`, `Content-Type: application/json`, and does **not** inject `Authorization: Bearer ...` headers or manage tokens in `localStorage`/`sessionStorage`.
  - Session lifecycle routes are `POST /auth/login`, `POST /auth/register`, `POST /auth/logout`, and `GET /auth/me`.
  - Frontend `logout()` clears local state even if `POST /auth/logout` fails remotely.
- **Unresolved Backend Transport Decision**: Whether backend authentication uses `HttpOnly; Secure; SameSite=Lax/Strict` session cookies (plus `withCredentials: true` and CSRF protection if cross-origin) OR JWT cookies/tokens remains **explicitly unresolved** (`README.md:110`, pending Step 8.6C / Auth ADR). Wait before choosing CSRF mechanics until cookie/origin topology is finalized.

### 7.2 Server-Derived Tenant Context
- `apiClient` and `uploadApiClient` attach `X-Requested-Tenant-Domain: window.location.hostname`.
- **Mandatory Backend Rule**:
  1. Treat `X-Requested-Tenant-Domain` strictly as an **untrusted routing hint**. Validate the incoming request host (or proxy-forwarded host within a trusted reverse-proxy boundary) against the verified `domains` table (`verificationStatus === 'VERIFIED'` AND `status === 'ACTIVE'`, plus `tenant.status === 'ACTIVE'` where applicable).
  2. Never accept `tenantId` from request body, query string, or client headers as authorization for `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, or `STUDENT` requests. Derive `tenantId` strictly from the verified session + domain resolution, reject mismatches (`403`), and bind PostgreSQL `SET LOCAL app.current_tenant_id` per transaction.
  3. Require `accountType === 'PLATFORM' && tenantId === null` for `PLATFORM_ADMIN` operations; audit any explicit `targetTenantId` action in `platform_audit_logs`.

---

## 8. Pagination, Sorting, Filtering & Search Standards

### 8.1 Parameter Validation & Metadata Rules
- Query parameters: `page` (integer `>= 1`, default `1`), `limit` (integer `>= 1`, default `15` or `20`, hard server cap `100` for user tables and `50`–`100` for bounded context endpoints). Reject non-integers or `< 1` with `400`.
- `totalPages = Math.max(1, Math.ceil(total / limit))`. Thus, when `total === 0`, `page: 1`, `total: 0`, and **`totalPages: 1`**.
- Counts (`total`) and rows (`items`) MUST be computed inside the **same** RLS transaction and permission/ownership predicate.
- **Deterministic Ordering**: Every paginated query MUST append a unique tie-breaker (`ORDER BY <sortColumn> <DIR>, id ASC`) so items never duplicate or shift across page fetches.

### 8.2 User-Facing Pagination vs. Bounded Authorization Context Retrieval
| Retrieval Mode | Consumer Endpoints | Strict Contract Behavior |
| :--- | :--- | :--- |
| **User-Facing Paginated List** | Directories, payment queues, submissions, attendance history, assessments, announcements, audit logs, support tickets | Server validates `page`, `limit`; if `page > totalPages` and `total > 0`, returns `{ items: [], pagination }` (never silent wrong page). Frontend renders pagination controls. |
| **Bounded Authorization Context Retrieval** | `/student/enrollments` & `/student/courses` (multi-page walk up to `10` pages x `limit 50` in `student-portal-service.ts`), `/lms/*/offerings`, school academic reference dropdowns | Backend MUST return exact `PaginationMeta` matching `page === requestedPage`, `limit <= requestedLimit`, consistent `limit`/`total`/`totalPages` across pages, zero duplicate IDs, and no empty intermediate pages (`page < totalPages && items.length === 0` forbidden). Frontend `collectBoundedContextPages` fails closed (`502`/`503`) on any violation. |

### 8.3 Search & Filtering
- Trim `search` strings; ignore empty whitespace searches; escape SQL `LIKE`/`ILIKE` wildcards (`%`, `_`, `\`) cleanly or use parameterized Prisma `contains` (`mode: 'insensitive'`).
- Whitelist `sortBy` and `sortOrder` (`asc` | `desc`) via Zod enums; reject invalid enum filters (`status`, `kind`, `category`, `scope`) with `400`.

---

## 9. Date, Time & Timezone Representation

Inspected across `teacher-portal.types.ts`, `student-portal.types.ts`, `accountant.types.ts`, `academic-structure.types.ts`, and `school-settings.types.ts`:
- **Timestamps (Instants)**: ISO-8601 UTC strings with `Z` or offset (e.g., `"2026-12-19T14:00:00.000Z"`), stored in PostgreSQL as `TIMESTAMPTZ` (e.g., `createdAt`, `updatedAt`, `submittedAt`, `publishedAt`, `dueAt`).
- **School Calendar Dates (Date-Only)**: Strict `YYYY-MM-DD` strings validated against real Gregorian calendar dates (never UTC-shifted midnights that jump days across timezones), stored in PostgreSQL as `DATE` (`academicYears.startDate`/`endDate`, `terms.startDate`/`endDate`, `payments.paymentDate`, `fees.dueDate`, `attendance.attendanceDate`, `assessments.scheduledDate`, `students.dateOfBirth`).
- **School Authoritative Clock & Timezone**: LMS attendance and assignment deadlines return `schoolTimezone` (IANA name from `SchoolSettings.general.timezone`, e.g., `'Africa/Addis_Ababa'`) and `schoolToday` (`YYYY-MM-DD`) computed strictly from server clock + school timezone, preventing client clock spoofing.

---

## 10. Monetary Representation & BIGINT Serialization Strategy

Per Approved Decision B:
- All persisted monetary columns use signed/unsigned integer minor units (`BIGINT` in PostgreSQL) paired with an uppercase 3-letter ISO-4217 `currency` code (`CHAR(3)`), with **zero** floating-point major values (`amount`, `totalAmount`, `outstandingBalance`) on API DTOs.
- **Canonical Field Naming**: Suffix all monetary integer fields with `Minor` (`amountMinor`, `totalAmountMinor`, `paidVerifiedMinor`, `totalAssignedFeesMinor`, `totalVerifiedPaymentsMinor`, `totalPendingPaymentsMinor`, `totalRejectedPaymentsMinor`, `outstandingBalanceMinor`, `totalCollectedVerifiedMinor`, `totalPendingVerificationMinor`, `totalOutstandingBalancesMinor`, `collectionsByMethodMinor`).
- **PostgreSQL `BIGINT` -> JSON Serialization Strategy**:
  1. JavaScript `number` safely represents integers up to `Number.MAX_SAFE_INTEGER` (`9,007,199,254,740,991` ≈ `90 trillion ETB` in santim).
  2. Existing frontend platform limits bound individual payment and fee validation to `FINANCE_LIMITS.AMOUNT_MAX = 10_000_000` (`1,000,000,000` minor units; `FINANCE_AMOUNT_MAX_MINOR` in `student-portal-schema.ts`).
  3. **Canonical Safe-Integer Contract for v1**: API DTOs serialize `*Minor` as JSON `number` **strictly guarded** by server and client `Number.isSafeInteger(val) && val >= 0 && val <= PLATFORM_FINANCE_AGGREGATE_MAX_MINOR` (recommended platform cap `<= Number.MAX_SAFE_INTEGER`, single transaction cap `1_000_000_000` minor units). If any future institutional aggregate risks exceeding `Number.MAX_SAFE_INTEGER`, a separate explicit `bigintDecimalString` (`*MinorStr?: string`) field migration via v2 is required rather than silent precision loss.
  4. **Multi-Currency Assumption (Unresolved Product Extension)**: Existing formatters scale by `100` (2 decimal places for `ETB`). Future support for `0`-decimal (`JPY`) or `3`-decimal (`KWD`) currencies requires an authoritative server currency-exponent table rather than dividing by `100`.
  5. **Overpayment & Advance Credit**: Unresolved unless existing rules apply — current frontend schemas reject `amountMinor > outstandingBalanceMinor` and `amountMinor > selectedFee.remainingMinor`. Backend v1 should match this strict rejection until an advance-credit ledger feature is specified.

---

## 11. Idempotency, Concurrency, Cancellation & Audit Metadata

### 11.1 Idempotency (`Idempotency-Key`)
- **Existing Student Submission Contract**: `submitPlainTextAssignment` (`student-portal-service.ts:3841-3939`) sends header `Idempotency-Key` (`8–128` characters, `[A-Za-z0-9._-]+`).
- **Required Target Standard**: Enforce `Idempotency-Key` on:
  - `POST /student/assignments/:assignmentId/submissions` (existing frontend support)
  - `POST /finance/payments` (resolves `PaymentCreationModal.tsx:1245` documented missing idempotency gap)
- Backend stores `(tenant_id, actor_user_id, endpoint, idempotency_key)` + request SHA-256 hash inside a PostgreSQL idempotency table:
  - Same key + identical hash -> return cached `200`/`201` response without re-executing side effects.
  - Same key + different request hash -> return `409 Conflict`.

### 11.2 Concurrency & Optimistic Locking
- Transactional DB locking (`SELECT ... FOR UPDATE` / serializable isolation) is mandatory for:
  - Payment creation & payment verification/rejection (preventing double-verification or concurrent over-payment).
  - Grade-based enrollment activation (`max 1 ACTIVE per academic year`) and Program Change Request decisions.
  - Attendance initial session creation (unique `(tenant_id, offering_id, attendance_date)` returning `409 Conflict` if already created by co-instructor).
- Recommend adding `version` / `updatedAt` preconditions (`If-Match` or expected version) on concurrent co-instructor gradebook/assessment/website edits to avoid silent lost updates.

### 11.3 Cancellation Behavior
- Read endpoints and safe idempotent `GET` lookups MUST accept and propagate request abort / client socket close (`req.on('close')` -> cancel/avoid committing partial work). Normalized Axios aborts (`ApiError` with `isCancellation === true`) are silently ignored by hook callers without displaying user error banners.

### 11.4 Standard Audit Metadata
- Sensitive mutations (`Academic`, `Enrollment`, `Staff`, `Teachers`, `Students`, `Payments`, `AssessmentGradeRevision`, `Attendance`, `Announcements`, `Settings`, `Website`, `PlatformAdmin`) persist server-derived `createdByUserId`, `updatedByUserId`, `createdAt`, `updatedAt`, and immutable revision/audit logs (`PlatformAuditLog`, `TeacherAssessmentGradeRevision`, `EnrollmentSectionTransferRecord`, `ProgramChangeRequestRecord`) using structured summaries `{ id, name, email }`. Never accept actor IDs or timestamps from client bodies.

---

## 12. File Uploads & Receipt Handling

- **Multipart Client**: `uploadFile` (`upload-client.ts`) uses `multipart/form-data` (`timeout: 60000`) with `X-Requested-Tenant-Domain`.
- **Upload Limits & Types**:
  - Payment Receipts (`POST /finance/payments/:paymentId/receipt`): max `10 MB`, strictly `image/jpeg`, `image/png`, `image/webp`, `application/pdf` (extension + magic-byte signature validation on server; filename sanitized).
  - School Branding Logo (`POST /school/branding/logo`): max `2 MB`, strictly safe raster image MIME types (`png`/`jpeg`/`webp`; reject inline `svg+xml` unless explicitly sanitized to prevent stored XSS).
  - School Branding Favicon (`POST /school/branding/favicon`): max `512 KB`, strictly safe icon/image types.
- **Receipt Retrieval Isolation (`GET /finance/payments/:paymentId/receipt`)**:
  - Never expose internal storage paths, S3/GCS bucket names, object keys, SAS signatures, or filesystem locations (`FORBIDDEN_RECEIPT_STORAGE_KEYS`: `storagePath`, `filePath`, `bucket`, `bucketName`, `objectKey`, etc.).
  - Return either `{ kind?: 'signed-url', url: 'https://...', mimeType, fileName, expiresAt }` (strictly short-lived HTTPS URL, disallowing HTML/JS/SVG executables) or direct authorized binary stream (`Content-Disposition: attachment` or `inline` scoped to safe MIME types, `X-Content-Type-Options: nosniff`).
- **CSV Exports**: `FinancialReports` CSV export generates RFC 4180 CSV client-side (gated by `reports.export`) with formula-injection prefix escaping (`=`, `+`, `-`, `@`, `\t`, `\r`); if future server-side CSV export endpoints are added, they MUST apply identical formula neutralization and `reports.export` permission enforcement.

---

## 13. API Compatibility & Evolution Rules

1. **Additive-First Changes within v1**: New optional response properties may be added non-breakingly; removing/renaming existing fields, switching unit scales (`amount` -> `amountMinor`), or swapping `teacherAssignmentId` -> `offeringId` requires synchronized frontend schema migration prior to live backend cutover (`Step 8.6C+`).
2. **Strict Response Parsing**: Frontend runtime parsers throw `502` on unexpected shapes, missing `tenantId`, forbidden secret/storage/admin fields, or contract mismatches. Backend responses MUST adhere strictly to documented field names, non-blank strings, and enum sets.
