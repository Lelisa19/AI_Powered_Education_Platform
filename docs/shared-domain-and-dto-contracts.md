# Shared Domain Relationships & Canonical DTO Contracts

**Document ID**: `Step-8.6B / Doc-2`  
**Purpose**: Define the canonical domain identity hierarchy, entity relationships, uniqueness invariants, and complete shared TypeScript Data Transfer Object (DTO) register spanning all five platform roles.  
**Scope**: Cross-role entities across Platform Administration, School Administration, Academic Management, Enrollment, Financial Accounting, Teacher LMS, and Student Portal.  
**Revision Status**: Step 8.6D Stage 1.3.1.3 Aligned Specification (`2026-12-25`). Distinguishes legacy frontend shapes from finalized backend-ready target DTOs incorporating `Decisions A–F`, `Step 8.6C` (`PROD-01`–`PROD-09`, `ARCH-01`–`ARCH-07`), and `Stage 1.2–1.3.1.3` (`schema.prisma` `55` Release 1 models, `C1`–`C4`, `E1`–`E3`); Stage 2 SQL migrations, PostgreSQL bootstrap, roles/grants, RLS policies, DB constraints/triggers, `SECURITY DEFINER` RPCs, and Express backend services remain unimplemented.

---

## 1. Source Files Inspected

- `frontend/src/types/auth.ts`
- `frontend/src/types/api.types.ts`
- `frontend/src/types/school.types.ts`
- `frontend/src/types/tenant.types.ts`
- `frontend/src/modules/tenants/types/tenant-management.types.ts`
- `frontend/src/modules/domains/types/domain-management.types.ts`
- `frontend/src/modules/onboarding/types/onboarding.types.ts`
- `frontend/src/modules/platform-admin/types/platform-admin.types.ts`
- `frontend/src/modules/platform-admin/types/platform-audit-log.types.ts`
- `frontend/src/modules/platform-admin/types/platform-dashboard.types.ts`
- `frontend/src/modules/platform-admin/types/platform-monitoring.types.ts`
- `frontend/src/modules/settings/types/platform-settings.types.ts`
- `frontend/src/modules/support/types/platform-support.types.ts`
- `frontend/src/modules/school-admin/types/school-profile.types.ts`
- `frontend/src/modules/school-admin/types/school-settings.types.ts`
- `frontend/src/modules/school-admin/types/school-staff.types.ts`
- `frontend/src/modules/website-builder/types/website.types.ts`
- `frontend/src/modules/academic/types/academic-structure.types.ts`
- `frontend/src/modules/programs-courses/types/programs-courses.types.ts`
- `frontend/src/modules/enrollment/types/enrollment.types.ts`
- `frontend/src/modules/students/types/student-management.types.ts`
- `frontend/src/modules/teachers/types/teacher-management.types.ts`
- `frontend/src/modules/teachers/types/teacher-portal.types.ts`
- `frontend/src/modules/student-portal/types/student-portal.types.ts`
- `frontend/src/modules/accountants/types/accountant.types.ts`

---

## 2. Approved Decisions & Deferred Release 2 Scope

- **Decision A (`offeringId` vs `teacherAssignmentId`)**: `CourseOffering` (`offeringId`) is a first-class persistent domain entity. `OfferingInstructor` (`teacherAssignmentId`) models a teacher's membership on that `CourseOffering`. Student enrollment maps to `CourseOffering` via program/year/section curriculum or standalone course, never via `teacherAssignmentId`.
- **Decision B (Integer Minor Units)**: Accountant, School Admin Financial Oversight, and Student Finance DTOs unify on `*Minor: number` safe integers + explicit ISO-4217 `currency: string`. Zero floating-point major amounts remain on API DTOs. Overpayment rejection (`PROD-01`) and terminal `REJECTED` baseline (`PROD-09`) are approved for Release 1 (non-2-decimal currency exponents remain a Release 2 extension).
- **Decision C (Minimal Cashier Lookup DTOs)**: `CashierStudentLookupDTO` and `CashierFeeOptionDTO` expose only selection identity, outstanding balance, and eligible unpaid fees; payment history, verification audits, receipts, and accountant-only notes are excluded.
- **Decision D (Pagination)**: `PaginatedResponse<T>` retains `{ items: T[], pagination: PaginationMeta }` (`totalPages = 1` when `total === 0`).
- **Decision E (Server-Derived Tenant)**: Normalized trimmed `tenantId` (`string` UUID) for all school records (`null` for `PLATFORM_ADMIN`); composite `(tenantId, id)` keys prevent cross-tenant linking.
- **Decision F (Lifecycle & Status Separation)**: Separate typed enums per entity (`StudentAccountStatus`, `SchoolStaffAccountStatus`, `AcademicCalendarStatus`, `OfferingLifecycleStatus`, `EnrollmentLifecycleStatus`, `TeacherCourseworkStatus`, `TeacherSubmissionStatus`, `TeacherAssessmentStatus`, `TeacherAssessmentScoreEntryStatus`, `TeacherAttendanceStatus`, `TeacherAnnouncementStatus`, `PaymentStatus`, `FeeAssignmentStatus`); completed enrollments remain historical read-only for Students.

