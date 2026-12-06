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
import {
  LogIn,
  LogOut,
  Lock,
  FileText,
  Send,
  History,
  Building2,
} from 'lucide-react';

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
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectDateAndViewReport = (date: string) => {
    setSelectedDate(date);
    setActiveTab('executive');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const activeBranchesCount = branches.filter((b) => b.isActive).length;
  const totalAttendingToday = reportsForDate.reduce((s, r) => s + r.attendingCount, 0);
  const totalAbsentToday = reportsForDate.reduce((s, r) => s + r.absentCount, 0);
  const totalActualToday = reportsForDate.reduce((s, r) => s + getActualTotalStudents(r), 0);
  const totalSoftwareToday = reportsForDate.reduce((s, r) => s + getSoftwareStudentCount(r), 0);
  const softwareDiffToday = totalSoftwareToday - totalActualToday;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 pb-20 md:pb-0">
      {/* Top Bar Contract: strictly 3 zones separated by gap-4 sm:gap-8 */}
      <header className="no-print bg-white border-b border-slate-200 px-3.5 sm:px-6 py-3 sm:py-4 flex items-center justify-between gap-3 sm:gap-8">
        {/* Zone 1: Single text element wordmark (responsive truncation on 375px screens) */}
        <a
          href="#executive"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('executive');
          }}
          className="text-sm sm:text-lg font-bold tracking-tight text-slate-900 truncate max-w-[225px] xs:max-w-[270px] sm:max-w-none shrink-0"
          title="Hệ thống giáo dục Chất lượng cao Việt Bắc"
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
        <div className="flex items-center gap-2 shrink-0">
          {user ? (
            <button
              type="button"
              onClick={() =>
                setActiveTab(activeTab === 'submit' ? 'executive' : 'submit')
              }
              className="px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-blue-900 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {activeTab === 'submit' ? 'Xem Báo cáo' : 'Gửi báo cáo'}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleLogin}
              className="px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-blue-900 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Đăng nhập
            </button>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-8">
        {!authReady ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
            <div className="text-sm text-slate-600">Đang khởi tạo kết nối dữ liệu...</div>
          </div>
        ) : (
          <div className="space-y-4 sm:space-y-6">
            {/* Workspace KPI Summary Card - Mobile 2x2 grid + Desktop inline strip */}
            <div className="no-print bg-white border border-slate-200 rounded-xl p-3.5 sm:px-5 sm:py-4 space-y-3">
              {/* Top row: Date & Account Status */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-500">Ngày báo cáo:</span>
                  <span className="font-mono font-bold text-slate-900 text-sm">
                    {formatDateVN(selectedDate)}
                  </span>
                  {selectedDate !== getTodayISO() && (
                    <button
                      type="button"
                      onClick={() => setSelectedDate(getTodayISO())}
                      className="text-blue-800 hover:underline font-medium cursor-pointer ml-1"
                    >
                      (Về hôm nay)
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2.5 text-xs">
                  {user ? (
                    <>
                      <span className="text-slate-600 truncate max-w-[140px] sm:max-w-[200px]" title={user.email || ''}>
                        {user.displayName || user.email}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Thoát</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="text-slate-500 hidden sm:inline">Xem công khai</span>
                      <button
                        type="button"
                        onClick={handleLogin}
                        className="inline-flex items-center gap-1 font-medium text-blue-900 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        <span>Đăng nhập Quản lý</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Bottom row: 2x2 Grid on Mobile, 4-col on Desktop */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-4">
                <div className="bg-slate-50 border border-slate-200/70 rounded-lg px-3 py-2">
                  <div className="text-[11px] text-slate-500">Số phiếu đã gửi</div>
                  <div className="font-mono font-bold text-sm sm:text-base text-slate-900 mt-0.5">
                    {String(reportsForDate.length).padStart(2, '0')}/{String(activeBranchesCount).padStart(2, '0')} cơ sở
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200/70 rounded-lg px-3 py-2">
                  <div className="text-[11px] text-slate-500">HS đi học thực tế</div>
                  <div className="font-mono font-bold text-sm sm:text-base text-emerald-800 mt-0.5">
                    {formatNumberVN(totalAttendingToday)}
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200/70 rounded-lg px-3 py-2">
                  <div className="text-[11px] text-slate-500">HS xin nghỉ</div>
                  <div className="font-mono font-bold text-sm sm:text-base text-amber-800 mt-0.5">
                    {formatNumberVN(totalAbsentToday)}
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200/70 rounded-lg px-3 py-2">
                  <div className="text-[11px] text-slate-500">Phần mềm / Thực tế</div>
                  <div className="font-mono font-bold text-sm sm:text-base text-slate-900 mt-0.5 truncate">
                    {formatNumberVN(totalSoftwareToday)}/{formatNumberVN(totalActualToday)}{' '}
                    {reportsForDate.length > 0 && (
                      <span
                        className={`text-xs font-normal ${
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
              </div>
            </div>

            {authError && (
              <div className="no-print p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {authError}
              </div>
            )}

            {/* Active View Content */}
            {loadingReports && reportsForDate.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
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
                <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 max-w-2xl mx-auto text-center space-y-4">
                  <div className="w-11 h-11 rounded-full bg-blue-50 text-blue-900 flex items-center justify-center mx-auto">
                    <Lock className="w-5 h-5" />
                  </div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900">
                    Đăng nhập để gửi hoặc cập nhật báo cáo cơ sở
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Bạn có thể xem tự do <strong>Lịch sử ngày</strong> và <strong>Báo cáo Tổng hợp BGĐ</strong> mà không cần đăng nhập. Để gửi phiếu báo cáo cuối ngày của cơ sở lên hệ thống, vui lòng đăng nhập bằng tài khoản Google của Quản lý cơ sở.
                  </p>
                  <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleLogin}
                      className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>Đăng nhập bằng Google</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('history')}
                      className="min-h-[44px] px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                    >
                      Xem lịch sử báo cáo (Không cần đăng nhập)
                    </button>
                  </div>
                </div>
              )
            ) : user ? (
              <BranchDirectoryView user={user} branches={branches} />
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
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
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Đăng nhập quản lý cơ sở</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {[...branches]
                    .sort((a, b) => a.sortOrder - b.sortOrder)
                    .map((branch) => (
                      <div
                        key={branch.branchCode}
                        className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/60 flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex items-center justify-between text-xs text-slate-500 font-mono mb-1">
                            <span>Cơ sở #{String(branch.sortOrder).padStart(2, '0')}</span>
                            <span>{branch.branchCode}</span>
                          </div>
                          <div className="text-sm font-bold text-slate-900">
                            {branch.branchName}
                          </div>
                        </div>
                        <div className="text-xs text-slate-600 mt-2 pt-2 border-t border-slate-200/70">
                          {branch.managerName}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Fixed Mobile Bottom Navigation Bar (Natural Thumb Zone, 56px height <= 15% mobile viewport cap) */}
      <nav
        aria-label="Điều hướng di động"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-4 items-center h-14 px-1"
      >
        <button
          type="button"
          onClick={() => {
            setActiveTab('executive');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center h-full transition-colors cursor-pointer ${
            activeTab === 'executive'
              ? 'text-blue-900 font-semibold'
              : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <FileText className="w-5 h-5" />
          <span className="text-[11px] tracking-tight mt-0.5 whitespace-nowrap">
            Tổng hợp
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('submit');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center h-full transition-colors cursor-pointer ${
            activeTab === 'submit'
              ? 'text-blue-900 font-semibold'
              : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <Send className="w-5 h-5" />
          <span className="text-[11px] tracking-tight mt-0.5 whitespace-nowrap">
            Gửi báo cáo
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('history');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center h-full transition-colors cursor-pointer ${
            activeTab === 'history'
              ? 'text-blue-900 font-semibold'
              : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <History className="w-5 h-5" />
          <span className="text-[11px] tracking-tight mt-0.5 whitespace-nowrap">
            Lịch sử
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('branches');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center h-full transition-colors cursor-pointer ${
            activeTab === 'branches'
              ? 'text-blue-900 font-semibold'
              : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <Building2 className="w-5 h-5" />
          <span className="text-[11px] tracking-tight mt-0.5 whitespace-nowrap">
            Cơ sở
          </span>
        </button>
      </nav>

      {/* Clean Footer */}
      <footer className="no-print border-t border-slate-200 bg-white px-4 sm:px-6 py-4 text-xs text-slate-500 flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left">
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
