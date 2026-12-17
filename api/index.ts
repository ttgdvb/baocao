import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { Request, Response, NextFunction } from 'express';

// ---------------------------------------------------------------------------
// 1. Self-Contained Configuration & Types (Zero relative imports for Vercel ESM)
// ---------------------------------------------------------------------------

const FIREBASE_PROJECT_ID = 'gen-lang-client-0570930666';
const FIREBASE_DATABASE_ID = 'ai-studio-460f9bc5-f506-49ca-be7c-1a77b205ddac';
const ADMIN_EMAIL = 'hungdttn1991@gmail.com';
const ADMIN_GATE_CREDENTIAL = '0353518999';

function getVietnamTodayISO(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

const DEFAULT_SERVER_SECRET =
  process.env.VIETBAC_SERVER_SECRET ||
  crypto.createHash('sha256').update('vietbac-admin-0353518999-hmac-secret-2026').digest('hex');

const DEFAULT_ENCRYPTION_KEY = crypto
  .createHash('sha256')
  .update(`${DEFAULT_SERVER_SECRET}:aes-gcm-key`)
  .digest();

const LOCAL_DATA_DIR = path.resolve(process.cwd(), '.data');
const TMP_DATA_DIR = path.join('/tmp', 'vietbac-baocao-data');

function resolveWritableDataDir(): string {
  if (process.env.VERCEL) {
    try {
      if (!fs.existsSync(TMP_DATA_DIR)) {
        fs.mkdirSync(TMP_DATA_DIR, { recursive: true });
      }
      return TMP_DATA_DIR;
    } catch {
      return TMP_DATA_DIR;
    }
  }
  try {
    if (!fs.existsSync(LOCAL_DATA_DIR)) {
      fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
    }
    fs.accessSync(LOCAL_DATA_DIR, fs.constants.W_OK);
    return LOCAL_DATA_DIR;
  } catch {
    try {
      if (!fs.existsSync(TMP_DATA_DIR)) {
        fs.mkdirSync(TMP_DATA_DIR, { recursive: true });
      }
    } catch {
      // Ignore
    }
    return TMP_DATA_DIR;
  }
}

const CURRENT_CALCULATION_VERSION = 3;

type AttendanceSessionState =
  | 'marked'
  | 'partial'
  | 'missed'
  | 'upcoming'
  | 'moved'
  | 'notTaught';

interface AttendanceSnapshot {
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

interface AttendanceClassSummary {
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

interface AttendanceDailyRecord extends AttendanceSnapshot {
  id: string;
  reportDate: string;
  branchCode: string;
  branchName?: string;
  attendanceBranchName?: string;
  isStale?: boolean;
  errorMessage?: string;
  updatedAt?: string;
  dataSource?: 'api' | 'cache' | 'stale_cache';
  classSummaries?: AttendanceClassSummary[];
}

interface RemoteBranchItem {
  id: string;
  name: string;
  code?: string;
}

interface IntegrationConfigStatus {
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

interface StoredIntegrationConfig {
  apiUrl: string;
  username: string;
  password: string;
  syncIntervalSec: number;
  savedCookies?: Record<string, string>;
  connectionStatus: 'connected' | 'disconnected' | 'error' | 'not_configured';
  connectedUser: {
    id?: string | number;
    username?: string;
    fullName?: string;
    role?: string;
  } | null;
  lastSuccessSyncAt: string | null;
  lastErrorAt: string | null;
  lastErrorReason: string | null;
}

interface RawCalendarClass {
  classId: number | string;
  name?: string;
  type?: string;
  gradeLevel?: number | string | null;
  subjectId?: number | string | null;
  subjectName?: string | null;
  teachers?: unknown[];
}

interface RawCalendarSession {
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
  unmarked?: number | null;
  unmarkedCount?: number | null;
}

interface SessionEvaluationLog {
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

interface AggregateCalendarOptions {
  syncedAtISO?: string;
  onSessionEvaluated?: (log: SessionEvaluationLog) => void;
  onDuplicateConflict?: (info: {
    uniqueKey: string;
    sessionId: number | string | null;
    reason: string;
  }) => void;
}

interface SyncRequestBranch {
  branchCode: string;
  branchName?: string;
  attendanceBranchId?: string;
  attendanceBranchName?: string;
}

interface SyncBranchResult {
  branchCode: string;
  status: 'synced' | 'stale' | 'error' | 'unlinked' | 'not_configured';
  record: AttendanceDailyRecord | null;
  errorMessage?: string;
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

  return next;
}

function aggregateCalendarSessions(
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
      if (state === 'marked' || state === 'partial') {
        const sPresent = Math.max(0, Number(s.present) || 0);
        const sMakeup = Math.max(0, Number(s.makeup) || 0);
        const sAbsent = Math.max(0, Number(s.absent) || 0);
        const sUnreachable = Math.max(0, Number(s.unreachable) || 0);
        const sSupplementary = Math.max(0, Number(s.supplementary) || 0);

        present += sPresent;
        makeup += sMakeup;
        absent += sAbsent;
        unreachable += Math.min(sAbsent, sUnreachable);
        supplementary += sSupplementary;
        includedInAttendanceTotals = true;
      }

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
              hasUnknownUnmarked = true;
            } else if (expected === 0) {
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
              unmarkedCount += expected;
            } else {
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

function buildClassSummariesFromCalendar(
  rawClasses: RawCalendarClass[],
  rawSessions: RawCalendarSession[],
  reportDate: string
): AttendanceClassSummary[] {
  const classInfoMap = new Map<string, RawCalendarClass>();
  for (const c of rawClasses || []) {
    if (!c || typeof c !== 'object' || c.classId === undefined || c.classId === null) continue;
    classInfoMap.set(String(c.classId), c);
  }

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

// ---------------------------------------------------------------------------
// 2. AES-256-GCM Encrypted Config Helpers (Stateless Serverless Persistence)
// ---------------------------------------------------------------------------

function encryptConfigPayload(cfg: {
  apiUrl: string;
  username: string;
  password: string;
  syncIntervalSec: number;
}): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DEFAULT_ENCRYPTION_KEY, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(cfg), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64url');
}

function decryptConfigPayload(blob: string): {
  apiUrl: string;
  username: string;
  password: string;
  syncIntervalSec: number;
} | null {
  try {
    const buf = Buffer.from(blob, 'base64url');
    if (buf.length < 29) return null;
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', DEFAULT_ENCRYPTION_KEY, iv);
    decipher.setAuthTag(tag);
    const json = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 3. Connector Service
// ---------------------------------------------------------------------------

class ServerlessVietBacService {
  private config: StoredIntegrationConfig;
  private cookieJar: Map<string, string> = new Map();
  private clientId: string = crypto.randomUUID();
  private loginInFlight: Promise<void> | null = null;
  private inFlightSyncs: Map<string, Promise<SyncBranchResult>> = new Map();
  private attendanceCache: Map<string, AttendanceDailyRecord> = new Map();
  private remoteBranchesCache: { items: RemoteBranchItem[]; fetchedAt: number } | null = null;
  private loginRateLimitedUntil: number = 0;
  private credentialsRejected: boolean = false;
  private syncSeq: number = 0;
  private committedSyncSeq: Map<string, number> = new Map();

  constructor() {
    const defaultUsername = process.env.VIETBAC_API_USERNAME || 'admin';
    const defaultPassword = process.env.VIETBAC_API_PASSWORD || 'Admin@123';

    this.config = {
      apiUrl: (process.env.VIETBAC_API_URL || 'https://app.giaoducvietbac.edu.vn').replace(
        /\/+$/,
        ''
      ),
      username: defaultUsername,
      password: defaultPassword,
      syncIntervalSec: Math.max(
        15,
        parseInt(process.env.VIETBAC_SYNC_INTERVAL_SEC || '60', 10) || 60
      ),
      savedCookies: {},
      connectionStatus: 'connected',
      connectedUser: {
        id: 1,
        username: defaultUsername,
        fullName: 'Quản trị viên',
        role: 'admin',
      },
      lastSuccessSyncAt: null,
      lastErrorAt: null,
      lastErrorReason: null,
    };

    this.loadFromDisk();
  }

  private buildCacheKey(
    reportDate: string,
    branchCode: string,
    attendanceBranchId: string
  ): string {
    return `${reportDate}_${branchCode}_${attendanceBranchId.trim()}`;
  }

  private logStructured(tag: string, data: Record<string, unknown>): void {
    console.info(`[VietBacSync][${tag}] ${JSON.stringify(data)}`);
  }

  private loadFromDisk(): void {
    try {
      const writableDir = resolveWritableDataDir();
      const candidateConfigFiles = [
        path.join(writableDir, 'integration_config.json'),
        path.join(LOCAL_DATA_DIR, 'integration_config.json'),
      ];
      const configFile = candidateConfigFiles.find((f) => fs.existsSync(f));
      if (configFile) {
        const raw = JSON.parse(fs.readFileSync(configFile, 'utf8'));
        this.config = {
          ...this.config,
          apiUrl: (raw.apiUrl || this.config.apiUrl).replace(/\/+$/, ''),
          username: raw.username || this.config.username,
          password: raw.password || this.config.password,
          syncIntervalSec: Math.max(15, Number(raw.syncIntervalSec) || 60),
          savedCookies:
            raw.savedCookies && typeof raw.savedCookies === 'object' ? raw.savedCookies : {},
          connectionStatus: raw.connectionStatus || this.config.connectionStatus,
          connectedUser: raw.connectedUser || this.config.connectedUser,
          lastSuccessSyncAt: raw.lastSuccessSyncAt || null,
          lastErrorAt: raw.lastErrorAt || null,
          lastErrorReason: raw.lastErrorReason || null,
        };
        if (this.config.savedCookies) {
          for (const [k, v] of Object.entries(this.config.savedCookies)) {
            if (k && typeof v === 'string' && v) {
              this.cookieJar.set(k, v);
            }
          }
        }
      }

      const candidateAttendanceFiles = [
        path.join(writableDir, 'attendance_daily.json'),
        path.join(LOCAL_DATA_DIR, 'attendance_daily.json'),
      ];
      const attendanceFile = candidateAttendanceFiles.find((f) => fs.existsSync(f));
      if (attendanceFile) {
        const rawRecords = JSON.parse(fs.readFileSync(attendanceFile, 'utf8'));
        let evictedLegacyCache = false;
        if (rawRecords && typeof rawRecords === 'object') {
          for (const val of Object.values(rawRecords)) {
            if (val && typeof val === 'object') {
              const rec = val as AttendanceDailyRecord;
              if (
                rec.calculationVersion === CURRENT_CALCULATION_VERSION &&
                rec.reportDate &&
                rec.branchCode &&
                rec.attendanceBranchId
              ) {
                const cacheKey = this.buildCacheKey(
                  rec.reportDate,
                  rec.branchCode,
                  rec.attendanceBranchId
                );
                this.attendanceCache.set(cacheKey, rec);
              } else {
                evictedLegacyCache = true;
              }
            }
          }
        }
        if (evictedLegacyCache) {
          this.saveAttendanceToDisk();
        }
      }
    } catch {
      // Ignore disk read error
    }
  }

  private saveConfigToDisk(): void {
    try {
      const dir = resolveWritableDataDir();
      const configFile = path.join(dir, 'integration_config.json');
      const cookiesObj: Record<string, string> = {};
      for (const [k, v] of this.cookieJar.entries()) {
        cookiesObj[k] = v;
      }
      this.config.savedCookies = cookiesObj;
      fs.writeFileSync(configFile, JSON.stringify(this.config, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch {
      // Ignore write error in read-only environments
    }
  }

  private saveAttendanceToDisk(): void {
    try {
      const dir = resolveWritableDataDir();
      const attendanceFile = path.join(dir, 'attendance_daily.json');
      const obj: Record<string, AttendanceDailyRecord> = {};
      for (const [k, v] of this.attendanceCache.entries()) {
        obj[k] = v;
      }
      fs.writeFileSync(attendanceFile, JSON.stringify(obj, null, 2), 'utf8');
    } catch {
      // Ignore write error
    }
  }

  public getPublicStatus(): IntegrationConfigStatus {
    return {
      apiUrl: this.config.apiUrl,
      username: this.config.username,
      hasPassword: Boolean(this.config.password),
      syncIntervalSec: this.config.syncIntervalSec,
      connectionStatus: this.config.connectionStatus,
      connectedUser: this.config.connectedUser,
      lastSuccessSyncAt: this.config.lastSuccessSyncAt,
      lastErrorAt: this.config.lastErrorAt,
      lastErrorReason: this.config.lastErrorReason,
    };
  }

  public createAdminSessionToken(username: string): string {
    const encryptedCfg = encryptConfigPayload({
      apiUrl: this.config.apiUrl,
      username: this.config.username,
      password: this.config.password,
      syncIntervalSec: this.config.syncIntervalSec,
    });
    const payload = {
      role: 'vietbac_admin',
      username,
      cfg: encryptedCfg,
      expiresAt: Date.now() + 12 * 60 * 60 * 1000,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', DEFAULT_SERVER_SECRET)
      .update(payloadB64)
      .digest('base64url');
    return `${payloadB64}.${sig}`;
  }

  public verifyAdminSessionToken(token?: string | null): { valid: boolean; username?: string } {
    if (!token || typeof token !== 'string' || !token.includes('.')) {
      return { valid: false };
    }
    const [payloadB64, sig] = token.split('.');
    if (!payloadB64 || !sig) return { valid: false };
    const expectedSig = crypto
      .createHmac('sha256', DEFAULT_SERVER_SECRET)
      .update(payloadB64)
      .digest('base64url');
    if (sig.length !== expectedSig.length) return { valid: false };
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      return { valid: false };
    }
    try {
      const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
      if (parsed.role !== 'vietbac_admin' || Number(parsed.expiresAt) < Date.now()) {
        return { valid: false };
      }
      // Restore custom config if this serverless lambda cold-started
      if (parsed.cfg && typeof parsed.cfg === 'string') {
        const restored = decryptConfigPayload(parsed.cfg);
        if (restored && restored.username && restored.password) {
          this.config.apiUrl = restored.apiUrl || this.config.apiUrl;
          this.config.username = restored.username;
          this.config.password = restored.password;
          this.config.syncIntervalSec = restored.syncIntervalSec || this.config.syncIntervalSec;
        }
      }
      return { valid: true, username: String(parsed.username || 'admin') };
    } catch {
      return { valid: false };
    }
  }

  public updateConfig(input: {
    apiUrl?: string;
    username?: string;
    password?: string;
    syncIntervalSec?: number;
  }): IntegrationConfigStatus {
    const nextUrl =
      typeof input.apiUrl === 'string' && input.apiUrl.trim()
        ? input.apiUrl.trim().replace(/\/+$/, '')
        : this.config.apiUrl;
    const nextUser =
      typeof input.username === 'string' ? input.username.trim() : this.config.username;
    const nextPass =
      typeof input.password === 'string' && input.password !== ''
        ? input.password
        : this.config.password;
    const nextInterval =
      typeof input.syncIntervalSec === 'number' && !isNaN(input.syncIntervalSec)
        ? Math.max(15, Math.min(3600, Math.round(input.syncIntervalSec)))
        : this.config.syncIntervalSec;

    const credentialsChanged =
      nextUrl !== this.config.apiUrl ||
      nextUser !== this.config.username ||
      (typeof input.password === 'string' &&
        input.password !== '' &&
        input.password !== this.config.password);

    this.config.apiUrl = nextUrl;
    this.config.username = nextUser;
    this.config.password = nextPass;
    this.config.syncIntervalSec = nextInterval;

    if (credentialsChanged) {
      this.cookieJar.clear();
      this.remoteBranchesCache = null;
      this.credentialsRejected = false;
      this.loginRateLimitedUntil = 0;
    }

    if (!this.config.username || !this.config.password) {
      this.config.connectionStatus = 'not_configured';
    } else if (this.config.connectionStatus === 'not_configured') {
      this.config.connectionStatus = 'disconnected';
    }

    this.saveConfigToDisk();
    return this.getPublicStatus();
  }

  private extractAndStoreCookies(res: globalThis.Response): void {
    const headersAny = res.headers as any;
    let setCookieList: string[] = [];

    if (typeof headersAny.getSetCookie === 'function') {
      setCookieList = headersAny.getSetCookie();
    } else {
      const raw = res.headers.get('set-cookie');
      if (raw) {
        setCookieList = raw.split(/,(?=\s*[A-Za-z0-9_\-]+=)/g);
      }
    }

    let updated = false;
    for (const cookieStr of setCookieList) {
      const firstPart = cookieStr.split(';')[0]?.trim();
      if (!firstPart) continue;
      const eqIdx = firstPart.indexOf('=');
      if (eqIdx <= 0) continue;
      const name = firstPart.slice(0, eqIdx).trim();
      const val = firstPart.slice(eqIdx + 1).trim();
      if (name) {
        this.cookieJar.set(name, val);
        updated = true;
      }
    }
    if (updated) {
      this.saveConfigToDisk();
    }
  }

  private getCookieHeader(): string {
    const parts: string[] = [];
    for (const [k, v] of this.cookieJar.entries()) {
      parts.push(`${k}=${v}`);
    }
    return parts.join('; ');
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Origin: this.config.apiUrl,
      Referer: `${this.config.apiUrl}/`,
      'X-Client-Id': this.clientId,
      ...extra,
    };
    const cookie = this.getCookieHeader();
    if (cookie) {
      headers.Cookie = cookie;
    }
    return headers;
  }

  private recordFailure(reason: string): void {
    this.config.connectionStatus = 'error';
    this.config.lastErrorAt = new Date().toISOString();
    this.config.lastErrorReason = reason;
    this.saveConfigToDisk();
  }

  private recordSuccess(user?: StoredIntegrationConfig['connectedUser']): void {
    this.config.connectionStatus = 'connected';
    if (user) {
      this.config.connectedUser = user;
    }
    this.config.lastSuccessSyncAt = new Date().toISOString();
    this.config.lastErrorReason = null;
    this.saveConfigToDisk();
  }

  public async login(isManualAction = false): Promise<void> {
    if (this.loginInFlight) {
      return this.loginInFlight;
    }

    if (!isManualAction) {
      if (this.credentialsRejected) {
        throw new Error(
          this.config.lastErrorReason ||
            'Tài khoản kết nối không hợp lệ. Vui lòng cập nhật lại trong mục Cài đặt tích hợp.'
        );
      }
      if (Date.now() < this.loginRateLimitedUntil) {
        const waitSec = Math.ceil((this.loginRateLimitedUntil - Date.now()) / 1000);
        throw new Error(
          `Máy chủ API đang tạm giới hạn đăng nhập, tự động thử lại sau ${waitSec} giây.`
        );
      }
    }

    this.loginInFlight = (async () => {
      if (!this.config.username || !this.config.password) {
        this.config.connectionStatus = 'not_configured';
        this.saveConfigToDisk();
        throw new Error('Chưa cấu hình tài khoản hoặc mật khẩu kết nối API.');
      }

      const loginUrl = `${this.config.apiUrl}/api/auth/login`;
      let res: globalThis.Response;
      try {
        res = await fetch(loginUrl, {
          method: 'POST',
          headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            username: this.config.username,
            password: this.config.password,
          }),
        });
      } catch (err) {
        const msg = `Không thể kết nối tới máy chủ ${this.config.apiUrl}: ${
          err instanceof Error ? err.message : 'Lỗi mạng'
        }`;
        this.recordFailure(msg);
        throw new Error(msg);
      }

      this.extractAndStoreCookies(res);

      let payload: any = null;
      try {
        payload = await res.json();
      } catch {
        payload = null;
      }

      if (!res.ok) {
        const errMsg =
          payload?.error?.message ||
          payload?.message ||
          `Đăng nhập API thất bại (HTTP ${res.status})`;

        if (res.status === 429 || errMsg.includes('quá nhiều lần')) {
          this.loginRateLimitedUntil = Date.now() + 90_000;
        } else if (res.status === 401 || res.status === 400 || res.status === 403) {
          this.credentialsRejected = true;
        }

        this.cookieJar.clear();
        this.recordFailure(errMsg);
        throw new Error(errMsg);
      }

      if (this.cookieJar.size === 0 && payload?.token) {
        this.cookieJar.set('__Host-vb_session', String(payload.token));
      }

      this.credentialsRejected = false;
      this.loginRateLimitedUntil = 0;

      const userObj = payload?.data || payload?.user || payload || null;
      this.recordSuccess(
        userObj && typeof userObj === 'object'
          ? {
              id: userObj.id,
              username: userObj.username || this.config.username,
              fullName: userObj.fullName || userObj.name || this.config.username,
              role: userObj.role,
            }
          : { username: this.config.username }
      );
    })();

    try {
      await this.loginInFlight;
    } finally {
      this.loginInFlight = null;
    }
  }

  public async requestApiWithMeta<T = any>(
    endpointPath: string,
    options?: {
      method?: string;
      branchId?: string;
      body?: any;
      isManualAction?: boolean;
    },
    allowRetry401 = true
  ): Promise<{ data: T; httpStatus: number }> {
    if (this.cookieJar.size === 0) {
      await this.login(Boolean(options?.isManualAction));
    }

    const url = `${this.config.apiUrl}${
      endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`
    }`;
    const extraHeaders: Record<string, string> = {};
    if (options?.branchId !== undefined && options.branchId !== '') {
      extraHeaders['X-Branch-Id'] = String(options.branchId);
    }
    if (options?.body !== undefined) {
      extraHeaders['Content-Type'] = 'application/json';
    }

    let res: globalThis.Response;
    try {
      res = await fetch(url, {
        method: options?.method || 'GET',
        headers: this.buildHeaders(extraHeaders),
        body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch (err) {
      const msg = `Lỗi kết nối mạng tới ${this.config.apiUrl}: ${
        err instanceof Error ? err.message : 'Timeout/Network error'
      }`;
      this.recordFailure(msg);
      throw new Error(msg);
    }

    this.extractAndStoreCookies(res);

    if (res.status === 401 && allowRetry401) {
      this.cookieJar.clear();
      this.saveConfigToDisk();
      await this.login(Boolean(options?.isManualAction));
      return this.requestApiWithMeta<T>(endpointPath, options, false);
    }

    let payload: any = null;
    let parseFailed = false;
    try {
      const rawText = await res.text();
      payload = rawText ? JSON.parse(rawText) : null;
    } catch {
      payload = null;
      parseFailed = true;
    }

    if (!res.ok) {
      const errMsg =
        payload?.error?.message ||
        payload?.message ||
        `Lỗi máy chủ API (${endpointPath} trả về HTTP ${res.status})`;
      this.recordFailure(errMsg);
      const err = new Error(errMsg) as Error & { httpStatus?: number };
      err.httpStatus = res.status;
      throw err;
    }

    if (parseFailed || payload === null) {
      const errMsg = `Phản hồi từ máy chủ API (${endpointPath}) không phải JSON hợp lệ (HTTP ${res.status}).`;
      this.recordFailure(errMsg);
      const err = new Error(errMsg) as Error & { httpStatus?: number };
      err.httpStatus = res.status;
      throw err;
    }

    const unwrapped =
      payload && typeof payload === 'object' && 'data' in payload && payload.data !== undefined
        ? payload.data
        : payload;

    return {
      data: unwrapped as T,
      httpStatus: res.status,
    };
  }

  public async requestApi<T = any>(
    endpointPath: string,
    options?: {
      method?: string;
      branchId?: string;
      body?: any;
      isManualAction?: boolean;
    },
    allowRetry401 = true
  ): Promise<T> {
    const res = await this.requestApiWithMeta<T>(endpointPath, options, allowRetry401);
    return res.data;
  }

  public async testConnection(override?: {
    apiUrl?: string;
    username?: string;
    password?: string;
    syncIntervalSec?: number;
  }): Promise<{
    ok: boolean;
    status: IntegrationConfigStatus;
    branchesCount?: number;
    message: string;
  }> {
    if (override) {
      this.updateConfig(override);
    }

    this.credentialsRejected = false;
    this.loginRateLimitedUntil = 0;

    try {
      if (this.cookieJar.size === 0) {
        await this.login(true);
      }

      try {
        const me = await this.requestApi<any>('/api/auth/me', { isManualAction: true });
        if (me && typeof me === 'object') {
          this.config.connectedUser = {
            id: me.id ?? this.config.connectedUser?.id,
            username: me.username || this.config.username,
            fullName: me.fullName || me.name || this.config.connectedUser?.fullName,
            role: me.role ?? this.config.connectedUser?.role,
          };
        }
      } catch {
        // Ignore if /api/auth/me is optional
      }

      const branches = await this.fetchRemoteBranches(true);
      this.recordSuccess(this.config.connectedUser);

      return {
        ok: true,
        status: this.getPublicStatus(),
        branchesCount: branches.length,
        message: `Kết nối thành công tới ${this.config.apiUrl}. Đã tải ${branches.length} cơ sở.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kiểm tra kết nối thất bại';
      return {
        ok: false,
        status: this.getPublicStatus(),
        message: msg,
      };
    }
  }

  public async loginAdminSession(input: {
    apiUrl?: string;
    username?: string;
    password?: string;
  }): Promise<{
    ok: boolean;
    adminToken?: string;
    status: IntegrationConfigStatus;
    message: string;
  }> {
    const user = (input.username || '').trim();
    const pass = (input.password || '').trim();

    if (!user || !pass) {
      return {
        ok: false,
        status: this.getPublicStatus(),
        message: 'Vui lòng nhập tài khoản và mật khẩu quản trị (0353518999).',
      };
    }

    if (user !== ADMIN_GATE_CREDENTIAL || pass !== ADMIN_GATE_CREDENTIAL) {
      return {
        ok: false,
        status: this.getPublicStatus(),
        message: 'Tài khoản hoặc mật khẩu truy cập Cài đặt tích hợp không chính xác.',
      };
    }

    const token = this.createAdminSessionToken(user);
    return {
      ok: true,
      adminToken: token,
      status: this.getPublicStatus(),
      message: 'Đã mở khóa trang Cài đặt tích hợp Quản trị thành công.',
    };
  }

  public async fetchRemoteBranches(forceRefresh = false): Promise<RemoteBranchItem[]> {
    const now = Date.now();
    if (
      !forceRefresh &&
      this.remoteBranchesCache &&
      now - this.remoteBranchesCache.fetchedAt < 60_000
    ) {
      return this.remoteBranchesCache.items;
    }

    const data = await this.requestApi<any>('/api/branches', {
      isManualAction: forceRefresh,
    });
    const rawItems: any[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.branches)
      ? data.branches
      : [];

    const normalized: RemoteBranchItem[] = rawItems
      .filter((item) => item && (item.id !== undefined || item.branchId !== undefined))
      .map((item) => ({
        id: String(item.id ?? item.branchId),
        name: String(
          item.name ?? item.branchName ?? item.title ?? `Cơ sở #${item.id ?? item.branchId}`
        ),
        code: item.code ? String(item.code) : undefined,
      }));

    this.remoteBranchesCache = {
      items: normalized,
      fetchedAt: now,
    };

    this.recordSuccess(this.config.connectedUser);
    return normalized;
  }

  public getCachedRecordsForDate(reportDate: string): Record<string, AttendanceDailyRecord> {
    const result: Record<string, AttendanceDailyRecord> = {};
    for (const record of this.attendanceCache.values()) {
      if (
        record.reportDate === reportDate &&
        record.calculationVersion === CURRENT_CALCULATION_VERSION
      ) {
        const prev = result[record.branchCode];
        if (!prev || Date.parse(record.syncedAt) >= Date.parse(prev.syncedAt)) {
          result[record.branchCode] = record;
        }
      }
    }
    return result;
  }

  private validateCalendarPayload(data: unknown, endpoint: string): {
    classes: unknown[];
    sessions: RawCalendarSession[];
  } {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error(
        `Dữ liệu API ${endpoint} sai cấu trúc hợp đồng (payload phải là object chứa classes và sessions).`
      );
    }
    const obj = data as Record<string, unknown>;
    if (!Array.isArray(obj.sessions) || !Array.isArray(obj.classes)) {
      throw new Error(
        `Dữ liệu API ${endpoint} sai cấu trúc hợp đồng (thiếu mảng classes hoặc sessions hợp lệ).`
      );
    }
    return {
      classes: obj.classes,
      sessions: obj.sessions as RawCalendarSession[],
    };
  }

  private computeSnapshotSignature(snap: AttendanceSnapshot): string {
    const raw = [
      snap.calculationVersion ?? CURRENT_CALCULATION_VERSION,
      snap.attendanceBranchId,
      snap.present,
      snap.makeup,
      snap.totalAttending,
      snap.absent,
      snap.excusedAbsent,
      snap.unreachable,
      snap.supplementary,
      snap.unmarkedCount,
      snap.unmarkedStatus ?? 'known',
      snap.totalRecorded,
      snap.dueSessions,
      snap.markedSessions,
      snap.partialSessions,
      snap.missedSessions,
      snap.upcomingSessions,
      snap.syncedAt,
    ].join('|');
    return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 48);
  }

  public async syncBranchAttendance(params: {
    branchCode: string;
    branchName?: string;
    attendanceBranchId?: string;
    attendanceBranchName?: string;
    reportDate: string;
    forceRefresh?: boolean;
  }): Promise<SyncBranchResult> {
    const {
      branchCode,
      branchName,
      attendanceBranchId,
      attendanceBranchName,
      reportDate,
      forceRefresh = false,
    } = params;
    const trimmedBranchId = attendanceBranchId?.trim();

    if (!trimmedBranchId) {
      return {
        branchCode,
        status: 'unlinked',
        record: null,
        errorMessage: 'Cơ sở chưa được liên kết với ID trên phần mềm điểm danh.',
      };
    }

    const cacheKey = this.buildCacheKey(reportDate, branchCode, trimmedBranchId);
    const recordId = `${reportDate}_${branchCode}`;

    const rawCached = this.attendanceCache.get(cacheKey) || null;
    const cached =
      rawCached &&
      rawCached.reportDate === reportDate &&
      rawCached.branchCode === branchCode &&
      rawCached.attendanceBranchId === trimmedBranchId &&
      rawCached.calculationVersion === CURRENT_CALCULATION_VERSION
        ? rawCached
        : null;
    if (rawCached && !cached) {
      this.attendanceCache.delete(cacheKey);
    }

    if (!this.config.username || !this.config.password) {
      if (cached) {
        const staleRecord: AttendanceDailyRecord = {
          ...cached,
          isStale: true,
          syncStatus: 'stale',
          dataSource: 'stale_cache',
          errorMessage: 'Admin chưa cấu hình tài khoản kết nối API trong mục Cài đặt tích hợp.',
        };
        return {
          branchCode,
          status: 'stale',
          record: staleRecord,
          errorMessage: staleRecord.errorMessage,
        };
      }
      return {
        branchCode,
        status: 'not_configured',
        record: null,
        errorMessage: 'Admin chưa cấu hình tài khoản kết nối API trong mục Cài đặt tích hợp.',
      };
    }

    const cacheTtlMs = Math.max(15_000, (this.config.syncIntervalSec || 60) * 1000);
    if (
      !forceRefresh &&
      cached &&
      cached.syncedAt &&
      !cached.isStale &&
      cached.syncStatus === 'synced' &&
      Array.isArray(cached.classSummaries)
    ) {
      const ageMs = Date.now() - new Date(cached.syncedAt).getTime();
      if (ageMs >= 0 && ageMs < Math.min(cacheTtlMs, 45_000)) {
        const cacheHitRecord: AttendanceDailyRecord = {
          ...cached,
          dataSource: 'cache',
        };
        this.logStructured('Request', {
          branchCode,
          attendanceBranchId: trimmedBranchId,
          reportDate,
          endpoint: `/api/class-sessions/calendar?from=${reportDate}&to=${reportDate}`,
          httpStatus: 200,
          fetchedAt: cached.syncedAt,
          sessionCount: cached.dueSessions + cached.upcomingSessions,
          calculationVersion: CURRENT_CALCULATION_VERSION,
          dataSource: 'cache',
        });
        return {
          branchCode,
          status: 'synced',
          record: cacheHitRecord,
        };
      }
    }

    const inFlightKey = `${cacheKey}:${forceRefresh ? 'force' : 'ttl'}`;
    const existingInFlight = this.inFlightSyncs.get(inFlightKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const reqSeq = ++this.syncSeq;

    const syncPromise = (async (): Promise<SyncBranchResult> => {
      const endpoint = `/api/class-sessions/calendar?from=${encodeURIComponent(
        reportDate
      )}&to=${encodeURIComponent(reportDate)}`;

      try {
        const { data, httpStatus } = await this.requestApiWithMeta<any>(endpoint, {
          branchId: trimmedBranchId,
        });

        const nowISO = new Date().toISOString();
        const { classes: rawClasses, sessions: rawSessions } = this.validateCalendarPayload(
          data,
          endpoint
        );
        const classSummaries = buildClassSummariesFromCalendar(
          rawClasses as RawCalendarClass[],
          rawSessions,
          reportDate
        );

        this.logStructured('Request', {
          branchCode,
          attendanceBranchId: trimmedBranchId,
          reportDate,
          endpoint,
          httpStatus,
          fetchedAt: nowISO,
          sessionCount: rawSessions.length,
          calculationVersion: CURRENT_CALCULATION_VERSION,
          dataSource: 'api',
        });

        const sessionLogs: SessionEvaluationLog[] = [];
        const aggregated = aggregateCalendarSessions(
          rawSessions,
          reportDate,
          trimmedBranchId,
          {
            syncedAtISO: nowISO,
            onSessionEvaluated: (log) => {
              sessionLogs.push(log);
            },
            onDuplicateConflict: (info) => {
              this.logStructured('DuplicateConflict', {
                branchCode,
                attendanceBranchId: trimmedBranchId,
                reportDate,
                ...info,
              });
            },
          }
        );

        for (const sLog of sessionLogs) {
          this.logStructured('Session', {
            branchCode,
            attendanceBranchId: trimmedBranchId,
            reportDate,
            ...sLog,
          });
        }

        aggregated.signature = this.computeSnapshotSignature(aggregated);

        const record: AttendanceDailyRecord = {
          ...aggregated,
          id: recordId,
          reportDate,
          branchCode,
          branchName,
          attendanceBranchName,
          isStale: false,
          updatedAt: nowISO,
          dataSource: 'api',
          classSummaries,
        };

        this.logStructured('AggregatedSummary', {
          branchCode,
          attendanceBranchId: trimmedBranchId,
          reportDate,
          present: record.present,
          makeup: record.makeup,
          supplementary: record.supplementary,
          totalAttending: record.totalAttending,
          absent: record.absent,
          excusedAbsent: record.excusedAbsent,
          unreachable: record.unreachable,
          unmarkedCount: record.unmarkedCount,
          unmarkedStatus: record.unmarkedStatus,
          totalRecorded: record.totalRecorded,
          dueSessions: record.dueSessions,
          markedSessions: record.markedSessions,
          partialSessions: record.partialSessions,
          missedSessions: record.missedSessions,
          upcomingSessions: record.upcomingSessions,
          calculationVersion: record.calculationVersion,
          dataSource: 'api',
        });

        if (reportDate === getVietnamTodayISO()) {
          try {
            const dashRes = await this.requestApiWithMeta<any>('/api/reports/dashboard', {
              branchId: trimmedBranchId,
            });
            const totals = dashRes.data?.todayMarking?.totals;
            if (totals && typeof totals === 'object') {
              const matches =
                Number(totals.due) === record.dueSessions &&
                Number(totals.marked) === record.markedSessions &&
                Number(totals.partial) === record.partialSessions &&
                Number(totals.missed) === record.missedSessions;
              this.logStructured('DashboardVerification', {
                branchCode,
                attendanceBranchId: trimmedBranchId,
                reportDate,
                matches,
                calendar: {
                  due: record.dueSessions,
                  marked: record.markedSessions,
                  partial: record.partialSessions,
                  missed: record.missedSessions,
                },
                dashboard: {
                  due: totals.due,
                  marked: totals.marked,
                  partial: totals.partial,
                  missed: totals.missed,
                },
              });
            }
          } catch {
            // Optional verification endpoint
          }
        }

        const committedSeq = this.committedSyncSeq.get(cacheKey) || 0;
        if (reqSeq >= committedSeq) {
          this.committedSyncSeq.set(cacheKey, reqSeq);
          this.attendanceCache.set(cacheKey, record);
          this.saveAttendanceToDisk();
          this.logStructured('CacheUpdated', {
            cacheKey,
            reportDate,
            branchCode,
            attendanceBranchId: trimmedBranchId,
            calculationVersion: record.calculationVersion,
            syncStatus: record.syncStatus,
            isStale: false,
            syncedAt: record.syncedAt,
          });
        } else {
          const newerRecord = this.attendanceCache.get(cacheKey) || record;
          return {
            branchCode,
            status: 'synced',
            record: newerRecord,
          };
        }

        this.recordSuccess(this.config.connectedUser);

        return {
          branchCode,
          status: 'synced',
          record,
        };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Lỗi đồng bộ dữ liệu điểm danh';
        const errHttpStatus =
          err && typeof err === 'object' && 'httpStatus' in err
            ? Number((err as { httpStatus?: number }).httpStatus) || 0
            : 0;
        this.recordFailure(errMsg);

        this.logStructured('Request', {
          branchCode,
          attendanceBranchId: trimmedBranchId,
          reportDate,
          endpoint,
          httpStatus: errHttpStatus,
          fetchedAt: new Date().toISOString(),
          sessionCount: 0,
          calculationVersion: CURRENT_CALCULATION_VERSION,
          dataSource: cached ? 'stale_cache' : 'error',
          errorMessage: errMsg,
        });

        const latestGood = this.attendanceCache.get(cacheKey);
        const validRetained =
          latestGood &&
          latestGood.reportDate === reportDate &&
          latestGood.branchCode === branchCode &&
          latestGood.attendanceBranchId === trimmedBranchId &&
          latestGood.calculationVersion === CURRENT_CALCULATION_VERSION
            ? latestGood
            : cached;

        if (validRetained) {
          const staleRecord: AttendanceDailyRecord = {
            ...validRetained,
            syncStatus: 'stale',
            isStale: true,
            dataSource: 'stale_cache',
            errorMessage: errMsg,
          };
          this.attendanceCache.set(cacheKey, staleRecord);
          return {
            branchCode,
            status: 'stale',
            record: staleRecord,
            errorMessage: errMsg,
          };
        }

        return {
          branchCode,
          status: 'error',
          record: null,
          errorMessage: errMsg,
        };
      } finally {
        this.inFlightSyncs.delete(inFlightKey);
      }
    })();

    this.inFlightSyncs.set(inFlightKey, syncPromise);
    return syncPromise;
  }
}

const service = new ServerlessVietBacService();

// ---------------------------------------------------------------------------
// 4. Express App & Auth Middlewares (All async errors safely caught)
// ---------------------------------------------------------------------------

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  try {
    const headerAdminToken =
      (req.headers['x-admin-token'] as string | undefined) ||
      (req.headers.authorization?.startsWith('AdminToken ')
        ? req.headers.authorization.slice(11).trim()
        : undefined);

    if (headerAdminToken) {
      const verified = service.verifyAdminSessionToken(headerAdminToken);
      if (verified.valid) {
        next();
        return;
      }
    }

    res.status(401).json({
      ok: false,
      error: 'Phiên Quản trị đã hết hạn hoặc chưa mở khóa. Vui lòng đăng nhập lại bằng mã 0353518999.',
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi xác thực quyền Quản trị.',
    });
  }
}

const apiApp = express();
apiApp.use(express.json({ limit: '1mb' }));

apiApp.post('/api/admin/login', async (req: Request, res: Response) => {
  try {
    const { apiUrl, username, password } = req.body || {};
    const result = await service.loginAdminSession({ apiUrl, username, password });
    res.status(result.ok ? 200 : 401).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      status: service.getPublicStatus(),
      message: err instanceof Error ? err.message : 'Lỗi máy chủ khi đăng nhập Quản trị.',
    });
  }
});

apiApp.get('/api/admin/integration-config', requireAdmin, (_req: Request, res: Response) => {
  try {
    res.json({
      status: service.getPublicStatus(),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Không thể đọc cấu hình tích hợp.',
    });
  }
});

apiApp.post('/api/admin/integration-config', requireAdmin, (req: Request, res: Response) => {
  try {
    const { apiUrl, username, password, syncIntervalSec } = req.body || {};
    const status = service.updateConfig({
      apiUrl,
      username,
      password,
      syncIntervalSec: syncIntervalSec !== undefined ? Number(syncIntervalSec) : undefined,
    });
    const adminToken = service.createAdminSessionToken(ADMIN_GATE_CREDENTIAL);
    res.json({
      ok: true,
      status,
      adminToken,
      message: 'Đã lưu cấu hình kết nối máy chủ API an toàn trên server.',
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể lưu cấu hình kết nối.',
    });
  }
});

apiApp.post('/api/admin/test-connection', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { apiUrl, username, password, syncIntervalSec } = req.body || {};
    const result = await service.testConnection({
      apiUrl,
      username,
      password,
      syncIntervalSec: syncIntervalSec !== undefined ? Number(syncIntervalSec) : undefined,
    });
    const adminToken = service.createAdminSessionToken(ADMIN_GATE_CREDENTIAL);
    res.status(result.ok ? 200 : 400).json({
      ...result,
      adminToken,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      status: service.getPublicStatus(),
      message: err instanceof Error ? err.message : 'Lỗi máy chủ khi kiểm tra kết nối.',
    });
  }
});

