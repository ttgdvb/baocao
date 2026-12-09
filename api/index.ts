import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { Request, Response, NextFunction } from 'express';

// ---------------------------------------------------------------------------
// 1. Self-Contained Configuration & Types (Zero relative imports for Vercel ESM)
// ---------------------------------------------------------------------------

const FIREBASE_PROJECT_ID = 'gen-lang-client-0481054032';
const FIREBASE_DATABASE_ID = 'ai-studio-2d9fe3f9-a499-4106-8340-00e55d0ff310';
const ADMIN_EMAIL = 'hungdttn1991@gmail.com';
const ADMIN_GATE_CREDENTIAL = '0353518999';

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

const CURRENT_CALCULATION_VERSION = 2;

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

interface AttendanceDailyRecord extends AttendanceSnapshot {
  id: string;
  reportDate: string;
  branchCode: string;
  branchName?: string;
  attendanceBranchName?: string;
  isStale?: boolean;
  errorMessage?: string;
  updatedAt?: string;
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

interface RawCalendarSession {
  date?: string;
  classId?: number | string;
  shiftId?: number | string;
  sessionId?: number | string | null;
  state?: string;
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

function aggregateCalendarSessions(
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
      const prev = dedupedMap.get(uniqueKey)!;
      if (
        (s.recorded || 0) > (prev.recorded || 0) ||
        (s.state === 'marked' && prev.state !== 'marked')
      ) {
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
    if (state === 'moved') continue;

    if (state === 'upcoming' || s.due === false) {
      if (state === 'upcoming') {
        upcomingSessions += 1;
        continue;
      }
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
      const p = Math.max(0, Number(s.present) || 0);
      const m = Math.max(0, Number(s.makeup) || 0);
      const a = Math.max(0, Number(s.absent) || 0);
      const u = Math.min(a, Math.max(0, Number(s.unreachable) || 0));
      const sup = Math.max(0, Number(s.supplementary) || 0);

      // Preserve C, B, TC, and absent as returned by API without type conversion
      present += p;
      makeup += m;
      absent += a;
      unreachable += u;
      supplementary += sup;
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
          for (const [key, val] of Object.entries(rawRecords)) {
            if (val && typeof val === 'object') {
              const rec = val as AttendanceDailyRecord;
              if (rec.calculationVersion === CURRENT_CALCULATION_VERSION) {
                this.attendanceCache.set(key, rec);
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
      return this.requestApi<T>(endpointPath, options, false);
    }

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
        `Lỗi máy chủ API (${endpointPath} trả về HTTP ${res.status})`;
      this.recordFailure(errMsg);
      throw new Error(errMsg);
    }

    return (payload?.data !== undefined ? payload.data : payload) as T;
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
    const prefix = `${reportDate}_`;
    for (const [key, record] of this.attendanceCache.entries()) {
      if (key.startsWith(prefix) && record.calculationVersion === CURRENT_CALCULATION_VERSION) {
        result[record.branchCode] = record;
      }
    }
    return result;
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
      forceRefresh,
    } = params;
    const recordId = `${reportDate}_${branchCode}`;

    if (!attendanceBranchId || !String(attendanceBranchId).trim()) {
      return {
        branchCode,
        status: 'unlinked',
        record: null,
        errorMessage: 'Cơ sở chưa được liên kết với ID trên phần mềm điểm danh.',
      };
    }

    const rawCached = this.attendanceCache.get(recordId) || null;
    const cached =
      rawCached && rawCached.calculationVersion === CURRENT_CALCULATION_VERSION ? rawCached : null;
    if (rawCached && !cached) {
      this.attendanceCache.delete(recordId);
    }

    if (!this.config.username || !this.config.password) {
      return {
        branchCode,
        status: 'not_configured',
        record: cached ? { ...cached, isStale: true } : null,
        errorMessage: 'Admin chưa cấu hình tài khoản kết nối API trong mục Cài đặt tích hợp.',
      };
    }

    const cacheTtlMs = Math.max(15_000, (this.config.syncIntervalSec || 60) * 1000);
    if (!forceRefresh && cached && cached.syncedAt && !cached.isStale) {
      const ageMs = Date.now() - new Date(cached.syncedAt).getTime();
      if (ageMs >= 0 && ageMs < Math.min(cacheTtlMs, 45_000)) {
        return {
          branchCode,
          status: 'synced',
          record: cached,
        };
      }
    }

    const inFlightKey = `${reportDate}:${branchCode}:${attendanceBranchId}`;
    const existingInFlight = this.inFlightSyncs.get(inFlightKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const syncPromise = (async (): Promise<SyncBranchResult> => {
      try {
        const endpoint = `/api/class-sessions/calendar?from=${encodeURIComponent(
          reportDate
        )}&to=${encodeURIComponent(reportDate)}`;
        const data = await this.requestApi<any>(endpoint, {
          branchId: String(attendanceBranchId).trim(),
        });

        const rawSessions: RawCalendarSession[] = Array.isArray(data?.sessions)
          ? data.sessions
          : Array.isArray(data)
          ? data
          : [];

        const nowISO = new Date().toISOString();
        const aggregated = aggregateCalendarSessions(
          rawSessions,
          reportDate,
          String(attendanceBranchId).trim(),
          nowISO
        );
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
        };

        this.attendanceCache.set(recordId, record);
        this.saveAttendanceToDisk();
        this.recordSuccess(this.config.connectedUser);

        return {
          branchCode,
          status: 'synced',
          record,
        };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Lỗi đồng bộ dữ liệu điểm danh';
        this.recordFailure(errMsg);

        const lastGood = this.attendanceCache.get(recordId);
        if (lastGood) {
          const staleRecord: AttendanceDailyRecord = {
            ...lastGood,
            syncStatus: 'stale',
            isStale: true,
            errorMessage: errMsg,
          };
          this.attendanceCache.set(recordId, staleRecord);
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