---

## 3. Canonical Domain Identity & Relationship Specification

| Entity | Primary ID | Parent ID(s) | Tenant Ownership | Status Enum & Semantics | Mutable vs. Historical | Authorization & Uniqueness Constraints |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Tenant** | `tenantId` (`id`) | None (Root) | Self-owned (`slug`, `domains`) | API `ProposedTenantStatus`: `PENDING \| ACTIVE \| INACTIVE \| SUSPENDED` *(normalized cleanly with DB `tenants.status`: `PROVISIONING` <-> `PENDING`, `ACTIVE` <-> `ACTIVE`, `SUSPENDED` <-> `SUSPENDED`, `ARCHIVED` <-> `INACTIVE`)* | Mutable by Platform Admin | Global unique `slug` (case-insensitive normalized). Platform Admins govern; School users inherit via verified domain & session (`ARCH-05`). |
| **Domain** | `domainId` | `tenantId` (optional before assign, required for active routing) | Cross-tenant registry | `verificationStatus` + `operationalStatus` (`ACTIVE \| INACTIVE`); DB `classification` (`PLATFORM \| SCHOOL`) maps cleanly to `PLATFORM_ADMIN` host routing (`TenantContextDTO`) | Mutable by Platform Admin | Global unique normalized lowercase `hostname`. Only `VERIFIED && ACTIVE` routes school traffic (`ARCH-05`). |
| **User** | `userId` | `tenantId` (`null` if `PLATFORM`) | `PLATFORM` (`null`) or `SCHOOL` (`tenantId`) | `isActive` (`PLATFORM`) / role account status (`SCHOOL`) | Mutable status/profile | Global unique `email` for `PLATFORM` (`tenant_id IS NULL`); unique `(tenant_id, LOWER(email))` for `SCHOOL`. Supports multi-role within same school tenant (`roles: SchoolRole[]`). |
| **School (Profile/Settings/Website)** | `tenantId` (`1:1` with `Tenant`) | `tenantId` | Strict `tenant_id` (`PK = tenant_id`) | `WebsitePublicationStatus`: `UNPUBLISHED \| PUBLISHED \| DRAFT_CHANGES` | Mutable (`SchoolAdmin` w/ role permissions) | `1:1` strict uniqueness on `tenant_id`. Public endpoint exposes sanitized published fields only. |
| **School Admin / Accountant / Staff** | `userId` (`staffId`) | `tenantId` | Strict `tenant_id` | `SchoolStaffAccountStatus`: `ACTIVE \| INACTIVE` | Mutable by `SCHOOL_ADMIN` | Staff invitation unique pending invite per `(tenant_id, LOWER(email))`; cannot self-disable or modify primary admin without policy authorization. |
| **Teacher (Profile/Permissions)** | `userId` (`teacherId`) | `tenantId`, extends `SchoolStaffAccount` | Strict `tenant_id` | Inherits `SchoolStaffAccountStatus` (`ACTIVE \| INACTIVE`) | Mutable (`SCHOOL_ADMIN`) | `1:1` extension per `(tenant_id, teacher_id)`. `employeeCode` unique within `(tenant_id, employee_code)` when present. Functional permissions stored cleanly without stripping non-`TEACHER` roles on multi-role accounts. |
| **School Onboarding State** | `tenantId` | `tenantId` (`Tenant`) | Bridged (`tenant_id`, dual RLS) | DB `SchoolOnboardingStatus`: `NOT_STARTED \| INVITE_PENDING \| IN_PROGRESS \| READY \| LAUNCHED` <-> Frontend `NOT_STARTED \| AWAITING_ACTIVATION \| IN_PROGRESS \| READY_FOR_LAUNCH \| LAUNCHED` (`C3`) | Milestone flags + non-auto-transitioned status | Dual-policy `ENABLE/FORCE ROW LEVEL SECURITY` (`ARCH-06`); `completed_at` nullable; `READY -> LAUNCHED` transition and invite-expiry/revocation, domain-deactivation, and website-unpublish regression rules remain UNRESOLVED pending Product Owner workflow approval. |
| **Student** | `userId` (`studentId`) | `tenantId` | Strict `tenant_id` | `StudentAccountStatus`: `PENDING_ACTIVATION \| PENDING_APPROVAL \| ACTIVE \| SUSPENDED \| REJECTED`; `StudentRegistrationSource`: `ADMIN_CREATED \| PUBLIC_SELF_REGISTRATION \| INVITATION` (`C4`) | Lifecycle-governed; original `registrationSource` immutable & never inferred from role/status | Unique `(tenant_id, student_code)` when non-null. Separated strictly from enrollment & payment status. |
| **Academic Year** | `academicYearId` | `tenantId` | Strict `tenant_id` | `AcademicCalendarStatus`: `PLANNED \| ACTIVE \| COMPLETED \| ARCHIVED` | Mutable when open; locked when `COMPLETED`/`ARCHIVED` except authorized reopen/archive | Unique `(tenant_id, LOWER(name))`. **Mandatory DB constraint (`PROD-03`)**: partial unique index **`uq_academic_year_single_active` `(tenant_id) WHERE status = 'ACTIVE'`** (distinct from `school_settings.default_academic_year_id`; allows concurrent `PLANNED`/`COMPLETED`/`ARCHIVED` years beside the single `ACTIVE` year). |
| **Academic Term** | `termId` | `tenantId`, `academicYearId` | Strict `tenant_id` | `AcademicCalendarStatus`: `PLANNED \| ACTIVE \| COMPLETED \| ARCHIVED` | Date range strictly inside parent year | Unique `(tenant_id, academic_year_id, LOWER(name))`. Non-overlapping date exclusion constraint per `(tenant_id, academic_year_id)`. Cannot be `ACTIVE` under a `COMPLETED`/`ARCHIVED` parent year. |
| **Academic Class** | `academicClassId` | `tenantId` | Strict `tenant_id` | `AcademicUnitStatus`: `ACTIVE \| INACTIVE` | Mutable (`SCHOOL_ADMIN`) | Unique `(tenant_id, LOWER(name))` and unique `(tenant_id, LOWER(code))` when present. |
| **Section** | `sectionId` | `tenantId`, `classId` | Strict `tenant_id` | `AcademicUnitStatus`: `ACTIVE \| INACTIVE` | Mutable (`SCHOOL_ADMIN`) | Composite FK `(tenant_id, class_id)` to `AcademicClass`. Unique `(tenant_id, class_id, LOWER(name))`. **`PROD-06`**: Section `capacity` (`1..1000`) is enforced transactionally (`academic_sections FOR UPDATE`) across `PENDING` + `ACTIVE` enrollments. |
| **Program** | `programId` | `tenantId`, `academicClassId?` | Strict `tenant_id` | `OfferingLifecycleStatus`: `ACTIVE \| INACTIVE \| ARCHIVED` | Reusable catalog entity | Grade-based requires `academicClassId`; skill-based sets `academicClassId = null`. Unique `(tenant_id, LOWER(name))` & `(tenant_id, LOWER(code))`. |
| **Course** | `courseId` | `tenantId` | Strict `tenant_id` | `OfferingLifecycleStatus`: `ACTIVE \| INACTIVE \| ARCHIVED` | Reusable catalog entity | No scalar `programId` or `teacherId`. Belongs to 0..N `ProgramCourse` memberships and/or standalone offerings. |
| **Course Offering** *(New Canonical Entity)* | `offeringId` | `tenantId`, `courseId`, optional `programId`, `programCourseId`, `sectionId`, `academicYearId`, `termId` | Strict `tenant_id` | `OfferingLifecycleStatus`: `ACTIVE \| INACTIVE \| ARCHIVED` (also inherits effective lock from `academicYear`/`term`) | Persistent delivery container; preserved historically once referenced by LMS/Enrollment | **CRITICAL UNIQUENESS RULE**: Do NOT constrain uniquely solely on `(tenant_id, course_id)` or `(tenant_id, teacher_id)`. Use composite nullable-aware **partial unique indexes**: <br>1. `PROGRAM_COURSE`: unique `(tenant_id, program_id, course_id, section_id, academic_year_id, term_id)` (handling NULL `section_id`/`term_id` cleanly via `NULLS NOT DISTINCT` in PostgreSQL 15+ or separate partial unique indexes) so parallel classes/sections/terms get distinct offerings while co-instructors share ONE `offeringId`.<br>2. `STANDALONE_COURSE`: unique `(tenant_id, course_id, academic_year_id, term_id)` with `NULLS NOT DISTINCT` (allowing co-instructors on a standalone cohort without duplicate offerings). |
| **Offering Instructor** *(Replaces standalone role of `TeacherCourseAssignment`)* | `teacherAssignmentId` (`id`) | `tenantId`, `offeringId`, `teacherId` | Strict `tenant_id` | `isActive: boolean` / `isPrimaryInstructor: boolean` | Mutable membership (`SCHOOL_ADMIN`) | Composite FKs `(tenant_id, offering_id)` and `(tenant_id, teacher_id)`. Unique `(tenant_id, offering_id, teacher_id)` so one teacher cannot be added twice to the same offering while **multiple co-instructors** share one `offeringId`. |
| **Enrollment** | `enrollmentId` | `tenantId`, `studentId`, `programId?`/`courseId?`, `academicYearId?`, `academicClassId?`, `sectionId?`, `termId?` | Strict `tenant_id` | `EnrollmentLifecycleStatus`: `PENDING \| ACTIVE \| SUSPENDED \| COMPLETED \| WITHDRAWN \| REJECTED` | Historical after terminal status; `SectionTransfer` & `ProgramChangeRequest` immutable logs preserved | Partial unique index: at most 1 `ACTIVE` `GRADE_BASED_PROGRAM` per `(tenant_id, student_id, academic_year_id)`. **`PROD-06` Section Capacity**: `PENDING` + `ACTIVE` reserve section capacity under `academic_sections FOR UPDATE`; approval promotes `PENDING -> ACTIVE` in place without double-counting; reject/cancel/expire release capacity. |
| **Assignment (Coursework)** | `assignmentId` | `tenantId`, `offeringId`, `createdByTeacherId` | Strict `tenant_id` | `TeacherCourseworkStatus`: `DRAFT \| PUBLISHED \| CLOSED` | Editable while period active (`PLANNED` permits `DRAFT` only); submissions preserved on close | Composite FK `(tenant_id, offering_id)`. **Migrated from `teacherAssignmentId` to `offeringId`** per Decision A; shared across all active co-instructors on `offeringId`. |
| **Submission** | `submissionId` | `tenantId`, `assignmentId`, `offeringId`, `studentId`, `enrollmentId` | Strict `tenant_id` | `TeacherSubmissionStatus`: `NOT_SUBMITTED \| SUBMITTED \| LATE \| GRADED \| RETURNED` | Historical after `GRADED`; idempotent on `POST` | Unique `(tenant_id, assignment_id, student_id)` (upsert/resubmission policy governed by server deadline & `canResubmit`). Student can only submit under `ACTIVE` enrollment & `ACTIVE` period; read-only on `COMPLETED` enrollment. |
| **Assessment** | `assessmentId` | `tenantId`, `offeringId`, `createdByTeacherId` | Strict `tenant_id` | `TeacherAssessmentStatus`: `DRAFT \| PUBLISHED \| CLOSED \| CANCELLED` + `resultsPublished` & permanent `hasResultsEverBeenPublished` latch | Metadata/scores editable with `correctionReason` post-publish; `DRAFT` deletable | Composite FK `(tenant_id, offering_id)`. Shared by all active `OfferingInstructor` members. Students see only `PUBLISHED \| CLOSED` assessments and published `ownResult`. |
| **Assessment Result** | `resultId` | `tenantId`, `assessmentId`, `offeringId`, `studentId`, `enrollmentId` | Strict `tenant_id` | `TeacherAssessmentScoreEntryStatus`: `UNGRADED \| SCORED \| ABSENT \| EXEMPT` | Mutable by authorized co-instructor; every post-publish edit inserts immutable `TeacherAssessmentGradeRevision` | Unique `(tenant_id, assessment_id, student_id)`. Score stored in integer hundredths (`scoreHundredths`) or numeric decimal `NUMERIC(8,2)` validated strictly `[0, maxScore]`. |
| **Attendance Session** | `sessionId` | `tenantId`, `offeringId`, `createdByTeacherId` | Strict `tenant_id` | `isEditable` (`boolean` derived UI hint: `true` for active teachers only inside `ACTIVE` term; **not** the authoritative DB lock) | Header immutable on date/offering; edits during `ACTIVE` term require mandatory `correctionReason` + immutable `AttendanceRevision` audit row; post-completion requires separate authorized exceptional process (`PROD-04`) | **Unique `(tenant_id, offering_id, attendance_date)`** — prevents race conditions when two co-instructors open the same day. Concurrent duplicate `POST` returns `409 Conflict`. |
| **Attendance Record** | `recordId` | `tenantId`, `sessionId`, `offeringId`, `studentId`, `enrollmentId` | Strict `tenant_id` | `TeacherAttendanceStatus`: `PRESENT \| ABSENT \| LATE \| EXCUSED` | Teacher corrections allowed strictly in `ACTIVE` term with mandatory `correctionReason` + `AttendanceRevision` append; post-completion requires authorized exceptional process (`PROD-04`) | Unique `(tenant_id, session_id, student_id)`. Roster eligibility at submit requires `ACTIVE` enrollment (historical rows preserved for Student [when `account_status === 'ACTIVE'`] & authorized Staff regardless of `SUSPENDED` account status per `PROD-05`). |
| **Announcement** | `announcementId` | `tenantId`, `offeringId`, `createdByTeacherId` | Strict `tenant_id` | `TeacherAnnouncementStatus`: `DRAFT \| PUBLISHED \| ARCHIVED` | Published edits tracked with `isEdited` & revision history (`supportsRevisionHistory`) | Composite FK `(tenant_id, offering_id)`. Students view `PUBLISHED` announcements on authorized active or completed offerings (read-only). |
| **Fee Assignment** | `feeAssignmentId` | `tenantId`, `studentId`, optional `enrollmentId`, `programId`, `courseId`, `academicYearId` | Strict `tenant_id` | `FeeAssignmentStatus`: `UNPAID \| PARTIALLY_PAID \| PAID \| OVERDUE \| WAIVED` | Mutable status via verified payments / admin waiver; preserved historically | Composite FK `(tenant_id, student_id)`. `totalAmountMinor > 0`, `currency`. Used as source of truth for assignable cashier lookup (`C`). |
| **Payment** | `paymentId` | `tenantId`, `studentId`, optional `feeAssignmentId`, `enrollmentId`, `createdByUserId` | Strict `tenant_id` | `PaymentStatus`: `PENDING_VERIFICATION \| VERIFIED \| REJECTED` | Initial `PENDING_VERIFICATION` forced by server; terminal once `VERIFIED` or `REJECTED` (`PROD-09` approved Release 1 Option 1) | Composite FK `(tenant_id, student_id)` and optional `(tenant_id, student_id, fee_assignment_id)` validated against same `studentId`. Unique idempotency `(tenant_id, actor_id, endpoint_key, idempotency_key)`. |
| **Payment Verification** | Embedded audit / `paymentVerificationId` | `tenantId`, `paymentId`, `reviewedByUserId` | Strict `tenant_id` | `PaymentVerificationDecision`: `APPROVE \| REJECT` | **Immutable append-once transition** | `1:1` final verification audit on `paymentId`. Requires `payments.verify` (`APPROVE`) or `payments.reject` (`REJECT`). Updates student balance & linked `FeeAssignment` atomically. |
| **Support Ticket & Message** | `ticketId` / `messageId` | `tenantId`, `assignedAdminId?`, `submittedByUserId?` | Bridged (`tenant_id`, dual RLS + `platform_rpc`) | `SupportTicketStatus`: `OPEN \| IN_PROGRESS \| AWAITING_SCHOOL \| RESOLVED \| CLOSED` (`C1`); `SupportMessageAuthorType`: `PLATFORM_ADMIN \| SCHOOL_STAFF \| SYSTEM` (`C2`) | Ticket mutable; messages append-only (`Class 1`) | Globally unique `referenceNumber`; zero private academic/finance payloads in support messages or metadata. |

