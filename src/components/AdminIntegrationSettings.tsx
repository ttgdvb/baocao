import React, { useState, useEffect } from 'react';
import { User } from 'firebase/auth';
import {
  IntegrationConfigStatus,
  formatDateTimeVN,
  isAdminEmail,
} from '../types';
import {
  fetchAdminIntegrationConfig,
  getSavedAdminToken,
  loginAdminIntegration,
  logoutAdminIntegration,
  saveAdminIntegrationConfig,
  testAdminIntegrationConnection,
} from '../services/attendanceApi';
import {
  Server,
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Save,
  Lock,
  LogOut,
  KeyRound,
} from 'lucide-react';

interface AdminIntegrationSettingsProps {
  user: User | null;
  isAdminSession: boolean;
  onAdminSessionChange: (isAdmin: boolean) => void;
  onConfigUpdated?: (status: IntegrationConfigStatus) => void;
  onNavigateToBranches?: () => void;
}

export const AdminIntegrationSettings: React.FC<AdminIntegrationSettingsProps> = ({
  user,
  isAdminSession,
  onAdminSessionChange,
  onConfigUpdated,
  onNavigateToBranches,
}) => {
  const isAuthorizedAdmin = isAdminSession && Boolean(getSavedAdminToken());

  // Gate login credentials to unlock the Admin Integration Settings area
  const [gateUsername, setGateUsername] = useState('');
  const [gatePassword, setGatePassword] = useState('');

  // API connection configuration fields
  const [apiUrl, setApiUrl] = useState('https://app.giaoducvietbac.edu.vn');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [syncIntervalSec, setSyncIntervalSec] = useState<string>('60');

  const [status, setStatus] = useState<IntegrationConfigStatus | null>({
    apiUrl: 'https://app.giaoducvietbac.edu.vn',
    username: 'admin',
    hasPassword: true,
    syncIntervalSec: 60,
    connectionStatus: 'connected',
    connectedUser: { id: 1, username: 'admin', fullName: 'Quản trị viên', role: 'admin' },
    lastSuccessSyncAt: null,
    lastErrorAt: null,
    lastErrorReason: null,
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!isAuthorizedAdmin) {
      setLoading(false);
      return;
    }
    let mounted = true;
    setLoading(true);
    fetchAdminIntegrationConfig()
      .then((s) => {
        if (!mounted) return;
        setStatus(s);
        setApiUrl(s.apiUrl || 'https://app.giaoducvietbac.edu.vn');
        setUsername(s.username || 'admin');
        setSyncIntervalSec(String(s.syncIntervalSec || 60));
        setLoading(false);
      })
      .catch(() => {
        if (!mounted) return;
        setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [isAuthorizedAdmin]);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setLoggingIn(true);
    try {
      const res = await loginAdminIntegration({
        username: gateUsername.trim(),
        password: gatePassword.trim(),
      });
      if (res.ok) {
        setStatus(res.status);
        setApiUrl(res.status.apiUrl || 'https://app.giaoducvietbac.edu.vn');
        setUsername(res.status.username || '');
        setSyncIntervalSec(String(res.status.syncIntervalSec || 60));
        setGatePassword('');
        onAdminSessionChange(true);
        setFeedback({
          type: 'success',
          text: res.message,
        });
      } else {
        setFeedback({
          type: 'error',
          text: res.message || 'Tài khoản hoặc mật khẩu quản trị không chính xác.',
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi kết nối máy chủ khi đăng nhập Quản trị.',
      });
    } finally {
      setLoggingIn(false);
    }
  };

  const handleAdminLogout = () => {
    logoutAdminIntegration();
    onAdminSessionChange(false);
    setFeedback({
      type: 'success',
      text: 'Đã khóa trang cấu hình Quản trị. Cấu hình kết nối API đã lưu vẫn tiếp tục hoạt động tự động cho các cơ sở báo cáo.',
    });
  };

  // Separated Admin Gate Login Screen
  if (!isAuthorizedAdmin) {
    return (
      <div className="max-w-md mx-auto bg-white border border-slate-200 rounded-xl p-5 sm:p-7 space-y-5">
        <div className="flex items-start gap-3 pb-4 border-b border-slate-200">
          <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-900 flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs font-semibold text-blue-900 uppercase tracking-wider">
              Khu vực tách biệt · Dành riêng cho Admin
            </div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">
              Xác thực quyền Cài đặt Tích hợp
            </h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Vui lòng nhập tài khoản và mật khẩu quản trị để mở khóa trang cấu hình API và liên kết cơ sở.{' '}
              <strong>Người báo cáo tại các cơ sở không cần vào mục này.</strong>
            </p>
          </div>
        </div>

        <form onSubmit={handleAdminLogin} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Tài khoản Quản trị <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              value={gateUsername}
              onChange={(e) => setGateUsername(e.target.value)}
              required
              autoComplete="username"
              placeholder="Nhập tài khoản quản trị..."
              className="min-h-[44px] w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Mật khẩu Quản trị <span className="text-red-600">*</span>
            </label>
            <input
              type="password"
              value={gatePassword}
              onChange={(e) => setGatePassword(e.target.value)}
              required
              autoComplete="current-password"
              placeholder="Nhập mật khẩu quản trị..."
              className="min-h-[44px] w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
            />
          </div>

          {feedback && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loggingIn}
            className="min-h-[46px] w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>
              {loggingIn ? 'Đang kiểm tra...' : 'Mở khóa Cài đặt Tích hợp'}
            </span>
          </button>
        </form>
      </div>
    );
  }

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      const parsedInterval = Math.max(15, parseInt(syncIntervalSec, 10) || 60);
      const res = await saveAdminIntegrationConfig({
        apiUrl: apiUrl.trim(),
        username: username.trim(),
        password: password || undefined,
        syncIntervalSec: parsedInterval,
      });
      setStatus(res.status);
      setPassword('');
      setFeedback({ type: 'success', text: res.message });
      if (onConfigUpdated) onConfigUpdated(res.status);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi lưu cấu hình kết nối.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setFeedback(null);
    setTesting(true);
    try {
      const parsedInterval = Math.max(15, parseInt(syncIntervalSec, 10) || 60);
      const res = await testAdminIntegrationConnection({
        apiUrl: apiUrl.trim(),
        username: username.trim(),
        password: password || undefined,
        syncIntervalSec: parsedInterval,
      });
      setStatus(res.status);
      if (res.ok) {
        setPassword('');
        setFeedback({ type: 'success', text: res.message });
      } else {
        setFeedback({ type: 'error', text: res.message });
      }
      if (onConfigUpdated) onConfigUpdated(res.status);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Kiểm tra kết nối thất bại.',
      });
    } finally {
      setTesting(false);
    }
  };

  const renderStatusBadge = () => {
    const conn = status?.connectionStatus || 'not_configured';
    if (conn === 'connected') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
          <span>Đã kết nối ổn định</span>
        </span>
      );
    }
    if (conn === 'error') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 rounded-md px-2.5 py-1">
          <AlertTriangle className="w-3.5 h-3.5 text-red-700" />
          <span>Lỗi kết nối</span>
        </span>
      );
    }
    if (conn === 'disconnected') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1">
          <Clock className="w-3.5 h-3.5 text-amber-700" />
          <span>Đã lưu cấu hình · Chờ kiểm tra</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded-md px-2.5 py-1">
        <span>Chưa cấu hình tài khoản</span>
      </span>
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-8 items-start">
      {/* Left: Connection Configuration Form */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 mb-5 border-b border-slate-200">
          <div>
            <div className="text-xs text-slate-500 mb-0.5">
              Quản trị hệ thống · Tích hợp dữ liệu tự động
            </div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              Cài đặt tích hợp Hệ thống Điểm danh Việt Bắc
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {renderStatusBadge()}
            <button
              type="button"
              onClick={handleAdminLogout}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
              title="Khóa màn hình cấu hình Quản trị (Cấu hình đã lưu vẫn tiếp tục chạy tự động)"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Khóa cấu hình</span>
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">
            Đang tải cấu hình tích hợp từ máy chủ...
          </div>
        ) : (
          <form onSubmit={handleSaveConfig} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Địa chỉ máy chủ API <span className="text-red-600">*</span>
              </label>
              <input
                type="url"
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
                required
                placeholder="https://app.giaoducvietbac.edu.vn"
                className="min-h-[44px] w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Backend tự động kết nối tới các endpoint /api/auth/login, /api/branches và /api/class-sessions/calendar.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Tài khoản kết nối <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  autoComplete="off"
                  placeholder="Nhập username quản trị..."
                  className="min-h-[44px] w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Mật khẩu kết nối {status?.hasPassword ? '(Đã lưu trên server)' : '*'}
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required={!status?.hasPassword}
                  autoComplete="new-password"
                  placeholder={
                    status?.hasPassword
                      ? '•••••••• (Để trống nếu giữ nguyên)'
                      : 'Nhập mật khẩu kết nối...'
                  }
                  className="min-h-[44px] w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Cấu hình tần suất tự động cập nhật dữ liệu (giây)
              </label>
              <div className="flex items-center gap-3">
                <input
                  type="number"
                  min={15}
                  max={3600}
                  value={syncIntervalSec}
                  onChange={(e) => setSyncIntervalSec(e.target.value)}
                  required
                  className="min-h-[44px] w-36 text-sm font-mono font-semibold border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                />
                <span className="text-xs text-slate-500">
                  Mặc định 60 giây (tối thiểu 15 giây). Dữ liệu được cache phía server để tối ưu hiệu năng.
                </span>
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-blue-900 shrink-0 mt-0.5" />
              <div>
                <strong className="text-slate-900">Cơ chế tách biệt an toàn:</strong> Sau khi bạn lưu cấu hình tại đây, hệ thống máy chủ tự động duy trì kết nối để lấy số liệu điểm danh cho tất cả các cơ sở. Người báo cáo tại cơ sở chỉ việc mở mục <strong>Gửi báo cáo</strong> để nộp phiếu mà không cần đăng nhập và không thể làm sai lệch cấu hình API này.
              </div>
            </div>

            {feedback && (
              <div
                className={`p-3.5 rounded-lg border text-xs flex items-start gap-2.5 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 border-t border-slate-100">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testing || saving}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-blue-950 bg-blue-50 hover:bg-blue-100 border border-blue-200 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${testing ? 'animate-spin' : ''}`} />
                <span>{testing ? 'Đang kiểm tra kết nối...' : 'Kiểm tra kết nối'}</span>
              </button>

              <button
                type="submit"
                disabled={saving || testing}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? 'Đang lưu...' : 'Lưu cấu hình kết nối'}</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Right: Live Connection Diagnostics & Status */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
        <div className="flex items-center gap-2 pb-3 border-b border-slate-200">
          <Server className="w-4 h-4 text-blue-900" />
          <h3 className="text-sm font-bold text-slate-900">
            Trạng thái kết nối & Nhật ký đồng bộ
          </h3>
        </div>

        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between py-2 border-b border-slate-100">
            <span className="text-slate-500">Trạng thái hiện tại:</span>
            {renderStatusBadge()}
          </div>

          <div className="flex items-center justify-between py-2 border-b border-slate-100">
            <span className="text-slate-500">Máy chủ đích:</span>
            <span className="font-mono font-medium text-slate-900 truncate max-w-[220px]">
              {status?.apiUrl || apiUrl}
            </span>
          </div>

          <div className="flex items-center justify-between py-2 border-b border-slate-100">
            <span className="text-slate-500">Tài khoản xác thực:</span>
            <span className="font-mono font-medium text-slate-900">
              {status?.connectedUser?.fullName
                ? `${status.connectedUser.fullName} (${status.username})`
                : status?.username || 'Chưa thiết lập'}
            </span>
          </div>

          <div className="flex items-center justify-between py-2 border-b border-slate-100">
            <span className="text-slate-500">Tần suất đồng bộ tự động:</span>
            <span className="font-mono font-semibold text-slate-900">
              {status?.syncIntervalSec || syncIntervalSec} giây / lần
            </span>
          </div>

          <div className="flex items-center justify-between py-2 border-b border-slate-100">
            <span className="text-slate-500">Đồng bộ thành công gần nhất:</span>
            <span className="font-mono font-medium text-emerald-800">
              {formatDateTimeVN(status?.lastSuccessSyncAt)}
            </span>
          </div>

          {status?.lastErrorReason && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg space-y-1">
              <div className="font-semibold text-red-900 flex items-center justify-between">
                <span>Nguyên nhân kết nối thất bại gần nhất:</span>
                {status.lastErrorAt && (
                  <span className="font-mono font-normal text-[11px] text-red-700">
                    {formatDateTimeVN(status.lastErrorAt)}
                  </span>
                )}
              </div>
              <div className="text-red-800 leading-relaxed font-mono text-[11px]">
                {status.lastErrorReason}
              </div>
            </div>
          )}
        </div>

        {onNavigateToBranches && (
          <div className="pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onNavigateToBranches}
              className="min-h-[42px] w-full px-4 py-2 text-xs font-semibold text-blue-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              Chuyển tới Liên kết ID cơ sở (attendanceBranchId) →
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
