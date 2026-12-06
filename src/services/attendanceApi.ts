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
  const data = await res.json();
  if (data?.ok && data?.adminToken) {
    setSavedAdminToken(data.adminToken);
  }
  return data;
}

export function logoutAdminIntegration(): void {
  setSavedAdminToken(null);
}

export async function fetchDailyAttendanceCached(
  reportDate: string
): Promise<Omit<SyncAttendanceResponse, 'results'>> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/attendance/daily?date=${encodeURIComponent(reportDate)}`, {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    throw new Error(`Không thể tải dữ liệu điểm danh (HTTP ${res.status})`);
  }
  return res.json();
}

export async function syncAttendanceForBranches(params: {
  reportDate: string;
  branches: Pick<
    BranchConfig,
    'branchCode' | 'branchName' | 'attendanceBranchId' | 'attendanceBranchName'
  >[];
  forceRefresh?: boolean;
  requireBranchAuth?: boolean;
}): Promise<SyncAttendanceResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/attendance/sync', {
    method: 'POST',
    headers,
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
  const data = await res.json();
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
  const data = await res.json();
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
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Không thể lưu cấu hình kết nối.');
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
  const data = await res.json();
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
  return res.json();
}