---

## 4. Deep Dive: `CourseOffering` vs. `OfferingInstructor`

1. **Structural Distinction**:
   - In the existing School Admin UI (`frontend/src/modules/programs-courses/`), adding a teacher currently hits `POST /academic/teacher-assignments` (`CreateTeacherAssignmentRequest`: `scope`, `programCourseId?`, `programId?`, `courseId`, `teacherId`, `academicYearId?`, `termId?`, `sectionId?`, `isPrimaryInstructor?`).
   - On the backend, creating/assigning a teacher MUST **resolve or upserted-reuse** the canonical `CourseOffering` matching `(tenantId, scope, programId, courseId, sectionId, academicYearId, termId)` and then insert an `OfferingInstructor` record (`id = teacherAssignmentId`, `offeringId`, `teacherId`, `isPrimaryInstructor`).
2. **Co-Instructor Support Without Duplication**:
   - Teacher 1 and Teacher 2 assigned to Grade 10 Section A Physics (`2026-2027`, `Term 1`) share the **exact same `offeringId`**, while each receives their own `OfferingInstructor.id` (`teacherAssignmentId`).
   - Unassigning Teacher 1 removes/deactivates Teacher 1's `OfferingInstructor` membership without orphaning coursework, assessments, attendance sessions, announcements, or enrolled students anchored on `offeringId`.
