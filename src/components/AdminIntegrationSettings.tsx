import React, { useState, useEffect } from 'react';
import { User } from 'firebase/auth';
import {
  IntegrationConfigStatus,
  formatDateTimeVN,
  isAdminEmail,
} from '../types';
import {
  fetchAdminIntegrationConfig,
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
} from 'lucide-react';

interface AdminIntegrationSettingsProps {
  user: User | null;
  onConfigUpdated?: (status: IntegrationConfigStatus) => void;
  onNavigateToBranches?: () => void;
}

export const AdminIntegrationSettings: React.FC<AdminIntegrationSettingsProps> = ({
  user,
  onConfigUpdated,
  onNavigateToBranches,
}) => {
  const isAdmin = isAdminEmail(user?.email);

  const [apiUrl, setApiUrl] = useState('https://app.giaoducvietbac.edu.vn');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [syncIntervalSec, setSyncIntervalSec] = useState<string>('60');

  const [status, setStatus] = useState<IntegrationConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!isAdmin) {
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
        setUsername(s.username || '');
        setSyncIntervalSec(String(s.syncIntervalSec || 60));
        setLoading(false);
      })
      .catch((err) => {
        if (!mounted) return;
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Không thể tải cấu hình tích hợp.',
        });
        setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-xl mx-auto space-y-3">
        <div className="w-11 h-11 rounded-full bg-red-50 text-red-700 flex items-center justify-center mx-auto">
          <Lock className="w-5 h-5" />
        </div>
        <h2 className="text-base font-bold text-slate-900">
          Khu vực dành riêng cho Quản trị viên hệ thống (Admin)
        </h2>
        <p className="text-xs text-slate-600 leading-relaxed">
          Chỉ tài khoản Quản trị viên mới có quyền truy cập trang Cài đặt tích hợp máy chủ điểm danh.
          Người báo cáo tại các cơ sở không cần cấu hình hoặc đăng nhập thêm tài khoản khác.
        </p>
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
          {renderStatusBadge()}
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
                <strong className="text-slate-900">Bảo mật thông tin xác thực:</strong> Tài khoản, mật khẩu và cookie phiên đăng nhập được lưu trữ độc quyền phía máy chủ (Server-side), tuyệt đối không trả về trình duyệt và không lưu trên Firebase. Quản lý các cơ sở chỉ cần đăng nhập cổng báo cáo như bình thường.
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
              Chuyển tới Quản lý & Liên kết cơ sở →
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
