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

export const CURRENT_CALCULATION_VERSION = 3;

export type AttendanceSessionState =
  | 'marked'
  | 'partial'
  | 'missed'
  | 'upcoming'
  | 'moved'
  | 'notTaught';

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
  unmarkedStatus?: 'known' | 'unknown';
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

export interface AttendanceClassSummary {
  classId: string;
  className: string;
  subjectName: string;
  teacherName: string;
  attendingCount: number;
  presentCount: number;
  makeupCount: number;
  supplementaryCount: number;
  absentCount: number;
  unreachableCount: number;
  totalStudents: number;
  sessionStates: string[];
  shiftLabel?: string;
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
  dataSource?: 'api' | 'cache' | 'stale_cache';
  classSummaries?: AttendanceClassSummary[];
}

export type ClassIncidentCategory =
  | 'attendance'
  | 'academic'
  | 'conduct'
  | 'parent'
  | 'retention'
  | 'class_facility';

export type ClassIncidentStatus = 'new' | 'in_progress' | 'overdue' | 'resolved';

export interface ClassDailyStatusRow {
  classId: string;
  className: string;
  subjectName: string;
  teacherName: string;
  attendingCount: number;
  totalStudents: number;
  source: 'app' | 'manual';
  anomalyNote: string;
}

export interface ClassIncidentItem {
  id: string;
  category: ClassIncidentCategory;
  className: string;
  studentName: string;
  issueDescription: string;
  occurrenceCount: number;
  actionsTaken: string;
  parentFeedback: string;
  proposedPlan: string;
  owner: string;
  dueDate: string;
  status: ClassIncidentStatus;
  overdueReason?: string;
  alternativePlan?: string;
  carriedOverFromDate?: string;
  isUrgentEscalation?: boolean;
}

export interface ClassIncidentSummaryCounts {
  newCount: number;
  inProgressCount: number;
  overdueCount: number;
  resolvedCount: number;
}

export interface ParentSignatureMetrics {
  signedCount?: number;
  totalCount?: number;
  ratePercent: number | null;
  note?: string;
}