3. **Parallel Offerings Safely Allowed**:
   - Two distinct sections (`Section A` vs `Section B`) or two distinct terms (`Term 1` vs `Term 2`) or a `PROGRAM_COURSE` vs `STANDALONE_COURSE` instance of the same `Course` produce **distinct `offeringId`s** because `(scope, programId, sectionId, academicYearId, termId)` participate in the offering uniqueness key.
4. **Student Derivation Never Uses `teacherAssignmentId`**:
   - A student enrolled in `Grade 10 Program` (`academicYearId = Y1`, `sectionId = S1`) automatically accesses every `CourseOffering` where `offering.programId = enrollment.programId` (via `ProgramCourse`), `offering.academicYearId = Y1` (and matching active/historical `termId` or null), and `offering.sectionId = S1` (or null section-agnostic program offering). Even if `0` instructors or `3` co-instructors are assigned, the student's `offeringId` stays invariant.

---

## 5. Canonical Shared DTO Register

> **Classification Legend**: `[Existing]` = matches current frontend; `[Target]` = canonical unified backend/Step 8.6C contract incorporating approved Decisions A–F.

### 5.1 Identity, Tenant, Error & Pagination DTOs

```ts
// [Target] Auth, Session & Tenant Context
export interface AuthenticatedUserDTO {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    accountType: 'PLATFORM' | 'SCHOOL';
    tenantId: string | null; // Normalized trimmed UUID for SCHOOL; strictly null for PLATFORM
    roles: Array<'PLATFORM_ADMIN' | 'SCHOOL_ADMIN' | 'SCHOOL_ACCOUNTANT' | 'TEACHER' | 'STUDENT'>;
    permissions: string[];
    isSuperAdmin?: boolean;
    restrictedPermissions?: string[]; // Present for non-super PLATFORM_ADMIN
    status?: 'PENDING_ACTIVATION' | 'PENDING_APPROVAL' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED'; // Required for STUDENT
}

export interface TenantContextDTO {
    isValid: boolean;
    classification?: 'PLATFORM' | 'PLATFORM_ADMIN' | 'SCHOOL'; // Authoritative hint from domain registry
    tenantId?: string | null;
    schoolName?: string | null;
    schoolLogoUrl?: string | null;
    schoolFaviconUrl?: string | null;
    branding?: {
        primaryColor: string;
        secondaryColor?: string;
    } | null;
    allowsPublicRegistration: boolean;
    allowPendingStudentPortalAccess: boolean;
}

// [Existing & Target] Pagination Envelope (Decision D)
export interface PaginationMeta {
    page: number;       // integer >= 1
    limit: number;      // integer >= 1
    total: number;      // integer >= 0
    totalPages: number; // integer >= 1; equals 1 when total === 0
}

export interface PaginatedResponse<T> {
    items: T[];
    pagination: PaginationMeta;
}

// [Existing Compatible + Target] Error Envelope
export interface ApiErrorDTO {
    code?: string;
    message: string;
    errors?: Record<string, string[]>;
    requestId?: string;
    timestamp?: string;
}
```

