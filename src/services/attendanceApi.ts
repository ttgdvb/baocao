import { auth } from '../firebase';
import {
  AttendanceDailyRecord,
  BranchConfig,
  IntegrationConfigStatus,
  RemoteBranchItem,
} from '../types';

const ADMIN_TOKEN_KEY = 'vb_admin_session_token';

export function getSavedAdminToken(): string | null {
  try {
    return sessionStorage.getItem(ADMIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSavedAdminToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const adminToken = getSavedAdminToken();
  if (adminToken) {
    headers['X-Admin-Token'] = adminToken;
  }
  const currentUser = auth.currentUser;
  if (currentUser) {
    try {
      const token = await currentUser.getIdToken();
      headers.Authorization = `Bearer ${token}`;
    } catch {
      // Proceed without Firebase token if unavailable
    }
  }
  return headers;
}

export interface SyncAttendanceResponse {
  reportDate: string;
  results: Array<{
    branchCode: string;
    status: 'synced' | 'stale' | 'error' | 'unlinked' | 'not_configured';
    record: AttendanceDailyRecord | null;
    errorMessage?: string;
  }>;
  recordsByBranch: Record<string, AttendanceDailyRecord>;
  integrationStatus: {
    connectionStatus: IntegrationConfigStatus['connectionStatus'];
    lastSuccessSyncAt: string | null;
    lastErrorReason: string | null;
    syncIntervalSec: number;
  };
}

async function parseApiJson<T>(res: Response, fallbackError: string): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    if (text.includes('The page could not be found') || res.status === 404) {
      throw new Error(
        'Máy chủ đang triển khai chưa kích hoạt cổng /api (vui lòng cập nhật bản triển khai mới có thư mục api/ và vercel.json).'
      );
    }
    throw new Error(`${fallbackError} (HTTP ${res.status})`);
  }
}

export async function loginAdminIntegration(input: {
  apiUrl?: string;
  username: string;
  password: string;
}): Promise<{
  ok: boolean;
  adminToken?: string;
  status: IntegrationConfigStatus;
  message: string;
}> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseApiJson<{
    ok: boolean;
    adminToken?: string;
    status: IntegrationConfigStatus;
    message: string;
  }>(res, 'Không thể đăng nhập cổng Quản trị');
  if (data?.ok && data?.adminToken) {
    setSavedAdminToken(data.adminToken);
  }
  return data;
}

export function logoutAdminIntegration(): void {
  setSavedAdminToken(null);
}

export async function fetchDailyAttendanceCached(
  reportDate: string,
  signal?: AbortSignal
): Promise<Omit<SyncAttendanceResponse, 'results'>> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/attendance/daily?date=${encodeURIComponent(reportDate)}`, {
    method: 'GET',
    headers,
    signal,
  });
  if (!res.ok) {
    throw new Error(`Không thể tải dữ liệu điểm danh (HTTP ${res.status})`);
  }
  return parseApiJson<Omit<SyncAttendanceResponse, 'results'>>(
    res,
    'Không thể tải dữ liệu điểm danh'
  );
}

export async function syncAttendanceForBranches(params: {
  reportDate: string;
  branches: Pick<
    BranchConfig,
    'branchCode' | 'branchName' | 'attendanceBranchId' | 'attendanceBranchName'
  >[];
  forceRefresh?: boolean;
  requireBranchAuth?: boolean;
  signal?: AbortSignal;
}): Promise<SyncAttendanceResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/attendance/sync', {
    method: 'POST',
    headers,
    signal: params.signal,
    body: JSON.stringify({
      reportDate: params.reportDate,
      branches: params.branches.map((b) => ({
        branchCode: b.branchCode,
        branchName: b.branchName,
        attendanceBranchId: b.attendanceBranchId || '',
        attendanceBranchName: b.attendanceBranchName || '',
      })),
      forceRefresh: Boolean(params.forceRefresh),
      requireBranchAuth: Boolean(params.requireBranchAuth),
    }),
  });
  const data = await parseApiJson<SyncAttendanceResponse & { error?: string }>(
    res,
    'Lỗi đồng bộ điểm danh'
  );
  if (!res.ok) {
    throw new Error(data?.error || `Lỗi đồng bộ điểm danh (HTTP ${res.status})`);
  }
  return data;
}

export async function fetchAdminIntegrationConfig(): Promise<IntegrationConfigStatus> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/integration-config', {
    method: 'GET',
    headers,
  });
  const data = await parseApiJson<{ status: IntegrationConfigStatus; error?: string }>(
    res,
    'Không thể tải cấu hình tích hợp'
  );
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      setSavedAdminToken(null);
    }
    throw new Error(data?.error || 'Không thể tải cấu hình tích hợp.');
  }
  return data.status;
}

export async function saveAdminIntegrationConfig(input: {
  apiUrl: string;
  username: string;
  password?: string;
  syncIntervalSec: number;
}): Promise<{ ok: boolean; status: IntegrationConfigStatus; message: string }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/integration-config', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  const data = await parseApiJson<{
    ok: boolean;
    status: IntegrationConfigStatus;
    adminToken?: string;
    message: string;
    error?: string;
  }>(res, 'Không thể lưu cấu hình kết nối');
  if (!res.ok) {
    throw new Error(data?.error || 'Không thể lưu cấu hình kết nối.');
  }
  if (data?.adminToken) {
    setSavedAdminToken(data.adminToken);
  }
  return data;
}

export async function testAdminIntegrationConnection(input?: {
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
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/test-connection', {
    method: 'POST',
    headers,
    body: JSON.stringify(input || {}),
  });
  const data = await parseApiJson<{
    ok: boolean;
    status: IntegrationConfigStatus;
    adminToken?: string;
    branchesCount?: number;
    message: string;
  }>(res, 'Không thể kiểm tra kết nối');
  if (data?.adminToken) {
    setSavedAdminToken(data.adminToken);
  }
  return data;
}

export async function fetchAdminRemoteBranches(
  forceRefresh = false
): Promise<{
  ok: boolean;
  items: RemoteBranchItem[];
  error?: string;
  status?: IntegrationConfigStatus;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/remote-branches${forceRefresh ? '?refresh=1' : ''}`, {
    method: 'GET',
    headers,
  });
  return parseApiJson<{
    ok: boolean;
    items: RemoteBranchItem[];
    error?: string;
    status?: IntegrationConfigStatus;
  }>(res, 'Không thể tải danh sách cơ sở từ API');
}
