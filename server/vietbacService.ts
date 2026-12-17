import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  AttendanceDailyRecord,
  AttendanceSnapshot,
  CURRENT_CALCULATION_VERSION,
  IntegrationConfigStatus,
  RawCalendarClass,
  RawCalendarSession,
  RemoteBranchItem,
  SessionEvaluationLog,
  aggregateCalendarSessions,
  buildClassSummariesFromCalendar,
} from '../src/types';

function getVietnamTodayISO(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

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

const DEFAULT_SERVER_SECRET =
  process.env.VIETBAC_SERVER_SECRET ||
  crypto.createHash('sha256').update('vietbac-admin-0353518999-hmac-secret-2026').digest('hex');

interface StoredIntegrationConfig {
  apiUrl: string;
  username: string;
  password: string;
  syncIntervalSec: number;
  serverSecret: string;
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

export interface SyncRequestBranch {
  branchCode: string;
  branchName?: string;
  attendanceBranchId?: string;
  attendanceBranchName?: string;
}

export interface SyncBranchResult {
  branchCode: string;
  status: 'synced' | 'stale' | 'error' | 'unlinked' | 'not_configured';
  record: AttendanceDailyRecord | null;
  errorMessage?: string;
}

export class VietBacConnectorService {
  private config: StoredIntegrationConfig;
  private cookieJar: Map<string, string> = new Map();
  private clientId: string = crypto.randomUUID();
  private loginInFlight: Promise<void> | null = null;
  private inFlightSyncs: Map<string, Promise<SyncBranchResult>> = new Map();
  private attendanceCache: Map<string, AttendanceDailyRecord> = new Map();
  private remoteBranchesCache: { items: RemoteBranchItem[]; fetchedAt: number } | null = null;

  // Cooldown & credential circuit-breaker to prevent triggering HTTP 429 on /api/auth/login
  private loginRateLimitedUntil: number = 0;
  private credentialsRejected: boolean = false;
  private persistToDisk: boolean = true;
  private syncSeq: number = 0;
  private committedSyncSeq: Map<string, number> = new Map();

  // Optional custom fetch injection for unit/integration tests
  private customFetch: typeof fetch;
  private enableStructuredLogs: boolean = true;

  constructor(options?: {
    customFetch?: typeof fetch;
    skipDiskLoad?: boolean;
    enableStructuredLogs?: boolean;
  }) {
    this.customFetch = options?.customFetch || globalThis.fetch.bind(globalThis);
    this.persistToDisk = !options?.skipDiskLoad;
    this.enableStructuredLogs = options?.enableStructuredLogs ?? true;

    const defaultUsername = this.persistToDisk
      ? process.env.VIETBAC_API_USERNAME || 'admin'
      : process.env.VIETBAC_API_USERNAME || '';
    const defaultPassword = this.persistToDisk
      ? process.env.VIETBAC_API_PASSWORD || 'Admin@123'
      : process.env.VIETBAC_API_PASSWORD || '';

    this.config = {
      apiUrl: (process.env.VIETBAC_API_URL || 'https://app.giaoducvietbac.edu.vn').replace(/\/+$/, ''),
      username: defaultUsername,
      password: defaultPassword,
      syncIntervalSec: Math.max(15, parseInt(process.env.VIETBAC_SYNC_INTERVAL_SEC || '60', 10) || 60),
      serverSecret: DEFAULT_SERVER_SECRET,
      savedCookies: {},
      connectionStatus: defaultUsername && defaultPassword ? 'connected' : 'not_configured',
      connectedUser: defaultUsername
        ? { id: 1, username: defaultUsername, fullName: 'Quản trị viên', role: 'admin' }
        : null,
      lastSuccessSyncAt: null,
      lastErrorAt: null,
      lastErrorReason: null,
    };

    if (this.persistToDisk) {
      this.loadFromDisk();
    }
    if (this.config.username && this.config.password && this.config.connectionStatus === 'not_configured') {
      this.config.connectionStatus = 'disconnected';
    }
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
          serverSecret: DEFAULT_SERVER_SECRET,
          savedCookies: raw.savedCookies && typeof raw.savedCookies === 'object' ? raw.savedCookies : {},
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
      // Ignore corrupt disk files on startup
    }
  }

  private saveConfigToDisk(): void {
    if (!this.persistToDisk) return;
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
    if (!this.persistToDisk) return;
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

  /**
   * Returns sanitized integration config & status for Admin UI (never exposes password or cookies).
   */
  public getPublicStatus(): IntegrationConfigStatus {
    return {
      apiUrl: this.config.apiUrl,
      username: this.config.username,
      hasPassword: Boolean(this.config.password && this.config.password.length > 0),
      syncIntervalSec: this.config.syncIntervalSec,
      connectionStatus: this.config.connectionStatus,
      connectedUser: this.config.connectedUser,
      lastSuccessSyncAt: this.config.lastSuccessSyncAt,
      lastErrorAt: this.config.lastErrorAt,
      lastErrorReason: this.config.lastErrorReason,
    };
  }

  /**
   * Updates connection settings (Admin only). If password is empty/omitted, retains existing saved password.
   */
  public updateConfig(input: {
    apiUrl?: string;
    username?: string;
    password?: string;
    syncIntervalSec?: number;
  }): IntegrationConfigStatus {
    let credentialsChanged = false;

    if (typeof input.apiUrl === 'string' && input.apiUrl.trim()) {
      const nextUrl = input.apiUrl.trim().replace(/\/+$/, '');
      if (nextUrl !== this.config.apiUrl) {
        credentialsChanged = true;
      }
      this.config.apiUrl = nextUrl;
    }
    if (typeof input.username === 'string') {
      const nextUser = input.username.trim();
      if (nextUser !== this.config.username) {
        credentialsChanged = true;
      }
      this.config.username = nextUser;
    }
    if (typeof input.password === 'string' && input.password.length > 0) {
      if (input.password !== this.config.password) {
        credentialsChanged = true;
      }
      this.config.password = input.password;
    }
    if (typeof input.syncIntervalSec === 'number' && !isNaN(input.syncIntervalSec)) {
      this.config.syncIntervalSec = Math.max(15, Math.min(3600, Math.round(input.syncIntervalSec)));
    }

    if (credentialsChanged) {
      this.cookieJar.clear();
      this.credentialsRejected = false;
    }

    if (!this.config.username || !this.config.password) {
      this.config.connectionStatus = 'not_configured';
    } else if (this.config.connectionStatus === 'not_configured') {
      this.config.connectionStatus = 'disconnected';
    }

    this.saveConfigToDisk();
    return this.getPublicStatus();
  }

  /**
   * Issues a 12-hour HMAC-signed Admin session token after verifying Admin credentials.
   */
  public createAdminSessionToken(username: string): string {
    const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
    const rawPayload = JSON.stringify({
      role: 'vietbac_admin',
      username,
      expiresAt,
    });
    const b64 = Buffer.from(rawPayload, 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.config.serverSecret)
      .update(b64)
      .digest('base64url');
    return `${b64}.${sig}`;
  }

  /**
   * Verifies a server-issued Admin session token.
   */
  public verifyAdminSessionToken(token?: string | null): { valid: boolean; username?: string } {
    if (!token || typeof token !== 'string' || !token.includes('.')) {
      return { valid: false };
    }
    const [b64, sig] = token.split('.');
    if (!b64 || !sig) return { valid: false };

    const expectedSig = crypto
      .createHmac('sha256', this.config.serverSecret)
      .update(b64)
      .digest('base64url');

    if (sig.length !== expectedSig.length) return { valid: false };
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      return { valid: false };
    }

    try {
      const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
      if (parsed.role !== 'vietbac_admin' || typeof parsed.expiresAt !== 'number') {
        return { valid: false };
      }
      if (Date.now() > parsed.expiresAt) {
        return { valid: false };
      }
      return { valid: true, username: String(parsed.username || 'admin') };
    } catch {
      return { valid: false };
    }
  }

  /**
   * Authenticates Admin gate access to the Integration Settings & Branch Linking pages.
   */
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
    const cleanUser = (input.username || '').trim();
    const cleanPass = (input.password || '').trim();

    if (!cleanUser || !cleanPass) {
      return {
        ok: false,
        status: this.getPublicStatus(),
        message: 'Vui lòng nhập đầy đủ Tài khoản và Mật khẩu quản trị.',
      };
    }

    const expectedAdminUser = (process.env.ADMIN_GATE_USERNAME || '0353518999').trim();
    const expectedAdminPass = (process.env.ADMIN_GATE_PASSWORD || '0353518999').trim();

    if (cleanUser === expectedAdminUser && cleanPass === expectedAdminPass) {
      const token = this.createAdminSessionToken(cleanUser);
      return {
        ok: true,
        adminToken: token,
        status: this.getPublicStatus(),
        message: 'Đã mở khóa trang Cài đặt tích hợp Quản trị thành công.',
      };
    }

    return {
      ok: false,
      status: this.getPublicStatus(),
      message: 'Tài khoản hoặc mật khẩu Quản trị không chính xác.',
    };
  }

  private buildCacheKey(
    reportDate: string,
    branchCode: string,
    attendanceBranchId: string
  ): string {
    return `${reportDate}_${branchCode}_${attendanceBranchId.trim()}`;
  }

  private logStructured(tag: string, data: Record<string, unknown>): void {
    if (!this.enableStructuredLogs) return;
    console.info(`[VietBacSync][${tag}] ${JSON.stringify(data)}`);
  }

  private signSnapshot(snap: Omit<AttendanceSnapshot, 'signature'>): string {
    const payload = [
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

    return crypto
      .createHmac('sha256', this.config.serverSecret)
      .update(payload)
      .digest('hex')
      .slice(0, 48);
  }

  private extractAndStoreCookies(res: Response): void {
    const headersAny = res.headers as unknown as {
      getSetCookie?: () => string[];
      get: (name: string) => string | null;
    };

    let setCookies: string[] = [];
    if (typeof headersAny.getSetCookie === 'function') {
      setCookies = headersAny.getSetCookie();
    } else {
      const raw = res.headers.get('set-cookie');
      if (raw) {
        setCookies = raw.split(/,(?=\s*[a-zA-Z0-9_-]+=)/);
      }
    }

    let updated = false;
    for (const cookieStr of setCookies) {
      const firstPart = cookieStr.split(';')[0]?.trim();
      if (!firstPart) continue;
      const eqIdx = firstPart.indexOf('=');
      if (eqIdx > 0) {
        const name = firstPart.slice(0, eqIdx).trim();
        const val = firstPart.slice(eqIdx + 1).trim();
        if (val === '' || cookieStr.toLowerCase().includes('max-age=0')) {
          this.cookieJar.delete(name);
          updated = true;
        } else {
          this.cookieJar.set(name, val);
          updated = true;
        }
      }
    }

    if (updated) {
      this.saveConfigToDisk();
    }
  }

  private buildCookieHeader(): string {
    const parts: string[] = [];
    for (const [k, v] of this.cookieJar.entries()) {
      parts.push(`${k}=${v}`);
    }
    return parts.join('; ');
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const baseUrl = this.config.apiUrl;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Origin: baseUrl,
      Referer: `${baseUrl}/`,
      'X-Client-Id': this.clientId,
      ...extra,
    };
    const cookieStr = this.buildCookieHeader();
    if (cookieStr) {
      headers.Cookie = cookieStr;
    }
    return headers;
  }

  /**
   * Performs login to `POST /api/auth/login` and stores session cookies.
   * Always deduplicates concurrent login calls via `loginInFlight` and respects rate-limit cooldowns.
   */
  public async login(isManualAction = false): Promise<void> {
    if (!this.config.username || !this.config.password) {
      this.config.connectionStatus = 'not_configured';
      this.config.lastErrorAt = new Date().toISOString();
      this.config.lastErrorReason = 'Chưa cấu hình tài khoản hoặc mật khẩu kết nối API.';
      this.saveConfigToDisk();
      throw new Error(this.config.lastErrorReason);
    }

    // If background sync tries to login after credentials were rejected, don't hammer the API
    if (!isManualAction && this.credentialsRejected) {
      throw new Error(
        this.config.lastErrorReason ||
          'Tài khoản hoặc mật khẩu kết nối API không chính xác. Vui lòng kiểm tra lại trong Cài đặt tích hợp.'
      );
    }

    // Respect HTTP 429 rate-limit window so we don't reset the lockout timer on the remote server
    if (Date.now() < this.loginRateLimitedUntil) {
      const waitSec = Math.ceil((this.loginRateLimitedUntil - Date.now()) / 1000);
      const waitMsg = `Máy chủ điểm danh đang tạm giới hạn đăng nhập. Vui lòng đợi ${waitSec} giây rồi nhấn "Kiểm tra kết nối" lại (tránh nhấn liên tục).`;
      this.recordFailure(waitMsg);
      throw new Error(waitMsg);
    }

    // Strictly deduplicate all concurrent login attempts
    if (this.loginInFlight) {
      return this.loginInFlight;
    }

    const doLogin = async () => {
      const loginUrl = `${this.config.apiUrl}/api/auth/login`;
      let res: Response;
      try {
        res = await this.customFetch(loginUrl, {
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
        const rawApiMsg =
          payload?.error?.message ||
          payload?.message ||
          `Đăng nhập thất bại (HTTP ${res.status})`;

        if (res.status === 429 || rawApiMsg.includes('quá nhiều lần')) {
          const retryHeader = res.headers.get('retry-after');
          const waitSec = retryHeader ? Math.max(30, parseInt(retryHeader, 10) || 60) : 60;
          this.loginRateLimitedUntil = Date.now() + waitSec * 1000;
          const rateMsg = `${rawApiMsg}. Hệ thống tự động tạm dừng gọi đăng nhập trong ${waitSec} giây để mở khóa; vui lòng đợi ${waitSec} giây rồi thử lại.`;
          this.recordFailure(rateMsg);
          throw new Error(rateMsg);
        }

        if (res.status === 401 || res.status === 400 || res.status === 403) {
          this.credentialsRejected = true;
        }

        this.recordFailure(rawApiMsg);
        throw new Error(rawApiMsg);
      }

      this.credentialsRejected = false;
      this.loginRateLimitedUntil = 0;

      const userObj = payload?.data || payload?.user || payload;
      this.config.connectionStatus = 'connected';
      this.config.connectedUser = userObj
        ? {
            id: userObj.id,
            username: userObj.username || this.config.username,
            fullName: userObj.fullName || userObj.name || this.config.username,
            role: userObj.role,
          }
        : { username: this.config.username };
      this.config.lastErrorReason = null;
      this.saveConfigToDisk();
    };

    this.loginInFlight = doLogin().finally(() => {
      this.loginInFlight = null;
    });

    return this.loginInFlight;
  }

  private recordFailure(reason: string): void {
    this.config.connectionStatus = 'error';
    this.config.lastErrorAt = new Date().toISOString();
    this.config.lastErrorReason = reason;
    this.saveConfigToDisk();
  }

  private recordSuccess(): void {
    this.config.connectionStatus = 'connected';
    this.config.lastSuccessSyncAt = new Date().toISOString();
    this.config.lastErrorReason = null;
    this.saveConfigToDisk();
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

    const url = `${this.config.apiUrl}${endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`}`;
    const extraHeaders: Record<string, string> = {};
    if (options?.branchId !== undefined && options.branchId !== '') {
      extraHeaders['X-Branch-Id'] = String(options.branchId);
    }
    if (options?.body !== undefined) {
      extraHeaders['Content-Type'] = 'application/json';
    }

    let res: globalThis.Response;
    try {
      res = await this.customFetch(url, {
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

  /**
   * Executes an authenticated GET/POST request against the Viet Bac API.
   * Automatically logs in if no session cookies exist, and automatically re-logs in once on HTTP 401.
   */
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

  /**
   * Tests connection. Reuses existing valid session cookies first (`GET /api/auth/me`)
   * to avoid unnecessary `POST /api/auth/login` calls and prevent rate-limit lockouts.
   */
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

    try {
      if (this.cookieJar.size === 0) {
        await this.login(true);
      }
      const me = await this.requestApi<any>('/api/auth/me', { isManualAction: true });
      if (me && (me.username || me.id)) {
        this.config.connectedUser = {
          id: me.id,
          username: me.username || this.config.username,
          fullName: me.fullName || me.name || me.username,
          role: me.role,
        };
      }
      const branches = await this.fetchRemoteBranches(true);
      this.recordSuccess();
      return {
        ok: true,
        status: this.getPublicStatus(),
        branchesCount: branches.length,
        message: `Kết nối thành công tới ${this.config.apiUrl} (Tài khoản: ${
          this.config.connectedUser?.fullName || this.config.username
        }, tìm thấy ${branches.length} cơ sở).`,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Lỗi kết nối không xác định.';
      this.recordFailure(reason);
      return {
        ok: false,
        status: this.getPublicStatus(),
        message: reason,
      };
    }
  }

  /**
   * Fetches list of branches from `GET /api/branches`.
   */
  public async fetchRemoteBranches(forceRefresh = false): Promise<RemoteBranchItem[]> {
    if (
      !forceRefresh &&
      this.remoteBranchesCache &&
      Date.now() - this.remoteBranchesCache.fetchedAt < 60_000
    ) {
      return this.remoteBranchesCache.items;
    }

    const data = await this.requestApi<any>('/api/branches', { isManualAction: forceRefresh });
    const rawList: any[] = Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data)
      ? data
      : Array.isArray(data?.branches)
      ? data.branches
      : [];

    const items: RemoteBranchItem[] = rawList
      .filter((item) => item && item.id !== undefined && item.id !== null)
      .map((item) => ({
        id: String(item.id),
        name: String(item.name || item.branchName || item.title || `Cơ sở #${item.id}`),
        code: item.code ? String(item.code) : undefined,
      }));

    this.remoteBranchesCache = {
      items,
      fetchedAt: Date.now(),
    };
    this.recordSuccess();
    return items;
  }

  /**
   * Returns cached attendance records for a specific reportDate across all branches.
   * Only returns records matching CURRENT_CALCULATION_VERSION, preferring the most recently synced entry per branch.
   */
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

  /**
   * Returns a single cached record for (reportDate, branchCode[, attendanceBranchId]) if present and current version.
   */
  public getCachedRecord(
    reportDate: string,
    branchCode: string,
    attendanceBranchId?: string
  ): AttendanceDailyRecord | null {
    if (attendanceBranchId && attendanceBranchId.trim()) {
      const exact = this.attendanceCache.get(
        this.buildCacheKey(reportDate, branchCode, attendanceBranchId)
      );
      if (
        exact &&
        exact.reportDate === reportDate &&
        exact.branchCode === branchCode &&
        exact.attendanceBranchId === attendanceBranchId.trim() &&
        exact.calculationVersion === CURRENT_CALCULATION_VERSION
      ) {
        return exact;
      }
      return null;
    }

    let latestMatch: AttendanceDailyRecord | null = null;
    for (const rec of this.attendanceCache.values()) {
      if (
        rec.reportDate === reportDate &&
        rec.branchCode === branchCode &&
        rec.calculationVersion === CURRENT_CALCULATION_VERSION
      ) {
        if (!latestMatch || Date.parse(rec.syncedAt) >= Date.parse(latestMatch.syncedAt)) {
          latestMatch = rec;
        }
      }
    }
    return latestMatch;
  }

  /**
   * Validates the `/api/class-sessions/calendar` response contract:
   * Must be a plain object containing both `sessions` array and `classes` array.
   */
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

  /**
   * Syncs attendance for a single branch on a given reportDate.
   */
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
    const existingCached =
      rawCached &&
      rawCached.reportDate === reportDate &&
      rawCached.branchCode === branchCode &&
      rawCached.attendanceBranchId === trimmedBranchId &&
      rawCached.calculationVersion === CURRENT_CALCULATION_VERSION
        ? rawCached
        : null;
    if (rawCached && !existingCached) {
      this.attendanceCache.delete(cacheKey);
    }

    if (!this.config.username || !this.config.password) {
      if (existingCached) {
        const staleRecord: AttendanceDailyRecord = {
          ...existingCached,
          isStale: true,
          syncStatus: 'stale',
          dataSource: 'stale_cache',
          errorMessage: 'Chưa cấu hình tài khoản kết nối API trên máy chủ.',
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
        errorMessage: 'Chưa cấu hình tài khoản kết nối API trên máy chủ.',
      };
    }

    // Check freshness in cache ONLY if not forcing refresh
    if (
      !forceRefresh &&
      existingCached &&
      existingCached.syncStatus === 'synced' &&
      !existingCached.isStale &&
      Array.isArray(existingCached.classSummaries)
    ) {
      const syncedTime = new Date(existingCached.syncedAt).getTime();
      const ttlMs = Math.min(this.config.syncIntervalSec, 60) * 1000;
      if (!isNaN(syncedTime) && Date.now() - syncedTime < ttlMs) {
        const cacheHitRecord: AttendanceDailyRecord = {
          ...existingCached,
          dataSource: 'cache',
        };
        this.logStructured('Request', {
          branchCode,
          attendanceBranchId: trimmedBranchId,
          reportDate,
          endpoint: `/api/class-sessions/calendar?from=${reportDate}&to=${reportDate}`,
          httpStatus: 200,
          fetchedAt: existingCached.syncedAt,
          sessionCount:
            existingCached.dueSessions + existingCached.upcomingSessions,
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
    if (this.inFlightSyncs.has(inFlightKey)) {
      return this.inFlightSyncs.get(inFlightKey)!;
    }

    const reqSeq = ++this.syncSeq;

    const syncTask = (async (): Promise<SyncBranchResult> => {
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
        const snapshotBase = aggregateCalendarSessions(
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

        const signature = this.signSnapshot(snapshotBase);

        const record: AttendanceDailyRecord = {
          ...snapshotBase,
          signature,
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

        // Cross-check session obligation counts against `/api/reports/dashboard` ONLY for current Vietnam date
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
            // Optional verification endpoint: ignore 403/404 or absence without impacting calendar sync
          }
        }

        // Prevent stale/out-of-order response from overwriting a newer committed response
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

        this.recordSuccess();

        return {
          branchCode,
          status: 'synced',
          record,
        };
      } catch (err) {
        const errMsg =
          err instanceof Error ? err.message : 'Không thể đồng bộ dữ liệu điểm danh.';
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
          dataSource: existingCached ? 'stale_cache' : 'error',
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
            : existingCached;

        if (validRetained) {
          const staleRecord: AttendanceDailyRecord = {
            ...validRetained,
            isStale: true,
            syncStatus: 'stale',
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

    this.inFlightSyncs.set(inFlightKey, syncTask);
    return syncTask;
  }
}

export const vietBacService = new VietBacConnectorService();