### 5.2 Shared Student, Offering & Enrollment DTOs

```ts
// [Target] Minimal Student Identity (Decision C Cashier Lookup + Safe Summary)
export interface StudentSummaryDTO {
    id: string;
    firstName: string;
    lastName: string;
    studentCode: string | null;
    email?: string | null; // Omitted from minimal cashier search if unnecessary; present in Finance/Admin summaries
    accountStatus?: 'PENDING_ACTIVATION' | 'PENDING_APPROVAL' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED';
}

// [Target] Canonical Teaching Offering (Decision A & F)
export interface CourseOfferingDTO {
    id: string;              // Canonical offeringId
    offeringId: string;      // Canonical alias for LMS callers
    tenantId: string;
    scope: 'PROGRAM_COURSE' | 'STANDALONE_COURSE';
    programCourseId: string | null;
    programId: string | null;
    programName: string | null;
    programType: 'GRADE_BASED' | 'SKILL_BASED' | null;
    academicClassId: string | null;
    academicClassName: string | null;
    sectionId: string | null;
    sectionName: string | null;
    courseId: string;
    courseTitle: string;
    courseCode: string | null;
    academicYearId: string | null;
    academicYearName: string | null;
    academicYearStatus: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED' | null;
    termId: string | null;
    termName: string | null;
    termStatus: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED' | null;
    status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
    isPeriodLocked: boolean;
    lockReason: string | null;
    schoolTimezone?: string | null;
    schoolToday?: string | null; // YYYY-MM-DD
    enrolledStudentCount?: number;
    instructors?: OfferingInstructorSummaryDTO[];
}

// [Target] Instructor Membership on a CourseOffering (Decision A)
export interface OfferingInstructorDTO {
    id: string; // teacherAssignmentId (membership ID only, NOT an LMS content key)
    tenantId: string;
    offeringId: string;
    teacherId: string;
    teacherName: string;
    teacherEmail: string | null;
    teacherDepartment: string | null;
    isPrimaryInstructor: boolean;
    isActive: boolean;
    createdAt: string | null;
    updatedAt: string | null;
}

export interface OfferingInstructorSummaryDTO {
    teacherAssignmentId: string;
    teacherId: string;
    teacherName: string;
    isPrimaryInstructor: boolean;
}

// [Target] Enrollment Record (Supports optional academicYearId/termId for SKILL_BASED & STANDALONE per Decision F)
export interface EnrollmentDTO {
    id: string;
    tenantId: string;
    studentId: string;
    enrollmentType: 'GRADE_BASED_PROGRAM' | 'SKILL_BASED_PROGRAM' | 'STANDALONE_COURSE';
    status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'COMPLETED' | 'WITHDRAWN' | 'REJECTED';
    isHistoricalReadOnly: boolean; // true when status !== 'ACTIVE' OR period COMPLETED/ARCHIVED
    programId: string | null;
    programName: string | null;
    programCode: string | null;
    programType: 'GRADE_BASED' | 'SKILL_BASED' | null;
    courseId: string | null;
    courseTitle: string | null;
    courseCode: string | null;
    academicYearId: string | null;
    academicYearName: string | null;
    academicYearStatus: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED' | null;
    termId: string | null;
    termName: string | null;
    termStatus: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED' | null;
    academicClassId: string | null;
    academicClassName: string | null;
    sectionId: string | null;
    sectionName: string | null;
    enrolledAt: string | null;
    completedAt: string | null;
    withdrawnAt: string | null;
    replacesEnrollmentId: string | null;
    replacedByEnrollmentId: string | null;
}
```