export interface ClassIncidentReport {
  summary: ClassIncidentSummaryCounts;
  classRows: ClassDailyStatusRow[];
  incidents: ClassIncidentItem[];
  parentSignature?: ParentSignatureMetrics;
  boardSupportRequests: string;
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
  classIncidentReport?: ClassIncidentReport;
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

export interface RawCalendarClass {
  classId: number | string;
  name?: string;
  type?: string;
  gradeLevel?: number | string | null;
  subjectId?: number | string | null;
  subjectName?: string | null;
  teachers?: unknown[];
}

export interface RawCalendarSession {
  sessionId?: number | string | null;
  classId?: number | string;
  date?: string;
  shiftId?: number | string;
  shiftName?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  state?: AttendanceSessionState | string;
  due?: boolean;
  isExtra?: boolean;
  present?: number | null;
  makeup?: number | null;
  supplementary?: number | null;
  absent?: number | null;
  unreachable?: number | null;
  absentMadeUp?: number | null;
  unreachableMadeUp?: number | null;
  expected?: number | null;
  recorded?: number | null;
  movedTo?: { date?: string; shiftId?: number | string } | string | null;
  movedFrom?: { date?: string; shiftId?: number | string } | string | null;
  markedAt?: string | null;
  markedBy?: string | null;
  markedByRole?: string | null;
  // Optional direct unmarked fields if server ever supplies them directly
  unmarked?: number | null;
  unmarkedCount?: number | null;
}

export interface RawCalendarResponse {
  classes: RawCalendarClass[];
  sessions: RawCalendarSession[];
}

export interface SessionEvaluationLog {
  sessionId: number | string | null;
  classId: number | string | null;
  date: string;
  shiftId: number | string | null;
  state: string;
  due: boolean | null;
  isExtra: boolean | null;
  expected: number | null;
  recorded: number | null;
  present: number | null;
  makeup: number | null;
  supplementary: number | null;
  absent: number | null;
  includedInAttendanceTotals: boolean;
  includedInMarkingTotals: boolean;
  exclusionReason: string | null;
}

export interface AggregateCalendarOptions {
  syncedAtISO?: string;
  onSessionEvaluated?: (log: SessionEvaluationLog) => void;
  onDuplicateConflict?: (info: {
    uniqueKey: string;
    sessionId: number | string | null;
    reason: string;
  }) => void;
}

function getNormalizedSessionTimestamp(val?: string | null): number {
  if (!val) return -1;
  const t = Date.parse(val);
  return Number.isFinite(t) ? t : -1;
}

function areSessionRecordsEquivalent(a: RawCalendarSession, b: RawCalendarSession): boolean {
  return (
    String(a.state || '').toLowerCase() === String(b.state || '').toLowerCase() &&
    Boolean(a.due) === Boolean(b.due) &&
    Boolean(a.isExtra) === Boolean(b.isExtra) &&
    (a.present ?? null) === (b.present ?? null) &&
    (a.makeup ?? null) === (b.makeup ?? null) &&
    (a.supplementary ?? null) === (b.supplementary ?? null) &&
    (a.absent ?? null) === (b.absent ?? null) &&
    (a.unreachable ?? null) === (b.unreachable ?? null) &&
    (a.expected ?? null) === (b.expected ?? null) &&
    (a.recorded ?? null) === (b.recorded ?? null) &&
    (a.markedAt ?? null) === (b.markedAt ?? null)
  );
}

function choosePreferredDuplicateSession(
  prev: RawCalendarSession,
  next: RawCalendarSession
): RawCalendarSession {
  const prevMarkedAt = getNormalizedSessionTimestamp(prev.markedAt);
  const nextMarkedAt = getNormalizedSessionTimestamp(next.markedAt);
  if (nextMarkedAt !== prevMarkedAt) {
    return nextMarkedAt > prevMarkedAt ? next : prev;
  }

  const prevHasSid = prev.sessionId !== undefined && prev.sessionId !== null && String(prev.sessionId) !== '';
  const nextHasSid = next.sessionId !== undefined && next.sessionId !== null && String(next.sessionId) !== '';
  if (nextHasSid !== prevHasSid) {
    return nextHasSid ? next : prev;
  }

  const prevState = String(prev.state || '').toLowerCase();
  const nextState = String(next.state || '').toLowerCase();
  const stateRank = (st: string) =>
    st === 'marked' ? 4 : st === 'partial' ? 3 : st === 'missed' ? 2 : st === 'upcoming' ? 1 : 0;
  if (stateRank(nextState) !== stateRank(prevState)) {
    return stateRank(nextState) > stateRank(prevState) ? next : prev;
  }

  // Fallback to the latest entry returned by the API without picking simply by recorded size
  return next;
}

/**
 * Aggregates raw calendar sessions from `/api/class-sessions/calendar` for a specific reportDate.
 * Standardized rules:
 * - Separate attendance turn totals (C, B, TC, absent) from marking obligation totals (dueSessions, unmarkedCount).
 * - Deduplicate by concrete sessionId when non-null, and preserve distinct null-sessionId slots (by class, shift, isExtra, time, state, movedFrom).
 * - Never exclude valid C/B/TC/absent turns just because due === false or isExtra === true.
 * - Never deduct absentMadeUp from absent, and never convert between present/makeup/supplementary.
 * - Ignore moved and notTaught sessions for attendance & marking obligations.
 * - Never fabricate unmarkedCount (+1 when diff=0, +1 when expected=null, or deducing recorded from present+absent+makeup).
 */
export function aggregateCalendarSessions(
  rawSessions: RawCalendarSession[],
  reportDate: string,
  attendanceBranchId: string,
  syncedAtISOOrOptions?: string | AggregateCalendarOptions
): AttendanceSnapshot {
  const opts: AggregateCalendarOptions =
    typeof syncedAtISOOrOptions === 'string'
      ? { syncedAtISO: syncedAtISOOrOptions }
      : syncedAtISOOrOptions || {};

  const dedupedMap = new Map<string, RawCalendarSession>();

  for (const s of rawSessions || []) {
    if (!s || typeof s !== 'object') continue;
    const sessionDate = typeof s.date === 'string' ? s.date.slice(0, 10) : reportDate;
    if (sessionDate !== reportDate) continue;

    const hasSessionId =
      s.sessionId !== undefined && s.sessionId !== null && String(s.sessionId).trim() !== '';

    const classKey = s.classId !== undefined && s.classId !== null ? String(s.classId) : 'c0';
    const shiftKey = s.shiftId !== undefined && s.shiftId !== null ? String(s.shiftId) : 's0';
    const extraKey = s.isExtra ? 'extra' : 'regular';
    const timeKey = `${s.startTime || ''}-${s.endTime || ''}`;
    const stateKey = String(s.state || '').toLowerCase();
    const movedFromKey = s.movedFrom ? JSON.stringify(s.movedFrom) : '';

    const uniqueKey = hasSessionId
      ? `sid:${sessionDate}:${String(s.sessionId).trim()}`
      : `slot:${sessionDate}:${classKey}:${shiftKey}:${extraKey}:${timeKey}:${stateKey}:${movedFromKey}`;

    if (!dedupedMap.has(uniqueKey)) {
      dedupedMap.set(uniqueKey, s);
    } else {
      const prev = dedupedMap.get(uniqueKey)!;
      if (!areSessionRecordsEquivalent(prev, s)) {
        if (opts.onDuplicateConflict) {
          opts.onDuplicateConflict({
            uniqueKey,
            sessionId: s.sessionId ?? null,
            reason: 'Conflicting duplicate calendar session payload for same identifier',
          });
        } else {
          console.warn('[VietBacAggregate][DuplicateConflict]', {
            uniqueKey,
            sessionId: s.sessionId ?? null,
            reportDate,
          });
        }
        dedupedMap.set(uniqueKey, choosePreferredDuplicateSession(prev, s));
      }
    }
  }

  let present = 0;
  let makeup = 0;
  let absent = 0;
  let unreachable = 0;
  let supplementary = 0;
  let unmarkedCount = 0;
  let hasUnknownUnmarked = false;

  let dueSessions = 0;
  let markedSessions = 0;
  let partialSessions = 0;
  let missedSessions = 0;
  let upcomingSessions = 0;

  for (const s of dedupedMap.values()) {
    const state = String(s.state || '').toLowerCase();
    const sessionDate = typeof s.date === 'string' ? s.date.slice(0, 10) : reportDate;
    const isNotTaught = state === 'nottaught' || state === 'not_taught';

    let includedInAttendanceTotals = false;
    let includedInMarkingTotals = false;
    let exclusionReason: string | null = null;

    if (state === 'moved') {
      exclusionReason = 'state_moved';
    } else if (isNotTaught) {
      exclusionReason = 'state_nottaught';
    } else if (state === 'upcoming') {
      upcomingSessions += 1;
      exclusionReason = 'state_upcoming';
    } else {
      // Track 1: Attendance turns (C, B, TC, absent) — include marked/partial regardless of due=false or isExtra=true
      if (state === 'marked' || state === 'partial') {
        const sPresent = Math.max(0, Number(s.present) || 0);
        const sMakeup = Math.max(0, Number(s.makeup) || 0);
        const sAbsent = Math.max(0, Number(s.absent) || 0);
        const sUnreachable = Math.max(0, Number(s.unreachable) || 0);
        const sSupplementary = Math.max(0, Number(s.supplementary) || 0);

        // Preserve C, B, TC, and absent exactly as returned by server; never subtract absentMadeUp
        present += sPresent;
        makeup += sMakeup;
        absent += sAbsent;
        unreachable += Math.min(sAbsent, sUnreachable);
        supplementary += sSupplementary;
        includedInAttendanceTotals = true;
      }

      // Track 2: Marking obligations — ONLY when server states due === true
      if (s.due !== true) {
        exclusionReason = includedInAttendanceTotals
          ? 'due_false_attendance_only'
          : 'due_false';
      } else {
        includedInMarkingTotals = true;
        dueSessions += 1;

        if (state === 'marked') {
          markedSessions += 1;
        } else if (state === 'partial') {
          partialSessions += 1;
        } else if (state === 'missed') {
          missedSessions += 1;
        }

        if (state === 'partial' || state === 'missed') {
          const directUnmarked =
            typeof s.unmarked === 'number' && Number.isFinite(s.unmarked) && s.unmarked >= 0
              ? s.unmarked
              : typeof s.unmarkedCount === 'number' &&
                Number.isFinite(s.unmarkedCount) &&
                s.unmarkedCount >= 0
              ? s.unmarkedCount
              : null;

          if (directUnmarked !== null) {
            unmarkedCount += directUnmarked;
          } else {
            const expected =
              typeof s.expected === 'number' && Number.isFinite(s.expected) && s.expected >= 0
                ? s.expected
                : null;
            const recorded =
              typeof s.recorded === 'number' && Number.isFinite(s.recorded) && s.recorded >= 0
                ? s.recorded
                : null;

            if (expected === null) {
              // Cannot know how many students were expected -> indeterminate, do NOT add 1
              hasUnknownUnmarked = true;
            } else if (expected === 0) {
              // Zero students expected -> zero unmarked
              unmarkedCount += 0;
            } else if (recorded !== null) {
              unmarkedCount += Math.max(0, expected - recorded);
            } else if (
              state === 'missed' &&
              (s.sessionId === null || s.sessionId === undefined) &&
              (Number(s.present) || 0) === 0 &&
              (Number(s.absent) || 0) === 0 &&
              (Number(s.makeup) || 0) === 0
            ) {
              // Real server contract for un-started missed sessions: sessionId=null, recorded=null, 0 marked => full expected roster is unmarked
              unmarkedCount += expected;
            } else {
              // Partial session or recorded=null with non-zero counts -> do NOT deduce recorded from present+absent+makeup
              hasUnknownUnmarked = true;
            }
          }
        }
      }
    }

    if (opts.onSessionEvaluated) {
      opts.onSessionEvaluated({
        sessionId: s.sessionId ?? null,
        classId: s.classId ?? null,
        date: sessionDate,
        shiftId: s.shiftId ?? null,
        state: String(s.state ?? ''),
        due: typeof s.due === 'boolean' ? s.due : null,
        isExtra: typeof s.isExtra === 'boolean' ? s.isExtra : null,
        expected: typeof s.expected === 'number' ? s.expected : null,
        recorded: typeof s.recorded === 'number' ? s.recorded : null,
        present: typeof s.present === 'number' ? s.present : null,
        makeup: typeof s.makeup === 'number' ? s.makeup : null,
        supplementary: typeof s.supplementary === 'number' ? s.supplementary : null,
        absent: typeof s.absent === 'number' ? s.absent : null,
        includedInAttendanceTotals,
        includedInMarkingTotals,
        exclusionReason,
      });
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
    unmarkedStatus: hasUnknownUnmarked ? 'unknown' : 'known',
    totalRecorded,
    dueSessions,
    markedSessions,
    partialSessions,
    missedSessions,
    upcomingSessions,
    syncStatus: 'synced',
    syncedAt: opts.syncedAtISO || new Date().toISOString(),
    calculationVersion: CURRENT_CALCULATION_VERSION,
  };
}

function extractTeacherNamesFromClass(rawClass?: RawCalendarClass | null): string {
  if (!rawClass) return 'Chưa phân công';
  const rawTeachers = rawClass.teachers;
  if (Array.isArray(rawTeachers) && rawTeachers.length > 0) {
    const names = rawTeachers
      .map((t) => {
        if (typeof t === 'string') return t.trim();
        if (t && typeof t === 'object') {
          const obj = t as Record<string, unknown>;
          const candidate =
            obj.fullName || obj.name || obj.teacherName || obj.displayName || obj.username;
          return typeof candidate === 'string' ? candidate.trim() : '';
        }
        return '';
      })
      .filter(Boolean);
    if (names.length > 0) {
      return Array.from(new Set(names)).join(', ');
    }
  }
  return 'Chưa phân công';
}

/**
 * Builds per-class attendance summaries from `/api/class-sessions/calendar` (`classes` + `sessions`)
 * so managers see each class's name, subject, teacher, and app-sourced attending/total ratio without re-typing.
 */
export function buildClassSummariesFromCalendar(
  rawClasses: RawCalendarClass[],
  rawSessions: RawCalendarSession[],
  reportDate: string
): AttendanceClassSummary[] {
  const classInfoMap = new Map<string, RawCalendarClass>();
  for (const c of rawClasses || []) {
    if (!c || typeof c !== 'object' || c.classId === undefined || c.classId === null) continue;
    classInfoMap.set(String(c.classId), c);
  }

  // Deduplicate sessions for reportDate using the same key rules as aggregateCalendarSessions
  const dedupedMap = new Map<string, RawCalendarSession>();
  for (const s of rawSessions || []) {
    if (!s || typeof s !== 'object') continue;
    const sessionDate = typeof s.date === 'string' ? s.date.slice(0, 10) : reportDate;
    if (sessionDate !== reportDate) continue;

    const hasSessionId =
      s.sessionId !== undefined && s.sessionId !== null && String(s.sessionId).trim() !== '';
    const classKey = s.classId !== undefined && s.classId !== null ? String(s.classId) : 'c0';
    const shiftKey = s.shiftId !== undefined && s.shiftId !== null ? String(s.shiftId) : 's0';
    const extraKey = s.isExtra ? 'extra' : 'regular';
    const timeKey = `${s.startTime || ''}-${s.endTime || ''}`;
    const stateKey = String(s.state || '').toLowerCase();
    const movedFromKey = s.movedFrom ? JSON.stringify(s.movedFrom) : '';

    const uniqueKey = hasSessionId
      ? `sid:${sessionDate}:${String(s.sessionId).trim()}`
      : `slot:${sessionDate}:${classKey}:${shiftKey}:${extraKey}:${timeKey}:${stateKey}:${movedFromKey}`;

    if (!dedupedMap.has(uniqueKey)) {
      dedupedMap.set(uniqueKey, s);
    } else {
      const prev = dedupedMap.get(uniqueKey)!;
      if (!areSessionRecordsEquivalent(prev, s)) {
        dedupedMap.set(uniqueKey, choosePreferredDuplicateSession(prev, s));
      }
    }
  }

  interface ClassAcc {
    classId: string;
    className: string;
    subjectName: string;
    teacherName: string;
    presentCount: number;
    makeupCount: number;
    supplementaryCount: number;
    absentCount: number;
    unreachableCount: number;
    expectedSum: number;
    hasExpected: boolean;
    states: Set<string>;
    shifts: Set<string>;
  }

  const accMap = new Map<string, ClassAcc>();

  for (const s of dedupedMap.values()) {
    const state = String(s.state || '').toLowerCase();
    if (state === 'moved' || state === 'nottaught' || state === 'not_taught') continue;

    const classId =
      s.classId !== undefined && s.classId !== null && String(s.classId).trim() !== ''
        ? String(s.classId).trim()
        : 'unknown';

    let acc = accMap.get(classId);
    if (!acc) {
      const meta = classInfoMap.get(classId);
      acc = {
        classId,
        className:
          meta && typeof meta.name === 'string' && meta.name.trim()
            ? meta.name.trim()
            : `Lớp #${classId}`,
        subjectName:
          meta && typeof meta.subjectName === 'string' && meta.subjectName.trim()
            ? meta.subjectName.trim()
            : 'Chưa rõ môn',
        teacherName: extractTeacherNamesFromClass(meta),
        presentCount: 0,
        makeupCount: 0,
        supplementaryCount: 0,
        absentCount: 0,
        unreachableCount: 0,
        expectedSum: 0,
        hasExpected: false,
        states: new Set<string>(),
        shifts: new Set<string>(),
      };
      accMap.set(classId, acc);
    }

    if (state) acc.states.add(state);
    if (s.startTime && s.endTime) {
      acc.shifts.add(`${s.startTime}-${s.endTime}`);
    } else if (s.shiftName) {
      acc.shifts.add(String(s.shiftName));
    }

    if (state === 'marked' || state === 'partial') {
      const p = Math.max(0, Number(s.present) || 0);
      const m = Math.max(0, Number(s.makeup) || 0);
      const supp = Math.max(0, Number(s.supplementary) || 0);
      const ab = Math.max(0, Number(s.absent) || 0);
      const unr = Math.min(ab, Math.max(0, Number(s.unreachable) || 0));
      acc.presentCount += p;
      acc.makeupCount += m;
      acc.supplementaryCount += supp;
      acc.absentCount += ab;
      acc.unreachableCount += unr;
    }

    if (typeof s.expected === 'number' && Number.isFinite(s.expected) && s.expected >= 0) {
      acc.expectedSum += s.expected;
      acc.hasExpected = true;
    }
  }

  return Array.from(accMap.values())
    .map((acc) => {
      const attendingCount = acc.presentCount + acc.makeupCount + acc.supplementaryCount;
      const recordedTotal = attendingCount + acc.absentCount;
      const totalStudents =
        acc.hasExpected && acc.expectedSum > 0 ? acc.expectedSum : recordedTotal;

      return {
        classId: acc.classId,
        className: acc.className,
        subjectName: acc.subjectName,
        teacherName: acc.teacherName,
        attendingCount,
        presentCount: acc.presentCount,
        makeupCount: acc.makeupCount,
        supplementaryCount: acc.supplementaryCount,
        absentCount: acc.absentCount,
        unreachableCount: acc.unreachableCount,
        totalStudents,
        sessionStates: Array.from(acc.states),
        ...(acc.shifts.size > 0 ? { shiftLabel: Array.from(acc.shifts).join(', ') } : {}),
      };
    })
    .sort((a, b) => a.className.localeCompare(b.className, 'vi'));
}

export interface ClassIncidentCategoryMeta {
  key: ClassIncidentCategory;
  label: string;
  shortLabel: string;
  guideline: string;
  quickPresets: string[];
}

export const CLASS_INCIDENT_CATEGORIES: ClassIncidentCategoryMeta[] = [
  {
    key: 'attendance',
    label: 'Chuyên cần',
    shortLabel: 'Chuyên cần',
    guideline:
      'Báo ngay trong ngày các trường hợp nghỉ không phép; nghỉ từ 3 buổi liên tiếp; nghỉ từ 3 buổi trong tháng; nghỉ quá 7 ngày chưa học bù; đi muộn, về sớm từ 3 lần trong tháng.',
    quickPresets: [
      'Nghỉ không phép (báo trong ngày)',
      'Nghỉ từ 3 buổi liên tiếp',
      'Nghỉ từ 3 buổi trong tháng',
      'Nghỉ quá 7 ngày chưa học bù',
      'Đi muộn / về sớm từ 3 lần trong tháng',
    ],
  },
  {
    key: 'academic',
    label: 'Học tập',
    shortLabel: 'Học tập',
    guideline:
      'Báo quá 2 buổi chưa có chữ ký phụ huynh; không làm bài tập từ 2 buổi liên tiếp; học sinh điểm kém, sa sút hoặc không theo kịp lớp (báo sau bài kiểm tra hoặc ngay khi GV phát hiện).',
    quickPresets: [
      'Quá 2 buổi chưa có chữ ký phụ huynh',
      'Không làm bài tập từ 2 buổi liên tiếp',
      'Điểm kém / sa sút sau bài kiểm tra',
      'Không theo kịp chương trình lớp',
    ],
  },
  {
    key: 'conduct',
    label: 'Ý thức',
    shortLabel: 'Ý thức',
    guideline: 'Báo các trường hợp vi phạm nền nếp nặng hoặc lặp lại nhiều lần.',
    quickPresets: [
      'Vi phạm nền nếp nặng',
      'Vi phạm nền nếp lặp lại nhiều lần',
      'Mất trật tự, ảnh hưởng giờ học',
    ],
  },
  {
    key: 'parent',
    label: 'Phụ huynh',
    shortLabel: 'Phụ huynh',
    guideline:
      'Báo các trường hợp đã gọi 2 lần không liên lạc được. Mọi phản ánh, khiếu nại phải báo trong ngày (khiếu nại lớn báo trong vòng 2 giờ).',
    quickPresets: [
      'Đã gọi 2 lần không liên lạc được',
      'Phụ huynh phản ánh tình hình học tập / lớp học',
      'Phụ huynh khiếu nại (cần xử lý gấp trong 2 giờ)',
    ],
  },
  {
    key: 'retention',
    label: 'Giữ học sinh',
    shortLabel: 'Giữ HS',
    guideline:
      'Khi biết học sinh có ý định nghỉ hoặc nợ học phí kéo dài, quản lý phải báo ngay.',
    quickPresets: [
      'Học sinh có ý định nghỉ học',
      'Nợ học phí kéo dài',
      'Phụ huynh đề nghị bảo lưu / chuyển lớp',
    ],
  },
  {
    key: 'class_facility',
    label: 'Lớp học và cơ sở',
    shortLabel: 'Lớp & Cơ sở',
    guideline:
      'Báo trong ngày việc giáo viên nghỉ, đi muộn, dạy thay và các vấn đề về cơ sở vật chất (GV vi phạm báo trong 2 giờ; mất an toàn HS báo ngay).',
    quickPresets: [
      'Giáo viên nghỉ / bố trí dạy thay',
      'Giáo viên đi muộn',
      'Giáo viên vi phạm quy định (báo trong 2 giờ)',
      'Sự cố cơ sở vật chất / trang thiết bị',
      'Mất an toàn học sinh (báo ngay lập tức)',
    ],
  },
];

export const CLASS_INCIDENT_STATUS_LABELS: Record<ClassIncidentStatus, string> = {
  new: 'Mới',
  in_progress: 'Đang xử lý',
  overdue: 'Quá hạn',
  resolved: 'Đã xong',
};

export function getClassIncidentCategoryLabel(category: ClassIncidentCategory): string {
  return (
    CLASS_INCIDENT_CATEGORIES.find((c) => c.key === category)?.label || 'Khác'
  );
}

export function getEffectiveIncidentStatus(
  incident: Pick<ClassIncidentItem, 'status' | 'dueDate'>,
  reportDate: string
): ClassIncidentStatus {
  if (incident.status === 'resolved') return 'resolved';
  if (incident.status === 'overdue') return 'overdue';
  if (
    incident.dueDate &&
    /^\d{4}-\d{2}-\d{2}$/.test(incident.dueDate) &&
    /^\d{4}-\d{2}-\d{2}$/.test(reportDate) &&
    incident.dueDate < reportDate
  ) {
    return 'overdue';
  }
  return incident.status === 'in_progress' ? 'in_progress' : 'new';
}

export function computeClassIncidentSummary(
  incidents: ClassIncidentItem[],
  reportDate: string
): ClassIncidentSummaryCounts {
  let newCount = 0;
  let inProgressCount = 0;
  let overdueCount = 0;
  let resolvedCount = 0;

  for (const item of incidents || []) {
    const eff = getEffectiveIncidentStatus(item, reportDate);
    if (eff === 'new') newCount += 1;
    else if (eff === 'in_progress') inProgressCount += 1;
    else if (eff === 'overdue') overdueCount += 1;
    else if (eff === 'resolved') resolvedCount += 1;
  }

  return { newCount, inProgressCount, overdueCount, resolvedCount };
}

/**
 * Finds unresolved incidents from the most recent prior report for the same branch so they stay carried over to the next day.
 */
export function extractCarryOverIncidents(
  allReports: DailyReport[],
  branchCode: string,
  targetDate: string
): { sourceDate: string | null; incidents: ClassIncidentItem[] } {
  const priorForBranch = (allReports || [])
    .filter(
      (r) =>
        r.branchCode === branchCode &&
        r.reportDate < targetDate &&
        Boolean(r.classIncidentReport?.incidents && r.classIncidentReport.incidents.length > 0)
    )
    .sort((a, b) => b.reportDate.localeCompare(a.reportDate));

  if (priorForBranch.length === 0) {
    return { sourceDate: null, incidents: [] };
  }

  const latestPrior = priorForBranch[0];
  const unresolved = (latestPrior.classIncidentReport?.incidents || [])
    .filter((item) => item.status !== 'resolved')
    .map((item) => {
      const nextStatus = getEffectiveIncidentStatus(item, targetDate);
      return {
        ...item,
        status: nextStatus === 'new' ? ('in_progress' as ClassIncidentStatus) : nextStatus,
        carriedOverFromDate: item.carriedOverFromDate || latestPrior.reportDate,
      };
    });

  return {
    sourceDate: unresolved.length > 0 ? latestPrior.reportDate : null,
    incidents: unresolved,
  };
}

/**
 * Validates that every incident includes a proposed management plan, and every overdue incident states both reason & alternative plan.
 */
export function validateClassIncidentReport(
  report: ClassIncidentReport,
  reportDate: string
): string | null {
  for (let i = 0; i < (report.incidents || []).length; i += 1) {
    const item = report.incidents[i];
    const idxLabel = `Sự vụ #${i + 1}${item.className ? ` (${item.className})` : ''}`;

    if (!item.className.trim()) {
      return `${idxLabel}: Vui lòng nhập tên lớp.`;
    }
    if (!item.studentName.trim()) {
      return `${idxLabel}: Vui lòng ghi rõ học sinh nào (hoặc đối tượng/giáo viên liên quan).`;
    }
    if (!item.issueDescription.trim()) {
      return `${idxLabel}: Vui lòng mô tả rõ vấn đề phát sinh.`;
    }
    if (!Number.isFinite(item.occurrenceCount) || item.occurrenceCount < 1) {
      return `${idxLabel}: Số lần phát sinh phải từ 1 trở lên.`;
    }
    if (!item.proposedPlan.trim()) {
      return `${idxLabel}: Tất cả sự vụ đều bắt buộc phải có "Đề xuất phương án xử lý" của quản lý, không chỉ nêu vấn đề.`;
    }
    if (!item.owner.trim()) {
      return `${idxLabel}: Vui lòng ghi rõ người thực hiện.`;
    }
    if (!item.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(item.dueDate)) {
      return `${idxLabel}: Vui lòng chọn hạn xử lý hợp lệ.`;
    }

    const effStatus = getEffectiveIncidentStatus(item, reportDate);
    if (effStatus === 'overdue') {
      if (!item.overdueReason?.trim() || !item.alternativePlan?.trim()) {
        return `${idxLabel} đang ở trạng thái QUÁ HẠN: Vui lòng nêu rõ "Lý do quá hạn" và "Đề xuất phương án khác".`;
      }
    }
  }

  const ps = report.parentSignature;
  if (ps) {
    if (
      typeof ps.signedCount === 'number' &&
      typeof ps.totalCount === 'number' &&
      ps.signedCount > ps.totalCount
    ) {
      return 'Tỉ lệ chữ ký phụ huynh: Số đã có chữ ký không được lớn hơn tổng số cần ký.';
    }
    if (
      typeof ps.ratePercent === 'number' &&
      (!Number.isFinite(ps.ratePercent) || ps.ratePercent < 0 || ps.ratePercent > 100)
    ) {
      return 'Tỉ lệ chữ ký phụ huynh phải nằm trong khoảng từ 0% đến 100%.';
    }
  }

  return null;
}

/**
 * Sanitizes a ClassIncidentReport before storing to Firestore (bounded array sizes, string lengths, no undefined keys).
 */
export function sanitizeClassIncidentReport(
  report: ClassIncidentReport,
  reportDate: string
): ClassIncidentReport {
  const validCategories = new Set<ClassIncidentCategory>([
    'attendance',
    'academic',
    'conduct',
    'parent',
    'retention',
    'class_facility',
  ]);
  const validStatuses = new Set<ClassIncidentStatus>([
    'new',
    'in_progress',
    'overdue',
    'resolved',
  ]);

  const cleanClassRows: ClassDailyStatusRow[] = (report.classRows || [])
    .slice(0, 80)
    .filter((row) => row && row.className && row.className.trim() !== '')
    .map((row, idx) => ({
      classId: String(row.classId || `cls-${idx + 1}`).slice(0, 64),
      className: String(row.className || '').trim().slice(0, 120),
      subjectName: String(row.subjectName || 'Chưa rõ môn').trim().slice(0, 100),
      teacherName: String(row.teacherName || 'Chưa phân công').trim().slice(0, 150),
      attendingCount: Math.max(0, Math.min(5000, Math.round(Number(row.attendingCount) || 0))),
      totalStudents: Math.max(0, Math.min(5000, Math.round(Number(row.totalStudents) || 0))),
      source: row.source === 'manual' ? 'manual' : 'app',
      anomalyNote: String(row.anomalyNote || '').trim().slice(0, 400),
    }));

  const cleanIncidents: ClassIncidentItem[] = (report.incidents || [])
    .slice(0, 50)
    .map((item, idx) => {
      const cat: ClassIncidentCategory = validCategories.has(item.category)
        ? item.category
        : 'attendance';
      const rawStatus: ClassIncidentStatus = validStatuses.has(item.status)
        ? item.status
        : 'new';
      const dueDate =
        typeof item.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate)
          ? item.dueDate
          : reportDate;
      const effStatus = getEffectiveIncidentStatus({ status: rawStatus, dueDate }, reportDate);

      const cleanItem: ClassIncidentItem = {
        id: String(item.id || `inc_${reportDate}_${idx + 1}`).slice(0, 80),
        category: cat,
        className: String(item.className || '').trim().slice(0, 120),
        studentName: String(item.studentName || '').trim().slice(0, 150),
        issueDescription: String(item.issueDescription || '').trim().slice(0, 500),
        occurrenceCount: Math.max(1, Math.min(999, Math.round(Number(item.occurrenceCount) || 1))),
        actionsTaken: String(item.actionsTaken || '').trim().slice(0, 500),
        parentFeedback: String(item.parentFeedback || '').trim().slice(0, 500),
        proposedPlan: String(item.proposedPlan || '').trim().slice(0, 500),
        owner: String(item.owner || '').trim().slice(0, 120),
        dueDate,
        status: effStatus,
        isUrgentEscalation: Boolean(item.isUrgentEscalation),
      };

      if (item.overdueReason && item.overdueReason.trim()) {
        cleanItem.overdueReason = item.overdueReason.trim().slice(0, 400);
      }
      if (item.alternativePlan && item.alternativePlan.trim()) {
        cleanItem.alternativePlan = item.alternativePlan.trim().slice(0, 400);
      }
      if (
        item.carriedOverFromDate &&
        /^\d{4}-\d{2}-\d{2}$/.test(item.carriedOverFromDate)
      ) {
        cleanItem.carriedOverFromDate = item.carriedOverFromDate;
      }

      return cleanItem;
    });

  const summary = computeClassIncidentSummary(cleanIncidents, reportDate);

  let cleanParentSignature: ParentSignatureMetrics | undefined;
  const rawPs = report.parentSignature;
  if (rawPs) {
    const hasSigned =
      typeof rawPs.signedCount === 'number' &&
      Number.isFinite(rawPs.signedCount) &&
      rawPs.signedCount >= 0;
    const hasTotal =
      typeof rawPs.totalCount === 'number' &&
      Number.isFinite(rawPs.totalCount) &&
      rawPs.totalCount >= 0;
    const signedCount = hasSigned
      ? Math.max(0, Math.min(50000, Math.round(rawPs.signedCount!)))
      : undefined;
    const totalCount = hasTotal
      ? Math.max(0, Math.min(50000, Math.round(rawPs.totalCount!)))
      : undefined;

    let ratePercent: number | null = null;
    if (signedCount !== undefined && totalCount !== undefined && totalCount > 0) {
      ratePercent = Math.min(100, Math.max(0, Math.round((signedCount / totalCount) * 1000) / 10));
    } else if (
      typeof rawPs.ratePercent === 'number' &&
      Number.isFinite(rawPs.ratePercent)
    ) {
      ratePercent = Math.min(100, Math.max(0, Math.round(rawPs.ratePercent * 10) / 10));
    }

    const cleanNote = String(rawPs.note || '').trim().slice(0, 300);

    if (
      signedCount !== undefined ||
      totalCount !== undefined ||
      ratePercent !== null ||
      cleanNote !== ''
    ) {
      cleanParentSignature = {
        ratePercent,
        ...(signedCount !== undefined ? { signedCount } : {}),
        ...(totalCount !== undefined ? { totalCount } : {}),
        ...(cleanNote !== '' ? { note: cleanNote } : {}),
      };
    }
  }

  return {
    summary,
    classRows: cleanClassRows,
    incidents: cleanIncidents,
    ...(cleanParentSignature ? { parentSignature: cleanParentSignature } : {}),
    boardSupportRequests: String(report.boardSupportRequests || '').trim().slice(0, 2000),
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
    snapshot.unmarkedCount !== live.unmarkedCount ||
    (snapshot.unmarkedStatus || 'known') !== (live.unmarkedStatus || 'known')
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
 * Rules enforced:
 * - Never mark as 'Số liệu khớp' simply because total students match when attending or absent counts differ.
 * - Never prioritize savedSnapshot when `preferLatest` is true and liveAttendance is available.
 * - Never mark as 'Số liệu khớp' when unmarkedCount > 0 OR unmarkedStatus === 'unknown'.
 */
export function evaluateReconciliation(params: {
  actualAttending: number | null;
  actualAbsent: number | null;
  branch?: Pick<BranchConfig, 'attendanceBranchId'> | null;
  liveAttendance?: AttendanceDailyRecord | null;
  savedSnapshot?: AttendanceSnapshot | null;
  connectionError?: boolean;
  preferLatest?: boolean;
}): ReconciliationEvaluation {
  const {
    actualAttending,
    actualAbsent,
    branch,
    liveAttendance,
    savedSnapshot,
    connectionError,
    preferLatest = false,
  } = params;

  const isLinked = Boolean(
    (branch?.attendanceBranchId && branch.attendanceBranchId.trim() !== '') ||
      savedSnapshot?.attendanceBranchId ||
      liveAttendance?.attendanceBranchId
  );

  const snapshotDiverged = hasAttendanceChangedSinceSnapshot(savedSnapshot, liveAttendance);
  const effectiveMetrics: AttendanceSnapshot | null = preferLatest
    ? liveAttendance || savedSnapshot || null
    : savedSnapshot || liveAttendance || null;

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

  const hasDiscrepancy =
    hasActualInput && (attendingDiff !== 0 || absentDiff !== 0);

  const hasIncompleteMarking =
    effectiveMetrics.unmarkedCount > 0 || effectiveMetrics.unmarkedStatus === 'unknown';
  const incompleteLabel =
    effectiveMetrics.unmarkedStatus === 'unknown' && effectiveMetrics.unmarkedCount === 0
      ? 'Chưa xác định số chưa ĐD'
      : 'Chưa hoàn thành điểm danh';

  if (hasIncompleteMarking && !hasDiscrepancy) {
    return {
      status: 'incomplete_attendance',
      statusLabel: incompleteLabel,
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
      status: hasIncompleteMarking ? 'incomplete_attendance' : 'not_updated',
      statusLabel: hasIncompleteMarking ? incompleteLabel : 'Dữ liệu chưa được cập nhật',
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

  if (hasIncompleteMarking) {
    return {
      status: 'incomplete_attendance',
      statusLabel: incompleteLabel,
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
): number | null {
  return getAvailableSoftwareStudentCount(report);
}

export function toCleanSnapshot(
  src: AttendanceSnapshot | AttendanceDailyRecord
): AttendanceSnapshot {
  const safeInt = (val: unknown): number => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  };
  const snap: AttendanceSnapshot = {
    attendanceBranchId: String(src.attendanceBranchId || '').trim().slice(0, 64),
    present: safeInt(src.present),
    makeup: safeInt(src.makeup),
    totalAttending: safeInt(src.totalAttending),
    absent: safeInt(src.absent),
    excusedAbsent: safeInt(src.excusedAbsent),
    unreachable: safeInt(src.unreachable),
    supplementary: safeInt(src.supplementary),
    unmarkedCount: safeInt(src.unmarkedCount),
    unmarkedStatus: src.unmarkedStatus === 'unknown' ? 'unknown' : 'known',
    totalRecorded: safeInt(src.totalRecorded),
    dueSessions: safeInt(src.dueSessions),
    markedSessions: safeInt(src.markedSessions),
    partialSessions: safeInt(src.partialSessions),
    missedSessions: safeInt(src.missedSessions),
    upcomingSessions: safeInt(src.upcomingSessions),
    syncStatus: String(src.syncStatus || 'synced').trim().slice(0, 30) || 'synced',
    syncedAt: String(src.syncedAt || new Date().toISOString()).trim().slice(0, 40),
    calculationVersion:
      typeof src.calculationVersion === 'number' && Number.isFinite(src.calculationVersion)
        ? Math.round(src.calculationVersion)
        : CURRENT_CALCULATION_VERSION,
  };
  if (src.signature && src.signature.length >= 16) {
    snap.signature = src.signature.slice(0, 128);
  }
  return snap;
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
