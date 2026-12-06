# Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Identity Integrity**: Every `DailyReport` or `BranchConfig` creation must strictly bind `authorUid == request.auth.uid` and require a verified email (`request.auth.token.email_verified == true`).
2. **Strict Schema Enforcement**: `DailyReport` requires exact keys (`reportDate`, `branchCode`, `branchName`, `attendingCount`, `absentCount`, `generalNotes`, `teacherWorkNotes`, `issuesAndProposals`, `hasUrgentIssue`, `authorUid`, `authorName`, `createdAt`, `updatedAt`) with zero ghost/shadow fields allowed.
3. **Temporal & Immutable Fields**: `createdAt` must equal `request.time` on creation and remain immutable on update. `updatedAt` must equal `request.time` on both create and update. `reportDate`, `branchCode`, and `authorUid` are immutable unless overridden by an authenticated admin.
4. **Volumetric & Regex Boundaries**: All strings must respect `minLength`/`maxLength` and format regex (`reportDate` matches `^[0-9]{4}-[0-9]{2}-[0-9]{2}$`, `branchCode` matches `^[a-zA-Z0-9_\-]+$`). `attendingCount` and `absentCount` must be non-negative integers `<= 50000`.
5. **Query Enforcement (`allow list`)**: No blanket reads. Every `allow list` rule evaluates `resource.data` (e.g. `resource.data.attendingCount >= 0` for `daily_reports` and `resource.data.sortOrder >= 0` for `branches`) alongside authentication.

## 2. The "Dirty Dozen" Payloads
1. **Ghost Field Injection (Shadow Update)**: Valid `DailyReport` + `"isApprovedByBoard": true` -> REJECTED (`hasOnly` check).
2. **Identity Spoofing**: Creating a report with `authorUid: "spoofed_uid_999"` when `request.auth.uid == "user_123"` -> REJECTED.
3. **Unverified Email Spoofing**: Writing with `email: "hungdttn1991@gmail.com"` and `email_verified: false` -> REJECTED.
4. **Negative Student Count**: `attendingCount: -5` -> REJECTED.
5. **Resource Exhaustion (1MB String)**: `generalNotes` with 50,000 characters -> REJECTED (`size() <= 1000`).
6. **Path ID Poisoning**: Creating a document at `/daily_reports/invalid$id!@#` -> REJECTED (`isValidId`).
7. **Timestamp Forgery on Create**: `createdAt: Timestamp.fromMillis(100000)` instead of `request.time` -> REJECTED.
8. **Immutable Field Mutation on Update**: Changing `reportDate` from `"2026-12-04"` to `"2026-12-05"` in an update -> REJECTED.
9. **Immutable CreatedAt Mutation**: Modifying `createdAt` during an update -> REJECTED.
10. **Invalid Date Format**: `reportDate: "04/12/2026"` instead of `"2026-12-04"` -> REJECTED (`matches('^[0-9]{4}-[0-9]{2}-[0-9]{2}$')`).
11. **Value Poisoning on Update**: Updating `attendingCount` to a string `"602"` instead of integer `602` -> REJECTED (`isValidDailyReport(incoming())` wraps update).
12. **Unauthenticated List Scraping**: Listing `/daily_reports` with `request.auth == null` -> REJECTED.
