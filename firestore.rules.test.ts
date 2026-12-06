/**
 * Phase 0 Test Runner Specification for Firestore Security Rules
 * Verifies that all "Dirty Dozen" payloads and attendance_daily protections return PERMISSION_DENIED.
 */

export interface SecurityPayloadTest {
  id: number;
  name: string;
  collection: string;
  docId: string;
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expectedOutcome: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: SecurityPayloadTest[] = [
  {
    id: 1,
    name: 'Shadow Update / Ghost Field Injection',
    collection: 'daily_reports',
    docId: '2026-12-04_lam-thao',
    operation: 'create',
    auth: { uid: 'user_1', email: 'manager@vietbac.edu.vn', email_verified: true },
    payload: {
      reportDate: '2026-12-04',
      branchCode: 'lam-thao',
      branchName: 'Lâm Thao',
      attendingCount: 50,
      absentCount: 3,
      generalNotes: 'Không phát sinh theo phiếu báo cáo.',
      teacherWorkNotes: 'Bình thường',
      issuesAndProposals: 'Không có',
      hasUrgentIssue: false,
      authorUid: 'user_1',
      authorName: 'Quản lý Lâm Thao',
      isVerifiedByBGD: true
    },
    expectedOutcome: 'PERMISSION_DENIED'
  },
  {
    id: 2,
    name: 'Identity Spoofing on authorUid',
    collection: 'daily_reports',
    docId: '2026-12-04_lam-thao',
    operation: 'create',
    auth: { uid: 'user_1', email: 'manager@vietbac.edu.vn', email_verified: true },
    payload: {
      reportDate: '2026-12-04',
      branchCode: 'lam-thao',
      branchName: 'Lâm Thao',
      attendingCount: 50,
      absentCount: 3,
      generalNotes: 'Không phát sinh.',
      teacherWorkNotes: 'Ổn định',
      issuesAndProposals: 'Không có',
      hasUrgentIssue: false,
      authorUid: 'spoofed_user_2',
      authorName: 'Quản lý'
    },
    expectedOutcome: 'PERMISSION_DENIED'
  },
  {
    id: 3,
    name: 'Unverified Email Spoofing',
    collection: 'daily_reports',
    docId: '2026-12-04_lam-thao',
    operation: 'create',
    auth: { uid: 'user_1', email: 'hungdttn1991@gmail.com', email_verified: false },
    payload: {},
    expectedOutcome: 'PERMISSION_DENIED'
  },
  {
    id: 4,
    name: 'Negative Student Count',
    collection: 'daily_reports',
    docId: '2026-12-04_lam-thao',
    operation: 'create',
    auth: { uid: 'user_1', email: 'manager@vietbac.edu.vn', email_verified: true },
    payload: { attendingCount: -10 },
    expectedOutcome: 'PERMISSION_DENIED'
  },
  {
    id: 5,
    name: 'Denial of Wallet Oversized String',
    collection: 'daily_reports',
    docId: '2026-12-04_lam-thao',
    operation: 'create',
    auth: { uid: 'user_1', email: 'manager@vietbac.edu.vn', email_verified: true },
    payload: { generalNotes: 'A'.repeat(2000) },
    expectedOutcome: 'PERMISSION_DENIED'
  },
  {
    id: 6,
    name: 'Path Variable ID Poisoning',
    collection: 'daily_reports',
    docId: 'bad$id!@#',
    operation: 'create',
    auth: { uid: 'user_1', email: 'manager@vietbac.edu.vn', email_verified: true },
    payload: {},
    expectedOutcome: 'PERMISSION_DENIED'
  },
  {
    id: 7,
    name: 'Client Timestamp Forgery',
    collection: 'daily_reports',
    docId: '2026-12-04_lam-thao',
    operation: 'create',
    auth: { uid: 'user_1', email: 'manager@vietbac.edu.vn', email_verified: true },
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expectedOutcome: 'PERMISSION_DENIED'
  },
  {
    id: 8,
    name: 'Immutable reportDate Mutation on Update',
    collection: 'daily_reports',
    docId: '2026-12-04_lam-thao',
    operation: 'update',
    auth: { uid: 'user_1', email: 'manager@vietbac.edu.vn', email_verified: true },
    payload: { reportDate: '2026-12-05' },
    expectedOutcome: 'PERMISSION_DENIED'
  },
  {
    id: 9,
    name: 'Immutable attendanceSnapshot Overwrite on Update',
    collection: 'daily_reports',
    docId: '2026-12-04_lam-thao',
    operation: 'update',
    auth: { uid: 'user_1', email: 'manager@vietbac.edu.vn', email_verified: true },
    payload: { attendanceSnapshot: { present: 999 } },
    expectedOutcome: 'PERMISSION_DENIED'
  },
  {
    id: 10,
    name: 'Client Direct Write to attendance_daily (Backend-only collection)',
    collection: 'attendance_daily',
    docId: '2026-12-04_lam-thao',
    operation: 'create',
    auth: { uid: 'admin_1', email: 'hungdttn1991@gmail.com', email_verified: true },
    payload: { present: 100 },
    expectedOutcome: 'PERMISSION_DENIED'
  },
  {
    id: 11,
    name: 'Non-Admin Attempting to Modify Branch Mapping (attendanceBranchId)',
    collection: 'branches',
    docId: 'lam-thao',
    operation: 'update',
    auth: { uid: 'user_1', email: 'manager@vietbac.edu.vn', email_verified: true },
    payload: { attendanceBranchId: '99' },
    expectedOutcome: 'PERMISSION_DENIED'
  },
  {
    id: 12,
    name: 'Value Poisoning on Update (String instead of Int)',
    collection: 'daily_reports',
    docId: '2026-12-04_lam-thao',
    operation: 'update',
    auth: { uid: 'user_1', email: 'manager@vietbac.edu.vn', email_verified: true },
    payload: { attendingCount: '602' },
    expectedOutcome: 'PERMISSION_DENIED'
  }
];
