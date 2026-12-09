import { Timestamp } from 'firebase/firestore';

export const ADMIN_EMAIL = 'hungdttn1991@gmail.com';

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === ADMIN_EMAIL;
}

export type SyncStatus =
  | 'synced'
  | 'stale'
  | 'error'
  | 'unlinked'
  | 'not_configured'
  | 'not_updated';

export const CURRENT_CALCULATION_VERSION = 2;

export interface AttendanceSnapshot {
  attendanceBranchId: string;
  present: number;
  makeup: number;
  totalAttending: number;
  absent: number;
  excusedAbsent: number;
  unreachable: number;
  supplementary: number;
  unmarkedCount: number;
  totalRecorded: number;
  dueSessions: number;
  markedSessions: number;
  partialSessions: number;
  missedSessions: number;
  upcomingSessions: number;
  syncStatus: string;
  syncedAt: string;
  signature?: string;
  calculationVersion?: number;
}

export interface AttendanceDailyRecord extends AttendanceSnapshot {
  id: string; // YYYY-MM-DD_branchCode
  reportDate: string; // YYYY-MM-DD
  branchCode: string;
  branchName?: string;
  attendanceBranchName?: string;
  isStale?: boolean;
  errorMessage?: string;
  updatedAt?: string;
}

export interface DailyReport {
  id: string;
  reportDate: string; // YYYY-MM-DD
  branchCode: string;
  branchName: string;
  attendingCount: number;
  absentCount: number;
  softwareStudentCount?: number;
  softwareDeploymentNotes?: string;
  discrepancyReason?: string;
  remediationPlan?: string;
  attendanceSnapshot?: AttendanceSnapshot;
  generalNotes: string;
  teacherWorkNotes: string;
  issuesAndProposals: string;
  hasUrgentIssue: boolean;
  authorUid: string;
  authorName: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface BranchConfig {
  id: string;
  branchCode: string;
  branchName: string;
  managerName: string;
  managerEmail?: string;
  attendanceBranchId?: string;
  attendanceBranchName?: string;
  sortOrder: number;
  isActive: boolean;
  authorUid?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface RemoteBranchItem {
  id: string;
  name: string;
  code?: string;
}

export interface IntegrationConfigStatus {
  apiUrl: string;
  username: string;
  hasPassword: boolean;
  syncIntervalSec: number;
  connectionStatus: 'connected' | 'disconnected' | 'error' | 'not_configured';
  connectedUser?: {
    id?: string | number;
    username?: string;
    fullName?: string;
    role?: string;
  } | null;
  lastSuccessSyncAt: string | null;
  lastErrorAt: string | null;
  lastErrorReason: string | null;
}

export type ReconciliationStatusCode =
  | 'matched'
  | 'mismatched'
  | 'incomplete_attendance'
  | 'unlinked'
  | 'connection_error'
  | 'not_updated';

export interface ReconciliationEvaluation {
  status: ReconciliationStatusCode;
  statusLabel: string;
  hasSoftwareMetrics: boolean;
  attendingDiff: number | null; // Actual attending - Software (C + B + TC)
  absentDiff: number | null; // Actual absent - Software absent
  totalDiff: number | null; // Actual total - Software totalRecorded
  requiresExplanation: boolean;
  snapshotDiverged: boolean;
  effectiveMetrics: AttendanceSnapshot | null;
  latestLiveMetrics: AttendanceDailyRecord | null;
}

export interface RawCalendarSession {
  date?: string;
  classId?: number | string;
  shiftId?: number | string;
  sessionId?: number | string | null;
  state?: 'marked' | 'partial' | 'missed' | 'upcoming' | 'moved' | string;
  due?: boolean;
  isExtra?: boolean;
  present?: number | null;
  makeup?: number | null;
  absent?: number | null;
  unreachable?: number | null;
  supplementary?: number | null;
  expected?: number | null;
  recorded?: number | null;
}

/**
 * Aggregates raw calendar sessions from `/api/class-sessions/calendar` for a specific reportDate.
 * Rules enforced (Section 4):
 * - Deduplicate sessions by `${date}:${classId}:${shiftId}:${sessionId ?? "slot"}`.
 * - Ignore moved sessions (`state === "moved"`).
 * - Include off-timetable makeup/extra sessions (`isExtra === true`).
 * - Distinguish upcoming sessions (`state === "upcoming"`) from ended/due sessions that are unmarked (`missed` or `partial`).
 * - Count student turns (lượt học sinh), not unique students.
 */
export function aggregateCalendarSessions(
  rawSessions: RawCalendarSession[],
  reportDate: string,
  attendanceBranchId: string,
  syncedAtISO?: string
): AttendanceSnapshot {
  const dedupedMap = new Map<string, RawCalendarSession>();

  for (const s of rawSessions || []) {
    if (!s) continue;
    const sessionDate = typeof s.date === 'string' ? s.date.slice(0, 10) : reportDate;
    if (sessionDate !== reportDate) continue;

    const classKey = s.classId !== undefined && s.classId !== null ? String(s.classId) : 'c0';
    const shiftKey = s.shiftId !== undefined && s.shiftId !== null ? String(s.shiftId) : 's0';
    const sessKey =
      s.sessionId !== undefined && s.sessionId !== null ? String(s.sessionId) : 'slot';
    const uniqueKey = `${sessionDate}:${classKey}:${shiftKey}:${sessKey}`;

    if (!dedupedMap.has(uniqueKey)) {
      dedupedMap.set(uniqueKey, s);
    } else {
      // Prefer a session entry with a concrete sessionId or more recorded data
      const prev = dedupedMap.get(uniqueKey)!;
      if ((s.recorded || 0) > (prev.recorded || 0) || (s.state === 'marked' && prev.state !== 'marked')) {
        dedupedMap.set(uniqueKey, s);
      }
    }
  }

  let present = 0;
  let makeup = 0;
  let absent = 0;
  let unreachable = 0;
  let supplementary = 0;
  let unmarkedCount = 0;

  let dueSessions = 0;
  let markedSessions = 0;
  let partialSessions = 0;
  let missedSessions = 0;
  let upcomingSessions = 0;

  for (const s of dedupedMap.values()) {
    const state = String(s.state || '').toLowerCase();

    // Do not count moved sessions
    if (state === 'moved') {
      continue;
    }

    // Distinguish sessions that have not yet occurred
    if (state === 'upcoming' || s.due === false) {
      if (state === 'upcoming') {
        upcomingSessions += 1;
        continue;
      }
      // If due === false and state is not marked/partial/missed, treat as upcoming
      if (state !== 'marked' && state !== 'partial' && state !== 'missed') {
        upcomingSessions += 1;
        continue;
      }
    }

    dueSessions += 1;

    const isMarkedOrPartial = state === 'marked' || state === 'partial';

    if (state === 'marked') {
      markedSessions += 1;
    } else if (state === 'partial') {
      partialSessions += 1;
    } else if (state === 'missed') {
      missedSessions += 1;
    }

    if (isMarkedOrPartial) {
      const sPresent = Math.max(0, Number(s.present) || 0);
      const sMakeup = Math.max(0, Number(s.makeup) || 0);
      const sAbsent = Math.max(0, Number(s.absent) || 0);
      const sUnreachable = Math.max(0, Number(s.unreachable) || 0);
      const sSupplementary = Math.max(0, Number(s.supplementary) || 0);

      // Preserve C (present), B (makeup), TC (supplementary), and absent as returned by API without type conversion
      present += sPresent;
      makeup += sMakeup;
      absent += sAbsent;
      unreachable += Math.min(sAbsent, sUnreachable);
      supplementary += sSupplementary;
    }

    // Calculate unmarked turns for sessions that have ended/started but are not fully marked.
    // Note: when recorded is omitted, NEVER include supplementary so TC never offsets unmarked core students.
    if (state === 'missed' || state === 'partial') {
      const expected = typeof s.expected === 'number' && s.expected > 0 ? s.expected : null;
      const recorded =
        typeof s.recorded === 'number' && s.recorded >= 0
          ? s.recorded
          : (Number(s.present) || 0) + (Number(s.absent) || 0) + (Number(s.makeup) || 0);

      if (expected !== null) {
        const diffUnmarked = Math.max(0, expected - recorded);
        unmarkedCount += diffUnmarked > 0 ? diffUnmarked : 1;
      } else {
        // Fallback when expected roster size is null on an un-marked ended session
        unmarkedCount += 1;
      }
    }
  }

  const totalAttending = present + makeup + supplementary;
  const excusedAbsent = Math.max(0, absent - unreachable);
  const totalRecorded = totalAttending + absent;

  return {
    attendanceBranchId: String(attendanceBranchId),
    present,
    makeup,
    totalAttending,
    absent,
    excusedAbsent,
    unreachable,
    supplementary,
    unmarkedCount,
    totalRecorded,
    dueSessions,
    markedSessions,
    partialSessions,
    missedSessions,
    upcomingSessions,
    syncStatus: 'synced',
    syncedAt: syncedAtISO || new Date().toISOString(),
    calculationVersion: CURRENT_CALCULATION_VERSION,
  };
}

/**
 * Computes recalculated v2 metrics (C + B + TC) for display from any snapshot
 * without mutating the stored historical snapshot or altering its saved reconciliation outcome.
 */
export function getRecalculatedSnapshotMetrics(
  snap: AttendanceSnapshot
): AttendanceSnapshot & { isLegacyFormula: boolean } {
  const supplementary = Math.max(0, Number(snap.supplementary) || 0);
  const totalAttending = snap.present + snap.makeup + supplementary;
  const totalRecorded = totalAttending + snap.absent;
  const isLegacyFormula =
    typeof snap.calculationVersion !== 'number' ||
    snap.calculationVersion < CURRENT_CALCULATION_VERSION;

  return {
    ...snap,
    supplementary,
    totalAttending,
    totalRecorded,
    isLegacyFormula,
  };
}

/**
 * Checks if live attendance data has changed compared to a previously saved report's snapshot (Section 9).
 * Upgrades from v1 (C+B) to v2 (C+B+TC) with identical underlying components do NOT trigger a false alert.
 */
export function hasAttendanceChangedSinceSnapshot(
  snapshot?: AttendanceSnapshot | null,
  live?: AttendanceSnapshot | AttendanceDailyRecord | null
): boolean {
  if (!snapshot || !live) return false;

  const snapSupp = Math.max(0, Number(snapshot.supplementary) || 0);
  const liveSupp = Math.max(0, Number(live.supplementary) || 0);

  if (
    snapshot.present !== live.present ||
    snapshot.makeup !== live.makeup ||
    snapSupp !== liveSupp ||
    snapshot.absent !== live.absent ||
    snapshot.excusedAbsent !== live.excusedAbsent ||
    snapshot.unreachable !== live.unreachable ||
    snapshot.unmarkedCount !== live.unmarkedCount
  ) {
    return true;
  }

  const snapVer = typeof snapshot.calculationVersion === 'number' ? snapshot.calculationVersion : 1;
  const liveVer = typeof live.calculationVersion === 'number' ? live.calculationVersion : 1;

  if (snapVer === liveVer) {
    return (
      snapshot.totalAttending !== live.totalAttending ||
      snapshot.totalRecorded !== live.totalRecorded
    );
  }

  const snapV2Attending = snapshot.present + snapshot.makeup + snapSupp;
  const liveV2Attending = live.present + live.makeup + liveSupp;
  const snapV2Recorded = snapV2Attending + snapshot.absent;
  const liveV2Recorded = liveV2Attending + live.absent;

  return snapV2Attending !== liveV2Attending || snapV2Recorded !== liveV2Recorded;
}

/**
 * Evaluates reconciliation between Group A (actual manager numbers) and Group B (automated software metrics).
 * Rules enforced (Section 6):
 * - Never mark as 'Số liệu khớp' simply because total students match when attending or absent counts differ.
 * - Priority of statuses:
 *   1. Unlinked branch -> 'Chưa liên kết cơ sở'
 *   2. Connection error (with no metrics) -> 'Lỗi kết nối'
 *   3. Not updated / no data -> 'Dữ liệu chưa được cập nhật'
 *   4. Actual numbers not entered yet -> 'Dữ liệu chưa được cập nhật'
 *   5. Any discrepancy in attending or absent -> 'Số liệu chênh lệch' (or if matching numbers but unmarkedCount > 0 -> 'Chưa hoàn thành điểm danh')
 *   6. When unmarkedCount > 0 and numbers match or before final check -> 'Chưa hoàn thành điểm danh'
 *   7. When attendingDiff === 0 && absentDiff === 0 && unmarkedCount === 0 -> 'Số liệu khớp'
 */
export function evaluateReconciliation(params: {
  actualAttending: number | null;
  actualAbsent: number | null;
  branch?: Pick<BranchConfig, 'attendanceBranchId'> | null;
  liveAttendance?: AttendanceDailyRecord | null;
  savedSnapshot?: AttendanceSnapshot | null;
  connectionError?: boolean;
}): ReconciliationEvaluation {
  const {
    actualAttending,
    actualAbsent,
    branch,
    liveAttendance,
    savedSnapshot,
    connectionError,
  } = params;

  const isLinked = Boolean(
    (branch?.attendanceBranchId && branch.attendanceBranchId.trim() !== '') ||
      savedSnapshot?.attendanceBranchId ||
      liveAttendance?.attendanceBranchId
  );

  // Use savedSnapshot for historical submitted reports unless we're actively editing with fresh live metrics;
  // also detect divergence between snapshot and live
  const snapshotDiverged = hasAttendanceChangedSinceSnapshot(savedSnapshot, liveAttendance);
  const effectiveMetrics: AttendanceSnapshot | null = savedSnapshot || liveAttendance || null;

  if (!isLinked && !effectiveMetrics) {
    return {
      status: 'unlinked',
      statusLabel: 'Chưa liên kết cơ sở',
      hasSoftwareMetrics: false,
      attendingDiff: null,
      absentDiff: null,
      totalDiff: null,
      requiresExplanation: false,
      snapshotDiverged: false,
      effectiveMetrics: null,
      latestLiveMetrics: liveAttendance || null,
    };
  }

  if (
    (connectionError || liveAttendance?.syncStatus === 'error') &&
    !effectiveMetrics
  ) {
    return {
      status: 'connection_error',
      statusLabel: 'Lỗi kết nối',
      hasSoftwareMetrics: false,
      attendingDiff: null,
      absentDiff: null,
      totalDiff: null,
      requiresExplanation: false,
      snapshotDiverged: false,
      effectiveMetrics: null,
      latestLiveMetrics: liveAttendance || null,
    };
  }

  if (!effectiveMetrics || effectiveMetrics.syncStatus === 'not_updated') {
    return {
      status: 'not_updated',
      statusLabel: 'Dữ liệu chưa được cập nhật',
      hasSoftwareMetrics: false,
      attendingDiff: null,
      absentDiff: null,
      totalDiff: null,
      requiresExplanation: false,
      snapshotDiverged: false,
      effectiveMetrics: null,
      latestLiveMetrics: liveAttendance || null,
    };
  }

  const hasActualInput =
    typeof actualAttending === 'number' &&
    !isNaN(actualAttending) &&
    typeof actualAbsent === 'number' &&
    !isNaN(actualAbsent);

  const attendingDiff = hasActualInput
    ? actualAttending! - effectiveMetrics.totalAttending
    : null;
  const absentDiff = hasActualInput ? actualAbsent! - effectiveMetrics.absent : null;
  const totalDiff = hasActualInput
    ? actualAttending! + actualAbsent! - effectiveMetrics.totalRecorded
    : null;

  // Important: Check both attendingDiff and absentDiff independently!
  // Even if totalDiff === 0, if attendingDiff !== 0 or absentDiff !== 0, it is a mismatch.
  const hasDiscrepancy =
    hasActualInput && (attendingDiff !== 0 || absentDiff !== 0);

  if (effectiveMetrics.unmarkedCount > 0 && !hasDiscrepancy) {
    return {
      status: 'incomplete_attendance',
      statusLabel: 'Chưa hoàn thành điểm danh',
      hasSoftwareMetrics: true,
      attendingDiff,
      absentDiff,
      totalDiff,
      requiresExplanation: false,
      snapshotDiverged,
      effectiveMetrics,
      latestLiveMetrics: liveAttendance || null,
    };
  }

  if (!hasActualInput) {
    return {
      status: effectiveMetrics.unmarkedCount > 0 ? 'incomplete_attendance' : 'not_updated',
      statusLabel:
        effectiveMetrics.unmarkedCount > 0
          ? 'Chưa hoàn thành điểm danh'
          : 'Dữ liệu chưa được cập nhật',
      hasSoftwareMetrics: true,
      attendingDiff: null,
      absentDiff: null,
      totalDiff: null,
      requiresExplanation: false,
      snapshotDiverged,
      effectiveMetrics,
      latestLiveMetrics: liveAttendance || null,
    };
  }

  if (hasDiscrepancy) {
    return {
      status: 'mismatched',
      statusLabel: 'Số liệu chênh lệch',
      hasSoftwareMetrics: true,
      attendingDiff,
      absentDiff,
      totalDiff,
      requiresExplanation: true,
      snapshotDiverged,
      effectiveMetrics,
      latestLiveMetrics: liveAttendance || null,
    };
  }

  if (effectiveMetrics.unmarkedCount > 0) {
    return {
      status: 'incomplete_attendance',
      statusLabel: 'Chưa hoàn thành điểm danh',
      hasSoftwareMetrics: true,
      attendingDiff,
      absentDiff,
      totalDiff,
      requiresExplanation: false,
      snapshotDiverged,
      effectiveMetrics,
      latestLiveMetrics: liveAttendance || null,
    };
  }

  return {
    status: 'matched',
    statusLabel: 'Số liệu khớp',
    hasSoftwareMetrics: true,
    attendingDiff: 0,
    absentDiff: 0,
    totalDiff: 0,
    requiresExplanation: false,
    snapshotDiverged,
    effectiveMetrics,
    latestLiveMetrics: liveAttendance || null,
  };
}

/**
 * Normalizes a Vietnamese branch name for fuzzy matching (Section 3).
 */
export function normalizeVietnameseBranchName(name: string): string {
  return (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\b(co so|chi nhanh|trung tam|viet bac|he thong|giao duc)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Auto-suggests the best matching remote branch for a baocao branch name (Section 3).
 */
export function suggestRemoteBranchMatch(
  localBranchName: string,
  remoteBranches: RemoteBranchItem[]
): RemoteBranchItem | null {
  const normLocal = normalizeVietnameseBranchName(localBranchName);
  if (!normLocal) return null;

  // 1. Exact normalized match
  for (const rb of remoteBranches) {
    const normRemote = normalizeVietnameseBranchName(rb.name);
    if (normRemote && normRemote === normLocal) {
      return rb;
    }
  }

  // 2. Substring inclusion match
  for (const rb of remoteBranches) {
    const normRemote = normalizeVietnameseBranchName(rb.name);
    if (
      normRemote &&
      (normRemote.includes(normLocal) || normLocal.includes(normRemote))
    ) {
      return rb;
    }
  }

  return null;
}

/**
 * Detects duplicate attendanceBranchId assignments across branches (Section 3).
 * Returns a map of attendanceBranchId -> array of branchNames using it (only for duplicates >= 2).
 */
export function findDuplicateBranchLinks(
  mappings: Array<{ branchCode: string; branchName: string; attendanceBranchId?: string }>
): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};
  for (const item of mappings) {
    const id = item.attendanceBranchId?.trim();
    if (!id) continue;
    if (!grouped[id]) grouped[id] = [];
    grouped[id].push(item.branchName);
  }
  const duplicates: Record<string, string[]> = {};
  for (const [id, names] of Object.entries(grouped)) {
    if (names.length > 1) {
      duplicates[id] = names;
    }
  }
  return duplicates;
}

/**
 * Merges default branches with existing Firestore branch documents without losing attendanceBranchId links (Section 3).
 */
export function mergeDefaultBranchesPreservingLinks(
  defaultBranches: Omit<BranchConfig, 'id' | 'authorUid' | 'createdAt' | 'updatedAt'>[],
  existingBranches: BranchConfig[]
): Array<Omit<BranchConfig, 'id' | 'authorUid' | 'createdAt' | 'updatedAt'>> {
  const existingMap = new Map<string, BranchConfig>();
  for (const b of existingBranches) {
    existingMap.set(b.branchCode, b);
  }

  return defaultBranches.map((def) => {
    const prev = existingMap.get(def.branchCode);
    if (!prev) {
      return { ...def };
    }
    return {
      ...def,
      managerName: prev.managerName || def.managerName,
      ...(prev.managerEmail ? { managerEmail: prev.managerEmail } : {}),
      ...(prev.attendanceBranchId ? { attendanceBranchId: prev.attendanceBranchId } : {}),
      ...(prev.attendanceBranchName ? { attendanceBranchName: prev.attendanceBranchName } : {}),
    };
  });
}

export const DEFAULT_VIET_BAC_BRANCHES: Omit<BranchConfig, 'id' | 'authorUid' | 'createdAt' | 'updatedAt'>[] = [
  { branchCode: 'lam-thao', branchName: 'Lâm Thao', managerName: 'Ban Quản lý Cơ sở Lâm Thao', attendanceBranchId: '6', attendanceBranchName: 'Lâm Thao', sortOrder: 1, isActive: true },
  { branchCode: 'ha-thuong', branchName: 'Hà Thượng', managerName: 'Ban Quản lý Cơ sở Hà Thượng', attendanceBranchId: '2', attendanceBranchName: 'Hà Thượng', sortOrder: 2, isActive: true },
  { branchCode: 'quang-vinh', branchName: 'Quang Vinh', managerName: 'Ban Quản lý Cơ sở Quang Vinh', attendanceBranchId: '10', attendanceBranchName: 'Quang Vinh', sortOrder: 3, isActive: true },
  { branchCode: 'hung-son', branchName: 'Hùng Sơn', managerName: 'Ban Quản lý Cơ sở Hùng Sơn', attendanceBranchId: '1', attendanceBranchName: 'Hùng Sơn', sortOrder: 4, isActive: true },
  { branchCode: 'chan-mong', branchName: 'Chân Mộng', managerName: 'Ban Quản lý Cơ sở Chân Mộng', attendanceBranchId: '9', attendanceBranchName: 'Chân Mộng', sortOrder: 5, isActive: true },
  { branchCode: 'nong-trang', branchName: 'Nông Trang', managerName: 'Ban Quản lý Cơ sở Nông Trang', attendanceBranchId: '4', attendanceBranchName: 'Nông Trang', sortOrder: 6, isActive: true },
  { branchCode: 'tam-nong', branchName: 'Tam Nông', managerName: 'Ban Quản lý Cơ sở Tam Nông', attendanceBranchId: '7', attendanceBranchName: 'Tam Nông', sortOrder: 7, isActive: true },
  { branchCode: 'thanh-mieu', branchName: 'Thanh Miếu', managerName: 'Ban Quản lý Cơ sở Thanh Miếu', attendanceBranchId: '5', attendanceBranchName: 'Thanh Miếu', sortOrder: 8, isActive: true },
];

export interface SampleReportSeed {
  branchCode: string;
  branchName: string;
  attendingCount: number;
  absentCount: number;
  softwareStudentCount: number;
  softwareDeploymentNotes: string;
  generalNotes: string;
  teacherWorkNotes: string;
  issuesAndProposals: string;
  hasUrgentIssue: boolean;
}

export const SAMPLE_REPORTS_DATA: SampleReportSeed[] = [
  {
    branchCode: 'lam-thao',
    branchName: 'Lâm Thao',
    attendingCount: 50,
    absentCount: 3,
    softwareStudentCount: 53,
    softwareDeploymentNotes: 'Đã đồng bộ 100% sĩ số và điểm danh trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'ha-thuong',
    branchName: 'Hà Thượng',
    attendingCount: 282,
    absentCount: 4,
    softwareStudentCount: 286,
    softwareDeploymentNotes: 'Đã cập nhật đủ sĩ số và điểm danh trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'quang-vinh',
    branchName: 'Quang Vinh',
    attendingCount: 17,
    absentCount: 1,
    softwareStudentCount: 18,
    softwareDeploymentNotes: 'Đã đồng bộ 100% sĩ số trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'hung-son',
    branchName: 'Hùng Sơn',
    attendingCount: 602,
    absentCount: 138,
    softwareStudentCount: 735,
    softwareDeploymentNotes: 'Đang rà soát cập nhật bổ sung 05 học sinh mới lên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Tạm thời hôm nay không có khó khăn và tạm thời chưa có đề xuất.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'chan-mong',
    branchName: 'Chân Mộng',
    attendingCount: 36,
    absentCount: 3,
    softwareStudentCount: 39,
    softwareDeploymentNotes: 'Đã đồng bộ 100% sĩ số trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'nong-trang',
    branchName: 'Nông Trang',
    attendingCount: 131,
    absentCount: 34,
    softwareStudentCount: 165,
    softwareDeploymentNotes: 'Đã cập nhật đủ sĩ số và điểm danh trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'tam-nong',
    branchName: 'Tam Nông',
    attendingCount: 5,
    absentCount: 7,
    softwareStudentCount: 12,
    softwareDeploymentNotes: 'Đã đồng bộ 100% sĩ số trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'thanh-mieu',
    branchName: 'Thanh Miếu',
    attendingCount: 31,
    absentCount: 10,
    softwareStudentCount: 41,
    softwareDeploymentNotes: 'Đã đồng bộ 100% sĩ số trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
];

export function getActualTotalStudents(report: Pick<DailyReport, 'attendingCount' | 'absentCount'>): number {
  return report.attendingCount + report.absentCount;
}

/**
 * Returns the software recorded student count for a report if available (either from attendanceSnapshot.totalRecorded
 * or legacy softwareStudentCount on historical reports), or null if no software data exists.
 * Never defaults missing software figures to actual figures (Section 5 & Section 8).
 */
export function getAvailableSoftwareStudentCount(
  report?: Pick<DailyReport, 'attendanceSnapshot' | 'softwareStudentCount'> | null,
  liveRecord?: AttendanceDailyRecord | null
): number | null {
  if (report?.attendanceSnapshot && typeof report.attendanceSnapshot.totalRecorded === 'number') {
    return report.attendanceSnapshot.totalRecorded;
  }
  if (
    liveRecord &&
    (liveRecord.syncStatus === 'synced' || liveRecord.syncStatus === 'stale') &&
    typeof liveRecord.totalRecorded === 'number'
  ) {
    return liveRecord.totalRecorded;
  }
  if (report && typeof report.softwareStudentCount === 'number') {
    return report.softwareStudentCount;
  }
  return null;
}

export function getSoftwareRecordedCountOrNull(
  report?: Pick<DailyReport, 'attendanceSnapshot' | 'softwareStudentCount'> | null,
  liveRecord?: AttendanceDailyRecord | null
): number | null {
  return getAvailableSoftwareStudentCount(report, liveRecord);
}

export function getSoftwareStudentCount(
  report: Pick<DailyReport, 'attendingCount' | 'absentCount' | 'softwareStudentCount' | 'attendanceSnapshot'>
): number {
  if (report.attendanceSnapshot && typeof report.attendanceSnapshot.totalRecorded === 'number') {
    return report.attendanceSnapshot.totalRecorded;
  }
  return typeof report.softwareStudentCount === 'number'
    ? report.softwareStudentCount
    : report.attendingCount + report.absentCount;
}

export function formatNumberVN(num: number): string {
  return num.toLocaleString('vi-VN');
}

export function formatSignedDiffVN(diff: number | null): string {
  if (diff === null || isNaN(diff)) return '—';
  if (diff === 0) return '0';
  return diff > 0 ? `+${formatNumberVN(diff)}` : formatNumberVN(diff);
}

export function formatDateVN(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [year, month, day] = isoDate.split('-');
  return `${day}/${month}/${year}`;
}

export function formatDateTimeVN(isoString?: string | null): string {
  if (!isoString) return 'Chưa có';
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return isoString;
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function getTodayISO(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