### 5.3 LMS Learning DTOs (Teacher & Student Views Strictly Separated)

> Note: Student DTOs strictly exclude Teacher authoring flags, unpublished grades (`resultsPublished === false` -> `ownResult = null`), draft items (`DRAFT`), archived announcements, and per-teacher `teacherAssignmentId`. Both Teacher and Student expose `isHistoricalReadOnly` / editability flags to enforce Decision F read-only historical viewing.

```ts
// [Target] Coursework Assignment DTO (Decision A: uses offeringId; Decision F: distinguishes DRAFT/PUBLISHED/CLOSED + period lock)
export interface AssignmentDTO {
    id: string;
    tenantId: string;
    offeringId: string; // Replaces legacy teacherAssignmentId
    courseId: string;
    courseTitle: string;
    courseCode: string | null;
    academicYearId: string | null;
    academicYearStatus: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED' | null;
    termId: string | null;
    termStatus: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED' | null;
    title: string;
    description: string | null;
    status: 'DRAFT' | 'PUBLISHED' | 'CLOSED'; // Student sees only 'PUBLISHED' | 'CLOSED'
    dueAt: string | null; // ISO-8601 UTC
    schoolTimezone: string | null;
    maxScore: number | null;
    // Teacher attribution & counts (omitted from Student projection)
    createdByTeacherId?: string | null;
    updatedByTeacherId?: string | null;
    submissionCount?: number;
    gradedCount?: number;
    isEditable?: boolean;
    canPublish?: boolean;
    canDelete?: boolean;
    // Student projection fields (omitted from Teacher list)
    enrollmentStatus?: 'ACTIVE' | 'COMPLETED' | 'SUSPENDED' | 'WITHDRAWN';
    isHistoricalReadOnly?: boolean;
    canSubmit?: boolean;
    canResubmit?: boolean;
    isPastDue?: boolean;
    lockReason?: string | null;
    createdAt: string | null;
    updatedAt: string | null;
}

// [Target] Coursework Submission DTO
export interface SubmissionDTO {
    id: string;
    tenantId: string;
    assignmentId: string;
    offeringId: string;
    studentId: string;
    enrollmentId: string;
    textResponse?: string | null;
    status: 'NOT_SUBMITTED' | 'SUBMITTED' | 'LATE' | 'GRADED' | 'RETURNED';
    submittedAt: string | null;
    gradedAt: string | null;
    isGradePublished: boolean;
    score: number | null;    // Null to Student unless isGradePublished === true
    maxScore: number | null;
    feedback: string | null; // Null to Student unless isGradePublished === true
    canResubmit?: boolean;
    isHistoricalReadOnly?: boolean;
}

// [Existing + Target Alignment] Assessment & Assessment Result DTOs
export interface AssessmentDTO {
    id: string;
    tenantId: string;
    offeringId: string;
    courseId: string;
    courseTitle: string;
    courseCode: string | null;
    title: string;
    kind: 'QUIZ' | 'EXAM' | 'TEST' | 'PROJECT' | 'PRACTICAL';
    description: string | null;
    status: 'DRAFT' | 'PUBLISHED' | 'CLOSED' | 'CANCELLED'; // Student sees only 'PUBLISHED' | 'CLOSED'
    scheduledDate: string | null; // YYYY-MM-DD
    maxScore: number;
    resultsPublished: boolean;
    hasResultsEverBeenPublished: boolean; // Mandatory latch for Teacher post-publication audit rules
    resultsPublishedAt: string | null;
    isMetadataEditable?: boolean;
    isGradesEditable?: boolean;
    canPublishResults?: boolean;
    canDelete?: boolean;
    isHistoricalReadOnly?: boolean;
    lockReason: string | null;
    ownResult?: AssessmentResultDTO | null; // Student view: null when resultsPublished === false
}

export interface AssessmentResultDTO {
    id: string | null;
    tenantId: string;
    assessmentId: string;
    offeringId: string;
    studentId: string;
    enrollmentId: string | null;
    entryStatus: 'UNGRADED' | 'SCORED' | 'ABSENT' | 'EXEMPT';
    score: number | null;
    maxScore: number;
    remarks: string | null;
    recordedAt: string | null;
    updatedAt?: string | null;
    isHistoricalParticipant?: boolean;
    lastCorrectionReason?: string | null; // Teacher-only
}

// [Existing + Target Alignment] Attendance Session & Record DTOs
export interface AttendanceSessionDTO {
    id: string;
    tenantId: string;
    offeringId: string;
    attendanceDate: string; // YYYY-MM-DD
    createdByTeacherId: string;
    createdByTeacherName: string | null;
    submittedAt: string;
    updatedAt: string | null;
    updatedByTeacherId: string | null;
    updatedByTeacherName: string | null;
    isEditable: boolean; // Derived UI display hint (`termStatus === 'ACTIVE'` for ordinary teachers); NOT authoritative over PROD-04 period lock & post-completion exception auditing
    lockReason: string | null;
}

export interface AttendanceRecordDTO {
    id: string;
    sessionId: string | null;
    tenantId: string;
    offeringId: string;
    studentId: string;
    enrollmentId: string;
    attendanceDate: string; // YYYY-MM-DD
    status: 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';
    note?: string | null; // Teacher-only unless product approves student note visibility
    recordedAt: string | null;
    updatedAt: string | null;
    correctionReason?: string | null; // Teacher-only
}

// [Existing + Target Alignment] Announcement DTO
export interface AnnouncementDTO {
    id: string;
    tenantId: string;
    offeringId: string;
    courseId: string;
    courseTitle: string;
    courseCode: string | null;
    title: string;
    body: string;
    status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED'; // Student receives 'PUBLISHED' only
    publishedAt: string | null;
    updatedAt: string | null;
    archivedAt?: string | null;
    isEdited: boolean;
    supportsRevisionHistory?: boolean;
    isEditable?: boolean;
    canPublish?: boolean;
    canArchive?: boolean;
    canDelete?: boolean;
    isHistoricalReadOnly?: boolean;
    lockReason?: string | null;
}
```

