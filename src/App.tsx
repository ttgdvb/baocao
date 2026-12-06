/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  collection,
  query,
  where,
  onSnapshot,
  limit,
  orderBy,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  BranchConfig,
  DailyReport,
  DEFAULT_VIET_BAC_BRANCHES,
  formatDateVN,
  formatNumberVN,
  getActualTotalStudents,
  getSoftwareStudentCount,
  getTodayISO,
} from './types';
import { ErrorBoundary } from './ErrorBoundary';
import { BranchReportForm } from './components/BranchReportForm';
import { ExecutiveReportView } from './components/ExecutiveReportView';
import { BranchDirectoryView } from './components/BranchManagementModal';
import { ReportHistoryView } from './components/ReportHistoryView';
import { LogIn, LogOut, Lock } from 'lucide-react';

type ActiveTab = 'executive' | 'submit' | 'history' | 'branches';

function MainWorkspace() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('executive');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayISO());
  const [preselectedBranchCode, setPreselectedBranchCode] = useState<string | undefined>(undefined);

  const [branches, setBranches] = useState<BranchConfig[]>(
    DEFAULT_VIET_BAC_BRANCHES.map((b) => ({
      ...b,
      id: b.branchCode,
    }))
  );
  const [reportsForDate, setReportsForDate] = useState<DailyReport[]>([]);
  const [recentReports, setRecentReports] = useState<DailyReport[]>([]);
  const [loadingReports, setLoadingReports] = useState<boolean>(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  // Listen to custom branches (accessible without login for reading)
  useEffect(() => {
    if (!authReady) return;
    const path = 'branches';
    const q = query(
      collection(db, path),
      where('sortOrder', '>=', 0),
      orderBy('sortOrder', 'asc'),
      limit(30)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        if (!snapshot.empty) {
          const loaded: BranchConfig[] = snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<BranchConfig, 'id'>),
          }));
          const mergedMap = new Map<string, BranchConfig>();
          DEFAULT_VIET_BAC_BRANCHES.forEach((def) => {
            mergedMap.set(def.branchCode, { ...def, id: def.branchCode });
          });
          loaded.forEach((item) => {
            mergedMap.set(item.branchCode, item);
          });
          setBranches(
            Array.from(mergedMap.values()).sort((a, b) => a.sortOrder - b.sortOrder)
          );
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );

    return unsubscribe;
  }, [authReady]);

  // Listen to daily reports for the currently selected date (accessible without login)
  useEffect(() => {
    if (!authReady) return;
    setLoadingReports(true);
    const path = 'daily_reports';
    const q = query(
      collection(db, path),
      where('reportDate', '==', selectedDate),
      where('attendingCount', '>=', 0),
      limit(30)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items: DailyReport[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DailyReport, 'id'>),
        }));
        setReportsForDate(items);
        setLoadingReports(false);
      },
      (error) => {
        setLoadingReports(false);
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );

    return unsubscribe;
  }, [authReady, selectedDate]);

  // Listen to recent reports across dates for the History tab (accessible without login)
  useEffect(() => {
    if (!authReady) return;
    const path = 'daily_reports';
    const q = query(
      collection(db, path),
      where('attendingCount', '>=', 0),
      limit(100)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items: DailyReport[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DailyReport, 'id'>),
        }));
        setRecentReports(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );

    return unsubscribe;
  }, [authReady]);

  const handleLogin = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Không thể đăng nhập bằng Google. Vui lòng thử lại.'
      );
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
  };

  const handleSelectBranchToReport = (branchCode: string) => {
    setPreselectedBranchCode(branchCode);
    setActiveTab('submit');
  };

  const handleSelectDateAndViewReport = (date: string) => {
    setSelectedDate(date);
    setActiveTab('executive');
  };

  const activeBranchesCount = branches.filter((b) => b.isActive).length;
  const totalAttendingToday = reportsForDate.reduce((s, r) => s + r.attendingCount, 0);
  const totalAbsentToday = reportsForDate.reduce((s, r) => s + r.absentCount, 0);
  const totalActualToday = reportsForDate.reduce((s, r) => s + getActualTotalStudents(r), 0);
  const totalSoftwareToday = reportsForDate.reduce((s, r) => s + getSoftwareStudentCount(r), 0);
  const softwareDiffToday = totalSoftwareToday - totalActualToday;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: strictly 3 zones separated by gap-8 */}
      <header className="no-print bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#executive"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('executive');
          }}
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Hệ thống giáo dục Chất lượng cao Việt Bắc
        </a>

        {/* Zone 2: 4 concise single-line text navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <a
            href="#executive"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('executive');
            }}
            className={`transition-colors whitespace-nowrap shrink-0 pb-0.5 ${
              activeTab === 'executive'
                ? 'text-blue-950 font-semibold border-b-2 border-blue-900'
                : 'hover:text-slate-900'
            }`}
          >
            Tổng hợp BGĐ
          </a>
          <a
            href="#submit"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('submit');
            }}
            className={`transition-colors whitespace-nowrap shrink-0 pb-0.5 ${
              activeTab === 'submit'
                ? 'text-blue-950 font-semibold border-b-2 border-blue-900'
                : 'hover:text-slate-900'
            }`}
          >
            Gửi báo cáo
          </a>
          <a
            href="#history"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('history');
            }}
            className={`transition-colors whitespace-nowrap shrink-0 pb-0.5 ${
              activeTab === 'history'
                ? 'text-blue-950 font-semibold border-b-2 border-blue-900'
                : 'hover:text-slate-900'
            }`}
          >
            Lịch sử ngày
          </a>
          <a
            href="#branches"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('branches');
            }}
            className={`transition-colors whitespace-nowrap shrink-0 pb-0.5 ${
              activeTab === 'branches'
                ? 'text-blue-950 font-semibold border-b-2 border-blue-900'
                : 'hover:text-slate-900'
            }`}
          >
            Danh sách cơ sở
          </a>
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-3 shrink-0">
          {user ? (
            <button
              type="button"
              onClick={() =>
                setActiveTab(activeTab === 'submit' ? 'executive' : 'submit')
              }
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-900 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {activeTab === 'submit' ? 'Xem Báo cáo BGĐ' : 'Gửi báo cáo cơ sở'}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleLogin}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-900 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Đăng nhập Quản lý
            </button>
          )}
        </div>
      </header>

      {/* Mobile navigation strip (always visible so anyone can switch tabs) */}
      <div className="no-print md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('executive')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
            activeTab === 'executive'
              ? 'bg-blue-900 text-white'
              : 'text-slate-600 bg-slate-100'
          }`}
        >
          Tổng hợp BGĐ
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('submit')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
            activeTab === 'submit'
              ? 'bg-blue-900 text-white'
              : 'text-slate-600 bg-slate-100'
          }`}
        >
          Gửi báo cáo
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
            activeTab === 'history'
              ? 'bg-blue-900 text-white'
              : 'text-slate-600 bg-slate-100'
          }`}
        >
          Lịch sử ngày
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('branches')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
            activeTab === 'branches'
              ? 'bg-blue-900 text-white'
              : 'text-slate-600 bg-slate-100'
          }`}
        >
          Danh sách cơ sở
        </button>
      </div>

      {/* Main Content Area */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        {!authReady ? (
          <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
            <div className="text-sm text-slate-600">Đang khởi tạo kết nối dữ liệu...</div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Workspace KPI Strip & Account Context (Always accessible, hidden when printing) */}
            <div className="no-print bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600">
                <div>
                  <span className="text-slate-500">Ngày làm việc:</span>{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {formatDateVN(selectedDate)}
                  </span>
                </div>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <div>
                  <span className="text-slate-500">Tiến độ nộp phiếu:</span>{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {String(reportsForDate.length).padStart(2, '0')}/{String(activeBranchesCount).padStart(2, '0')} cơ sở
                  </span>
                </div>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <div>
                  <span className="text-slate-500">Tổng HS đi học:</span>{' '}
                  <span className="font-mono font-semibold text-emerald-800">
                    {formatNumberVN(totalAttendingToday)}
                  </span>
                </div>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <div>
                  <span className="text-slate-500">Tổng HS xin nghỉ:</span>{' '}
                  <span className="font-mono font-semibold text-amber-800">
                    {formatNumberVN(totalAbsentToday)}
                  </span>
                </div>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <div>
                  <span className="text-slate-500">Đối soát phần mềm / Thực tế:</span>{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {formatNumberVN(totalSoftwareToday)} / {formatNumberVN(totalActualToday)} HS
                  </span>{' '}
                  {reportsForDate.length > 0 && (
                    <span
                      className={`font-mono ${
                        softwareDiffToday === 0
                          ? 'text-emerald-700'
                          : softwareDiffToday > 0
                          ? 'text-blue-800'
                          : 'text-amber-800'
                      }`}
                    >
                      ({softwareDiffToday === 0 ? 'Khớp' : softwareDiffToday > 0 ? `+${softwareDiffToday}` : softwareDiffToday})
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between md:justify-end gap-4 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <button
                    type="button"
                    onClick={() => setSelectedDate(getTodayISO())}
                    className="text-blue-800 hover:underline font-medium cursor-pointer"
                  >
                    Hôm nay ({formatDateVN(getTodayISO())})
                  </button>
                  <span aria-hidden="true">·</span>
                  {user ? (
                    <span className="truncate max-w-[160px]" title={user.email || ''}>
                      {user.displayName || user.email}
                    </span>
                  ) : (
                    <span className="text-slate-500">Chế độ xem công khai (Chưa đăng nhập)</span>
                  )}
                </div>
                {user ? (
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Đăng xuất</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleLogin}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-900 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Đăng nhập</span>
                  </button>
                )}
              </div>
            </div>

            {authError && (
              <div className="no-print p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {authError}
              </div>
            )}

            {/* Active View Content */}
            {loadingReports && reportsForDate.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
                Đang tải dữ liệu báo cáo ngày {formatDateVN(selectedDate)}...
              </div>
            ) : activeTab === 'executive' ? (
              <ExecutiveReportView
                user={user}
                selectedDate={selectedDate}
                onDateChange={setSelectedDate}
                branches={branches}
                reportsForDate={reportsForDate}
                onSelectBranchToReport={handleSelectBranchToReport}
                onRequestLogin={handleLogin}
              />
            ) : activeTab === 'history' ? (
              <ReportHistoryView
                recentReports={recentReports}
                selectedDate={selectedDate}
                onSelectDateAndViewReport={handleSelectDateAndViewReport}
              />
            ) : activeTab === 'submit' ? (
              user ? (
                <BranchReportForm
                  user={user}
                  selectedDate={selectedDate}
                  onDateChange={setSelectedDate}
                  branches={branches}
                  reportsForDate={reportsForDate}
                  preselectedBranchCode={preselectedBranchCode}
                />
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-2xl mx-auto text-center space-y-4">
                  <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-900 flex items-center justify-center mx-auto">
                    <Lock className="w-5 h-5" />
                  </div>
                  <h2 className="text-lg font-bold text-slate-900">
                    Đăng nhập để gửi hoặc cập nhật báo cáo cơ sở
                  </h2>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Bạn có thể xem tự do <strong>Lịch sử ngày</strong> và <strong>Báo cáo Tổng hợp BGĐ</strong> mà không cần đăng nhập. Để gửi phiếu báo cáo cuối ngày của cơ sở lên hệ thống, vui lòng đăng nhập bằng tài khoản Google của Quản lý cơ sở.
                  </p>
                  <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={handleLogin}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>Đăng nhập bằng Google</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('history')}
                      className="px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                    >
                      Xem lịch sử báo cáo (Không cần đăng nhập)
                    </button>
                  </div>
                </div>
              )
            ) : user ? (
              <BranchDirectoryView user={user} branches={branches} />
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Danh sách cơ sở thuộc Hệ thống giáo dục Chất lượng cao Việt Bắc
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Chế độ xem công khai · Đăng nhập quyền Quản trị nếu cần thêm mới hoặc chỉnh sửa danh mục cơ sở
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogin}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Đăng nhập để quản lý cơ sở</span>
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                        <th className="py-2.5 px-3 w-16">Thứ tự</th>
                        <th className="py-2.5 px-3">Tên cơ sở</th>
                        <th className="py-2.5 px-3">Mã định danh</th>
                        <th className="py-2.5 px-3">Đơn vị / Quản lý phụ trách</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {[...branches]
                        .sort((a, b) => a.sortOrder - b.sortOrder)
                        .map((branch) => (
                          <tr key={branch.branchCode} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                              {String(branch.sortOrder).padStart(2, '0')}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-slate-900">
                              {branch.branchName}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                              {branch.branchCode}
                            </td>
                            <td className="py-2.5 px-3 text-xs text-slate-600">
                              {branch.managerName}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Clean Footer */}
      <footer className="no-print border-t border-slate-200 bg-white px-6 py-4 text-xs text-slate-500 flex flex-col sm:flex-row items-center justify-between gap-2">
        <div>
          Hệ thống giáo dục Chất lượng cao Việt Bắc · Cổng Báo cáo Hoạt động Cơ sở
        </div>
        <div>
          Dữ liệu tự động tổng hợp theo cột Ngày báo cáo trình Ban Giám Đốc
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainWorkspace />
    </ErrorBoundary>
  );
}