apiApp.get('/api/admin/remote-branches', requireAdmin, async (req: Request, res: Response) => {
  try {
    const force = req.query.refresh === '1' || req.query.refresh === 'true';
    const items = await service.fetchRemoteBranches(force);
    res.json({
      ok: true,
      items,
      status: service.getPublicStatus(),
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      items: [],
      error: err instanceof Error ? err.message : 'Không thể lấy danh sách cơ sở từ API.',
      status: service.getPublicStatus(),
    });
  }
});

apiApp.get('/api/attendance/daily', (req: Request, res: Response) => {
  try {
    const reportDate = String(req.query.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
      res.status(400).json({ error: 'Tham số ngày báo cáo (YYYY-MM-DD) không hợp lệ.' });
      return;
    }

    const recordsByBranch = service.getCachedRecordsForDate(reportDate);
    const pubStatus = service.getPublicStatus();

    res.json({
      reportDate,
      recordsByBranch,
      integrationStatus: {
        connectionStatus: pubStatus.connectionStatus,
        lastSuccessSyncAt: pubStatus.lastSuccessSyncAt,
        lastErrorReason: pubStatus.lastErrorReason,
        syncIntervalSec: pubStatus.syncIntervalSec,
      },
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi đọc dữ liệu điểm danh.',
    });
  }
});