### 5.4 Canonical Finance DTOs (Integer Minor Units + Explicit Currency — Decision B & C)

```ts
// [Target Unified] Fee Assignment DTO (replaces float totalAmount)
export interface FeeAssignmentDTO {
    id: string;
    tenantId: string;
    studentId: string;
    student?: StudentSummaryDTO | null;
    enrollmentId: string | null;
    programId: string | null;
    programName: string | null;
    courseId: string | null;
    courseTitle: string | null;
    academicYearId: string | null;
    academicYearName: string | null;
    category: 'PROGRAM_TUITION' | 'COURSE_FEE' | 'REGISTRATION_FEE' | 'EXAM_FEE' | 'OTHER';
    title: string;
    description: string | null;
    totalAmountMinor: number;   // Integer >= 1
    paidVerifiedMinor: number;  // Server-computed sum of VERIFIED payments on this fee
    remainingMinor: number;     // Server-computed max(0, totalAmountMinor - paidVerifiedMinor)
    currency: string;           // ISO-4217 uppercase e.g. 'ETB'
    dueDate: string | null;     // YYYY-MM-DD
    allowPartialPayments: boolean;
    status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'WAIVED';
    createdAt: string | null;
    updatedAt: string | null;
}

// [Target Unified] Payment Record DTO (replaces float amount)
export interface PaymentDTO {
    id: string;
    tenantId: string;
    studentId: string;
    student?: StudentSummaryDTO | null;
    enrollmentId: string | null;
    feeAssignmentId: string | null;
    feeTitle?: string | null;
    programId: string | null;
    programName: string | null;
    courseId: string | null;
    courseTitle: string | null;
    academicYearId: string | null;
    academicYearName: string | null;
    amountMinor: number; // Positive safe integer minor units
    currency: string;    // ISO-4217 uppercase
    paymentMethod: 'TELEBIRR' | 'CBE_BIRR' | 'PAGUME' | 'CASH' | 'BANK_TRANSFER';
    status: 'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED';
    paymentDate: string; // YYYY-MM-DD
    submittedAt: string; // ISO-8601 UTC
    transactionReference: string | null;
    hasReceiptAttachment: boolean;
    // Accountant/Admin only (strictly omitted in Student DTO projections):
    receipt?: {
        id: string;
        paymentId: string;
        fileName: string;
        mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
        fileSizeBytes: number;
        evidenceReference: string;
        uploadedAt: string;
    } | null;
    verification?: {
        reviewedBy: { id: string; name: string | null; email: string | null };
        reviewedAt: string;
        decisionNote: string | null;
        rejectionReason: string | null;
    } | null;
    notes?: string | null;
    createdAt?: string | null;
    updatedAt?: string | null;
}

// [Target Unified] Student Balance Summary DTO (Required tenantId; integer minor units)
export interface StudentBalanceSummaryDTO {
    tenantId: string;
    studentId: string;
    student?: StudentSummaryDTO | null;
    currency: string;
    totalAssignedFeesMinor: number;
    totalVerifiedPaymentsMinor: number;
    totalPendingPaymentsMinor: number;
    totalRejectedPaymentsMinor: number;
    outstandingBalanceMinor: number; // Invariant: max(0, totalAssignedFeesMinor - totalVerifiedPaymentsMinor)
    nextDueDate: string | null;
    isOverdue: boolean;
    feeItemCount?: number;
    verifiedPaymentCount?: number;
    pendingPaymentCount?: number;
}

// [Target Unified] Financial Report Summary DTO (Required tenantId; integer minor units)
export interface FinancialReportSummaryDTO {
    tenantId: string;
    currency: string;
    totalCollectedVerifiedMinor: number;
    totalPendingVerificationMinor: number;
    totalOutstandingBalancesMinor: number;
    pendingPaymentCount: number;
    verifiedPaymentCount: number;
    rejectedPaymentCount: number;
    studentCountWithOutstandingBalance: number;
    collectionsByMethodMinor: Record<'TELEBIRR' | 'CBE_BIRR' | 'PAGUME' | 'CASH' | 'BANK_TRANSFER', number>;
}

// [Target New for Decision C] Minimal Cashier Lookup DTOs (`payments.create` only; excludes receipts, history, verification, notes)
export interface CashierPaymentStudentLookupDTO {
    id: string;
    tenantId: string;
    firstName: string;
    lastName: string;
    studentCode: string | null;
}

export interface CashierPayableFeeOptionDTO {
    id: string;
    title: string;
    category: 'PROGRAM_TUITION' | 'COURSE_FEE' | 'REGISTRATION_FEE' | 'EXAM_FEE' | 'OTHER';
    currency: string;
    totalAmountMinor: number;
    remainingMinor: number;
    dueDate: string | null;
    allowPartialPayments: boolean;
    status: 'UNPAID' | 'PARTIALLY_PAID' | 'OVERDUE';
}

export interface CashierStudentPaymentContextDTO {
    tenantId: string;
    student: CashierPaymentStudentLookupDTO;
    currency: string;
    outstandingBalanceMinor: number;
    payableFees: CashierPayableFeeOptionDTO[];
}
```