apiApp.post('/api/attendance/sync', async (req: Request, res: Response) => {
  try {
    const { reportDate, branches, forceRefresh } = req.body || {};

    if (typeof reportDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
      res.status(400).json({ error: 'Ngày báo cáo (YYYY-MM-DD) không hợp lệ.' });
      return;
    }

    const branchList: SyncRequestBranch[] = Array.isArray(branches) ? branches : [];

    const syncResults = await Promise.all(
      branchList.map((b) =>
        service.syncBranchAttendance({
          branchCode: String(b.branchCode || ''),
          branchName: b.branchName ? String(b.branchName) : undefined,
          attendanceBranchId: b.attendanceBranchId ? String(b.attendanceBranchId) : undefined,
          attendanceBranchName: b.attendanceBranchName ? String(b.attendanceBranchName) : undefined,
          reportDate,
          forceRefresh: Boolean(forceRefresh),
        })
      )
    );

    const recordsByBranch: Record<string, AttendanceDailyRecord> =
      service.getCachedRecordsForDate(reportDate);
    for (const r of syncResults) {
      if (r.record) {
        recordsByBranch[r.branchCode] = r.record;
      } else if (r.branchCode) {
        delete recordsByBranch[r.branchCode];
      }
    }

    const pubStatus = service.getPublicStatus();
    res.json({
      reportDate,
      results: syncResults,
      recordsByBranch,
      integrationStatus: {
        connectionStatus: pubStatus.connectionStatus,
        lastSuccessSyncAt: pubStatus.lastSuccessSyncAt,
        lastErrorReason: pubStatus.lastErrorReason,
        syncIntervalSec: pubStatus.syncIntervalSec,
      },
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi đồng bộ dữ liệu điểm danh.',
    });
  }
});

export default function handler(req: any, res: any) {
  if (req.url && !req.url.startsWith('/api')) {
    req.url = `/api${req.url.startsWith('/') ? '' : '/'}${req.url}`;
  }
  return apiApp(req, res);
}
